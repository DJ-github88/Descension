/**
 * A01 Turn Clock, Shared AP Accounting & Multi-Round Progression — End-to-End Production-Stack Proof.
 *
 * Exercises the real production middleware/authority stack (`createProductionStackServer`),
 * real registered handlers (`combatHandlers`, `actorConsequenceHandlers`, `reactionWindowHandlers`,
 * `passiveHandlers`), and real canonical checkpoint codec (`roomCheckpoint`) across:
 *   - Setup & Agility tie-breaking + `actor_turn_boundary(adopt)`
 *   - Turn 1: Basic Weapon Strike (2 AP) + Wizard B01 periodic spell (1 AP, 2 mana, target-end-count x2),
 *     shared AP accounting, insufficient-AP refusals (0 mutation), and `commandId` / approval replay
 *   - Turn 2: `actor_turn_boundary(advance)` + replay, 0 ticks, and live-only A02 reaction window declaration
 *   - Turn 3: B01 Tick 1 at Foe A turn-end + `actor_periodic_resolve(apply)`, `actor_combat_roster`
 *     join/negative controls/leave with schedule re-anchoring, socket reconnect (`join_room` + `actor_snapshot`),
 *     and fresh `roomCheckpoint` restore into a new room instance (Tick 1 replay + stale-epoch refusal)
 *   - Round 2 & Round 3: round wrap (C4 no-AP-mutation boundary), authorized AP recovery preserving temp AP,
 *     B01 Tick 2 final + automatic condition removal, and Round 3 advancement with 0 phantom ticks
 *   - Server-side `combat_started` Heightened Senses passive re-sort & non-zero cursor re-anchoring
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const strikes = require('../services/strikeApprovals');
const codec = require('../services/roomCheckpoint');
const { EVENTS: REACTION_EVENTS } = require('../services/reactionWindows');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const profile = require('../shared/services/sharedConditionProfile');
const timing = require('../shared/services/sharedEffectTiming');

const uuid = () => crypto.randomUUID();
const once = (socket, event) => new Promise(resolve => socket.once(event, resolve));
const ack = (socket, event, data) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ACK timeout: ${event}`)), 8000);
  socket.emit(event, data, result => { clearTimeout(timer); resolve(result); });
});

function periodicWizardRecord({
  name = 'Ashburn Cinder',
  label = 'Ashburn',
  kind = 'damage',
  formula = '1d6',
  damageType = 'arcane',
  policy = 'target-end-count',
  occurrences = 2,
  ap = 1,
  mana = 2
} = {}) {
  const authoredCondition = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'periodic',
    periodicKind: kind,
    periodicFormula: formula,
    periodicDamageType: damageType,
    tickRoll: 'each-tick',
    label,
    expiryPolicy: policy,
    occurrences,
    durationText: 'While the ashburn smoulders',
    gmNote: 'GM resolves eligibility and range before confirming success.'
  };
  const draft = {
    name,
    description: 'A01 B01 periodic damage over time proof spell',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['any']
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return { ...actors.clone(draft), authoredDraft: actors.clone(draft), authoredDefinitionId: uuid() };
}

function immediateWizardRecord({
  name = 'Heavy Cinder Bolt',
  formula = '1d6',
  damageType = 'arcane',
  ap = 2,
  mana = 2
} = {}) {
  const draft = {
    name,
    description: 'A01 2-AP immediate spell for insufficient-AP negative control',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: damageType, formula, resolution: 'DICE' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['any']
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return { ...actors.clone(draft), authoredDraft: actors.clone(draft), authoredDefinitionId: uuid() };
}

function rollFor(formula, faces) {
  const reading = pure.readFormula(formula);
  return {
    mode: 'physical',
    dice: [{ sides: reading.dice[0].sides, faces }],
    constant: reading.constant,
    reading: reading.reading,
    total: faces.reduce((sum, face) => sum + face, reading.constant)
  };
}

describe('A01 turn clock, shared AP progression & multi-round production proof', function() {
  this.timeout(25000);

  let server, writer, room, gm, owner, observer, clients;
  let gmUid, ownerUid, observerUid;
  let pc, foeA, foeB, foeC;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async() => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];

    for (const event of [
      'actor_bind', 'actor_snapshot', 'actor_consequence',
      'actor_authored_admit', 'actor_authored_revoke',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_list',
      'actor_strike_approve', 'actor_strike_withdraw', 'actor_strike_list',
      'actor_turn_boundary', 'actor_combat_roster', 'actor_periodic_resolve',
      'actor_passive_activate', 'actor_passive_revoke', 'actor_passive_list',
      'combat_started', 'combat_ended', 'combat_turn_changed', 'join_room',
      ...REACTION_EVENTS
    ]) {
      server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
    }

    gmUid = server.nextUserId('gm');
    ownerUid = server.nextUserId('owner');
    observerUid = server.nextUserId('observer');
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);

    gm = server.connect({ token: 'gm' });
    clients.push(gm);
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    owner = server.connect({ token: 'owner' });
    clients.push(owner);
    await once(owner, 'connect');
    const ownerJoined = once(owner, 'room_joined');
    owner.emit('join_room', {
      roomId: room.id,
      playerName: 'Owner',
      password: '',
      character: { id: 'ilse', name: 'Ilse', class: 'Arcanoneer' }
    });
    await ownerJoined;
    server.players.get(owner.id).character = { id: 'ilse', name: 'Ilse', class: 'Arcanoneer' };

    observer = server.connect({ token: 'observer' });
    clients.push(observer);
    await once(observer, 'connect');
    const observerJoined = once(observer, 'room_joined');
    observer.emit('join_room', { roomId: room.id, playerName: 'Observer', password: '' });
    await observerJoined;

    server.setCharacterOwner('ilse', ownerUid);

    const map = room.gameState.maps.default;
    map.characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      position: { x: 25, y: 25 },
      character: {
        id: 'ilse',
        name: 'Ilse',
        class: 'Arcanoneer',
        level: 3,
        stats: { strength: 14, agility: 16, intelligence: 16 },
        skillRanks: { perception: 'NOVICE' },
        health: { current: 30, max: 30 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    map.tokens.foeA = {
      id: 'foeA',
      name: 'Foe A',
      creatureId: 'grimmstalk-a',
      position: { x: 50, y: 25 },
      stats: { maxHp: 40, maxMana: 0, maxAP: 4, agility: 14 },
      state: { currentHp: 40, currentMana: 0, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    map.tokens.foeB = {
      id: 'foeB',
      name: 'Foe B',
      creatureId: 'grimmstalk-b',
      position: { x: 75, y: 25 },
      stats: { maxHp: 30, maxMana: 0, maxAP: 4, agility: 12 },
      state: { currentHp: 30, currentMana: 0, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    map.tokens.foeC = {
      id: 'foeC',
      name: 'Foe C',
      creatureId: 'grimmstalk-c',
      position: { x: 100, y: 25 },
      stats: { maxHp: 25, maxMana: 0, maxAP: 4, agility: 10 },
      state: { currentHp: 25, currentMana: 0, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };

    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'ilse' },
      snapshotHash: actors.hash(map.characterTokens.pc)
    })).ref;
    foeA = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foeA' },
      snapshotHash: actors.hash(map.tokens.foeA)
    })).ref;
    foeB = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foeB' },
      snapshotHash: actors.hash(map.tokens.foeB)
    })).ref;
    foeC = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foeC' },
      snapshotHash: actors.hash(map.tokens.foeC)
    })).ref;
    assert.ok(pc && foeA && foeB && foeC);
  });

  afterEach(async() => {
    for (const client of clients) { client.disconnect(); }
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const combat = () => live().gameState.combat;
  const clock = () => combat().effectLifecycle;
  const token = ref => actors.locate(live(), ref).token;
  const revision = ref => actors.locate(live(), ref).contract.revision;
  const pools = ref => actors.clone(actors.resources(token(ref), ref.kind));
  const periodic = ref => (token(ref).state.conditions || []).filter(profile.isPeriodicTick);
  const schedule = record => timing.scheduleFor(record, combat());
  const due = () => timing.dueTicks(combat());
  const chosen = result => JSON.parse(result.receipt.adjudication.chosenResult);
  const ticksOf = result => chosen(result).ticks || [];

  const baseCmd = (commandId = uuid(), epochOverride = null) => ({
    version: 1,
    roomId: room.id,
    commandId,
    actionEpoch: epochOverride || actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });

  const boundaryCmd = (mode = 'advance', epochOverride = null) => ({
    ...baseCmd(uuid(), epochOverride),
    mode,
    combatHash: actors.hash(combat()),
    expectedClock: mode === 'advance' ? { id: clock().id, sequence: clock().sequence } : null
  });

  async function admitPcSpell(record) {
    const res = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return res.definitionRef;
  }

  const entryFor = defRef => installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(defRef));

  function buildStrikeApproval(targetRef) {
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: targetRef,
      weapon: {
        slot: 'mainHand',
        itemId: 'iron-sword',
        name: 'Iron Sword',
        weaponType: 'sword',
        typeSource: 'item',
        die: 8,
        damageType: 'slicing',
        attribute: 'strength',
        score: 14,
        modifier: 2
      },
      roll: { mode: 'physical', faces: [6] },
      proficiency: {
        weaponType: 'sword',
        rank: 'TRAINED',
        rankSource: 'stored',
        die: 8,
        table: 'sword',
        roll: { mode: 'physical', faces: [5] }
      },
      price: { ap: 2 }
    };
  }

  function buildStrikeGmCommand(approved, contentHash) {
    const derived = strikes.derive(approved.weapon, approved.roll);
    const chosenRecord = {
      capability: strikes.CAPABILITY,
      approvalId: approved.approvalId,
      gmConfirmed: true,
      names: { source: 'Ilse', target: 'Foe A' },
      weapon: approved.weapon,
      roll: approved.roll,
      proficiencyRecord: approved.proficiency,
      rollOutcome: derived.rollOutcome,
      proposed: derived.proposed,
      proficiency: { kind: 'deferred' },
      defense: {
        damageType: approved.weapon.damageType,
        automated: null,
        afterDefense: derived.proposed,
        manual: [],
        ruling: null
      },
      notApplied: [{ source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] }]
    };
    const pcPools = pools(pc);
    const targetPools = pools(approved.target);
    const afterAp = payments.tempFirst(pcPools.ap.current, pcPools.ap.temp, strikes.STRIKE_AP);
    const fromTemp = Math.min(targetPools.hp.temp, derived.proposed);
    const afterHp = {
      current: Math.max(0, targetPools.hp.current - (derived.proposed - fromTemp)),
      temp: targetPools.hp.temp - fromTemp
    };
    return {
      ...baseCmd(),
      source: pc,
      target: approved.target,
      approval: { approvalId: approved.approvalId, contentHash },
      actors: [
        { ref: pc, expectedRevision: revision(pc), finalResources: { ap: afterAp } },
        { ref: approved.target, expectedRevision: revision(approved.target), finalResources: { hp: afterHp } }
      ],
      adjudication: {
        definitionId: strikes.DEFINITION_ID,
        definitionVersionOrHash: strikes.DEFINITION_HASH,
        chosenResult: JSON.stringify(chosenRecord),
        finalAmount: derived.proposed,
        adjustmentReason: ''
      }
    };
  }

  function buildPeriodicApproval(defRef, targetRef) {
    const entry = entryFor(defRef);
    const def = entry.canonicalDefinition;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: targetRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: def.name,
        kind: 'effect',
        damageTypes: []
      },
      roll: null,
      price: entry.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(def)
    };
  }

  function buildPeriodicGmCommand(approved, contentHash) {
    const pcPools = pools(pc);
    const pay = {
      ap: payments.tempFirst(pcPools.ap.current, pcPools.ap.temp, approved.price.ap),
      mana: payments.tempFirst(pcPools.mana.current, pcPools.mana.temp, approved.price.mana)
    };
    const resolved = {
      gmConfirmed: true,
      timing: approved.effectTerms.timing,
      timingNote: 'GM ruling: range and target verified',
      evidence: 'PRIVATE GM ruling'
    };
    const plan = effect.conditionPlan(approved, token(approved.target).state.conditions || []);
    return {
      ...baseCmd(),
      source: approved.source,
      target: approved.target,
      approval: { approvalId: approved.approvalId, contentHash },
      actors: [
        { ref: approved.source, expectedRevision: revision(approved.source), finalResources: pay },
        {
          ref: approved.target,
          expectedRevision: revision(approved.target),
          conditions: plan.ops || [{ op: 'add', recordId: approved.approvalId, record: effect.recordFor(approved) }]
        }
      ],
      adjudication: {
        definitionId: approved.spell.definitionId,
        definitionVersionOrHash: approved.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(approved, resolved, plan.combination || null))
      }
    };
  }

  function buildImmediateApproval(defRef, targetRef, faces = [4]) {
    const entry = entryFor(defRef);
    const def = entry.canonicalDefinition;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: targetRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: def.name,
        kind: entry.descriptor.effect.kind,
        damageTypes: entry.descriptor.effect.damageTypes
      },
      roll: rollFor(def.effect.formula, faces),
      price: entry.descriptor.price,
      classPayment: null
    };
  }

  function buildTickResolveCmd(tick, faces, epochOverride = null) {
    const roll = rollFor(tick.tick.formula, faces);
    return {
      ...baseCmd(uuid(), epochOverride),
      tickId: tick.tickId,
      mode: 'apply',
      expectedRevision: revision(tick.ref),
      roll,
      finalAmount: roll.total,
      adjustmentReason: ''
    };
  }

  it('proves full multi-round turn clock, shared AP accounting, A02 window, B01 ticks, roster mutation, reconnect & checkpoint recovery', async() => {
    const proof = { setup: {}, turn1: {}, turn2: {}, turn3: {}, round2: {}, round3: {} };

    // -------------------------------------------------------------------------
    // SETUP: Admit Wizard B01 periodic spell + 2-AP immediate spell, start combat
    // with tied initiative (15) to prove server Agility tie-break, and adopt clock.
    // -------------------------------------------------------------------------
    const b01DefRef = await admitPcSpell(periodicWizardRecord());
    const heavySpellDefRef = await admitPcSpell(immediateWizardRecord());

    const ownerStartedP = once(owner, 'combat_started');
    const observerStartedP = once(observer, 'combat_started');
    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      currentTurnIndex: 0,
      round: 1,
      // Deliberately reverse-ordered with tied initiative 15 and no client agility field:
      // server stamps authoritative agility (Ilse 16, Foe A 14, Foe B 12) and sorts descending.
      turnOrder: [
        { tokenId: 'foeB', actorRef: foeB, name: 'Foe B', initiative: 15 },
        { tokenId: 'foeA', actorRef: foeA, name: 'Foe A', initiative: 15 },
        { tokenId: 'pc', actorRef: pc, name: 'Ilse', initiative: 15, isCharacterToken: true }
      ]
    });
    assert.equal(started.success, true, JSON.stringify(started));
    assert.deepEqual(
      combat().turnOrder.map(c => [c.tokenId, c.initiative, c.agility]),
      [['pc', 15, 16], ['foeA', 15, 14], ['foeB', 15, 12]],
      'tied initiative breaks descending by authoritative absolute Agility score'
    );
    assert.equal(combat().currentTurnIndex, 0);
    assert.equal(combat().round, 1);

    const [ownerStarted, observerStarted] = await Promise.all([ownerStartedP, observerStartedP]);
    assert.deepEqual(ownerStarted.combat.turnOrder.map(c => c.tokenId), ['pc', 'foeA', 'foeB']);
    assert.deepEqual(observerStarted.combat.turnOrder.map(c => c.tokenId), ['pc', 'foeA', 'foeB']);

    // Non-GM cannot adopt turn boundary
    const nonGmAdopt = await ack(owner, 'actor_turn_boundary', boundaryCmd('adopt'));
    assert.equal(nonGmAdopt.success, false);
    assert.equal(nonGmAdopt.code, 'turn_gm_required');

    // GM adopts authoritative turn clock (seq 0, zero resource change)
    const beforeAdoptPc = pools(pc);
    const adoptCmd = boundaryCmd('adopt');
    const adoptRes = await ack(gm, 'actor_turn_boundary', adoptCmd);
    assert.equal(adoptRes.success, true, JSON.stringify(adoptRes));
    assert.equal(clock().sequence, 0);
    assert.equal(combat().currentTurnIndex, 0);
    assert.equal(combat().round, 1);
    assert.deepEqual(pools(pc), beforeAdoptPc);

    // Legacy combat_turn_changed is blocked once effectLifecycle is active
    const legacyRejectP = once(owner, 'combat_turn_rejected');
    owner.emit('combat_turn_changed', { roomId: room.id, currentTurnIndex: 1, round: 1 });
    assert.equal((await legacyRejectP).reason, 'authenticated_boundary_required');
    assert.equal(clock().sequence, 0);

    proof.setup = {
      tieBreakOrder: combat().turnOrder.map(c => ({ tokenId: c.tokenId, initiative: c.initiative, agility: c.agility })),
      clockId: clock().id,
      sequence: clock().sequence,
      ilsePools: pools(pc)
    };

    // -------------------------------------------------------------------------
    // TURN 1 (Ilse active, idx 0, round 1, seq 0):
    //   1) Ordinary Basic Weapon Strike (2 AP): AP 4 -> 2, Foe A HP 40 -> 32
    //   2) Wizard B01 periodic spell (1 AP, 2 mana, target-end-count x2 on Foe A):
    //      shared AP 2 -> 1, mana 20 -> 18, schedule dueSequence 5 (ticks at seq 2 & 5)
    //   3) Insufficient AP refusals at 1 AP for 2-AP strike & 2-AP spell (0 mutation)
    //   4) Retried Wizard cast (`commandId` replay + approval replay -> same receipt, no double spend)
    // -------------------------------------------------------------------------
    const strikeApproval = buildStrikeApproval(foeA);
    const strikeApproved = await ack(owner, 'actor_strike_approve', strikeApproval);
    assert.equal(strikeApproved.code, 'awaiting_gm', JSON.stringify(strikeApproved));
    assert.equal(pools(pc).ap.current, 4, 'approval alone spends nothing');
    assert.equal(pools(foeA).hp.current, 40);

    const strikeCmd = buildStrikeGmCommand(strikeApproval, strikeApproved.contentHash);
    const strikeRes = await ack(gm, 'actor_consequence', strikeCmd);
    assert.equal(strikeRes.success, true, JSON.stringify(strikeRes));
    assert.equal(pools(pc).ap.current, 2);
    assert.equal(pools(pc).ap.temp, 0);
    assert.equal(combat().turnOrder[0].currentActionPoints, 2, 'turnOrder mirror synced with strike AP spend');
    assert.equal(pools(foeA).hp.current, 32, '8 slicing damage (d8=6 + STR mod 2)');

    // Wizard B01 periodic cast sharing the same AP pool (2 -> 1 AP, 20 -> 18 mana)
    const b01Approval = buildPeriodicApproval(b01DefRef, foeA);
    const b01Approved = await ack(owner, 'actor_spell_approve', b01Approval);
    assert.equal(b01Approved.code, 'awaiting_gm', JSON.stringify(b01Approved));
    assert.equal(pools(pc).ap.current, 2, 'spell approval alone spends nothing');
    assert.equal(pools(pc).mana.current, 20);

    const b01Cmd = buildPeriodicGmCommand(b01Approval, b01Approved.contentHash);
    const b01Res = await ack(gm, 'actor_consequence', b01Cmd);
    assert.equal(b01Res.success, true, JSON.stringify(b01Res));
    assert.equal(pools(pc).ap.current, 1, 'shared AP pool decremented 2 -> 1');
    assert.equal(pools(pc).ap.temp, 0);
    assert.equal(pools(pc).mana.current, 18, 'mana decremented 20 -> 18');
    assert.equal(combat().turnOrder[0].currentActionPoints, 1);
    assert.equal(combat().turnOrder[0].currentMana, 18);
    assert.equal(pools(foeA).hp.current, 32, 'applying periodic condition does not change HP');

    const b01Record = periodic(foeA)[0];
    assert.ok(b01Record, 'periodic condition installed on Foe A');
    assert.equal(b01Record.hasOverTimeEffect, false, 'legacy client ticker cannot run it');
    assert.deepEqual(
      [schedule(b01Record).dueSequence, schedule(b01Record).occurrences, schedule(b01Record).period, schedule(b01Record).boundary],
      [5, 2, 3, 'end']
    );

    // Insufficient AP negative controls (Ilse has 1 AP, 0 temp AP)
    const stateBeforeRefusals = actors.clone(live().gameState);
    const refusedStrike = await ack(owner, 'actor_strike_approve', buildStrikeApproval(foeA));
    assert.equal(refusedStrike.success, false);
    assert.equal(refusedStrike.code, 'insufficient_resources');
    assert.deepEqual(live().gameState, stateBeforeRefusals, 'insufficient-AP strike refusal mutates nothing');

    const refusedSpell = await ack(owner, 'actor_spell_approve', buildImmediateApproval(heavySpellDefRef, foeA, [4]));
    assert.equal(refusedSpell.success, false);
    assert.equal(refusedSpell.code, 'insufficient_resources');
    assert.deepEqual(live().gameState, stateBeforeRefusals, 'insufficient-AP spell refusal mutates nothing');

    // Retried Wizard cast (`commandId` replay + approval replay -> identical receipt, zero double spend)
    const receiptsBeforeReplay = actors.ledger(live()).receipts.length;
    const b01CmdReplay = await ack(gm, 'actor_consequence', b01Cmd);
    assert.equal(b01CmdReplay.success, true, JSON.stringify(b01CmdReplay));
    assert.deepEqual(b01CmdReplay.receipt, b01Res.receipt, 'GM commandId replay returns exact original receipt');
    const b01OwnerReplay = await ack(owner, 'actor_spell_approve', b01Approval);
    assert.equal(b01OwnerReplay.success, true, JSON.stringify(b01OwnerReplay));
    assert.deepEqual(b01OwnerReplay.receipt, b01Res.receipt, 'owner approval replay returns exact original receipt');
    assert.equal(actors.ledger(live()).receipts.length, receiptsBeforeReplay);
    assert.equal(pools(pc).ap.current, 1);
    assert.equal(pools(pc).mana.current, 18);

    proof.turn1 = {
      activeToken: combat().turnOrder[combat().currentTurnIndex].tokenId,
      sequence: clock().sequence,
      strikeApAfter: 2,
      b01ApAfter: pools(pc).ap.current,
      b01ManaAfter: pools(pc).mana.current,
      foeAHp: pools(foeA).hp.current,
      b01RecordId: b01Record.recordId,
      b01Schedule: {
        dueSequence: schedule(b01Record).dueSequence,
        occurrences: schedule(b01Record).occurrences,
        period: schedule(b01Record).period,
        boundary: schedule(b01Record).boundary
      },
      refusedStrikeCode: refusedStrike.code,
      refusedSpellCode: refusedSpell.code,
      wizardReplayMatched: true
    };

    // -------------------------------------------------------------------------
    // TURN 2 (Foe A active, idx 1, round 1, seq 1):
    //   - `actor_turn_boundary(advance)` + retry replay; 0 B01 ticks
    //   - A02 `reaction_window_open` + `reaction_window_change` declaration
    //     (live-only window does not mutate `effectLifecycle` or AP)
    // -------------------------------------------------------------------------
    const adv1Cmd = boundaryCmd('advance');
    const adv1Res = await ack(gm, 'actor_turn_boundary', adv1Cmd);
    assert.equal(adv1Res.success, true, JSON.stringify(adv1Res));
    assert.equal(combat().currentTurnIndex, 1);
    assert.equal(combat().round, 1);
    assert.equal(clock().sequence, 1);
    assert.equal(ticksOf(adv1Res).length, 0, '0 B01 ticks at Foe A turn start');
    assert.equal(due().length, 0);
    assert.equal(pools(pc).ap.current, 1, 'boundary never mutates Ilse AP');

    // Retry replay of adv1 boundary
    const adv1Replay = await ack(gm, 'actor_turn_boundary', adv1Cmd);
    assert.equal(adv1Replay.success, true, JSON.stringify(adv1Replay));
    assert.deepEqual(adv1Replay.receipt, adv1Res.receipt);
    assert.equal(clock().sequence, 1);
    assert.equal(combat().currentTurnIndex, 1);

    // A02 reaction window open + private owner declaration
    const beforeReactionHash = actors.hash(live().gameState);
    const beforeReactionLifecycle = actors.clone(clock());
    const beforeReactionAp = pools(pc).ap;
    const beforeReactionCommitSeq = actors.ledger(live()).commitSequence;

    const rwList = await ack(gm, 'reaction_window_list', { roomId: room.id });
    assert.equal(rwList.success, true);
    assert.equal(rwList.durability, 'live-only');

    const rwOpened = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwList.epoch,
      trigger: { causeId: uuid(), moment: 'after_roll', occurrence: '1', basis: 'gm-manual' },
      source: foeA,
      invited: [pc],
      gmCommit: { refs: [foeA], note: 'GM_PRIVATE_COMMIT' }
    });
    assert.equal(rwOpened.success, true, JSON.stringify(rwOpened));
    assert.equal(rwOpened.windows.length, 1);
    const windowId = rwOpened.windows[0].windowId;

    const rwDeclared = await ack(owner, 'reaction_window_change', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwList.epoch,
      windowId,
      reactor: pc,
      cardKey: 'manual:parry',
      label: 'Parry Stance',
      note: 'OWNER_PRIVATE_INTENT',
      expectedRevision: 0,
      withdrawn: false
    });
    assert.equal(rwDeclared.success, true, JSON.stringify(rwDeclared));
    assert.equal(rwDeclared.durability, 'live-only');
    assert.equal(rwDeclared.windows[0].intents.length, 1);
    assert.equal(rwDeclared.windows[0].intents[0].revision, 1);

    // Privacy + zero shared-state / effectLifecycle / AP mutation
    const gmRwView = await ack(gm, 'reaction_window_list', { roomId: room.id });
    assert.equal(JSON.stringify(gmRwView).includes('OWNER_PRIVATE_INTENT'), false);
    assert.equal(JSON.stringify(gmRwView).includes('Parry Stance'), false);
    const obsRwView = await ack(observer, 'reaction_window_list', { roomId: room.id });
    assert.deepEqual(obsRwView.windows, []);

    assert.equal(actors.hash(live().gameState), beforeReactionHash, 'live-only reaction window mutates zero gameState');
    assert.deepEqual(clock(), beforeReactionLifecycle, 'effectLifecycle unchanged by reaction window');
    assert.deepEqual(pools(pc).ap, beforeReactionAp, 'AP unchanged by reaction declaration');
    assert.equal(actors.ledger(live()).commitSequence, beforeReactionCommitSeq);

    proof.turn2 = {
      activeToken: combat().turnOrder[combat().currentTurnIndex].tokenId,
      sequence: clock().sequence,
      boundaryReplayMatched: true,
      b01TicksRecorded: 0,
      reactionWindowId: windowId,
      reactionDurability: rwDeclared.durability,
      zeroGameStateMutation: true
    };

    // -------------------------------------------------------------------------
    // TURN 3 (Foe B active, idx 2, round 1, seq 2):
    //   1) B01 Tick 1 (`1 of 2`) at Foe A turn-end boundary + `actor_periodic_resolve(apply)`
    //      (no extra AP/mana charge, no turn slip)
    //   2) `actor_combat_roster` join Foe C + negative controls (`combatant_has_turn`,
    //      `combatant_has_scheduled_effects`) + leave Foe C with B01 schedule re-anchoring
    //   3) Socket reconnect (`join_room` + `actor_snapshot`) + fresh-checkpoint `roomCheckpoint`
    //      restore into a new room instance + Tick 1 replay & stale-epoch refusal
    // -------------------------------------------------------------------------
    const adv2Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv2Res.success, true, JSON.stringify(adv2Res));
    assert.equal(combat().currentTurnIndex, 2);
    assert.equal(combat().round, 1);
    assert.equal(clock().sequence, 2);

    const tick1Summary = ticksOf(adv2Res);
    assert.equal(tick1Summary.length, 1, 'B01 Tick 1 recorded at Foe A turn-end boundary');
    assert.deepEqual(
      [tick1Summary[0].occurrence, tick1Summary[0].of, tick1Summary[0].final],
      [1, 2, false]
    );
    assert.equal(pools(foeA).hp.current, 32, 'boundary never applies HP directly');
    assert.equal(periodic(foeA).length, 1, 'periodic condition remains active after Tick 1');
    assert.equal(due().length, 1);

    const tick1 = due()[0];
    const tick1ResolveCmd = buildTickResolveCmd(tick1, [4]);
    const tick1ResolveRes = await ack(gm, 'actor_periodic_resolve', tick1ResolveCmd);
    assert.equal(tick1ResolveRes.success, true, JSON.stringify(tick1ResolveRes));
    assert.equal(pools(foeA).hp.current, 28, 'Tick 1 applied 4 damage (32 -> 28)');
    assert.equal(pools(pc).ap.current, 1, 'Tick 1 charges no AP');
    assert.equal(pools(pc).mana.current, 18, 'Tick 1 charges no mana');
    assert.equal(combat().currentTurnIndex, 2, 'no turn slip on tick resolution');
    assert.equal(combat().round, 1);
    assert.equal(clock().sequence, 2);
    assert.equal(due().length, 0);
    assert.ok((clock().resolvedTicks || []).includes(tick1.tickId));

    // Roster mutation: join Foe C at end -> B01 re-anchors dueSequence 5 -> 6, period 3 -> 4
    const clockIdBeforeRoster = clock().id;
    const joinFoeC = await ack(gm, 'actor_combat_roster', {
      ...baseCmd(),
      op: 'join',
      combatHash: actors.hash(combat()),
      expectedClock: { id: clock().id, sequence: clock().sequence },
      target: foeC,
      expectedTargetRevision: revision(foeC),
      targetState: 'bound',
      placement: { kind: 'end' },
      entry: { initiative: 11, d20Roll: 11 }
    });
    assert.equal(joinFoeC.success, true, JSON.stringify(joinFoeC));
    assert.deepEqual(combat().turnOrder.map(c => c.tokenId), ['pc', 'foeA', 'foeB', 'foeC']);
    assert.equal(combat().currentTurnIndex, 2, 'active cursor remains Foe B');
    assert.equal(clock().id, clockIdBeforeRoster);
    assert.equal(clock().sequence, 2, 'roster join does not advance turn sequence');
    const joinedEntry = combat().turnOrder.find(c => c.tokenId === 'foeC');
    assert.equal(joinedEntry.agility, 10, 'combatRoster.entryFor stamps authoritative agility');
    assert.equal(joinedEntry.agilityMod, 0);
    assert.deepEqual(
      [schedule(b01Record).dueSequence, schedule(b01Record).firstSequence, schedule(b01Record).firstOccurrence, schedule(b01Record).period],
      [6, 6, 2, 4],
      'B01 remaining tick re-anchored to dueSequence 6 with period 4'
    );

    // Negative controls on actor_combat_roster leave
    const beforeRosterRefusals = actors.clone(live().gameState);
    const leaveActiveRefused = await ack(gm, 'actor_combat_roster', {
      ...baseCmd(),
      op: 'leave',
      combatHash: actors.hash(combat()),
      expectedClock: { id: clock().id, sequence: clock().sequence },
      target: foeB,
      expectedTargetRevision: revision(foeB),
      targetState: 'bound'
    });
    assert.equal(leaveActiveRefused.success, false);
    assert.equal(leaveActiveRefused.code, 'combatant_has_turn');
    assert.deepEqual(live().gameState, beforeRosterRefusals);

    const leaveScheduledRefused = await ack(gm, 'actor_combat_roster', {
      ...baseCmd(),
      op: 'leave',
      combatHash: actors.hash(combat()),
      expectedClock: { id: clock().id, sequence: clock().sequence },
      target: foeA,
      expectedTargetRevision: revision(foeA),
      targetState: 'bound'
    });
    assert.equal(leaveScheduledRefused.success, false);
    assert.equal(leaveScheduledRefused.code, 'combatant_has_scheduled_effects');
    assert.deepEqual(leaveScheduledRefused.details?.recordIds, [b01Record.recordId]);
    assert.deepEqual(live().gameState, beforeRosterRefusals);

    // Leave Foe C -> B01 re-anchors back to dueSequence 5, period 3
    const leaveFoeC = await ack(gm, 'actor_combat_roster', {
      ...baseCmd(),
      op: 'leave',
      combatHash: actors.hash(combat()),
      expectedClock: { id: clock().id, sequence: clock().sequence },
      target: foeC,
      expectedTargetRevision: revision(foeC),
      targetState: 'bound'
    });
    assert.equal(leaveFoeC.success, true, JSON.stringify(leaveFoeC));
    assert.deepEqual(combat().turnOrder.map(c => c.tokenId), ['pc', 'foeA', 'foeB']);
    assert.equal(combat().currentTurnIndex, 2);
    assert.equal(clock().sequence, 2);
    assert.deepEqual(
      [schedule(b01Record).dueSequence, schedule(b01Record).firstSequence, schedule(b01Record).firstOccurrence, schedule(b01Record).period],
      [5, 5, 2, 3],
      'B01 remaining tick re-anchored cleanly back to dueSequence 5 with period 3'
    );

    // Socket reconnect (`owner` disconnects -> fresh `owner2` joins + `actor_snapshot`)
    owner.disconnect();
    const owner2 = server.connect({ token: 'owner' });
    clients.push(owner2);
    await once(owner2, 'connect');
    const owner2Joined = once(owner2, 'room_joined');
    owner2.emit('join_room', {
      roomId: room.id,
      playerName: 'Owner',
      password: '',
      character: { id: 'ilse', name: 'Ilse', class: 'Arcanoneer' }
    });
    await owner2Joined;
    server.players.get(owner2.id).character = { id: 'ilse', name: 'Ilse', class: 'Arcanoneer' };

    const reconnSnap = await ack(owner2, 'actor_snapshot', { roomId: room.id });
    assert.equal(reconnSnap.success, true, JSON.stringify(reconnSnap));
    assert.equal(reconnSnap.combat.effectLifecycle.sequence, 2);
    assert.equal(reconnSnap.combat.currentTurnIndex, 2);
    assert.equal(reconnSnap.combat.round, 1);
    assert.deepEqual(reconnSnap.combat.turnOrder.map(c => c.tokenId), ['pc', 'foeA', 'foeB']);
    assert.equal(reconnSnap.combat.turnOrder[0].currentActionPoints, 1);
    assert.equal(reconnSnap.combat.turnOrder[0].currentMana, 18);
    assert.equal(reconnSnap.combat.turnOrder[1].currentHp, 28);
    assert.ok((reconnSnap.combat.effectLifecycle.resolvedTicks || []).includes(tick1.tickId));

    // Fresh canonical `roomCheckpoint` build/decode into a new room instance
    const oldActionEpoch = actors.epoch(live());
    const built = codec.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    assert.equal(built.ok, true, JSON.stringify(built));
    const decoded = codec.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    const restoredRoom = {
      ...live(),
      gameState: { ...decoded.global, maps: decoded.maps, ...codec.deriveRootMirrors(decoded.maps) },
      checkpointRevision: 1
    };
    server.rooms.set(room.id, restoredRoom);

    const newActionEpoch = actors.epoch(live());
    assert.notEqual(newActionEpoch, oldActionEpoch, 'new room instance has a fresh actionEpoch');
    assert.deepEqual(
      [schedule(b01Record).dueSequence, schedule(b01Record).firstSequence, schedule(b01Record).firstOccurrence, schedule(b01Record).period],
      [5, 5, 2, 3],
      're-anchored B01 schedule survives canonical checkpoint restore'
    );

    // Tick 1 exact `commandId` replay succeeds in restored runtime with zero double damage
    const tick1ReplayAfterRestore = await ack(gm, 'actor_periodic_resolve', tick1ResolveCmd);
    assert.equal(tick1ReplayAfterRestore.success, true, JSON.stringify(tick1ReplayAfterRestore));
    assert.deepEqual(tick1ReplayAfterRestore.receipt, tick1ResolveRes.receipt);
    assert.equal(pools(foeA).hp.current, 28, 'Tick 1 replay after checkpoint restore never double-applies');

    // New command on stale pre-restore epoch refuses with `outcome_unknown` (0 mutation)
    const beforeStaleEpoch = actors.clone(live().gameState);
    const staleEpochRefused = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance', oldActionEpoch));
    assert.equal(staleEpochRefused.success, false);
    assert.equal(staleEpochRefused.code, 'outcome_unknown');
    assert.deepEqual(live().gameState, beforeStaleEpoch);

    // New command on fresh epoch targeting already-resolved Tick 1 refuses with `tick_already_resolved`
    const tick1RepeatRefused = await ack(gm, 'actor_periodic_resolve', buildTickResolveCmd(tick1, [4]));
    assert.equal(tick1RepeatRefused.success, false);
    assert.equal(tick1RepeatRefused.code, 'tick_already_resolved');
    assert.equal(pools(foeA).hp.current, 28);

    const restoredSnap = await ack(owner2, 'actor_snapshot', { roomId: room.id });
    assert.equal(restoredSnap.success, true);
    assert.equal(restoredSnap.actionEpoch, newActionEpoch);

    proof.turn3 = {
      activeToken: combat().turnOrder[combat().currentTurnIndex].tokenId,
      sequence: clock().sequence,
      tick1: { tickId: tick1.tickId, occurrence: 1, of: 2, final: false, rollTotal: 4, foeAHpAfter: 28 },
      rosterJoinSchedule: { dueSequence: 6, period: 4 },
      rosterRefusals: [leaveActiveRefused.code, leaveScheduledRefused.code],
      rosterLeaveSchedule: { dueSequence: 5, period: 3 },
      reconnectVerified: true,
      checkpointEpochChanged: oldActionEpoch !== newActionEpoch,
      tick1ReplayAfterRestoreMatched: true,
      staleEpochCode: staleEpochRefused.code,
      tick1RepeatCode: tick1RepeatRefused.code
    };

    // -------------------------------------------------------------------------
    // ROUND 2 (seq 3 -> 4 -> 5):
    //   - Grant +1 temp AP to Ilse before round wrap so temp AP preservation is proven
    //   - `seq 2 -> 3`: round wrap to Ilse (round 2, idx 0); boundary preserves AP {1, temp 1}
    //   - Unauthorized AP edit refused; authorized AP recovery restores 1 -> 4 preserving temp AP 1
    //   - `seq 3 -> 4`: Foe A active (0 ticks)
    //   - `seq 4 -> 5`: Foe B active -> B01 Tick 2 final (`2 of 2`) + automatic condition removal
    //     + `actor_periodic_resolve(apply)` (`Foe A` HP 28 -> 23, no extra charge, no turn slip)
    // -------------------------------------------------------------------------
    const tempBoonRes = await ack(gm, 'actor_consequence', {
      ...baseCmd(),
      actors: [{ ref: pc, expectedRevision: revision(pc), finalResources: { ap: { current: 1, temp: 1 } } }],
      adjudication: {
        definitionId: 'gm-temp-ap-boon',
        definitionVersionOrHash: 'manual-gm-ruling',
        chosenResult: 'Temporary AP (+1) granted before Round 2 wrap',
        finalAmount: 1,
        adjustmentReason: 'Verify temp AP survives round wrap and turn-start AP recovery'
      }
    });
    assert.equal(tempBoonRes.success, true, JSON.stringify(tempBoonRes));
    assert.deepEqual([pools(pc).ap.current, pools(pc).ap.temp], [1, 1]);

    // Round wrap: seq 2 -> 3 (Foe B -> Ilse, Round 1 -> Round 2)
    const adv3Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv3Res.success, true, JSON.stringify(adv3Res));
    assert.equal(combat().currentTurnIndex, 0);
    assert.equal(combat().round, 2);
    assert.equal(clock().sequence, 3);
    assert.equal(ticksOf(adv3Res).length, 0);
    assert.deepEqual([pools(pc).ap.current, pools(pc).ap.temp], [1, 1], 'C4 boundary leaves AP and temp AP untouched');

    // Unauthorized observer cannot perform AP recovery on Ilse
    const unauthRecovery = await ack(observer, 'actor_consequence', {
      ...baseCmd(),
      actors: [{ ref: pc, expectedRevision: revision(pc), finalResources: { ap: { current: 4, temp: 1 } } }]
    });
    assert.equal(unauthRecovery.success, false);
    assert.equal(unauthRecovery.code, 'authorization_required');
    assert.deepEqual([pools(pc).ap.current, pools(pc).ap.temp], [1, 1]);

    // Authorized AP recovery by controller (owner2): current AP 1 -> 4, preserving temp AP 1
    const recoveryRes = await ack(owner2, 'actor_consequence', {
      ...baseCmd(),
      actors: [{ ref: pc, expectedRevision: revision(pc), finalResources: { ap: { current: 4, temp: 1 } } }],
      adjudication: {
        definitionId: 'turn-ap-recovery',
        definitionVersionOrHash: 'prism-turn-ap:v1',
        chosenResult: 'Round 2 turn-start AP recovery to max (4), preserving temp AP (1)',
        finalAmount: 4,
        adjustmentReason: 'Authorized Prism turn-start AP recovery'
      }
    });
    assert.equal(recoveryRes.success, true, JSON.stringify(recoveryRes));
    assert.equal(pools(pc).ap.current, 4, 'Ilse AP recovered 1 -> 4');
    assert.equal(pools(pc).ap.temp, 1, 'temp AP preserved across recovery');
    assert.equal(pools(pc).mana.current, 18, 'mana untouched by AP recovery');
    assert.equal(combat().turnOrder[0].currentActionPoints, 4, 'turnOrder AP mirror synced');

    // seq 3 -> 4 (Foe A active, Round 2, 0 ticks)
    const adv4Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv4Res.success, true, JSON.stringify(adv4Res));
    assert.equal(combat().currentTurnIndex, 1);
    assert.equal(combat().round, 2);
    assert.equal(clock().sequence, 4);
    assert.equal(ticksOf(adv4Res).length, 0);
    assert.equal(periodic(foeA).length, 1);

    // seq 4 -> 5 (Foe B active, Round 2 -> B01 Tick 2 final + condition removal)
    const adv5Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv5Res.success, true, JSON.stringify(adv5Res));
    assert.equal(combat().currentTurnIndex, 2);
    assert.equal(combat().round, 2);
    assert.equal(clock().sequence, 5);

    const tick2Summary = ticksOf(adv5Res);
    assert.equal(tick2Summary.length, 1, 'B01 Tick 2 final recorded at Foe A turn-end boundary');
    assert.deepEqual(
      [tick2Summary[0].occurrence, tick2Summary[0].of, tick2Summary[0].final],
      [2, 2, true]
    );
    assert.deepEqual(chosen(adv5Res).expired, [b01Record.recordId], 'final boundary expires B01 condition atomically');
    assert.equal(periodic(foeA).length, 0, 'periodic condition removed from Foe A');
    assert.ok((clock().endedPeriodic || []).includes(b01Record.recordId));
    assert.equal(pools(foeA).hp.current, 28, 'boundary never applies HP directly');
    assert.equal(due().length, 1);

    const tick2 = due()[0];
    assert.equal(tick2.final, true);
    const tick2ResolveRes = await ack(gm, 'actor_periodic_resolve', buildTickResolveCmd(tick2, [5]));
    assert.equal(tick2ResolveRes.success, true, JSON.stringify(tick2ResolveRes));
    assert.equal(pools(foeA).hp.current, 23, 'Tick 2 applied 5 damage (28 -> 23)');
    assert.equal(due().length, 0);
    assert.deepEqual(pools(pc).ap, { current: 4, temp: 1, max: 4 }, 'no extra AP charge on Tick 2');
    assert.equal(pools(pc).mana.current, 18, 'no extra mana charge on Tick 2');
    assert.equal(combat().currentTurnIndex, 2, 'no turn slip on Tick 2 resolution');
    assert.equal(combat().round, 2);
    assert.equal(clock().sequence, 5);

    proof.round2 = {
      roundWrapSeq: 3,
      apRecovery: { before: { current: 1, temp: 1 }, after: { current: pools(pc).ap.current, temp: pools(pc).ap.temp } },
      unauthRecoveryCode: unauthRecovery.code,
      tick2: { tickId: tick2.tickId, occurrence: 2, of: 2, final: true, rollTotal: 5, foeAHpAfter: 23 },
      conditionRemovedAtFinalBoundary: true
    };

    // -------------------------------------------------------------------------
    // ROUND 3 (seq 6 -> 7 -> 8):
    //   - Round wrap to Ilse (round 3, idx 0, seq 6) with 0 phantom ticks
    //   - Continue past Foe A's next turn-end boundary (seq 8) to confirm 0 phantom ticks
    // -------------------------------------------------------------------------
    const adv6Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv6Res.success, true, JSON.stringify(adv6Res));
    assert.equal(combat().currentTurnIndex, 0);
    assert.equal(combat().round, 3);
    assert.equal(clock().sequence, 6);
    assert.equal(ticksOf(adv6Res).length, 0, '0 phantom ticks at Round 3 wrap');
    assert.equal(due().length, 0);
    assert.equal(Object.keys(clock().schedules || {}).length, 0);

    const adv7Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv7Res.success, true);
    assert.equal(ticksOf(adv7Res).length, 0);
    const adv8Res = await ack(gm, 'actor_turn_boundary', boundaryCmd('advance'));
    assert.equal(adv8Res.success, true);
    assert.equal(clock().sequence, 8);
    assert.equal(ticksOf(adv8Res).length, 0, '0 phantom ticks past expired Foe A turn-end');
    assert.equal(due().length, 0);
    assert.equal(periodic(foeA).length, 0);
    assert.equal(pools(foeA).hp.current, 23);

    proof.round3 = {
      wrapRound: 3,
      wrapSequence: 6,
      verifiedThroughSequence: clock().sequence,
      phantomTicks: 0,
      remainingSchedules: Object.keys(clock().schedules || {}).length,
      finalFoeAHp: pools(foeA).hp.current,
      finalIlsePools: pools(pc)
    };

    // Final structural proof assertion
    assert.deepEqual(
      [proof.turn1.b01ApAfter, proof.turn1.b01ManaAfter, proof.turn3.tick1.foeAHpAfter, proof.round2.tick2.foeAHpAfter, proof.round3.phantomTicks],
      [1, 18, 28, 23, 0]
    );
  });

  it('re-sorts combat_started after server-side Heightened Senses passive (+2), preserves non-zero cursor, and separates agilityMod on roster join', async() => {
    // Configure Ilse with AGI 14 (base mod +2) and activate Heightened Senses (+2 passive -> initiativeMod +4)
    token(pc).character.stats.agility = 14;
    token(pc).character.stats.initiativeMod = 2;
    token(pc).character.skillRanks = { perception: 'NOVICE' };

    const activated = await ack(gm, 'actor_passive_activate', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: live().gameState.passiveLedger?.revision || 0,
      target: pc,
      passiveId: 'heightened-senses',
      sourceRecordId: 'skill_perception_heightened_senses'
    });
    assert.equal(activated.success, true, JSON.stringify(activated));
    assert.equal(activated.status, 'active');

    // Client sends Foe B (15, AGI 12), Foe A (15, AGI 14), Ilse (d20Roll 12, pre-passive init 14).
    // Server recomputes Ilse = 12 + (2 + 2) = 16, sorts [Ilse (16), Foe A (15, AGI 14), Foe B (15, AGI 12)],
    // and re-anchors requested non-zero currentTurnIndex: 1 (Foe A -> index 1; or test Foe B at index 0 vs 2).
    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      currentTurnIndex: 0,
      round: 1,
      turnOrder: [
        { tokenId: 'foeB', actorRef: foeB, name: 'Foe B', initiative: 15 },
        { tokenId: 'foeA', actorRef: foeA, name: 'Foe A', initiative: 15 },
        { tokenId: 'pc', actorRef: pc, name: 'Ilse', isCharacterToken: true, d20Roll: 12, initiative: 14 }
      ]
    });
    assert.equal(started.success, true, JSON.stringify(started));
    assert.deepEqual(
      combat().turnOrder.map(c => [c.tokenId, c.initiative, c.agility]),
      [['pc', 16, 14], ['foeA', 15, 14], ['foeB', 15, 12]]
    );
    assert.equal(combat().turnOrder[0].initiativeMod, 4);
    assert.equal(combat().turnOrder[0].passiveApplied, true);
    assert.equal(combat().currentTurnIndex, 0);

    // Restart with non-zero requestedIndex pointing to Foe B (input index 2 -> sorted index 2, or input index 1 -> Foe B moves to index 2)
    assert.equal((await ack(gm, 'combat_ended', { roomId: room.id })).success, true);
    const startedNonZero = await ack(gm, 'combat_started', {
      roomId: room.id,
      currentTurnIndex: 1,
      round: 1,
      turnOrder: [
        { tokenId: 'foeA', actorRef: foeA, name: 'Foe A', initiative: 15 },
        { tokenId: 'foeB', actorRef: foeB, name: 'Foe B', initiative: 15 },
        { tokenId: 'pc', actorRef: pc, name: 'Ilse', isCharacterToken: true, d20Roll: 12, initiative: 14 }
      ]
    });
    assert.equal(startedNonZero.success, true, JSON.stringify(startedNonZero));
    assert.deepEqual(combat().turnOrder.map(c => c.tokenId), ['pc', 'foeA', 'foeB']);
    assert.equal(combat().currentTurnIndex, 2, 'non-zero requestedIndex preserves Foe B after passive re-sort');

    // Combat roster join with active Heightened Senses keeps agility (14) & agilityMod (2) separate from initiativeMod (4)
    assert.equal((await ack(gm, 'combat_ended', { roomId: room.id })).success, true);
    assert.equal((await ack(gm, 'combat_started', {
      roomId: room.id,
      currentTurnIndex: 0,
      round: 1,
      turnOrder: [
        { tokenId: 'foeA', actorRef: foeA, name: 'Foe A', initiative: 15 },
        { tokenId: 'foeB', actorRef: foeB, name: 'Foe B', initiative: 12 }
      ]
    })).success, true);

    const joinedPc = await ack(gm, 'actor_combat_roster', {
      ...baseCmd(),
      op: 'join',
      combatHash: actors.hash(combat()),
      expectedClock: null,
      target: pc,
      expectedTargetRevision: revision(pc),
      targetState: 'bound',
      placement: { kind: 'before', ref: foeA },
      entry: { initiative: 14, d20Roll: 12 }
    });
    assert.equal(joinedPc.success, true, JSON.stringify(joinedPc));
    const pcEntry = combat().turnOrder.find(c => c.tokenId === 'pc');
    assert.equal(pcEntry.agility, 14);
    assert.equal(pcEntry.agilityMod, 2);
    assert.equal(pcEntry.initiativeMod, 4);
    assert.equal(pcEntry.initiative, 16);
    assert.equal(pcEntry.passiveApplied, true);
  });
});
