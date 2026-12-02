/**
 * MYTHRILL B21 — Save Encounter Proof (@save-encounter)
 *
 * Reuses the existing server timed-save capability (`authored-effect:v1` / `p14-save-branch-timed-1`)
 * for a fresh second spell ("Galebind Dart": storm 1d6+2 + Galebind Drag -15 ft, Agility DC 13 negates,
 * target-end-count x2):
 *   1. Share (export/import & community strip) + Reopen normalization -> GM admits v1 in live room,
 *      plus normalized Control authored-effect:v1 admission parity.
 *   2. Saved branch: spends temp AP/mana first, deals direct storm damage, installs 0 conditions & 0 schedules.
 *   3. Failed branch: spends AP/mana, deals direct storm damage, installs Galebind Drag (-15 ft) with
 *      exact C4 turn-boundary schedule (occurrences: 2, boundary: 'end').
 *   4. Reload / checkpoint rebuild mid-duration (`seq 2`, after 1st target turn end + an intervening
 *      Saved cast): preserves Galebind Drag (-15 ft) and its exact schedule; exact final boundary
 *      (`seq 5`, 2nd target turn end) expires it cleanly once and restores speed with 0 extra damage/cost.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const checkpointCodec = require('../services/roomCheckpoint');
const pure = require('../../vtt-react/src/services/authoredAbility');
const effect = require('../../vtt-react/src/services/authoredEffect');
const profile = require('../../vtt-react/src/services/sharedConditionProfile');
const relationships = require('../services/actorRelationships');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function buildGalebindDartRecord({ id = uuid() } = {}) {
  const draft = {
    name: 'Galebind Dart',
    description: 'Storm dart that slows the target by 15 ft until the 2nd upcoming end of its turn unless it saves.',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    typeConfig: { school: 'storm', icon: 'Lightning/Lightning Bolt', castTime: 0, castTimeType: 'IMMEDIATE', tags: ['storm', 'damage', 'debuff'] },
    effectTypes: ['damage', 'debuff'],
    effectsMap: { damage: true, debuff: true },
    damageConfig: {
      damageType: 'direct',
      elementType: 'storm',
      damageTypes: ['storm'],
      formula: '1d6+2',
      resolution: 'DICE',
      canCrit: false,
      savingThrow: false
    },
    debuffConfig: {
      debuffType: 'statReduction',
      label: 'Galebind Drag',
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      maxStacks: 1,
      statPenalties: [
        { id: 'movement_speed', name: 'Movement Speed', category: 'utility', magnitude: -15, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      hasSavingThrow: true,
      savingThrow: 'agility',
      difficultyClass: 13,
      saveOutcome: 'negates',
      effects: []
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy'],
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      aoeShape: 'circle',
      aoeType: 'sphere',
      aoeParameters: {},
      movementBehavior: 'static'
    },
    targetingMode: 'unified',
    effectTargeting: {},
    targetingTags: {},
    durationConfig: { durationType: 'instant', durationValue: 0, durationUnit: 'instant' },
    persistentConfig: {},
    propagation: null,
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 2,
      components: [],
      materialComponents: '',
      resourceTypes: ['mana', 'actionPoints'],
      resourceValues: { mana: 2, actionPoints: 1 },
      resourceFormulas: {},
      useFormulas: { mana: false, actionPoints: false }
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    channelingConfig: {},
    trapConfig: {},
    tags: ['storm', 'damage', 'debuff']
  };
  return {
    ...actors.clone(draft),
    authoredDefinitionId: id,
    authoredDraft: actors.clone(draft),
    serializedData: JSON.stringify(draft)
  };
}

function simulateShareAndReopen(record) {
  const sharedEnvelope = JSON.parse(JSON.stringify({
    ...record,
    authorId: 'acct-author',
    isPublic: true,
    downloadCount: 1,
    createdAt: '2026-11-28T10:00:00.000Z'
  }));
  delete sharedEnvelope.authorId;
  delete sharedEnvelope.isPublic;
  delete sharedEnvelope.downloadCount;
  delete sharedEnvelope.createdAt;
  const reopenedDraft = JSON.parse(sharedEnvelope.serializedData);
  // Simulate spellNormalizer adding durationValue: 0 / durationUnit: 'instant'
  reopenedDraft.durationConfig = { durationType: 'instant', durationValue: 0, durationUnit: 'instant' };
  return {
    ...actors.clone(reopenedDraft),
    authoredDefinitionId: sharedEnvelope.authoredDefinitionId,
    authoredDraft: actors.clone(reopenedDraft),
    serializedData: JSON.stringify(reopenedDraft)
  };
}

const rollFor = (formula, faces) => {
  const r = pure.readFormula(formula);
  return { mode: 'physical', dice: [{ sides: r.dice[0].sides, faces }], constant: r.constant, reading: r.reading, total: faces.reduce((a, b) => a + b, r.constant) };
};

describe('MYTHRILL B21 — Second Timed-Save Spell Room Execution & Reload Proof (@save-encounter)', function () {
  this.timeout(30000);
  let server, room, gm, owner, writer, target, other, pc, ownerUid;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of ['actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit', 'actor_spell_approve', 'actor_spell_list', 'actor_turn_boundary', 'actor_recovery', 'combat_started', 'combat_ended', 'actor_relationship_set']) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    owner = server.connect({ token: 'owner' });
    await once(owner, 'connect');
    const joined = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await joined;
    server.setCharacterOwner('c', ownerUid);

    const m = () => room.gameState.maps.default;
    for (const id of ['target', 'other']) {
      const t = {
        id,
        name: id,
        creatureId: 'disposable',
        stats: { maxHp: 60, maxMana: 20, maxAP: 10, speed: 30 },
        state: { currentHp: 50, currentMana: 20, currentActionPoints: 10, tempHealth: id === 'target' ? 3 : 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
      };
      m().tokens[id] = t;
      const r = await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id }, snapshotHash: actors.hash(t) });
      assert.equal(r.success, true, JSON.stringify(r));
      if (id === 'target') target = r.ref;
      else other = r.ref;
    }
    m().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c',
        class: 'Arcanoneer',
        health: { current: 25, max: 30 },
        mana: { current: 40, max: 40 },
        actionPoints: { current: 10, max: 10 },
        tempMana: 2,
        tempActionPoints: 1
      },
      state: { conditions: [] }
    };
    pc = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c' }, snapshotHash: actors.hash(m().characterTokens.pc) })).ref;
    assert.ok(pc);

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(server.rooms.get(room.id)),
      baseCommitSequence: actors.ledger(server.rooms.get(room.id)).commitSequence,
      pairs: [{ a: pc, b: target }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(server.rooms.get(room.id))
    });
    assert.equal(rel.success, true, JSON.stringify(rel));
  });

  afterEach(async () => {
    gm.disconnect();
    owner.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const base = () => ({ version: 1, roomId: room.id, commandId: uuid(), actionEpoch: actors.epoch(live()), baseCommitSequence: actors.ledger(live()).commitSequence });
  const hp = ref => ({ current: token(ref).state.currentHp, temp: token(ref).state.tempHealth || 0 });
  const pools = () => {
    const c = token(pc).character;
    return { ap: c.actionPoints.current, tempAp: c.tempActionPoints || 0, mana: c.mana.current, tempMana: c.tempMana || 0 };
  };
  const speed = ref => profile.movementBreakdown(30, token(ref).state.conditions).result;
  const moves = ref => token(ref).state.conditions.filter(profile.isMovementModifier);
  const chosen = r => JSON.parse(r.receipt.adjudication.chosenResult);
  const lifecycle = () => live().gameState.combat?.effectLifecycle;
  const scheduled = ref => Object.values(lifecycle()?.schedules || {}).filter(i => i.ref && profile.sameRef(i.ref, ref));
  const seq = () => lifecycle().sequence;

  async function startCombat(order = [pc, target, other]) {
    const r = await ack(gm, 'combat_started', { roomId: room.id, turnOrder: order.map(ref => ({ tokenId: ref.tokenId, actorRef: ref })), currentTurnIndex: 0, round: 1 });
    assert.equal(r.success, true, JSON.stringify(r));
    const adopt = await ack(gm, 'actor_turn_boundary', { ...base(), mode: 'adopt', combatHash: actors.hash(live().gameState.combat), expectedClock: null });
    assert.equal(adopt.success, true, JSON.stringify(adopt));
  }

  async function advance() {
    const c = { ...base(), mode: 'advance', combatHash: actors.hash(live().gameState.combat), expectedClock: { id: lifecycle().id, sequence: lifecycle().sequence } };
    const r = await ack(gm, 'actor_turn_boundary', c);
    assert.equal(r.success, true, JSON.stringify(r));
    return { c, r };
  }

  async function admitPc(record) {
    const r = await ack(gm, 'actor_authored_admit', { roomId: room.id, requestId: uuid(), expectedRegistryRevision: installed.registry(live()).revision, record, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(r.success, true, JSON.stringify(r));
    return r.definitionRef;
  }

  const entryFor = ref => installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(ref));
  const res = a => ({ gmConfirmed: true, timing: a.effectTerms.timing, timingNote: 'GM: 30 ft range and enemy target confirmed', evidence: 'PRIVATE GM evidence: table Agility roll' });

  function buildApproval(ref, { faces = [4] } = {}) {
    const e = entryFor(ref), d = e.canonicalDefinition;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target,
      spell: { definitionId: pure.actionId(e.definitionRef), definitionHash: `${pure.EFFECT_CAPABILITY}/${e.definitionRef.definitionHash}`, name: d.name, kind: 'effect', damageTypes: d.effects.direct?.damageTypes || [] },
      roll: rollFor(d.effects.direct.formula, faces),
      price: e.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(d)
    };
  }

  async function cast(ref, options) {
    const a = buildApproval(ref, options);
    const r = await ack(owner, 'actor_spell_approve', a);
    assert.equal(r.code, 'awaiting_gm', JSON.stringify(r));
    return a;
  }

  function buildCommand(a, branch) {
    const pay = {}, p = actors.resources(token(a.source), 'character');
    for (const k of ['ap', 'mana']) {
      if (a.price[k]) pay[k] = payments.tempFirst(p[k].current, p[k].temp, a.price[k]);
    }
    const applies = effect.conditionApplies(a.effectTerms, branch);
    const plan = applies ? effect.conditionPlan(a, token(a.target).state.conditions || []) : { ops: null, combination: null };
    const h = actors.resources(token(a.target), 'creature').hp, amount = a.roll.total, fromTemp = Math.min(h.temp, amount);
    const targetEntry = {
      ref: a.target,
      expectedRevision: token(a.target).state.actorContract.revision,
      ...(applies ? { conditions: plan.ops } : {}),
      finalResources: { hp: { current: Math.max(0, h.current - (amount - fromTemp)), temp: h.temp - fromTemp } }
    };
    return {
      ...base(),
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: actors.hash(a) },
      actors: [{ ref: a.source, expectedRevision: token(a.source).state.actorContract.revision, finalResources: pay }, targetEntry],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount: amount,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(a, res(a), plan.combination, branch))
      }
    };
  }

  it('shares, reopens, admits Galebind Dart and normalized Control timed-save spells cleanly under p14-save-branch-timed-1', async () => {
    const sharedReopened = simulateShareAndReopen(buildGalebindDartRecord());
    const ref = await admitPc(sharedReopened);
    const entry = entryFor(ref);
    assert.equal(entry.descriptor.compilerVersion, 'p14-save-branch-timed-1');
    assert.deepEqual(entry.canonicalDefinition.effects, {
      direct: { kind: 'damage', formula: '1d6+2', damageTypes: ['storm'] },
      condition: { kind: 'movement', feet: -15, label: 'Galebind Drag' },
      save: { scope: 'condition', ability: 'agility', dc: 13, outcome: 'negates' }
    });
    assert.equal(entry.canonicalDefinition.timing.expiryPolicy, 'target-end-count');
    assert.equal(entry.canonicalDefinition.timing.occurrences, 2);

    // Control timed-save with normalizer instant shape ({ durationType: 'instant', durationValue: 0, durationUnit: 'instant' })
    const normalizedControl = {
      name: 'Rimebind Family Control Echo',
      description: 'Normalized Control timed-save spell.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE' },
      effectTypes: ['damage', 'control'],
      controlConfig: {
        authoredCondition: {
          profile: pure.EFFECT_CAPABILITY,
          effect: 'movement',
          movementFeet: -10,
          label: 'Rime Shackle Echo',
          expiryPolicy: 'target-next-end',
          durationText: "Until the end of the target's next turn",
          gmNote: 'GM records CON DC 12 save.',
          save: { ability: 'constitution', dc: 12, outcome: 'negates' }
        }
      },
      damageConfig: { damageType: 'direct', elementType: 'rime', formula: '1d8+3', resolution: 'DICE' },
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['enemy'] },
      durationConfig: { durationType: 'instant', durationValue: 0, durationUnit: 'instant' },
      resourceCost: { actionPoints: 1, mana: 2 }
    };
    const controlRecord = { ...actors.clone(normalizedControl), authoredDraft: normalizedControl, authoredDefinitionId: uuid() };
    const controlRef = await admitPc(controlRecord);
    assert.equal(entryFor(controlRef).descriptor.compilerVersion, 'p14-save-branch-timed-1');
  });

  it('plays both saved and failed branches of Galebind Dart, preserves expiry across reload, and expires cleanly at boundary 5', async () => {
    await startCombat([pc, target, other]);
    const ref = await admitPc(simulateShareAndReopen(buildGalebindDartRecord()));

    // 1. Saved branch: [4] + 2 = 6 damage; tempAP 1->0, tempMana 2->0, target 3 temp + 3 base (50->47); 0 conditions, 0 schedules
    const savedApp = await cast(ref, { faces: [4] });
    const savedCmd = buildCommand(savedApp, 'saved');
    const savedAck = await ack(gm, 'actor_consequence', savedCmd);
    assert.equal(savedAck.success, true, JSON.stringify(savedAck));
    assert.deepEqual(pools(), { ap: 10, tempAp: 0, mana: 40, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 47, temp: 0 });
    assert.equal(moves(target).length, 0);
    assert.equal(scheduled(target).length, 0);
    assert.equal(speed(target), 30);
    assert.equal(chosen(savedAck).branch, 'saved');
    assert.equal(chosen(savedAck).conditionApplied, false);

    // Replay is idempotent; fresh commandId against consumed approval fails
    assert.deepEqual((await ack(gm, 'actor_consequence', savedCmd)).receipt, savedAck.receipt);
    const reuse = await ack(gm, 'actor_consequence', { ...savedCmd, commandId: uuid() });
    assert.equal(reuse.success, false);
    assert.equal(reuse.code, 'approval_consumed');

    // 2. Failed branch (at seq 0 -> target turns end at seq 2 and seq 5): [5] + 2 = 7 damage (47 -> 40), Galebind Drag -15 ft active
    const failedApp = await cast(ref, { faces: [5] });
    const failedCmd = buildCommand(failedApp, 'failed');
    const failedAck = await ack(gm, 'actor_consequence', failedCmd);
    assert.equal(failedAck.success, true, JSON.stringify(failedAck));
    assert.deepEqual(pools(), { ap: 9, tempAp: 0, mana: 38, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 40, temp: 0 });
    assert.equal(chosen(failedAck).branch, 'failed');
    assert.equal(chosen(failedAck).conditionApplied, true);
    assert.equal(chosen(failedAck).expiryPolicy, 'target-end-count');
    assert.equal(chosen(failedAck).occurrences, 2);
    assert.equal(moves(target).length, 1);
    assert.equal(moves(target)[0].name, 'Galebind Drag');
    assert.equal(speed(target), 15);
    assert.deepEqual(scheduled(target).map(s => [s.recordId, s.dueSequence, s.occurrences, s.boundary]), [[failedApp.approvalId, 5, 2, 'end']]);

    // 3. Advance to 1st target turn end (seq 1 start, seq 2 end)
    const step1 = await advance();
    assert.equal(seq(), 1);
    assert.deepEqual(chosen(step1.r).expired, []);
    const step2 = await advance();
    assert.equal(seq(), 2);
    assert.deepEqual(chosen(step2.r).counted, [{ recordId: failedApp.approvalId, occurrence: 1, of: 2 }]);
    assert.deepEqual(chosen(step2.r).expired, []);
    assert.equal(speed(target), 15);

    // Intervening Saved cast leaves active Galebind Drag & its schedule intact
    const heldConds = actors.clone(token(target).state.conditions);
    const heldSchedules = actors.clone(lifecycle().schedules);
    const midSaved = await cast(ref, { faces: [2] }); // 4 damage -> 36
    await ack(gm, 'actor_consequence', buildCommand(midSaved, 'saved'));
    assert.deepEqual(hp(target), { current: 36, temp: 0 });
    assert.deepEqual(token(target).state.conditions, heldConds);
    assert.deepEqual(lifecycle().schedules, heldSchedules);

    // 4. Reload / checkpoint rebuild + actor_snapshot + actor_recovery preserves active rider & exact due boundary (seq 5)
    assert.equal((await ack(gm, 'actor_snapshot', { roomId: room.id })).success, true);
    const built = checkpointCodec.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    const decoded = checkpointCodec.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true);
    server.rooms.set(room.id, {
      ...live(),
      gameState: { ...decoded.global, maps: decoded.maps, ...checkpointCodec.deriveRootMirrors(decoded.maps) },
      checkpointRevision: 1
    });

    assert.equal(speed(target), 15, 'movement penalty preserved across reload');
    assert.deepEqual(scheduled(target).map(s => [s.recordId, s.dueSequence, s.occurrences, s.boundary]), [[failedApp.approvalId, 5, 2, 'end']]);
    const recovery = await ack(gm, 'actor_recovery', { roomId: room.id, ref: target });
    assert.equal(recovery.success, true);
    assert.equal(recovery.recovery.conditions[0].name, 'Galebind Drag');
    assert.equal(recovery.recovery.conditions[0].clockOccurrences, 2);

    // Advance seq 3 (other end), seq 4 (target 2nd start -> still active!), seq 5 (target 2nd end -> expires!)
    await advance(); assert.equal(seq(), 3);
    const step4 = await advance(); assert.equal(seq(), 4);
    assert.deepEqual(chosen(step4.r).expired, []);
    assert.equal(speed(target), 15);

    const step5 = await advance();
    assert.equal(seq(), 5);
    assert.deepEqual(chosen(step5.r).expired, [failedApp.approvalId]);
    assert.equal(moves(target).length, 0);
    assert.equal(scheduled(target).length, 0);
    assert.equal(speed(target), 30, 'speed restored to 30 ft at exact 2nd target turn end');
    assert.deepEqual(hp(target), { current: 36, temp: 0 }, 'expiry changes no HP');
    assert.deepEqual(pools(), { ap: 8, tempAp: 0, mana: 36, tempMana: 0 }, 'expiry costs 0 AP/mana');
  });
});
