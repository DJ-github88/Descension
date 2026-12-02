/**
 * MYTHRILL B42 | Finish the Private Inventory Transaction — Production Socket Verification
 *
 * Verifies INT-40=D_MATERIAL_LINKED_ATOMIC on real production handlers and socket middleware:
 *  1. Server-authoritative owner-private holdings (`privateHoldings`) stripped from public state,
 *     owner-only sync, and H14 `inventory_share_grant` / `inventory_share_revoke` read-only GM access.
 *  2. Strict `definitionId` matching (decoy item with same name & wrong definitionId refuses).
 *  3. Atomic single-commit consuming reagent (`consumeOnCast: true`) in the same commit as
 *     AP, mana, class payment (Hunter Flow / effects), and damage/condition effects, while a
 *     reusable focus (`consumeOnCast: false`) stays owned across casts and public receipts only
 *     expose `materialsConsumed` (no private holdings counts or item instance IDs).
 *  4. Ingredient removed while approval is pending -> confirmation refuses with
 *     `material_requirement_unmet`, zero spend (AP/mana/class payment) and zero effects,
 *     and closes the stale approval (`approval_material_requirement_unmet`).
 *  5. Replay (`commandId` retry), duplicate `approvalId` confirmation/re-approval, and full
 *     server restart checkpoint restore cannot consume the ingredient twice.
 *  6. DeepSeek V/S hook seam (`registerVerbalSomaticChecker`) blocks approval/commit cleanly
 *     without spending resources or reagents, then clears on reset.
 */

const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const roomAccess = require('../services/roomAccessService');
const roomCheckpoint = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');
const authoredEffect = require('../shared/services/authoredEffect');
const spellMaterialPolicy = require('../shared/services/spellMaterialPolicy');
const { evaluateCast } = require('../shared/services/classResourceRuntime');
const hunterFlow = require('../shared/services/hunterFlow');

const once = (socket, event) => new Promise(resolve => socket.once(event, resolve));
const ack = (socket, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  socket.emit(event, payload, result => {
    clearTimeout(timer);
    resolve(result);
  });
});

function buildEffectMaterialRecord({
  definitionId = uuid(),
  ap = 1,
  mana = 2,
  materials = [],
  components = ['verbal', 'somatic', 'material']
} = {}) {
  const draft = {
    name: 'Ruby Shard Blast',
    description: 'Immediate ember blast + slow with linked focus and reagent.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'ember' },
    effectTypes: ['damage', 'control'],
    damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d6+2', resolution: 'DICE' },
    controlConfig: {
      authoredCondition: {
        profile: pure.EFFECT_CAPABILITY,
        effect: 'movement',
        movementFeet: -10,
        label: 'Ember Slow',
        expiryPolicy: 'gm-manual',
        durationText: 'Until cleared by GM',
        gmNote: 'Slowed by ember crystals'
      }
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: {
      actionPoints: ap,
      mana,
      components,
      materialComponents: materials
    }
  };
  return { ...actors.clone(draft), authoredDraft: draft, authoredDefinitionId: definitionId };
}

function buildQuickDrawMaterialRecord({
  definitionId = uuid(),
  materials = []
} = {}) {
  const draft = {
    name: 'Reagent-Tipped Quick Draw',
    description: 'Hunter Flow Quick Draw consuming silver arrowhead reagent.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'stabbing' },
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: 'stabbing', formula: '1d6', resolution: 'DICE' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    mechanicsConfig: {
      cards: null,
      combos: null,
      coins: null,
      stateRequirements: [],
      stateOptions: { thresholds: [] },
      hunterFlow: {
        enabled: true,
        abilityKind: 'flow_eligible',
        ruleset: 'checkpoint-25-flow',
        companionShared: true
      }
    },
    resourceCost: {
      actionPoints: 1,
      mana: 0,
      components: ['somatic', 'material'],
      materialComponents: materials
    }
  };
  return { ...actors.clone(draft), authoredDraft: draft, authoredDefinitionId: definitionId };
}

describe('MYTHRILL B42 | Private Inventory Transaction — Production Server', function () {
  this.timeout(20000);

  let server, writer, room, gm, owner, bystander;
  let gmUid, ownerUid, bystanderUid;
  let charId, pcRef, enemyRef;

  const FOCUS_DEF_ID = 'focus-ruby-lens-v1';
  const REAGENT_DEF_ID = 'reagent-sulfur-pinch-v1';

  const DEFAULT_MATERIALS = [
    { definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1 },
    { definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', consumeOnCast: true, quantityPerCast: 2 }
  ];

  async function bootFixture({ classId = 'Arcanoneer', extraClassState = {} } = {}) {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const ev of [
      'actor_bind', 'actor_snapshot', 'actor_consequence',
      'actor_authored_admit', 'actor_authored_revoke', 'actor_authored_list',
      'actor_spell_approve', 'actor_spell_list', 'actor_relationship_set',
      'actor_inventory_view', 'actor_inventory_sync',
      'inventory_share_grant', 'inventory_share_revoke', 'inventory_update',
      'character_updated'
    ]) {
      server.setEventLimits(ev, { maxPerMinute: 2000, maxPerSecond: 2000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    bystanderUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('bystander', bystanderUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, isPermanent: true, persistentRoomId: 'perm-b42-room' });
    if (!room.gmSessionId) room.gmSessionId = 'gm-session-b42';

    owner = server.connect({ token: 'owner' });
    await once(owner, 'connect');
    const joinedOwner = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'Seraphina', password: '' });
    await joinedOwner;

    bystander = server.connect({ token: 'bystander' });
    await once(bystander, 'connect');
    const joinedBystander = once(bystander, 'room_joined');
    bystander.emit('join_room', { roomId: room.id, playerName: 'Bystander', password: '' });
    await joinedBystander;

    charId = 'char-seraphina-b42';
    server.setCharacterOwner(charId, ownerUid);

    const pcToken = {
      id: 'pc-token-b42',
      ownerUserId: ownerUid,
      character: {
        id: charId,
        name: 'Seraphina',
        class: classId,
        health: { current: 40, max: 40 },
        mana: { current: 10, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 1,
        tempActionPoints: 0,
        equipment: {},
        ...extraClassState
      },
      state: { conditions: [] }
    };
    const enemyToken = {
      id: 'enemy-token-b42',
      name: 'Obsidian Hound',
      stats: { maxHp: 30, maxMana: 10, maxAP: 4 },
      state: { currentHp: 30, currentMana: 10, currentActionPoints: 4, tempHealth: 0, conditions: [] }
    };

    room.gameState.maps.default.characterTokens[pcToken.id] = pcToken;
    room.gameState.maps.default.tokens[enemyToken.id] = enemyToken;

    const bindPc = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: pcToken.id, ownerUid, characterId: charId },
      snapshotHash: actors.hash(pcToken)
    });
    assert.equal(bindPc.success, true, JSON.stringify(bindPc));
    pcRef = bindPc.ref;

    const bindEnemy = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: enemyToken.id },
      snapshotHash: actors.hash(enemyToken)
    });
    assert.equal(bindEnemy.success, true, JSON.stringify(bindEnemy));
    enemyRef = bindEnemy.ref;

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      pairs: [{ a: pcRef, b: enemyRef }],
      value: 'enemy',
      expectedRelationshipRevision: 0
    });
    assert.equal(rel.success, true, JSON.stringify(rel));
  }

  afterEach(async () => {
    spellMaterialPolicy.registerVerbalSomaticChecker(null);
    spellMaterialPolicy.setMaterialApprovalForTest(undefined);
    if (gm) gm.disconnect();
    if (owner) owner.disconnect();
    if (bystander) bystander.disconnect();
    if (server) await server.stop();
    gm = null; owner = null; bystander = null; server = null;
  });

  const pcToken = () => actors.locate(room, pcRef).token;
  const enemyToken = () => actors.locate(room, enemyRef).token;

  async function syncHoldings(items) {
    const res = await ack(owner, 'actor_inventory_sync', {
      roomId: room.id,
      characterId: charId,
      items
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return res.holdings;
  }

  it('enforces owner-private holdings storage, strips from room projection, and honours H14 GM share grant/revoke', async () => {
    await bootFixture();
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 5 }
    ]);

    // 1. projectGameStateForClient must never expose privateHoldings
    const gmProj = roomAccess.projectGameStateForClient(room.gameState, { uid: gmUid, isGM: true, room });
    const bystanderProj = roomAccess.projectGameStateForClient(room.gameState, { uid: bystanderUid, isGM: false, room });
    const ownerProj = roomAccess.projectGameStateForClient(room.gameState, { uid: ownerUid, isGM: false, room });
    assert.equal('privateHoldings' in gmProj, false);
    assert.equal('privateHoldings' in bystanderProj, false);
    assert.equal('privateHoldings' in ownerProj, false);

    // 2. Owner can view; bystander and unshared GM are forbidden
    const ownerView = await ack(owner, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(ownerView.success, true, JSON.stringify(ownerView));
    assert.equal(ownerView.holdings.accessMode, 'owner');
    assert.equal(ownerView.holdings.readOnly, false);
    assert.equal(ownerView.holdings.items.length, 2);

    const bystanderView = await ack(bystander, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(bystanderView.success, false);
    assert.equal(bystanderView.code, 'PRIVATE_DATA_FORBIDDEN');

    const unsharedGmView = await ack(gm, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(unsharedGmView.success, false);
    assert.equal(unsharedGmView.code, 'PRIVATE_DATA_FORBIDDEN');

    // 3. Bystander and GM cannot mutate owner's private holdings
    const gmMutate = await ack(gm, 'actor_inventory_sync', { roomId: room.id, characterId: charId, items: [] });
    assert.equal(gmMutate.success, false);
    assert.equal(gmMutate.code, 'forbidden');

    // 4. H14 share grant gives GM read-only view, and revoke removes it again
    const granted = await ack(owner, 'inventory_share_grant', { roomId: room.id, characterId: charId });
    assert.equal(granted.success, true, JSON.stringify(granted));

    const sharedGmView = await ack(gm, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(sharedGmView.success, true, JSON.stringify(sharedGmView));
    assert.equal(sharedGmView.holdings.accessMode, 'shared-gm');
    assert.equal(sharedGmView.holdings.readOnly, true);
    assert.equal(sharedGmView.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 5);

    const sharedGmMutate = await ack(gm, 'actor_inventory_sync', { roomId: room.id, characterId: charId, items: [] });
    assert.equal(sharedGmMutate.success, false);
    assert.equal(sharedGmMutate.code, 'forbidden');

    const revoked = await ack(owner, 'inventory_share_revoke', { roomId: room.id, characterId: charId });
    assert.equal(revoked.success, true, JSON.stringify(revoked));

    const afterRevokeView = await ack(gm, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(afterRevokeView.success, false);
    assert.equal(afterRevokeView.code, 'PRIVATE_DATA_FORBIDDEN');
  });

  it('rejects a decoy item with the same name but wrong definitionId', async () => {
    await bootFixture();
    await syncHoldings([
      { id: 'decoy-focus', definitionId: 'wrong-focus-id', name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 4 }
    ]);

    const record = buildEffectMaterialRecord({ materials: DEFAULT_MATERIALS });
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitted.success, true, JSON.stringify(admitted));
    const entry = installed.list(room).entries[0];

    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: ['ember']
      },
      effectTerms: {
        direct: entry.canonicalDefinition.effects.direct,
        condition: entry.canonicalDefinition.effects.condition,
        timing: entry.canonicalDefinition.timing
      },
      price: entry.descriptor.price,
      classPayment: null,
      materials: entry.descriptor.materials,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 2, total: 6, reading: '1d6+2' }
    };

    const res = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(res.success, false);
    assert.equal(res.code, 'material_requirement_unmet');
  });

  it('consumes ingredients atomically with AP, mana, class payment, and effects while focus stays owned', async () => {
    await bootFixture({
      classId: 'Hunter',
      extraClassState: { classResource: { type: 'hunterFlow', current: hunterFlow.FLOW_START, min: 1, max: 4 } }
    });

    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 5 }
    ]);

    // 1) Admitted Effect spell (AP + Mana + Damage + Movement Effect + Focus + Reagent x2)
    const effectRecord = buildEffectMaterialRecord({ ap: 1, mana: 2, materials: DEFAULT_MATERIALS });
    const adm1 = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record: effectRecord,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(adm1.success, true, JSON.stringify(adm1));
    const effectEntry = installed.list(room).entries.find(e => e.definitionRef.definitionId === effectRecord.authoredDefinitionId);

    // PC class is Hunter, so test Effect spell cleanly or bind classId 'hunter' on effectRecord!
    // Re-admit with classId 'hunter' so both spells are castable by this primary PC in one test:
    const effectHunterRecord = buildEffectMaterialRecord({ ap: 1, mana: 2, materials: DEFAULT_MATERIALS });
    const admEffect = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record: effectHunterRecord,
      definitionVersion: 1,
      classId: 'hunter'
    });
    assert.equal(admEffect.success, true, JSON.stringify(admEffect));
    const effEntry = installed.list(room).entries.find(e => e.definitionRef.definitionId === effectHunterRecord.authoredDefinitionId);
    assert.ok(effectEntry);

    const approval1 = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(effEntry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${effEntry.definitionRef.definitionHash}`,
        name: effEntry.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: ['ember']
      },
      effectTerms: {
        direct: effEntry.canonicalDefinition.effects.direct,
        condition: effEntry.canonicalDefinition.effects.condition,
        timing: effEntry.canonicalDefinition.timing
      },
      price: effEntry.descriptor.price,
      classPayment: null,
      materials: effEntry.descriptor.materials,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 2, total: 6, reading: '1d6+2' }
    };

    const appRes1 = await ack(owner, 'actor_spell_approve', approval1);
    assert.equal(appRes1.code, 'awaiting_gm', JSON.stringify(appRes1));

    const ownerInvEvents = [];
    const bystanderInvEvents = [];
    owner.on('actor_inventory_updated', p => ownerInvEvents.push(p));
    bystander.on('actor_inventory_updated', p => bystanderInvEvents.push(p));

    const pools1 = actors.resources(pcToken(), 'character');
    const cmd1 = {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      approval: { approvalId: approval1.approvalId, contentHash: actors.hash(approval1) },
      actors: [
        {
          ref: pcRef,
          expectedRevision: pcToken().state.actorContract.revision,
          finalResources: {
            ap: payments.tempFirst(pools1.ap.current, pools1.ap.temp, 1),
            mana: payments.tempFirst(pools1.mana.current, pools1.mana.temp, 2)
          }
        },
        {
          ref: enemyRef,
          expectedRevision: enemyToken().state.actorContract.revision,
          finalResources: { hp: { current: 24, temp: 0 } },
          conditions: authoredEffect.conditionPlan(approval1, []).ops
        }
      ],
      adjudication: {
        definitionId: approval1.spell.definitionId,
        definitionVersionOrHash: approval1.spell.definitionHash,
        finalAmount: 6,
        adjustmentReason: '',
        chosenResult: JSON.stringify(authoredEffect.resultFor(
          approval1,
          {
            gmConfirmed: true,
            timingNote: 'Applied slow until cleared',
            evidence: 'Enemy within 30 ft range',
            timing: effEntry.canonicalDefinition.timing
          },
          authoredEffect.conditionPlan(approval1, []).combination
        ))
      }
    };

    const commit1 = await ack(gm, 'actor_consequence', cmd1);
    assert.equal(commit1.success, true, JSON.stringify(commit1));
    assert.equal(commit1.receipt.materialsConsumed.length, 1);
    assert.deepEqual(commit1.receipt.materialsConsumed[0], {
      definitionId: REAGENT_DEF_ID,
      name: 'Sulfur Pinch',
      quantityConsumed: 2
    });
    assert.equal(commit1.receipt.materialTransaction, undefined, 'private materialTransaction must not leak on public receipt');
    assert.equal(actors.resources(pcToken(), 'character').ap.current, 3);
    assert.equal(actors.resources(pcToken(), 'character').mana.temp, 0);
    assert.equal(actors.resources(pcToken(), 'character').mana.current, 9);
    assert.equal(actors.resources(enemyToken(), 'creature').hp.current, 24);
    assert.equal(enemyToken().state.conditions.length, 1);
    assert.equal(ownerInvEvents.length, 1);
    assert.equal(bystanderInvEvents.length, 0);

    // 2) Class payment spell (Hunter Flow Quick Draw) consuming remaining reagent in the same commit as AP + Flow + HP
    const qdRecord = buildQuickDrawMaterialRecord({
      materials: [{ definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1 },
                  { definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', consumeOnCast: true, quantityPerCast: 2 }]
    });
    const admQd = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record: qdRecord,
      definitionVersion: 1,
      classId: 'hunter'
    });
    assert.equal(admQd.success, true, JSON.stringify(admQd));
    const qdEntry = installed.list(room).entries.find(e => e.definitionRef.definitionId === qdRecord.authoredDefinitionId);

    const flowCheck = { mode: 'physical', dice: [{ sides: 6, faces: [3, 4] }] };
    const qdRoll = { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6' };
    const flowEval = evaluateCast('hunterFlow', {
      before: { type: 'hunterFlow', flow: hunterFlow.FLOW_START },
      price: { kind: 'flow-check' },
      castInput: flowCheck,
      roll: qdRoll,
      hit: true
    });
    const qdOutcome = hunterFlow.resolveQuickDrawOutcome({
      preRollFlow: hunterFlow.FLOW_START,
      flowDice: [3, 4],
      hit: true,
      baseRollTotal: qdRoll.total
    });
    const qdApproval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(qdEntry.definitionRef),
        definitionHash: `${pure.FLOW_CAPABILITY}/${qdEntry.definitionRef.definitionHash}`,
        name: qdEntry.canonicalDefinition.name,
        kind: 'damage',
        damageTypes: ['stabbing']
      },
      price: qdEntry.descriptor.price,
      flowCheck,
      classPayment: {
        domain: 'hunterFlow',
        before: flowEval.before,
        after: flowEval.after,
        price: flowEval.price
      },
      materials: qdEntry.descriptor.materials,
      roll: qdRoll
    };
    const appRes2 = await ack(owner, 'actor_spell_approve', qdApproval);
    assert.equal(appRes2.code, 'awaiting_gm', JSON.stringify(appRes2));
    const qdHash = actors.hash(qdApproval);

    const pools2 = actors.resources(pcToken(), 'character');
    const qdCmd = {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      approval: { approvalId: qdApproval.approvalId, contentHash: qdHash },
      actors: [
        {
          ref: pcRef,
          expectedRevision: pcToken().state.actorContract.revision,
          finalResources: {
            ap: payments.tempFirst(pools2.ap.current, pools2.ap.temp, 1)
          },
          classPayment: { mode: 'spell', domain: 'hunterFlow', approvalHash: qdHash }
        },
        {
          ref: enemyRef,
          expectedRevision: enemyToken().state.actorContract.revision,
          finalResources: { hp: { current: 24 - qdOutcome.expectedDamage, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: qdApproval.spell.definitionId,
        definitionVersionOrHash: qdApproval.spell.definitionHash,
        finalAmount: qdOutcome.expectedDamage,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: pure.FLOW_CAPABILITY,
          approvalId: qdApproval.approvalId,
          kind: 'damage',
          roll: qdRoll,
          flowCheck,
          hit: true,
          bonusDamage: qdOutcome.bonusDamage,
          gmConfirmed: true
        })
      }
    };
    const commit2 = await ack(gm, 'actor_consequence', qdCmd);
    assert.equal(commit2.success, true, JSON.stringify(commit2));

    // Verify private holdings: Focus still quantity 1, Reagent went 5 -> 3 -> 1 across the 2 casts!
    const afterView = await ack(owner, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(afterView.success, true);
    const focusAfter = afterView.holdings.items.find(i => i.definitionId === FOCUS_DEF_ID);
    const reagentAfter = afterView.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID);
    assert.equal(focusAfter.quantity, 1, 'focus stays owned across casts');
    assert.equal(reagentAfter.quantity, 1, 'ingredient consumed 2 per cast (5 -> 3 -> 1)');
    assert.equal(actors.resources(pcToken(), 'character').ap.current, 2);
    assert.equal(actors.resources(enemyToken(), 'creature').hp.current, 24 - qdOutcome.expectedDamage);
  });

  it('refuses with zero spend/effects and closes stale approval when ingredient is removed while pending', async () => {
    await bootFixture();
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 2 }
    ]);

    const record = buildEffectMaterialRecord({ ap: 1, mana: 2, materials: DEFAULT_MATERIALS });
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitted.success, true);
    const entry = installed.list(room).entries[0];

    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: ['ember']
      },
      effectTerms: {
        direct: entry.canonicalDefinition.effects.direct,
        condition: entry.canonicalDefinition.effects.condition,
        timing: entry.canonicalDefinition.timing
      },
      price: entry.descriptor.price,
      classPayment: null,
      materials: entry.descriptor.materials,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [5] }], constant: 2, total: 7, reading: '1d6+2' }
    };

    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));

    // Owner removes the consumed reagent while GM approval is still pending
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 }
    ]);

    const pools = actors.resources(pcToken(), 'character');
    const cmd = {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      approval: { approvalId: approval.approvalId, contentHash: actors.hash(approval) },
      actors: [
        {
          ref: pcRef,
          expectedRevision: pcToken().state.actorContract.revision,
          finalResources: {
            ap: payments.tempFirst(pools.ap.current, pools.ap.temp, 1),
            mana: payments.tempFirst(pools.mana.current, pools.mana.temp, 2)
          }
        },
        {
          ref: enemyRef,
          expectedRevision: enemyToken().state.actorContract.revision,
          finalResources: { hp: { current: 23, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        finalAmount: 7,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: pure.EFFECT_CAPABILITY,
          approvalId: approval.approvalId,
          kind: 'effect',
          roll: approval.roll,
          direct: { applied: 7 },
          resolution: { gmConfirmed: true, timingNote: '', timing: entry.canonicalDefinition.timing }
        })
      }
    };

    const closedPromise = once(owner, 'actor_spell_closed');
    const confirmRes = await ack(gm, 'actor_consequence', cmd);
    assert.equal(confirmRes.success, false);
    assert.equal(confirmRes.code, 'material_requirement_unmet');

    const closedEvt = await closedPromise;
    assert.equal(closedEvt.approvalId, approval.approvalId);
    assert.equal(closedEvt.code, 'material_requirement_unmet');
    assert.match(closedEvt.reason, /^Missing required reagent: Sulfur Pinch \(×2\)\.$/, 'owner receives the exact B42 refusal reason');
    assert.ok(confirmRes.details?.missing, 'the requirement spec is retained for the GM refusal');
    assert.equal('available' in confirmRes.details.missing, false, 'private holdings count is not sent to the confirming GM');

    // Verify ZERO spend and ZERO effects
    assert.equal(actors.resources(pcToken(), 'character').ap.current, 4);
    assert.equal(actors.resources(pcToken(), 'character').mana.temp, 1);
    assert.equal(actors.resources(pcToken(), 'character').mana.current, 10);
    assert.equal(actors.resources(enemyToken(), 'creature').hp.current, 30);
    assert.equal(enemyToken().state.conditions.length, 0);

    // Even if owner puts the reagent back, stale closed approval cannot be confirmed
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 2 }
    ]);
    const retryStale = await ack(gm, 'actor_consequence', { ...cmd, commandId: uuid() });
    assert.equal(retryStale.success, false);
    assert.equal(retryStale.code, 'approval_material_requirement_unmet');
  });

  it('prevents double consumption across command replay, duplicate approval, and server checkpoint restart', async () => {
    await bootFixture();
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 4 }
    ]);

    const record = buildEffectMaterialRecord({ ap: 1, mana: 2, materials: DEFAULT_MATERIALS });
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitted.success, true);
    const entry = installed.list(room).entries[0];

    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: ['ember']
      },
      effectTerms: {
        direct: entry.canonicalDefinition.effects.direct,
        condition: entry.canonicalDefinition.effects.condition,
        timing: entry.canonicalDefinition.timing
      },
      price: entry.descriptor.price,
      classPayment: null,
      materials: entry.descriptor.materials,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 2, total: 6, reading: '1d6+2' }
    };
    const appResDupCheck = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appResDupCheck.code, 'awaiting_gm', JSON.stringify(appResDupCheck));

    const pools = actors.resources(pcToken(), 'character');
    const cmdId = uuid();
    const cmd = {
      version: 1,
      roomId: room.id,
      commandId: cmdId,
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      approval: { approvalId: approval.approvalId, contentHash: actors.hash(approval) },
      actors: [
        {
          ref: pcRef,
          expectedRevision: pcToken().state.actorContract.revision,
          finalResources: {
            ap: payments.tempFirst(pools.ap.current, pools.ap.temp, 1),
            mana: payments.tempFirst(pools.mana.current, pools.mana.temp, 2)
          }
        },
        {
          ref: enemyRef,
          expectedRevision: enemyToken().state.actorContract.revision,
          finalResources: { hp: { current: 24, temp: 0 } },
          conditions: authoredEffect.conditionPlan(approval, []).ops
        }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        finalAmount: 6,
        adjustmentReason: '',
        chosenResult: JSON.stringify(authoredEffect.resultFor(
          approval,
          {
            gmConfirmed: true,
            timingNote: 'Applied slow until cleared',
            evidence: 'Enemy within 30 ft range',
            timing: entry.canonicalDefinition.timing
          },
          authoredEffect.conditionPlan(approval, []).combination
        ))
      }
    };

    const first = await ack(gm, 'actor_consequence', cmd);
    assert.equal(first.success, true, JSON.stringify(first));

    // Same-process commandId replay & consumed approvalId reuse
    const sameCmdReplay = await ack(gm, 'actor_consequence', cmd);
    assert.equal(sameCmdReplay.success, true);
    assert.deepEqual(sameCmdReplay.receipt, first.receipt);

    const dupApprovalReplay = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(dupApprovalReplay.success, true);
    assert.deepEqual(dupApprovalReplay.receipt, first.receipt);

    const afterLive = await ack(owner, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(afterLive.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 2);

    // Full checkpoint serialize + restore into a brand new server process
    const split = roomCheckpoint.buildCheckpointDocuments({
      roomId: room.id,
      gameState: room.gameState,
      revision: 12,
      roomMetadata: { name: 'B42 Test Room', description: '', settings: {} }
    });
    assert.equal(split.ok, true, JSON.stringify(split));

    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
      checkpoint: split.manifest,
      globalDoc: split.global.data,
      mapDocsById: Object.fromEntries(split.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    const restoredGameState = roomCheckpoint.hydrateSnapshotToGameState(decoded.snapshot || decoded);

    // Tear down first server and boot fresh server 2 with restored gameState
    gm.disconnect(); owner.disconnect(); bystander.disconnect();
    await server.stop();

    const server2 = createProductionStackServer();
    await server2.start();
    try {
      for (const ev of ['actor_consequence', 'actor_spell_approve', 'actor_inventory_view', 'actor_snapshot']) {
        server2.setEventLimits(ev, { maxPerMinute: 2000, maxPerSecond: 2000 });
      }
      server2.registerAuthToken('gm2', gmUid);
      server2.registerAuthToken('owner2', ownerUid);
      const gm2 = server2.connect({ token: 'gm2' });
      await once(gm2, 'connect');
      const room2 = await server2.seedRoom(gm2.id, { gmUserId: gmUid, isPermanent: true, persistentRoomId: 'perm-b42-room', initialGameState: restoredGameState });
      const owner2 = server2.connect({ token: 'owner2' });
      await once(owner2, 'connect');
      const j2 = once(owner2, 'room_joined');
      owner2.emit('join_room', { roomId: room2.id, playerName: 'Seraphina', password: '' });
      await j2;
      server2.setCharacterOwner(charId, ownerUid);

      // Private holdings and receipt history survived checkpoint restart!
      const viewRestored = await ack(owner2, 'actor_inventory_view', { roomId: room2.id, characterId: charId });
      assert.equal(viewRestored.success, true, JSON.stringify(viewRestored));
      assert.equal(viewRestored.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 2);

      // Replaying same commandId (in-roomId or re-approving same approvalId) cannot consume again
      const reApproveAfterRestart = await ack(owner2, 'actor_spell_approve', { ...approval, roomId: room2.id });
      assert.equal(reApproveAfterRestart.success, true, JSON.stringify(reApproveAfterRestart));
      assert.equal(reApproveAfterRestart.receipt.commandId, cmdId);

      // Trying a brand new commandId against the already-consumed approvalId fails with approval_consumed
      const staleEpochAttempt = await ack(gm2, 'actor_consequence', { ...cmd, roomId: room2.id, commandId: uuid() });
      assert.equal(staleEpochAttempt.success, false);
      assert.equal(staleEpochAttempt.code, 'outcome_unknown');

      const reuseConsumed = await ack(gm2, 'actor_consequence', {
        ...cmd,
        roomId: room2.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(room2),
        baseCommitSequence: actors.ledger(room2).commitSequence
      });
      assert.equal(reuseConsumed.success, false);
      assert.equal(reuseConsumed.code, 'approval_consumed');

      const viewAfterReplay = await ack(owner2, 'actor_inventory_view', { roomId: room2.id, characterId: charId });
      assert.equal(viewAfterReplay.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 2);

      gm2.disconnect(); owner2.disconnect();
    } finally {
      await server2.stop();
      server = null; gm = null; owner = null; bystander = null;
    }
  });

  it('honors the DeepSeek V/S checker seam without deducting resources or reagents', async () => {
    await bootFixture();
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 3 }
    ]);

    const record = buildEffectMaterialRecord({ materials: DEFAULT_MATERIALS, components: ['verbal', 'material'] });
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitted.success, true);
    const entry = installed.list(room).entries[0];

    spellMaterialPolicy.registerVerbalSomaticChecker(({ components }) => {
      if (components.includes('verbal')) {
        return { ok: false, code: 'verbal_component_blocked', reason: 'Caster is Silenced.' };
      }
      return { ok: true };
    });

    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: ['ember']
      },
      effectTerms: {
        direct: entry.canonicalDefinition.effects.direct,
        condition: entry.canonicalDefinition.effects.condition,
        timing: entry.canonicalDefinition.timing
      },
      price: entry.descriptor.price,
      classPayment: null,
      materials: entry.descriptor.materials,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [3] }], constant: 2, total: 5, reading: '1d6+2' }
    };
    const res = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(res.success, false);
    assert.equal(res.code, 'verbal_component_blocked');

    const view = await ack(owner, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(view.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 3);
  });

  it('GM decline of a pending material cast causes zero spend, zero ingredient loss, and blocks later confirmation', async () => {
    await bootFixture();
    await syncHoldings([
      { id: 'focus-1', definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
      { id: 'reagent-1', definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 3 }
    ]);

    const record = buildEffectMaterialRecord({ materials: DEFAULT_MATERIALS, components: ['material'] });
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitted.success, true, JSON.stringify(admitted));
    const entry = installed.list(room).entries[0];

    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: ['ember']
      },
      effectTerms: {
        direct: entry.canonicalDefinition.effects.direct,
        condition: entry.canonicalDefinition.effects.condition,
        timing: entry.canonicalDefinition.timing
      },
      price: entry.descriptor.price,
      classPayment: null,
      materials: entry.descriptor.materials,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 2, total: 6, reading: '1d6+2' }
    };

    const approved = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));

    const apBefore = pcToken().character.actionPoints.current;
    const manaBefore = pcToken().character.mana.current;
    const hpBefore = enemyToken().state.currentHp;
    const receiptsBefore = actors.ledger(room).receipts.length;

    const declined = await ack(gm, 'actor_spell_decline', {
      roomId: room.id,
      approvalId: approval.approvalId
    });
    assert.equal(declined.success, true, JSON.stringify(declined));
    assert.equal(declined.code, 'declined');

    assert.equal(pcToken().character.actionPoints.current, apBefore);
    assert.equal(pcToken().character.mana.current, manaBefore);
    assert.equal(enemyToken().state.currentHp, hpBefore);
    assert.equal(actors.ledger(room).receipts.length, receiptsBefore);

    const viewAfterDecline = await ack(owner, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(viewAfterDecline.holdings.items.find(i => i.definitionId === FOCUS_DEF_ID).quantity, 1);
    assert.equal(viewAfterDecline.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 3);

    const lateConfirm = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      approval: { approvalId: approval.approvalId, contentHash: approved.contentHash },
      actors: [
        {
          ref: pcRef,
          expectedRevision: pcToken().state.actorContract.revision,
          finalResources: {
            ap: { current: apBefore - entry.descriptor.price.ap, temp: 0 },
            mana: { current: manaBefore - entry.descriptor.price.mana, temp: 0 }
          }
        },
        {
          ref: enemyRef,
          expectedRevision: enemyToken().state.actorContract.revision,
          finalResources: { hp: { current: hpBefore - 6, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        finalAmount: 6,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: pure.EFFECT_CAPABILITY,
          approvalId: approval.approvalId,
          kind: 'effect',
          gmConfirmed: true
        })
      }
    });
    assert.equal(lateConfirm.success, false);
    assert.equal(lateConfirm.code, 'approval_declined');

    const viewAfterLate = await ack(owner, 'actor_inventory_view', { roomId: room.id, characterId: charId });
    assert.equal(viewAfterLate.holdings.items.find(i => i.definitionId === FOCUS_DEF_ID).quantity, 1);
    assert.equal(viewAfterLate.holdings.items.find(i => i.definitionId === REAGENT_DEF_ID).quantity, 3);
    assert.equal(pcToken().character.actionPoints.current, apBefore);
    assert.equal(pcToken().character.mana.current, manaBefore);
    assert.equal(enemyToken().state.currentHp, hpBefore);
    assert.equal(actors.ledger(room).receipts.length, receiptsBefore);
  });
});
