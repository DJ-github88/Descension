const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const definitions = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const pure = require('../shared/services/authoredAbility');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function wizardTwoTargetRecord({
  name = 'Strike and Mend',
  description = 'Scorches one enemy at range while mending one ally by touch.',
  school = 'ember',
  dmgFormula = '1d8',
  dmgElement = 'ember',
  dmgRangeType = 'ranged',
  dmgRangeFeet = 45,
  dmgRestrictions = ['enemy'],
  healFormula = '1d6',
  healRangeType = 'touch',
  healRangeFeet = 5,
  healRestrictions = ['ally'],
  ap = 1,
  mana = 0,
  definitionId = uuid(),
  extra
} = {}) {
  const d = {
    name,
    description,
    spellType: 'ACTION',
    typeConfig: { school, icon: 'Fire/Flame Burst', tags: [], castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'healing'],
    effectsMap: { damage: true, healing: true },
    damageConfig: { damageType: 'direct', elementType: dmgElement, formula: dmgFormula, resolution: 'DICE' },
    healingConfig: { healingType: 'direct', formula: healFormula, resolution: 'DICE' },
    targetingMode: 'effect',
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['any'],
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      movementBehavior: 'static',
      aoeShape: '',
      aoeParameters: {}
    },
    effectTargeting: {
      damage: {
        targetingType: 'single',
        rangeType: dmgRangeType,
        rangeDistance: dmgRangeFeet,
        maxTargets: 1,
        targetRestrictions: dmgRestrictions,
        selectionMethod: 'manual',
        targetSelectionMethod: 'manual',
        movementBehavior: 'static',
        aoeShape: '',
        aoeParameters: {}
      },
      healing: {
        targetingType: 'single',
        rangeType: healRangeType,
        rangeDistance: healRangeFeet,
        maxTargets: 1,
        targetRestrictions: healRestrictions,
        selectionMethod: 'manual',
        targetSelectionMethod: 'manual',
        movementBehavior: 'static',
        aoeShape: '',
        aoeParameters: {}
      }
    },
    resourceCost: {
      actionPoints: ap,
      mana,
      resourceTypes: ['actionPoints', 'mana'],
      resourceValues: { actionPoints: ap, mana }
    }
  };
  if (extra) extra(d);
  return {
    ...actors.clone(d),
    authoredDraft: d,
    serializedData: JSON.stringify(d),
    authoredDefinitionId: definitionId
  };
}

function rollFor(formula, faces, mode = 'physical') {
  const r = pure.readFormula(formula);
  return {
    mode,
    dice: [{ sides: r.dice[0].sides, faces }],
    constant: r.constant,
    reading: r.reading,
    total: faces.reduce((a, b) => a + b, r.constant)
  };
}

function hpValues(tok, kind) {
  if (kind === 'character') return { current: tok.character.health.current, temp: tok.character.tempHealth || 0, max: tok.character.health.max };
  return { current: tok.state.currentHp, temp: tok.state.tempHealth || 0, max: tok.state.maxHp ?? tok.stats.maxHp };
}

describe('P14 two-target immediate damage + healing (Strike and Mend + general recipe) — production stack', function () {
  this.timeout(25000);
  let server, room, gm, owner, observer, writer, pc, refs, ownerUid, pc2;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_authored_revoke', 'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline',
      'actor_spell_list', 'actor_relationship_set', 'token_moved', 'combat_started', 'combat_ended'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    const allyOwnerUid = server.nextUserId();

    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', allyOwnerUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });
    for (const [role, name] of [['owner', 'Lyra'], ['observer', 'Bram']]) {
      const s = server.connect({ token: role });
      await once(s, 'connect');
      const j = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await j;
      if (role === 'owner') owner = s;
      else observer = s;
    }
    server.setCharacterOwner('c', ownerUid);
    server.setCharacterOwner('c2', allyOwnerUid);
    server.players.get(owner.id).character = { id: 'c', class: 'Arcanoneer' };
    server.players.get(observer.id).character = { id: 'c2', class: 'Martyr' };

    const map = live().gameState.maps.default;
    map.gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };

    // Populate all tokens onto maps.default BEFORE calling actor_bind (since actor_bind replaces room.gameState).
    map.characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      position: { x: 100, y: 100 },
      character: {
        id: 'c',
        name: 'Lyra',
        class: 'Arcanoneer',
        health: { current: 30, max: 30 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 5, max: 6 },
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };

    map.characterTokens.pc2 = {
      id: 'pc2',
      ownerUserId: allyOwnerUid,
      position: { x: 150, y: 100 },
      character: {
        id: 'c2',
        name: 'Bram',
        class: 'Martyr',
        health: { current: 18, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };

    // Creatures on grid: 50 px per 5 ft
    // pc is at (100, 100):
    //   enemy40ft at (500, 100) -> 40 ft (within 45 ft)
    //   enemy55ft at (650, 100) -> 55 ft (within 60 ft, out of 45 ft)
    //   ally5ft   at (150, 100) -> 5 ft (within 5 ft touch)
    //   ally15ft  at (250, 100) -> 15 ft (out of 5 ft touch, within 20 ft)
    //   neutral5ft at (100, 150) -> 5 ft
    const specs = [
      ['enemy40ft', 'Ember Raider', { x: 500, y: 100 }, 24, 30, 4, 'enemy'],
      ['enemy55ft', 'Rime Lurker', { x: 650, y: 100 }, 30, 30, 0, 'enemy'],
      ['ally5ft', 'Wounded Ally', { x: 150, y: 100 }, 16, 20, 0, 'ally'],
      ['ally15ft', 'Frontline Cleric', { x: 250, y: 100 }, 10, 22, 0, 'ally'],
      ['neutral5ft', 'Bystander', { x: 100, y: 150 }, 12, 12, 0, 'neutral']
    ];
    for (const [id, name, position, currentHp, maxHp, tempHealth] of specs) {
      map.tokens[id] = {
        id,
        name,
        creatureId: 'disposable',
        position,
        stats: { maxHp, maxMana: 20, maxAP: 10, speed: 30 },
        state: { currentHp, maxHp, tempHealth, currentMana: 20, currentActionPoints: 10, tempMana: 0, tempActionPoints: 0, conditions: [] }
      };
    }

    const bindPc = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c' },
      snapshotHash: actors.hash(live().gameState.maps.default.characterTokens.pc)
    });
    assert.equal(bindPc.success, true, `bindPc failed: ${JSON.stringify(bindPc)}`);
    pc = bindPc.ref;
    assert.ok(pc);

    const bindPc2 = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc2', ownerUid: allyOwnerUid, characterId: 'c2' },
      snapshotHash: actors.hash(live().gameState.maps.default.characterTokens.pc2)
    });
    assert.equal(bindPc2.success, true, `bindPc2 failed: ${JSON.stringify(bindPc2)}`);
    pc2 = bindPc2.ref;
    assert.ok(pc2);

    refs = {};
    for (const [id] of specs) {
      const bound = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
        snapshotHash: actors.hash(live().gameState.maps.default.tokens[id])
      });
      assert.equal(bound.success, true, `bind ${id}: ${JSON.stringify(bound)}`);
      refs[id] = bound.ref;
    }

    for (const [id, , , , , , rel] of specs) {
      if (rel === 'neutral') continue;
      const r = await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: pc, b: refs[id] }],
        value: rel,
        expectedRelationshipRevision: relationships.revision(live())
      });
      assert.equal(r.success, true);
    }
    const pcRel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: pc2 }],
      value: 'ally',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(pcRel.success, true);
    room = live();
  });

  afterEach(async () => {
    gm?.disconnect();
    owner?.disconnect();
    observer?.disconnect();
    await server?.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const entryFor = ref => installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(ref));

  async function admitPc(record, definitionVersion = 1) {
    const r = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: definitions.decodeRegistry(JSON.stringify(live().gameState.authoredSpellRegistry || definitions.emptyRegistry(room.id))).registry.revision,
      record,
      classId: 'arcanoneer',
      definitionVersion
    });
    assert.equal(r.success, true, `admit failed: ${JSON.stringify(r)}`);
    return r.definitionRef;
  }

  function makeApproval(entry, dmgRef, healRef, dmgRoll, healRoll) {
    const d = entry.canonicalDefinition;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      targets: [dmgRef, healRef],
      twoTargetTerms: actors.clone(d.effects),
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${entry.descriptor.capabilityId}/${entry.definitionRef.definitionHash}`,
        name: d.name,
        kind: 'two-target',
        damageTypes: d.effects.damage.damageTypes
      },
      roll: null,
      rolls: { damage: dmgRoll, healing: healRoll },
      price: entry.descriptor.price,
      classPayment: null
    };
  }

  function buildTwoTargetCommand(entry, approval, contentHash, dmgFinal, healFinal, dmgReason = '', healReason = '', commandId = uuid()) {
    const srcTok = token(pc);
    const dmgTok = token(approval.targets[0]);
    const healTok = token(approval.targets[1]);
    const srcAp = srcTok.character.actionPoints.current;
    const srcMana = srcTok.character.mana.current;
    const dmgVals = hpValues(dmgTok, approval.targets[0].kind);
    const fromTemp = Math.min(dmgVals.temp, dmgFinal);
    const dmgFinalHp = { current: Math.max(0, dmgVals.current - (dmgFinal - fromTemp)), temp: dmgVals.temp - fromTemp };
    const healVals = hpValues(healTok, approval.targets[1].kind);
    const healFinalHp = { current: Math.min(healVals.max, healVals.current + healFinal), temp: healVals.temp };
    const actualHealing = healFinalHp.current - healVals.current;

    return {
      version: 1,
      roomId: room.id,
      commandId,
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: approval.source,
      targets: approval.targets,
      actors: [
        {
          ref: pc,
          expectedRevision: srcTok.state.actorContract.revision,
          finalResources: {
            ...(approval.price.ap > 0 ? { ap: { current: srcAp - approval.price.ap, temp: 0 } } : { ap: { current: srcAp, temp: 0 } }),
            ...(approval.price.mana > 0 ? { mana: { current: srcMana - approval.price.mana, temp: 0 } } : {})
          }
        },
        {
          ref: approval.targets[0],
          expectedRevision: dmgTok.state.actorContract.revision,
          finalResources: { hp: dmgFinalHp }
        },
        {
          ref: approval.targets[1],
          expectedRevision: healTok.state.actorContract.revision,
          finalResources: { hp: healFinalHp }
        }
      ],
      approval: { approvalId: approval.approvalId, contentHash },
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: pure.TWO_TARGET_CAPABILITY,
          approvalId: approval.approvalId,
          kind: 'two-target',
          spellName: approval.spell.name,
          sourceName: srcTok.character.name,
          rolls: approval.rolls,
          twoTargetTerms: approval.twoTargetTerms,
          damage: {
            ref: approval.targets[0],
            proposedAmount: approval.rolls.damage.total,
            finalAmount: dmgFinal,
            adjustmentReason: dmgReason,
            damageTypes: approval.twoTargetTerms.damage.damageTypes,
            rangeFeet: approval.twoTargetTerms.damage.targeting.rangeFeet,
            rangeType: approval.twoTargetTerms.damage.targeting.rangeType
          },
          healing: {
            ref: approval.targets[1],
            proposedAmount: approval.rolls.healing.total,
            finalAmount: healFinal,
            actualHealing,
            adjustmentReason: healReason,
            rangeFeet: approval.twoTargetTerms.healing.targeting.rangeFeet,
            rangeType: approval.twoTargetTerms.healing.targeting.rangeType
          },
          gmConfirmed: true
        }),
        finalAmount: dmgFinal + healFinal,
        adjustmentReason: [dmgReason && `Damage: ${dmgReason}`, healReason && `Healing: ${healReason}`].filter(Boolean).join('; ')
      }
    };
  }

  it('1. Strike and Mend executes atomically with temp-HP damage absorption, capped healing, single AP cost, and survives reconnect/replay', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord());
    const entry = entryFor(defRef);
    assert.equal(entry.descriptor.capabilityId, pure.TWO_TARGET_CAPABILITY);

    const dmgRoll = rollFor('1d8', [7]);
    const healRoll = rollFor('1d6', [6]);
    const approval = makeApproval(entry, refs.enemy40ft, refs.ally5ft, dmgRoll, healRoll);

    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.success, false);
    assert.equal(appRes.code, 'awaiting_gm');

    // Before confirmation: 0 damage, 0 healing, 0 AP/mana paid
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.enemy40ft).state.tempHealth, 4);
    assert.equal(token(refs.ally5ft).state.currentHp, 16);
    assert.equal(token(pc).character.actionPoints.current, 5);

    // Enemy takes 7 (4 temp + 3 base -> 21 HP); Ally at 16/20 heals 6 -> capped at 20 (actualHealing = 4)
    const cmd = buildTwoTargetCommand(entry, approval, appRes.contentHash, 7, 6);
    const seqBefore = actors.ledger(live()).commitSequence;
    const commitRes = await ack(gm, 'actor_consequence', cmd);
    assert.equal(commitRes.success, true, `commit failed: ${JSON.stringify(commitRes)}`);
    assert.equal(commitRes.receipt.commitSequence, seqBefore + 1);
    assert.equal(commitRes.receipt.targets.length, 2);

    assert.equal(token(refs.enemy40ft).state.tempHealth, 0);
    assert.equal(token(refs.enemy40ft).state.currentHp, 21);
    assert.equal(token(refs.ally5ft).state.currentHp, 20);
    assert.equal(token(pc).character.actionPoints.current, 4);
    assert.equal(token(pc).character.mana.current, 20);

    // Reconnect & replay non-repetition checks
    gm.disconnect();
    owner.disconnect();
    const gm2 = server.connect({ token: 'gm' });
    const owner2 = server.connect({ token: 'owner' });
    await Promise.all([once(gm2, 'connect'), once(owner2, 'connect')]);
    for (const [sock, name] of [[gm2, 'GM'], [owner2, 'Lyra']]) {
      const joined = once(sock, 'room_joined');
      sock.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await joined;
    }

    // Replay same commandId -> knownReceipt returns same receipt with zero pool mutation
    const replaySameCmd = await ack(gm2, 'actor_consequence', cmd);
    assert.equal(replaySameCmd.success, true, JSON.stringify(replaySameCmd));
    assert.equal(replaySameCmd.receipt.commandId, commitRes.receipt.commandId);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore + 1);
    assert.equal(token(refs.enemy40ft).state.currentHp, 21);
    assert.equal(token(refs.ally5ft).state.currentHp, 20);
    assert.equal(token(pc).character.actionPoints.current, 4);

    // Fresh commandId with consumed approval -> refused with approval_consumed
    const freshCmd = buildTwoTargetCommand(entry, approval, appRes.contentHash, 7, 6);
    const freshRes = await ack(gm2, 'actor_consequence', freshCmd);
    assert.equal(freshRes.success, false);
    assert.equal(freshRes.code, 'approval_consumed');

    // Owner checks same approval after reconnect -> historical receipt, no double apply/charge
    const ownerRecheck = await ack(owner2, 'actor_spell_approve', approval);
    assert.equal(ownerRecheck.success, true);
    assert.equal(ownerRecheck.receipt.commandId, commitRes.receipt.commandId);
    assert.equal(token(pc).character.actionPoints.current, 4);

    gm2.disconnect();
    owner2.disconnect();
  });

  it('2. Differently named Wizard recipe (Frostfang and Renewal) with different formulas, ranges, cost, and GM adjustments commits once', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord({
      name: 'Frostfang and Renewal',
      description: 'Second independent Wizard recipe proving general capability without spell-name hardcoding.',
      school: 'rime',
      dmgFormula: '2d6+2',
      dmgElement: 'rime',
      dmgRangeType: 'ranged',
      dmgRangeFeet: 60,
      healFormula: '1d8+1',
      healRangeType: 'ranged',
      healRangeFeet: 20,
      ap: 2,
      mana: 6
    }));
    const entry = entryFor(defRef);
    const dmgRoll = rollFor('2d6+2', [4, 5], 'digital'); // total 11
    const healRoll = rollFor('1d8+1', [4], 'digital');  // total 5
    const approval = makeApproval(entry, refs.enemy55ft, refs.ally15ft, dmgRoll, healRoll);

    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.success, false);
    assert.equal(appRes.code, 'awaiting_gm');

    // Missing adjustment reason on adjusted final damage -> refused with 0 mutation
    const missingReason = buildTwoTargetCommand(entry, approval, appRes.contentHash, 8, 5, '', '');
    const missingReasonRes = await ack(gm, 'actor_consequence', missingReason);
    assert.equal(missingReasonRes.success, false);
    assert.equal(missingReasonRes.code, 'adjustment_reason_required');
    assert.equal(token(refs.enemy55ft).state.currentHp, 30);
    assert.equal(token(refs.ally15ft).state.currentHp, 10);
    assert.equal(token(pc).character.actionPoints.current, 5);
    assert.equal(token(pc).character.mana.current, 20);

    // Adjusted with reasons: dmg 11 -> 8 ('Partial cover'), heal 5 -> 7 ('Beacon bonus')
    const validCmd = buildTwoTargetCommand(entry, approval, appRes.contentHash, 8, 7, 'Partial cover', 'Beacon bonus');
    const commitRes = await ack(gm, 'actor_consequence', validCmd);
    assert.equal(commitRes.success, true, JSON.stringify(commitRes));

    assert.equal(token(refs.enemy55ft).state.currentHp, 22);
    assert.equal(token(refs.ally15ft).state.currentHp, 17);
    assert.equal(token(pc).character.actionPoints.current, 3);
    assert.equal(token(pc).character.mana.current, 14);
  });

  it('3. Target moving out of range between proposal and confirmation refuses whole with owner_reapproval_required and ZERO partial damage, healing, or payment', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord());
    const entry = entryFor(defRef);
    const dmgRoll = rollFor('1d8', [6]);
    const healRoll = rollFor('1d6', [4]);

    // Case A: Ally moves out of 5 ft Touch range after proposal
    const approvalA = makeApproval(entry, refs.enemy40ft, refs.ally5ft, dmgRoll, healRoll);
    const appA = await ack(owner, 'actor_spell_approve', approvalA);
    assert.equal(appA.code, 'awaiting_gm');

    const closedOwnerA = once(owner, 'actor_spell_closed');
    const closedGmA = once(gm, 'actor_spell_closed');
    token(refs.ally5ft).position = { x: 250, y: 100 }; // moved from 5 ft to 15 ft (> 5 ft Touch range)

    const seqBefore = actors.ledger(live()).commitSequence;
    const cmdA = buildTwoTargetCommand(entry, approvalA, appA.contentHash, 6, 4);
    const resA = await ack(gm, 'actor_consequence', cmdA);
    assert.equal(resA.success, false);
    assert.equal(resA.code, 'owner_reapproval_required');
    const [evOwnerA, evGmA] = await Promise.all([closedOwnerA, closedGmA]);
    assert.equal(evOwnerA.code, 'owner_reapproval_required');
    assert.equal(evGmA.code, 'owner_reapproval_required');

    // Prove ZERO partial damage, ZERO partial healing, ZERO payment, ZERO receipts added
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.enemy40ft).state.tempHealth, 4);
    assert.equal(token(refs.ally5ft).state.currentHp, 16);
    assert.equal(token(pc).character.actionPoints.current, 5);
    assert.equal(token(pc).character.mana.current, 20);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);
    assert.equal(payments.get(live(), approvalA.approvalId), null);

    // Move ally back within 5 ft Touch range, then test Case B: Enemy moves out of 45 ft Ranged range
    token(refs.ally5ft).position = { x: 150, y: 100 };
    const approvalB = makeApproval(entry, refs.enemy40ft, refs.ally5ft, dmgRoll, healRoll);
    const appB = await ack(owner, 'actor_spell_approve', approvalB);
    assert.equal(appB.code, 'awaiting_gm');

    token(refs.enemy40ft).position = { x: 600, y: 100 }; // 50 ft > 45 ft Ranged range
    const cmdB = buildTwoTargetCommand(entry, approvalB, appB.contentHash, 6, 4);
    const resB = await ack(gm, 'actor_consequence', cmdB);
    assert.equal(resB.success, false);
    assert.equal(resB.code, 'owner_reapproval_required');

    // Prove ZERO partial healing on Ally even though Ally remained within 5 ft!
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.enemy40ft).state.tempHealth, 4);
    assert.equal(token(refs.ally5ft).state.currentHp, 16);
    assert.equal(token(pc).character.actionPoints.current, 5);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);

    // Move enemy back into 45 ft range, re-approve, and confirm once
    token(refs.enemy40ft).position = { x: 500, y: 100 };
    const approvalC = makeApproval(entry, refs.enemy40ft, refs.ally5ft, dmgRoll, healRoll);
    const appC = await ack(owner, 'actor_spell_approve', approvalC);
    assert.equal(appC.code, 'awaiting_gm');
    const cmdC = buildTwoTargetCommand(entry, approvalC, appC.contentHash, 6, 4);
    const resC = await ack(gm, 'actor_consequence', cmdC);
    assert.equal(resC.success, true, JSON.stringify(resC));
    assert.equal(token(refs.enemy40ft).state.tempHealth, 0);
    assert.equal(token(refs.enemy40ft).state.currentHp, 22);
    assert.equal(token(refs.ally5ft).state.currentHp, 20);
    assert.equal(token(pc).character.actionPoints.current, 4);
  });

  it('4. Refuses initial out-of-range, wrong relationship, PC target consent boundary, duplicate target, and relationship flip before confirmation', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord());
    const entry = entryFor(defRef);
    const dmgRoll = rollFor('1d8', [5]);
    const healRoll = rollFor('1d6', [3]);

    // Enemy out of 45 ft range at proposal
    const farEnemy = await ack(owner, 'actor_spell_approve', makeApproval(entry, refs.enemy55ft, refs.ally5ft, dmgRoll, healRoll));
    assert.equal(farEnemy.success, false);
    assert.equal(farEnemy.code, 'target_out_of_range');

    // Ally out of 5 ft touch range at proposal
    const farAlly = await ack(owner, 'actor_spell_approve', makeApproval(entry, refs.enemy40ft, refs.ally15ft, dmgRoll, healRoll));
    assert.equal(farAlly.success, false);
    assert.equal(farAlly.code, 'target_out_of_range');

    // Neutral or swapped relationship refused
    const wrongDmgRel = await ack(owner, 'actor_spell_approve', makeApproval(entry, refs.neutral5ft, refs.ally5ft, dmgRoll, healRoll));
    assert.equal(wrongDmgRel.success, false);
    assert.equal(wrongDmgRel.code, 'target_relationship_mismatch');

    const wrongHealRel = await ack(owner, 'actor_spell_approve', makeApproval(entry, refs.enemy40ft, refs.neutral5ft, dmgRoll, healRoll));
    assert.equal(wrongHealRel.success, false);
    assert.equal(wrongHealRel.code, 'target_relationship_mismatch');

    // Allied PC healing is allowed only through the exact target-consent route; it enters awaiting_gm, not execution.
    const pcTarget = await ack(owner, 'actor_spell_approve', makeApproval(entry, refs.enemy40ft, pc2, dmgRoll, healRoll));
    assert.equal(pcTarget.success, false);
    assert.equal(pcTarget.code, 'awaiting_gm');
    const pcEntry = payments.get(live(), pcTarget.approvalId);
    assert.ok(pcEntry?.targetPolicy);
    assert.equal(payments.targetProposal(pcEntry).twoTarget, true);
    assert.equal((await ack(gm, 'actor_spell_decline', { roomId: room.id, approvalId: pcTarget.approvalId })).success, true);

    // Duplicate target refused
    const dup = await ack(owner, 'actor_spell_approve', makeApproval(entry, refs.enemy40ft, refs.enemy40ft, dmgRoll, healRoll));
    assert.equal(dup.success, false);
    assert.equal(dup.code, 'duplicate_target_actor');

    // Relationship flipped after approval -> owner_reapproval_required on commit, 0 mutation
    const approvalRel = makeApproval(entry, refs.enemy40ft, refs.ally5ft, dmgRoll, healRoll);
    const appRel = await ack(owner, 'actor_spell_approve', approvalRel);
    assert.equal(appRel.code, 'awaiting_gm');
    const relFlip = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: refs.ally5ft }],
      value: 'neutral',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(relFlip.success, true);

    const cmdRel = buildTwoTargetCommand(entry, approvalRel, appRel.contentHash, 5, 3);
    const resRel = await ack(gm, 'actor_consequence', cmdRel);
    assert.equal(resRel.success, false);
    assert.equal(resRel.code, 'owner_reapproval_required');
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.ally5ft).state.currentHp, 16);
    assert.equal(token(pc).character.actionPoints.current, 5);
  });

  it('5. Ashen Tether and Balm allied-PC healing waits for exact owner acceptance, then settles damage + healing + one payment', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord({
      name: 'Ashen Tether and Balm — Allied PC',
      description: 'Sears one enemy creature while mending one allied player character after that owner accepts the exact healing.'
    }));
    const entry = entryFor(defRef);
    const dmgRoll = rollFor('1d8', [6]);
    const healRoll = rollFor('1d6', [5]);
    const approval = makeApproval(entry, refs.enemy40ft, pc2, dmgRoll, healRoll);

    const seqBefore = actors.ledger(live()).commitSequence;
    const pendingProposal = once(observer, 'actor_spell_target_pending');
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.success, false);
    assert.equal(appRes.code, 'awaiting_gm');
    const proposalEvent = await pendingProposal;
    assert.equal(proposalEvent.proposal.twoTarget, true);
    assert.equal(proposalEvent.proposal.healing.formula, '1d6');
    assert.equal(proposalEvent.proposal.healing.proposedAmount, 5);
    assert.equal(proposalEvent.proposal.accepted, false);

    // No earlier effect settles or payment is recorded before the ally accepts.
    const earlyCmd = buildTwoTargetCommand(entry, approval, appRes.contentHash, 6, 5);
    const early = await ack(gm, 'actor_consequence', earlyCmd);
    assert.equal(early.success, false);
    assert.equal(early.code, 'target_acceptance_required');
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.enemy40ft).state.tempHealth, 4);
    assert.equal(token(pc2).character.health.current, 18);
    assert.equal(token(pc).character.actionPoints.current, 5);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);

    const accepted = await ack(observer, 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: approval.approvalId,
      proposalId: proposalEvent.proposal.proposalId,
      termsHash: proposalEvent.proposal.termsHash,
      target: pc2,
      accept: true
    });
    assert.equal(accepted.success, true, JSON.stringify(accepted));
    assert.equal(accepted.proposal.accepted, true);

    const cmd = buildTwoTargetCommand(entry, approval, appRes.contentHash, 6, 5);
    const commitRes = await ack(gm, 'actor_consequence', cmd);
    assert.equal(commitRes.success, true, JSON.stringify(commitRes));
    const storedReceipt = payments.consumedReceipt(live(), approval.approvalId);
    assert.equal(storedReceipt.targetAcceptance.acceptedUid, pc2.ownerUid);
    assert.equal(storedReceipt.targetAcceptance.proposalId, proposalEvent.proposal.proposalId);

    assert.equal(token(refs.enemy40ft).state.tempHealth, 0);
    assert.equal(token(refs.enemy40ft).state.currentHp, 22);
    assert.equal(token(pc2).character.health.current, 23);
    assert.equal(token(pc).character.actionPoints.current, 4);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore + 1);
  });

  it('6. Declining the allied-PC consent closes the entire cast with zero spend and zero effects', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord({ name: 'Ashen Tether and Balm — Allied PC Decline' }));
    const entry = entryFor(defRef);
    const dmgRoll = rollFor('1d8', [6]);
    const healRoll = rollFor('1d6', [5]);
    const approval = makeApproval(entry, refs.enemy40ft, pc2, dmgRoll, healRoll);
    const seqBefore = actors.ledger(live()).commitSequence;

    const pendingProposal = once(observer, 'actor_spell_target_pending');
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');
    const proposalEvent = await pendingProposal;

    const declined = await ack(observer, 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: approval.approvalId,
      proposalId: proposalEvent.proposal.proposalId,
      termsHash: proposalEvent.proposal.termsHash,
      target: pc2,
      accept: false
    });
    assert.equal(declined.success, true, JSON.stringify(declined));
    assert.equal(declined.code, 'declined');
    assert.equal(payments.get(live(), approval.approvalId), null);
    assert.equal(payments.closedCode(live(), approval.approvalId), 'declined');

    const cmd = buildTwoTargetCommand(entry, approval, appRes.contentHash, 6, 5);
    const afterDecline = await ack(gm, 'actor_consequence', cmd);
    assert.equal(afterDecline.success, false);
    assert.equal(afterDecline.code, 'approval_declined');
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.enemy40ft).state.tempHealth, 4);
    assert.equal(token(pc2).character.health.current, 18);
    assert.equal(token(pc).character.actionPoints.current, 5);
    assert.equal(token(pc).character.mana.current, 20);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);
  });

  it('7. A target changed after allied-PC consent cannot inherit the old acceptance at confirmation', async () => {
    const defRef = await admitPc(wizardTwoTargetRecord({ name: 'Ashen Tether and Balm — Allied PC Changed Target' }));
    const entry = entryFor(defRef);
    const dmgRoll = rollFor('1d8', [6]);
    const healRoll = rollFor('1d6', [5]);
    const approval = makeApproval(entry, refs.enemy40ft, pc2, dmgRoll, healRoll);
    const seqBefore = actors.ledger(live()).commitSequence;

    const pendingProposal = once(observer, 'actor_spell_target_pending');
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');
    const proposalEvent = await pendingProposal;
    assert.equal((await ack(observer, 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: approval.approvalId,
      proposalId: proposalEvent.proposal.proposalId,
      termsHash: proposalEvent.proposal.termsHash,
      target: pc2,
      accept: true
    })).success, true);

    const acceptedEntry = payments.get(live(), approval.approvalId);
    acceptedEntry.approval.targets[1] = refs.ally5ft;
    acceptedEntry.relationshipState = null; // Isolate the consent binding from relationship revalidation.
    const changedApproval = actors.clone(acceptedEntry.approval);
    const cmd = buildTwoTargetCommand(entry, changedApproval, appRes.contentHash, 6, 5);
    const changed = await ack(gm, 'actor_consequence', cmd);
    assert.equal(changed.success, false);
    assert.equal(changed.code, 'target_proposal_changed');
    assert.equal(token(refs.enemy40ft).state.currentHp, 24);
    assert.equal(token(refs.enemy40ft).state.tempHealth, 4);
    assert.equal(token(refs.ally5ft).state.currentHp, 16);
    assert.equal(token(pc2).character.health.current, 18);
    assert.equal(token(pc).character.actionPoints.current, 5);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);
  });
});
