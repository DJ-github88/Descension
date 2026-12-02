/**
 * A08 Control Proofs for Hunter (hunterFlow) & Minstrel (musicalNotes):
 * - Hunter Quick Draw (authored-hunter-flow:v1): real Flow transition (1 -> 2),
 *   resource-dependent +2 stabbing combat modifier on hit, 0-damage miss still updating Flow (2 -> 3),
 *   blocked invalid client sync (invalid_class_payment) & approval mismatch (class_payment_mismatch),
 *   combat_ended reset boundary (3 -> 1), reconnect preservation, and legacyHunterEvidence redaction.
 * - Minstrel (p9-spell:v1): blocked Resolving Strike on empty bank (insufficient_class_resource),
 *   Opening Chord -> Resolving Strike (0/35 -> 3/35 -> 1/35), and strict 7-pitch privacy across
 *   actor_snapshot, full_game_state_sync, and room_joined while preserving owner actor_recovery.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const p9Definitions = require('../services/p9AbilityDefinitions');
const relationships = require('../services/actorRelationships');
const pure = require('../shared/services/authoredAbility');
const hunterFlow = require('../shared/services/hunterFlow');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

const OPENING_SPEC = p9Definitions.specsForClass('minstrel').minstrel_opening_chord;
const RESOLVING_SPEC = p9Definitions.specsForClass('minstrel').minstrel_resolving_strike;

function makeQuickDrawDraft() {
  const d = {
    name: 'Quick Draw',
    description: 'Hunter Flow Slice-1 Quick Draw shot.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'primal' },
    effectTypes: ['damage'],
    targetingMode: 'unified',
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: {
      actionPoints: 1,
      resourceTypes: ['actionPoints'],
      resourceValues: { actionPoints: 1, mana: 0 }
    },
    damageConfig: {
      damageType: 'direct',
      elementType: 'stabbing',
      formula: '1d6',
      resolution: 'DICE'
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
    }
  };
  return { ...actors.clone(d), authoredDefinitionId: uuid(), authoredDraft: actors.clone(d) };
}

describe('A08 Class Resources Controls: Hunter Flow & Minstrel Privacy', function() {
  this.timeout(25000);
  let server, writer, gm, owner, observer, room, gmUid, ownerUid, observerUid, clients;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const ev of [
      'actor_bind', 'actor_consequence', 'actor_snapshot', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_decline', 'actor_recovery', 'actor_relationship_set',
      'combat_started', 'combat_ended', 'request_full_sync'
    ]) {
      server.setEventLimits(ev, { maxPerMinute: 20000, maxPerSecond: 20000 });
    }
    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    observerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);

    gm = server.connect({ token: 'gm' });
    clients.push(gm);
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

    for (const [role, name] of [['owner', 'Owner'], ['observer', 'Observer']]) {
      const s = server.connect({ token: role });
      clients.push(s);
      await once(s, 'connect');
      const joined = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await joined;
      if (role === 'owner') owner = s;
      else observer = s;
    }
  });

  afterEach(async () => {
    for (const c of clients) c.disconnect();
    await server.stop();
  });

  it('Hunter Quick Draw proves Flow transition, +2 modifier, miss 0 dmg, sync block, combat_ended reset, and reconnect privacy', async () => {
    server.setCharacterOwner('rowan', ownerUid);
    const map = room.gameState.maps.default;
    const pc = {
      id: 'pc-hunter',
      ownerUserId: ownerUid,
      character: {
        id: 'rowan',
        name: 'Rowan',
        class: 'Hunter',
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'hunterFlow',
          current: 1,
          min: 1,
          max: 4,
          legacyHunterEvidence: { secretNote: 'private-legacy-trail', marks: 3 }
        }
      },
      state: { conditions: [] }
    };
    const foe = {
      id: 'foe-hunter',
      creatureId: 'briar-stalker',
      stats: { maxHp: 40, maxMana: 0, maxAP: 4 },
      state: { currentHp: 40, tempHealth: 0, currentMana: 0, tempMana: 0, currentActionPoints: 4, tempActionPoints: 0, conditions: [] }
    };
    map.characterTokens['pc-hunter'] = pc;
    map.tokens['foe-hunter'] = foe;

    const pcRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-hunter', ownerUid, characterId: 'rowan' },
      snapshotHash: actors.hash(pc)
    })).ref;
    const foeRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe-hunter' },
      snapshotHash: actors.hash(foe)
    })).ref;

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      pairs: [{ a: pcRef, b: foeRef }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(room)
    });
    assert.equal(rel.success, true);

    const draft = makeQuickDrawDraft();
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record: draft,
      definitionVersion: 1,
      classId: 'hunter'
    });
    assert.equal(admitted.success, true, JSON.stringify(admitted));
    const defRef = admitted.definitionRef;
    const defHash = `${hunterFlow.FLOW_CAPABILITY}/${defRef.definitionHash}`;
    const defId = pure.actionId(defRef);

    const snap0 = await ack(observer, 'actor_snapshot', { roomId: room.id });
    const obsTok0 = snap0.maps.default.characterTokens['pc-hunter'];
    assert.equal(obsTok0.committedHunterFlow, 1);
    assert.equal(obsTok0.character.classResource.legacyHunterEvidence, undefined);

    // 1. Real Flow change via natural doubles (1 -> 2) + resource-dependent +2 stabbing combat modifier (1d6=4 + 2 = 6)
    const epoch = snap0.actionEpoch;
    const approval1 = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      spell: { definitionId: defId, definitionHash: defHash, name: 'Quick Draw', kind: 'damage', damageTypes: ['stabbing'] },
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6' },
      flowCheck: { mode: 'physical', dice: [{ sides: 6, faces: [3, 3] }] },
      price: { ap: 1, mana: 0 },
      classPayment: {
        domain: 'hunterFlow',
        before: { type: 'hunterFlow', flow: 1 },
        after: { type: 'hunterFlow', flow: 2 },
        price: { kind: 'flow-check' }
      }
    };
    const app1Res = await ack(owner, 'actor_spell_approve', approval1);
    assert.equal(app1Res.code, 'awaiting_gm', JSON.stringify(app1Res));

    const cmd1 = {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      approval: { approvalId: approval1.approvalId, contentHash: app1Res.contentHash },
      actors: [
        {
          ref: pcRef,
          expectedRevision: actors.locate(room, pcRef).contract.revision,
          finalResources: { ap: { current: 3, temp: 0 } },
          classPayment: { mode: 'spell', domain: 'hunterFlow', approvalHash: app1Res.contentHash }
        },
        {
          ref: foeRef,
          expectedRevision: actors.locate(room, foeRef).contract.revision,
          finalResources: { hp: { current: 34, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: defId,
        definitionVersionOrHash: defHash,
        chosenResult: JSON.stringify({
          capability: hunterFlow.FLOW_CAPABILITY,
          approvalId: approval1.approvalId,
          kind: 'damage',
          gmConfirmed: true,
          roll: approval1.roll,
          flowCheck: approval1.flowCheck,
          hit: true,
          bonusDamage: 2
        }),
        finalAmount: 6,
        adjustmentReason: ''
      }
    };
    const res1 = await ack(gm, 'actor_consequence', cmd1);
    assert.equal(res1.success, true, JSON.stringify(res1));
    assert.equal(actors.locate(room, foeRef).token.state.currentHp, 34);
    assert.equal(actors.locate(room, pcRef).token.state.classPayment.value.flow, 2);

    // 2. Miss still updates Flow via natural doubles (2 -> 3) with 0 damage dealt
    const approvalMiss = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      spell: { definitionId: defId, definitionHash: defHash, name: 'Quick Draw', kind: 'damage', damageTypes: ['stabbing'] },
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [5] }], constant: 0, total: 5, reading: '1d6' },
      flowCheck: { mode: 'physical', dice: [{ sides: 6, faces: [2, 2] }] },
      price: { ap: 1, mana: 0 },
      classPayment: {
        domain: 'hunterFlow',
        before: { type: 'hunterFlow', flow: 2 },
        after: { type: 'hunterFlow', flow: 3 },
        price: { kind: 'flow-check' }
      }
    };
    const appMissRes = await ack(owner, 'actor_spell_approve', approvalMiss);
    assert.equal(appMissRes.code, 'awaiting_gm', JSON.stringify(appMissRes));

    const cmdMiss = {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      approval: { approvalId: approvalMiss.approvalId, contentHash: appMissRes.contentHash },
      actors: [
        {
          ref: pcRef,
          expectedRevision: actors.locate(room, pcRef).contract.revision,
          finalResources: { ap: { current: 2, temp: 0 } },
          classPayment: { mode: 'spell', domain: 'hunterFlow', approvalHash: appMissRes.contentHash }
        },
        {
          ref: foeRef,
          expectedRevision: actors.locate(room, foeRef).contract.revision,
          finalResources: { hp: { current: 34, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: defId,
        definitionVersionOrHash: defHash,
        chosenResult: JSON.stringify({
          capability: hunterFlow.FLOW_CAPABILITY,
          approvalId: approvalMiss.approvalId,
          kind: 'damage',
          gmConfirmed: true,
          roll: approvalMiss.roll,
          flowCheck: approvalMiss.flowCheck,
          hit: false,
          bonusDamage: 0
        }),
        finalAmount: 0,
        adjustmentReason: ''
      }
    };
    const resMiss = await ack(gm, 'actor_consequence', cmdMiss);
    assert.equal(resMiss.success, true, JSON.stringify(resMiss));
    assert.equal(actors.locate(room, foeRef).token.state.currentHp, 34);
    assert.equal(actors.locate(room, pcRef).token.state.classPayment.value.flow, 3);

    // 3. Blocked actions: forged client sync + mismatched after.flow approval
    const forgedSync = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      actors: [{
        ref: pcRef,
        expectedRevision: actors.locate(room, pcRef).contract.revision,
        classPayment: {
          mode: 'sync',
          before: { domain: 'hunterFlow', value: { type: 'hunterFlow', flow: 3 } },
          after: { domain: 'hunterFlow', value: { type: 'hunterFlow', flow: 4 } }
        }
      }]
    });
    assert.equal(forgedSync.success, false);
    assert.equal(forgedSync.code, 'invalid_class_payment');

    const badFlowApproval = await ack(owner, 'actor_spell_approve', {
      ...approvalMiss,
      approvalId: uuid(),
      baseCommitSequence: actors.ledger(room).commitSequence,
      classPayment: {
        domain: 'hunterFlow',
        before: { type: 'hunterFlow', flow: 3 },
        after: { type: 'hunterFlow', flow: 4 },
        price: { kind: 'flow-check' }
      },
      flowCheck: { mode: 'physical', dice: [{ sides: 6, faces: [1, 6] }] } // |1-6|=5 > 3 threshold, so should be 2 not 4
    });
    assert.equal(badFlowApproval.success, false);
    assert.equal(badFlowApproval.code, 'class_payment_mismatch');
    assert.equal(actors.locate(room, pcRef).token.state.classPayment.value.flow, 3);

    // 4. Encounter transition: combat_started -> combat_ended resets Flow 3 -> 1
    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [pcRef, foeRef].map(ref => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(started.success, true, JSON.stringify(started));

    const tokUpdated = once(observer, 'character_token_updated');
    const ended = await ack(gm, 'combat_ended', { roomId: room.id });
    assert.equal(ended.success, true, JSON.stringify(ended));
    const tokUpdatedPayload = await tokUpdated;
    assert.equal(tokUpdatedPayload.actorSnapshot.maps.default.characterTokens['pc-hunter'].committedHunterFlow, 1);
    assert.equal(actors.locate(room, pcRef).token.state.classPayment.value.flow, 1);

    // 5. Reconnect & viewer privacy: strip legacyHunterEvidence and state.classPayment
    owner.disconnect();
    const reconnected = server.connect({ token: 'owner' });
    clients.push(reconnected);
    await once(reconnected, 'connect');
    const rejoined = once(reconnected, 'room_joined');
    reconnected.emit('join_room', { roomId: room.id, playerName: 'Owner', password: '' });
    const joinPayload = await rejoined;
    const joinedHunter = joinPayload.room.gameState.maps.default.characterTokens['pc-hunter'];
    assert.equal(joinedHunter.committedHunterFlow, 1);
    assert.equal(joinedHunter.character.classResource.legacyHunterEvidence, undefined);
    assert.equal(joinedHunter.state.classPayment, undefined);
  });

  it('Minstrel enforces strict 7-pitch privacy across snapshot, full sync, and room_joined while restoring owner bank', async () => {
    server.setCharacterOwner('wren', ownerUid);
    const map = room.gameState.maps.default;
    const pc = {
      id: 'pc-minstrel',
      ownerUserId: ownerUid,
      character: {
        id: 'wren',
        name: 'Wren',
        class: 'Minstrel',
        health: { current: 24, max: 24 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0], current: 0, max: 35 }
      },
      state: { conditions: [] }
    };
    const foe = {
      id: 'foe-minstrel',
      creatureId: 'echo-wraith',
      stats: { maxHp: 60, maxMana: 0, maxAP: 4 },
      state: { currentHp: 60, tempHealth: 0, currentMana: 0, tempMana: 0, currentActionPoints: 2, tempActionPoints: 0, conditions: [] }
    };
    map.characterTokens['pc-minstrel'] = pc;
    map.tokens['foe-minstrel'] = foe;

    const pcRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-minstrel', ownerUid, characterId: 'wren' },
      snapshotHash: actors.hash(pc)
    })).ref;
    const foeRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe-minstrel' },
      snapshotHash: actors.hash(foe)
    })).ref;
    const epoch = (await ack(owner, 'actor_snapshot', { roomId: room.id })).actionEpoch;

    // Seed empty musicalNotes classPayment via sync
    const syncEmpty = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      actors: [{
        ref: pcRef,
        expectedRevision: actors.locate(room, pcRef).contract.revision,
        classPayment: { mode: 'sync', before: null, after: { domain: 'musicalNotes', value: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0] } } }
      }]
    });
    assert.equal(syncEmpty.success, true);

    // Blocked Resolving Strike before Opening Chord
    const blockedResolving = await ack(owner, 'actor_spell_approve', {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      spell: {
        definitionId: RESOLVING_SPEC.definitionId,
        definitionHash: RESOLVING_SPEC.definitionHash,
        name: RESOLVING_SPEC.name,
        kind: RESOLVING_SPEC.kind,
        damageTypes: RESOLVING_SPEC.damageTypes
      },
      roll: { mode: 'physical', dice: [{ sides: 8, faces: [5] }], constant: 10, total: 15, reading: '1d8+10' },
      price: { ap: RESOLVING_SPEC.price.ap, mana: RESOLVING_SPEC.price.mana },
      classPayment: {
        domain: 'musicalNotes',
        before: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0] },
        after: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0] },
        price: RESOLVING_SPEC.classPrice
      }
    });
    assert.equal(blockedResolving.success, false);
    assert.equal(blockedResolving.code, 'insufficient_class_resource');

    // Cast Opening Chord: 0/35 -> 3/35 ([2,0,0,0,1,0,0])
    const openApproval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      spell: {
        definitionId: OPENING_SPEC.definitionId,
        definitionHash: OPENING_SPEC.definitionHash,
        name: OPENING_SPEC.name,
        kind: OPENING_SPEC.kind,
        damageTypes: OPENING_SPEC.damageTypes
      },
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6' },
      price: { ap: OPENING_SPEC.price.ap, mana: OPENING_SPEC.price.mana },
      classPayment: {
        domain: 'musicalNotes',
        before: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0] },
        after: { type: 'musicalNotes', notes: [2, 0, 0, 0, 1, 0, 0] },
        price: OPENING_SPEC.classPrice
      }
    };
    const openAppRes = await ack(owner, 'actor_spell_approve', openApproval);
    assert.equal(openAppRes.code, 'awaiting_gm');
    const openExec = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      approval: { approvalId: openApproval.approvalId, contentHash: openAppRes.contentHash },
      actors: [
        {
          ref: pcRef,
          expectedRevision: actors.locate(room, pcRef).contract.revision,
          finalResources: { ap: { current: 3, temp: 0 }, mana: { current: 16, temp: 0 } },
          classPayment: { mode: 'spell', domain: 'musicalNotes', approvalHash: openAppRes.contentHash }
        },
        {
          ref: foeRef,
          expectedRevision: actors.locate(room, foeRef).contract.revision,
          finalResources: { hp: { current: 56, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: OPENING_SPEC.definitionId,
        definitionVersionOrHash: OPENING_SPEC.definitionHash,
        chosenResult: JSON.stringify({
          capability: 'p9-spell:v1',
          approvalId: openApproval.approvalId,
          roll: openApproval.roll,
          kind: OPENING_SPEC.kind,
          damageTypes: OPENING_SPEC.damageTypes,
          gmConfirmed: true
        }),
        finalAmount: 4,
        adjustmentReason: ''
      }
    });
    assert.equal(openExec.success, true, JSON.stringify(openExec));

    // Cast Resolving Strike: 3/35 -> 1/35 ([1,0,0,0,0,0,0])
    const resolveApproval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      spell: {
        definitionId: RESOLVING_SPEC.definitionId,
        definitionHash: RESOLVING_SPEC.definitionHash,
        name: RESOLVING_SPEC.name,
        kind: RESOLVING_SPEC.kind,
        damageTypes: RESOLVING_SPEC.damageTypes
      },
      roll: { mode: 'physical', dice: [{ sides: 8, faces: [5] }], constant: 13, total: 18, reading: '1d8 + spirit → 1d8 + 13 (SPI score)' },
      price: { ap: RESOLVING_SPEC.price.ap, mana: RESOLVING_SPEC.price.mana },
      classPayment: {
        domain: 'musicalNotes',
        before: { type: 'musicalNotes', notes: [2, 0, 0, 0, 1, 0, 0] },
        after: { type: 'musicalNotes', notes: [1, 0, 0, 0, 0, 0, 0] },
        price: RESOLVING_SPEC.classPrice
      }
    };
    const resAppRes = await ack(owner, 'actor_spell_approve', resolveApproval);
    assert.equal(resAppRes.code, 'awaiting_gm');
    const resExec = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: foeRef,
      approval: { approvalId: resolveApproval.approvalId, contentHash: resAppRes.contentHash },
      actors: [
        {
          ref: pcRef,
          expectedRevision: actors.locate(room, pcRef).contract.revision,
          finalResources: { ap: { current: 2, temp: 0 }, mana: { current: 12, temp: 0 } },
          classPayment: { mode: 'spell', domain: 'musicalNotes', approvalHash: resAppRes.contentHash }
        },
        {
          ref: foeRef,
          expectedRevision: actors.locate(room, foeRef).contract.revision,
          finalResources: { hp: { current: 38, temp: 0 } }
        }
      ],
      adjudication: {
        definitionId: RESOLVING_SPEC.definitionId,
        definitionVersionOrHash: RESOLVING_SPEC.definitionHash,
        chosenResult: JSON.stringify({
          capability: 'p9-spell:v1',
          approvalId: resolveApproval.approvalId,
          roll: resolveApproval.roll,
          kind: RESOLVING_SPEC.kind,
          damageTypes: RESOLVING_SPEC.damageTypes,
          gmConfirmed: true
        }),
        finalAmount: 18,
        adjustmentReason: ''
      }
    });
    assert.equal(resExec.success, true, JSON.stringify(resExec));

    // Verify strict 7-pitch privacy on all three public channels
    const assertPublicMinstrelToken = (tok, label) => {
      assert.ok(tok?.character?.classResource, `${label}: missing projected classResource`);
      assert.deepEqual(tok.character.classResource, { type: 'musicalNotes', current: 1, max: 35 }, label);
      assert.equal(tok.character.classResource.notes, undefined, `${label}: leaked private notes array`);
      assert.equal(tok.state.classPayment, undefined, `${label}: leaked raw state.classPayment`);
    };

    const obsSnap = await ack(observer, 'actor_snapshot', { roomId: room.id });
    assertPublicMinstrelToken(obsSnap.maps.default.characterTokens['pc-minstrel'], 'observer actor_snapshot');

    const fullSyncPromise = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { mapId: 'default' });
    const fullSync = await fullSyncPromise;
    assertPublicMinstrelToken(fullSync.characterTokens['pc-minstrel'], 'observer full_game_state_sync');

    owner.disconnect();
    const reconnected = server.connect({ token: 'owner' });
    clients.push(reconnected);
    await once(reconnected, 'connect');
    const rejoined = once(reconnected, 'room_joined');
    reconnected.emit('join_room', { roomId: room.id, playerName: 'Wren', password: '' });
    const joinPayload = await rejoined;
    assertPublicMinstrelToken(joinPayload.room.gameState.maps.default.characterTokens['pc-minstrel'], 'rejoin room_joined');

    const recovered = await ack(reconnected, 'actor_recovery', { roomId: room.id, ref: pcRef });
    assert.equal(recovered.success, true);
    assert.deepEqual(recovered.recovery.rawToken.state.classPayment.value.notes, [1, 0, 0, 0, 0, 0, 0]);
  });
});
