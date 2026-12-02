/**
 * Plaguebringer Signed Class Loop Slice — Server Production Stack Test
 *
 * Exercises the real socket middleware, actor binding, relationship checks,
 * authored ability compiler/registry, M5+M4A attribute-scaled composed Blight
 * direct+periodic execution, target turn boundary ticks, counted expiry after
 * 2 target turns, command replay idempotency, roomCheckpoint + actor_recovery
 * reconnect persistence, and fail-closed refusal of unapproved
 * virulenceCultivation class payments and CARDS.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const definitions = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const checkpoint = require('../services/roomCheckpoint');
const roomAccess = require('../services/roomAccessService');
const classResourceRuntime = require('../shared/services/classResourceRuntime');
const randomOutcome = require('../shared/services/randomOutcome');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const profile = require('../shared/services/sharedConditionProfile');
const timing = require('../shared/services/sharedEffectTiming');

const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
const ack = (socket, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error(`ACK timeout: ${event}`)), 5000);
  socket.emit(event, payload, (response) => {
    clearTimeout(timer);
    resolve(response);
  });
});

function plaguebringerBlightCurseRecord({
  name = 'Wasting Blight Curse',
  nowFormula = '1d6 + intelligence',
  periodicFormula = '1d6',
  occurrences = 2,
  ap = 1,
  mana = 2,
  restriction = 'enemy'
} = {}) {
  const authoredCondition = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'periodic',
    periodicKind: 'damage',
    periodicFormula,
    periodicDamageType: 'blight',
    tickRoll: 'each-tick',
    label: 'Wasting Blight',
    expiryPolicy: 'target-start-count',
    occurrences,
    durationText: '2 target turn starts',
    gmNote: 'GM resolves eligibility, range and any save before confirming success.'
  };
  const draft = {
    name,
    description: 'Immediate intelligence-scaled blight plus each-tick periodic blight.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'control'],
    damageConfig: {
      damageType: 'direct',
      elementType: 'blight',
      formula: nowFormula,
      resolution: 'DICE'
    },
    controlConfig: { authoredCondition },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: [restriction]
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return {
    ...actors.clone(draft),
    authoredDraft: draft,
    authoredDefinitionId: uuid()
  };
}

function rollFor(formula, faces) {
  const r = pure.readFormula(formula);
  const dice = [{ sides: r.dice[0].sides, faces }];
  return {
    mode: 'physical',
    dice,
    constant: r.constant,
    reading: r.reading,
    total: faces.reduce((sum, face) => sum + face, r.constant)
  };
}

describe('Plaguebringer Blight loop (composed intelligence-scaled immediate + counted periodic) — production handlers', function () {
  this.timeout(20000);

  let server;
  let room;
  let gm;
  let owner;
  let observer;
  let writer;
  let ownerUid;
  let pc;
  let target;
  let neutralTarget;
  const extraClients = [];

  beforeEach(async () => {
    extraClients.length = 0;
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();

    for (const event of [
      'actor_bind',
      'actor_snapshot',
      'actor_consequence',
      'actor_authored_admit',
      'actor_authored_revoke',
      'actor_spell_prepare_creature',
      'actor_spell_approve',
      'actor_spell_withdraw',
      'actor_turn_boundary',
      'actor_periodic_resolve',
      'combat_started',
      'combat_ended',
      'actor_relationship_set',
      'actor_spell_list',
      'actor_recovery'
    ]) {
      server.setEventLimits(event, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    const gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    const observerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    for (const role of ['owner', 'observer']) {
      const sock = server.connect({ token: role });
      await once(sock, 'connect');
      const joined = once(sock, 'room_joined');
      sock.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await joined;
      if (role === 'owner') owner = sock;
      else observer = sock;
    }

    server.setCharacterOwner('pb-char', ownerUid);
    const map = () => server.rooms.get(room.id).gameState.maps.default;

    for (const id of ['target', 'neutral']) {
      const creature = {
        id,
        name: id === 'target' ? 'Blighted Raider' : 'Neutral Bystander',
        creatureId: `cre-${id}`,
        stats: { maxHp: 40, maxMana: 10, maxAP: 6, speed: 30 },
        state: {
          currentHp: 40,
          currentMana: 10,
          currentActionPoints: 6,
          tempHealth: id === 'target' ? 2 : 0,
          tempMana: 0,
          tempActionPoints: 0,
          conditions: []
        }
      };
      map().tokens[id] = creature;
      const bound = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
        snapshotHash: actors.hash(creature)
      });
      assert.equal(bound.success, true, JSON.stringify(bound));
      if (id === 'target') target = bound.ref;
      else neutralTarget = bound.ref;
    }

    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'pb-char',
        name: 'Vespera',
        class: 'Plaguebringer',
        stats: { intelligence: 14, spirit: 11 },
        health: { current: 24, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'virulenceCultivation',
          virulence: 0,
          current: 0,
          max: 100,
          afflictions: 0
        }
      },
      state: { conditions: [] }
    };
    const pcBound = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: {
        kind: 'character',
        roomId: room.id,
        mapId: 'default',
        tokenId: 'pc',
        ownerUid,
        characterId: 'pb-char'
      },
      snapshotHash: actors.hash(map().characterTokens.pc)
    });
    assert.equal(pcBound.success, true, JSON.stringify(pcBound));
    pc = pcBound.ref;

    const enemyRel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: target }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(enemyRel.success, true, JSON.stringify(enemyRel));
  });

  afterEach(async () => {
    for (const sock of extraClients) {
      try { sock.disconnect(); } catch (_) {}
    }
    gm.disconnect();
    owner.disconnect();
    observer.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = (ref) => actors.locate(live(), ref).token;
  const base = () => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });
  const entryFor = (ref) => installed.list(live()).entries.find((e) => pure.actionId(e.definitionRef) === pure.actionId(ref));
  const hp = (ref) => {
    const v = actors.resources(token(ref), ref.kind).hp;
    return { current: v.current, temp: v.temp };
  };
  const pools = (ref) => actors.clone(actors.resources(token(ref), ref.kind));
  const periodic = (ref) => token(ref).state.conditions.filter(profile.isPeriodicTick);
  const due = () => timing.dueTicks(live().gameState.combat);
  const chosen = (r) => JSON.parse(r.receipt.adjudication.chosenResult);
  const receiptsFor = (commandId) => actors.ledger(live()).receipts.filter((x) => x.commandId === commandId);

  async function startCombat(order = [pc, target]) {
    const r = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: order.map((ref) => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(r.success, true, JSON.stringify(r));
    const adopted = await ack(gm, 'actor_turn_boundary', {
      ...base(),
      mode: 'adopt',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: null
    });
    assert.equal(adopted.success, true, JSON.stringify(adopted));
  }

  async function advanceTurn() {
    const cmd = {
      ...base(),
      mode: 'advance',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: {
        id: live().gameState.combat.effectLifecycle.id,
        sequence: live().gameState.combat.effectLifecycle.sequence
      }
    };
    const r = await ack(gm, 'actor_turn_boundary', cmd);
    assert.equal(r.success, true, JSON.stringify(r));
    return { cmd, r, result: chosen(r) };
  }

  async function admitPlaguebringerSpell(record) {
    const r = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: 1,
      classId: 'plaguebringer'
    });
    assert.equal(r.success, true, JSON.stringify(r));
    return r.definitionRef;
  }

  function spellOf(e) {
    const d = e.canonicalDefinition;
    return {
      definitionId: pure.actionId(e.definitionRef),
      definitionHash: `${e.descriptor.capabilityId}/${e.definitionRef.definitionHash}`,
      name: d.name,
      kind: 'effect',
      damageTypes: d.effects.direct?.damageTypes || []
    };
  }

  function blightApproval(ref, { t = target, faces = [[5]] } = {}) {
    const e = entryFor(ref);
    const d = e.canonicalDefinition;
    const f = d.effects.direct.formula;
    const names = pure.formulaAttributes(f);
    const stats = token(pc).character.stats;
    const rollAttributes = Object.fromEntries(names.map((name) => [name, stats[name]]));
    const reading = pure.readScaledFormula(f, rollAttributes);
    assert.equal(reading.supported, true, reading.reason);
    const dice = reading.dice.map((g, i) => ({
      sides: g.sides,
      faces: (faces && faces[i]) || Array(g.count).fill(1)
    }));
    const projected = roomAccess.projectTokenForClient(token(pc));
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: t,
      spell: spellOf(e),
      roll: {
        mode: 'physical',
        dice,
        constant: reading.constant,
        reading: reading.reading,
        total: dice.reduce((sum, g) => sum + g.faces.reduce((a, b) => a + b, 0), reading.constant)
      },
      price: e.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(d),
      rollAttributes,
      formulaSourceRevision: token(pc).state.actorContract.revision,
      formulaSourceHash: actors.hash({
        character: projected.character,
        conditions: projected.state?.conditions || []
      })
    };
  }

  function buildCastCommand(approval) {
    const casterPools = actors.resources(token(approval.source), 'character');
    const pay = {};
    for (const poolKey of ['ap', 'mana']) {
      if (approval.price[poolKey]) {
        pay[poolKey] = payments.tempFirst(casterPools[poolKey].current, casterPools[poolKey].temp, approval.price[poolKey]);
      }
    }
    const finalAmount = approval.roll.total;
    const hpState = actors.resources(token(approval.target), approval.target.kind).hp;
    const fromTemp = Math.min(hpState.temp, finalAmount);
    const plan = effect.conditionPlan(approval, token(approval.target).state.conditions || []);
    assert.ok(Array.isArray(plan.ops), JSON.stringify(plan));
    const resolved = {
      gmConfirmed: true,
      timing: approval.effectTerms.timing,
      timingNote: 'GM ruling: enemy target within 30 ft; blight curse takes hold',
      evidence: 'PRIVATE GM blight ruling'
    };
    return {
      ...base(),
      source: approval.source,
      target: approval.target,
      approval: {
        approvalId: approval.approvalId,
        contentHash: actors.hash(approval)
      },
      actors: [
        {
          ref: approval.source,
          expectedRevision: token(approval.source).state.actorContract.revision,
          finalResources: pay
        },
        {
          ref: approval.target,
          expectedRevision: token(approval.target).state.actorContract.revision,
          finalResources: {
            hp: {
              current: Math.max(0, hpState.current - (finalAmount - fromTemp)),
              temp: hpState.temp - fromTemp
            }
          },
          conditions: plan.ops
        }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        finalAmount,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(approval, resolved, plan.combination || null))
      }
    };
  }

  it('executes attribute-scaled Blight immediate + 2-tick periodic loop, replay idempotency, checkpoint & actor_recovery persistence', async () => {
    await startCombat([pc, target]);

    const rec = plaguebringerBlightCurseRecord();
    const compiled = pure.definitionFromWizard(actors.clone(rec), {
      roomId: room.id,
      definitionVersion: 1,
      classId: 'plaguebringer'
    });
    assert.equal(compiled.ok, true, JSON.stringify(compiled));
    assert.equal(compiled.definition.binding.classId, 'plaguebringer');
    assert.deepEqual(compiled.definition.effects.direct, {
      kind: 'damage',
      formula: '1d6 + intelligence',
      damageTypes: ['blight']
    });
    assert.equal(compiled.definition.effects.condition.kind, 'periodic');
    assert.equal(compiled.definition.effects.condition.tickRoll, 'each-tick');
    assert.deepEqual(compiled.definition.effects.condition.tick, {
      kind: 'damage',
      formula: '1d6',
      damageTypes: ['blight']
    });
    assert.equal(compiled.definition.timing.expiryPolicy, 'target-start-count');
    assert.equal(compiled.definition.timing.occurrences, 2);
    assert.equal(
      definitions.compileDefinition(compiled.definition).descriptor.compilerVersion,
      'p14-m5-composition-formula-1'
    );

    const ref = await admitPlaguebringerSpell(rec);

    // Enemy relationship enforced: neutral creature target is refused before approval registers.
    const neutralBefore = actors.clone(live().gameState);
    const neutralRefusal = await ack(owner, 'actor_spell_approve', blightApproval(ref, { t: neutralTarget, faces: [[4]] }));
    assert.equal(neutralRefusal.success, false);
    assert.equal(neutralRefusal.code, 'target_relationship_mismatch', JSON.stringify(neutralRefusal));
    assert.deepEqual(live().gameState, neutralBefore);

    // Owner approves bound to intelligence=14, formulaSourceRevision & formulaSourceHash.
    const approval = blightApproval(ref, { t: target, faces: [[5]] });
    assert.deepEqual(approval.rollAttributes, { intelligence: 14 });
    assert.equal(approval.roll.constant, 14);
    assert.equal(approval.roll.total, 19); // 5 + 14
    assert.match(approval.roll.reading, /^1d6 \+ intelligence → 1d6 \+ 14/);

    const preApproveState = actors.clone(live().gameState);
    const approveAck = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(approveAck.code, 'awaiting_gm', JSON.stringify(approveAck));
    assert.deepEqual(live().gameState, preApproveState, 'owner approval alone mutates nothing');

    // GM confirms -> 1 AP, 2 Mana deducted; target loses 2 temp + 17 HP = 19 total; 1 periodic condition installed.
    const beforePools = pools(pc);
    const castCmd = buildCastCommand(approval);
    const castRes = await ack(gm, 'actor_consequence', castCmd);
    assert.equal(castRes.success, true, JSON.stringify(castRes));
    assert.equal(receiptsFor(castCmd.commandId).length, 1);

    const paidPools = pools(pc);
    assert.equal(paidPools.ap.current, beforePools.ap.current - 1);
    assert.equal(paidPools.mana.current, beforePools.mana.current - 2);
    assert.deepEqual(hp(target), { current: 23, temp: 0 }, '19 immediate blight removes 2 temp first, then 17 HP (40 -> 23)');
    assert.equal(periodic(target).length, 1);
    assert.equal(periodic(target)[0].overTimeFormula, '1d6');
    assert.equal(periodic(target)[0].clockOccurrences, 2);
    assert.equal(due().length, 0);
    assert.equal(chosen(castRes).roll.total, 19);

    // Replay idempotency on the cast command applies payment, HP and condition once only.
    const castReplay = await ack(gm, 'actor_consequence', castCmd);
    assert.equal(castReplay.success, true, JSON.stringify(castReplay));
    assert.deepEqual(castReplay.receipt, castRes.receipt);
    assert.equal(receiptsFor(castCmd.commandId).length, 1);
    assert.deepEqual(hp(target), { current: 23, temp: 0 });
    assert.deepEqual(pools(pc), paidPools);
    assert.equal(periodic(target).length, 1);

    // Checkpoint roundtrip while the periodic condition is live on target.
    const builtCp = checkpoint.buildCheckpointDocuments({
      roomId: room.id,
      gameState: live().gameState,
      revision: 1
    });
    assert.equal(builtCp.ok, true, JSON.stringify(builtCp));
    const hydrated = checkpoint.hydrateSnapshotToGameState({
      global: JSON.parse(builtCp.global.data.snapshotJson),
      maps: Object.fromEntries(builtCp.maps.map((doc) => [doc.mapId, JSON.parse(doc.data.snapshotJson)])),
      mapIds: builtCp.mapIds
    });
    assert.equal(hydrated.maps.default.characterTokens.pc.character.actionPoints.current, 3);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.mana.current, 8);
    assert.equal(hydrated.maps.default.tokens.target.state.currentHp, 23);
    assert.equal(hydrated.maps.default.tokens.target.state.conditions.length, 1);
    assert.equal(definitions.validateRegistrySnapshot(hydrated.authoredSpellRegistry).ok, true);

    // Target turn boundary 1 (pc -> target start): triggers tick 1/2 (1d6 blight, each-tick).
    const b1 = await advanceTurn();
    assert.equal(b1.result.ticks.length, 1);
    assert.equal(b1.result.ticks[0].occurrence, 1);
    assert.equal(b1.result.ticks[0].final, false);
    assert.equal(due().length, 1);
    const tick1 = due()[0];
    assert.deepEqual(tick1.tick, { kind: 'damage', formula: '1d6', damageType: 'blight' });
    assert.equal(periodic(target).length, 1);

    // GM resolves tick 1 with [4] blight damage.
    const tick1Cmd = {
      ...base(),
      tickId: tick1.tickId,
      mode: 'apply',
      expectedRevision: token(target).state.actorContract.revision,
      roll: rollFor('1d6', [4]),
      finalAmount: 4,
      adjustmentReason: ''
    };
    const tick1Res = await ack(gm, 'actor_periodic_resolve', tick1Cmd);
    assert.equal(tick1Res.success, true, JSON.stringify(tick1Res));
    assert.deepEqual(hp(target), { current: 19, temp: 0 });
    assert.deepEqual(pools(pc), paidPools, 'no recurring AP/Mana cost on tick');

    // Replay idempotency on periodic tick resolution.
    const tick1Replay = await ack(gm, 'actor_periodic_resolve', tick1Cmd);
    assert.equal(tick1Replay.success, true, JSON.stringify(tick1Replay));
    assert.deepEqual(hp(target), { current: 19, temp: 0 });

    // Advance past target's turn (target -> pc): no tick due on caster's turn start.
    const b2 = await advanceTurn();
    assert.equal(b2.result.ticks, undefined);
    assert.equal(due().length, 0);

    // Target turn boundary 2 (pc -> target start): triggers tick 2/2 (final) and expires condition cleanly.
    const b3 = await advanceTurn();
    assert.equal(b3.result.ticks.length, 1);
    assert.equal(b3.result.ticks[0].occurrence, 2);
    assert.equal(b3.result.ticks[0].final, true);
    assert.deepEqual(b3.result.expired, [approval.approvalId]);
    assert.equal(periodic(target).length, 0, 'counted expiry removes periodic condition after 2 target turn starts');

    const tick2 = due()[0];
    const tick2Res = await ack(gm, 'actor_periodic_resolve', {
      ...base(),
      tickId: tick2.tickId,
      mode: 'apply',
      expectedRevision: token(target).state.actorContract.revision,
      roll: rollFor('1d6', [6]),
      finalAmount: 6,
      adjustmentReason: ''
    });
    assert.equal(tick2Res.success, true, JSON.stringify(tick2Res));
    assert.deepEqual(hp(target), { current: 13, temp: 0 });

    // Future turns produce zero extra ticks after counted expiry.
    for (let i = 0; i < 3; i += 1) {
      const next = await advanceTurn();
      assert.equal(next.result.ticks, undefined);
      assert.equal(due().length, 0);
    }

    // Reconnect persistence via actor_recovery (and observer denial).
    const observerRecovery = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(observerRecovery.success, false);
    assert.equal(observerRecovery.code, 'forbidden');

    owner.disconnect();
    const reconnected = server.connect({ token: 'owner' });
    extraClients.push(reconnected);
    await once(reconnected, 'connect');
    const rejoined = once(reconnected, 'room_joined');
    reconnected.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    const joinPayload = await rejoined;
    assert.equal(joinPayload.room.id, room.id);

    const recovered = await ack(reconnected, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(recovered.success, true, JSON.stringify(recovered));
    assert.equal(recovered.recovery.rawToken.character.class, 'Plaguebringer');
    assert.equal(recovered.recovery.rawToken.character.actionPoints.current, 3);
    assert.equal(recovered.recovery.rawToken.character.mana.current, 8);
    assert.deepEqual(recovered.recovery.rawToken.character.classResource, {
      type: 'virulenceCultivation',
      virulence: 0,
      current: 0,
      max: 100,
      afflictions: 0
    });
  });

  it('fails closed on unapproved virulenceCultivation class payments and CARDS under Plaguebringer', async () => {
    await startCombat([pc, target]);

    const pbCatalog = classResourceRuntime.getCatalogEntryForClass('plaguebringer');
    assert.equal(pbCatalog.signed, false);
    assert.equal(classResourceRuntime.getSignedAdapter('virulenceCultivation'), null);

    // 1. Refuse virulenceCultivation in actor_spell_approve (unsupported_class_payment)
    const ref = await admitPlaguebringerSpell(plaguebringerBlightCurseRecord());
    const badPaymentApproval = {
      ...blightApproval(ref, { t: target, faces: [[3]] }),
      classPayment: {
        domain: 'virulenceCultivation',
        before: { type: 'virulenceCultivation', virulence: 30 },
        after: { type: 'virulenceCultivation', virulence: 20 },
        price: { cost: 10, gain: 0 }
      }
    };
    const stateBeforeApproval = actors.clone(live().gameState);
    const badApproveAck = await ack(owner, 'actor_spell_approve', badPaymentApproval);
    assert.equal(badApproveAck.success, false);
    assert.equal(badApproveAck.code, 'unsupported_class_payment', JSON.stringify(badApproveAck));
    assert.deepEqual(live().gameState, stateBeforeApproval);

    // 2. Refuse virulenceCultivation event & recovery modes on actor_consequence (unsupported_class_payment)
    for (const classPayment of [
      {
        mode: 'event',
        domain: 'virulenceCultivation',
        event: { kind: 'cultivation_gained', amount: 15 },
        before: { type: 'virulenceCultivation', virulence: 0 },
        after: { type: 'virulenceCultivation', virulence: 15 }
      },
      {
        mode: 'recovery',
        domain: 'virulenceCultivation',
        recovery: { boundary: 'short_rest' },
        before: { type: 'virulenceCultivation', virulence: 50 },
        after: { type: 'virulenceCultivation', virulence: 0 }
      }
    ]) {
      const before = actors.clone(live().gameState);
      const res = await ack(gm, 'actor_consequence', {
        ...base(),
        actors: [
          {
            ref: pc,
            expectedRevision: token(pc).state.actorContract.revision,
            classPayment
          }
        ],
        adjudication: {
          definitionId: 'pb-unsigned-check',
          definitionVersionOrHash: 'unsigned-virulence-check',
          finalAmount: 0,
          adjustmentReason: '',
          chosenResult: 'should fail closed'
        }
      });
      assert.equal(res.success, false);
      assert.equal(res.code, 'unsupported_class_payment', JSON.stringify(res));
      assert.deepEqual(live().gameState, before);
    }

    // 3. Refuse CARDS outcome spell compilation and forged card draw payloads (card_rules_unsettled)
    const cardDraft = {
      name: 'Wildcard Plague Draw',
      description: 'Should fail closed while N6-CARDS rules are unsettled.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE' },
      effectTypes: [],
      rollableTable: {
        enabled: true,
        name: 'Wildcard Deck',
        resolutionType: 'CARDS',
        resolutionConfig: { cardCount: 1, deckType: 'standard' },
        entries: [
          {
            id: 'card-ace',
            name: 'Ace Bloom',
            cardPattern: 'Ace of Spades',
            effectType: 'damage',
            effectConfig: { damageFormula: '1d6', damageType: 'blight' }
          },
          {
            id: 'card-other',
            name: 'Blight Dreg',
            cardPattern: 'Any',
            effectType: 'damage',
            effectConfig: { damageFormula: '1d4', damageType: 'blight' }
          }
        ]
      },
      targetingConfig: {
        targetingType: 'single',
        rangeType: 'ranged',
        rangeDistance: 30,
        maxTargets: 1,
        targetRestrictions: ['enemy']
      },
      resourceCost: { actionPoints: 1, mana: 1 }
    };
    const cardRecord = { ...actors.clone(cardDraft), authoredDraft: cardDraft, authoredDefinitionId: uuid() };
    const cardCompiled = pure.definitionFromWizard(actors.clone(cardRecord), {
      roomId: room.id,
      definitionVersion: 1,
      classId: 'plaguebringer'
    });
    assert.equal(cardCompiled.ok, false);
    assert.match(cardCompiled.reason, /card/i);
    assert.equal(randomOutcome.compileOutcomeTable(cardDraft.rollableTable).code, 'card_rules_unsettled');

    const cardAdmit = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record: cardRecord,
      definitionVersion: 1,
      classId: 'plaguebringer'
    });
    assert.equal(cardAdmit.success, false);

    // Admit a valid d6 outcome spell under Plaguebringer and verify forged card outcome refuses with card_rules_unsettled
    const d6Draft = {
      name: 'Spore Die Lottery',
      description: 'Settled d6 outcome under Plaguebringer.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE' },
      effectTypes: [],
      rollableTable: {
        enabled: true,
        name: 'Spore Die Table',
        resolutionType: 'DICE',
        resolutionConfig: { diceType: 'd6' },
        entries: [
          { id: 'd1', name: 'Low Rot', range: { min: 1, max: 3 }, effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'blight' } },
          { id: 'd2', name: 'High Rot', range: { min: 4, max: 6 }, effectType: 'damage', effectConfig: { damageFormula: '2d6', damageType: 'blight' } }
        ]
      },
      targetingConfig: {
        targetingType: 'single',
        rangeType: 'ranged',
        rangeDistance: 30,
        maxTargets: 1,
        targetRestrictions: ['enemy']
      },
      resourceCost: { actionPoints: 1, mana: 1 }
    };
    const d6Record = { ...actors.clone(d6Draft), authoredDraft: d6Draft, authoredDefinitionId: uuid() };
    const d6Ref = await admitPlaguebringerSpell(d6Record);
    const d6Entry = entryFor(d6Ref);
    const cardPayload = randomOutcome.fromCardDraw({ cards: [{ suit: 'Spades', rank: 'A' }], manual: false }, 'digital');
    const stateBeforeCardApprove = actors.clone(live().gameState);
    const cardApproveAck = await ack(owner, 'actor_spell_approve', {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target,
      spell: {
        definitionId: pure.actionId(d6Entry.definitionRef),
        definitionHash: `${randomOutcome.CAPABILITY}/${d6Entry.definitionRef.definitionHash}`,
        name: d6Entry.canonicalDefinition.name,
        kind: 'outcome',
        damageTypes: []
      },
      outcome: cardPayload,
      chosenBranch: d6Entry.canonicalDefinition.outcomeTable.branches[0],
      roll: rollFor('1d6', [4]),
      price: d6Entry.descriptor.price,
      classPayment: null
    });
    assert.equal(cardApproveAck.success, false);
    assert.equal(cardApproveAck.code, 'card_rules_unsettled', JSON.stringify(cardApproveAck));
    assert.deepEqual(live().gameState, stateBeforeCardApprove);
  });
});
