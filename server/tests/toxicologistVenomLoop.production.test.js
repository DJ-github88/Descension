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
const pure = require('../../vtt-react/src/services/authoredAbility');
const effect = require('../../vtt-react/src/services/authoredEffect');
const profile = require('../../vtt-react/src/services/sharedConditionProfile');
const timing = require('../../vtt-react/src/services/sharedEffectTiming');
const classResourceRuntime = require('../../vtt-react/src/services/classResourceRuntime');

const once = (s, e) => new Promise((r) => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout: ${e}`)), 5000);
  s.emit(e, d, (r) => {
    clearTimeout(t);
    resolve(r);
  });
});

function composedBlightVenomRecord({
  name = 'Viperheart Venom',
  nowFormula = '1d4',
  tickFormula = '1d4',
  occurrences = 2,
  ap = 1,
  mana = 2
} = {}) {
  const c = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'periodic',
    periodicKind: 'damage',
    periodicFormula: tickFormula,
    periodicDamageType: 'blight',
    tickRoll: 'each-tick',
    label: name,
    expiryPolicy: 'target-start-count',
    occurrences,
    durationText: `${occurrences} target turns`,
    gmNote: 'PRIVATE GM ruling: target eligibility and blight exposure confirmed.'
  };
  const d = {
    name,
    description: 'Toxicologist composed direct + periodic blight venom',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'control'],
    damageConfig: {
      damageType: 'direct',
      elementType: 'blight',
      formula: nowFormula,
      resolution: 'DICE'
    },
    controlConfig: { authoredCondition: c },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

function timedConSlowRecord({
  name = 'Numbed Tendons Venom',
  feet = -10,
  dc = 12,
  ap = 1,
  mana = 2
} = {}) {
  const c = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'movement',
    movementFeet: feet,
    label: name,
    expiryPolicy: 'target-next-end',
    durationText: 'Until end of target next turn',
    gmNote: 'PRIVATE GM ruling: Constitution save rolled at the table.',
    save: {
      ability: 'constitution',
      dc,
      outcome: 'negates'
    }
  };
  const d = {
    name,
    description: 'Toxicologist timed movement slow with Constitution save',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'control'],
    damageConfig: {
      damageType: 'direct',
      elementType: 'blight',
      formula: '1d4',
      resolution: 'DICE'
    },
    controlConfig: { authoredCondition: c },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

const rollFor = (formula, faces) => {
  const r = pure.readFormula(formula);
  const dice = [{ sides: r.dice[0].sides, faces }];
  return {
    mode: 'physical',
    dice,
    constant: r.constant,
    reading: r.reading,
    total: faces.reduce((a, b) => a + b, r.constant)
  };
};

describe('Toxicologist venom loop — composed blight, CON-save slow, recovery/checkpoint, and fail-closed payments', function () {
  this.timeout(20000);

  let server, room, gm, owner, observer, writer, target, other, pc, gmUid, ownerUid, observerUid;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind',
      'actor_snapshot',
      'actor_consequence',
      'actor_authored_admit',
      'actor_authored_list',
      'actor_authored_revoke',
      'actor_spell_approve',
      'actor_spell_withdraw',
      'actor_spell_list',
      'actor_turn_boundary',
      'actor_periodic_resolve',
      'actor_recovery',
      'actor_relationship_set',
      'combat_started',
      'combat_ended',
      'request_full_sync'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    observerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    for (const role of ['owner', 'observer']) {
      const s = server.connect({ token: role });
      await once(s, 'connect');
      const j = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await j;
      if (role === 'owner') owner = s;
      else observer = s;
    }

    server.setCharacterOwner('tox-c', ownerUid);
    const map = () => room.gameState.maps.default;
    for (const id of ['target', 'other']) {
      const t = {
        id,
        name: id,
        creatureId: 'tox-dummy',
        stats: { maxHp: 40, maxMana: 20, maxAP: 10, speed: 30 },
        state: {
          currentHp: 20,
          currentMana: 20,
          currentActionPoints: 10,
          tempHealth: 1,
          tempMana: 0,
          tempActionPoints: 0,
          conditions: []
        }
      };
      map().tokens[id] = t;
      const r = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
        snapshotHash: actors.hash(t)
      });
      assert.equal(r.success, true, JSON.stringify(r));
      if (id === 'target') target = r.ref;
      else other = r.ref;
    }

    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'tox-c',
        class: 'Toxicologist',
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'toxinVialsContraptions',
          current: 4,
          max: 6,
          toxinVials: 4,
          toxinVialsMax: 6,
          contraptionParts: 3,
          contraptionPartsMax: 5,
          potencyDie: 'd8'
        }
      },
      state: { conditions: [] }
    };
    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'tox-c' },
      snapshotHash: actors.hash(map().characterTokens.pc)
    })).ref;
    assert.ok(pc);

    const relRes = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: target }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(relRes.success, true, JSON.stringify(relRes));
  });

  afterEach(async () => {
    gm.disconnect();
    owner.disconnect();
    observer.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = (ref) => actors.locate(live(), ref).token;
  const revisionOf = (ref) => actors.locate(live(), ref).contract.revision;
  const base = () => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });
  const hp = (ref) => {
    const v = actors.resources(token(ref), ref.kind).hp;
    return { current: v.current, temp: v.temp };
  };
  const pools = (ref = pc) => actors.clone(actors.resources(token(ref), ref.kind));
  const periodic = (ref) => token(ref).state.conditions.filter(profile.isPeriodicTick);
  const moves = (ref) => token(ref).state.conditions.filter(profile.isMovementModifier);
  const speed = (ref) => profile.movementBreakdown(30, token(ref).state.conditions).result;
  const lifecycle = () => live().gameState.combat?.effectLifecycle;
  const due = () => timing.dueTicks(live().gameState.combat);
  const scheduled = (ref) => Object.values(lifecycle()?.schedules || {}).filter((i) => i.ref && profile.sameRef(i.ref, ref));
  const chosen = (r) => JSON.parse(r.receipt.adjudication.chosenResult);
  const ticksOf = (x) => chosen(x.r ?? x).ticks || [];

  async function startCombat(order = [pc, other, target]) {
    const r = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: order.map((ref) => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(r.success, true, JSON.stringify(r));
  }

  const boundary = (mode = 'advance') => ({
    ...base(),
    mode,
    combatHash: actors.hash(live().gameState.combat),
    expectedClock: mode === 'advance' ? { id: lifecycle().id, sequence: lifecycle().sequence } : null
  });
  async function adopt() {
    const r = await ack(gm, 'actor_turn_boundary', boundary('adopt'));
    assert.equal(r.success, true, JSON.stringify(r));
  }
  async function advance() {
    const c = boundary('advance');
    const r = await ack(gm, 'actor_turn_boundary', c);
    assert.equal(r.success, true, JSON.stringify(r));
    return { c, r };
  }

  async function admitTox(record) {
    const r = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: 1,
      classId: 'toxicologist'
    });
    assert.equal(r.success, true, JSON.stringify(r));
    return r.definitionRef;
  }

  const entryFor = (ref) => installed.list(live()).entries.find((e) => pure.actionId(e.definitionRef) === pure.actionId(ref));
  const resolutionFor = (d) => ({
    gmConfirmed: true,
    timing: d.timing,
    timingNote: 'GM ruling: range, relationship and save confirmed',
    evidence: 'PRIVATE GM ruling evidence'
  });

  function pcApproval(ref, { t = target, faces = [3] } = {}) {
    const e = entryFor(ref);
    const d = e.canonicalDefinition;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: t,
      spell: {
        definitionId: pure.actionId(e.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${e.definitionRef.definitionHash}`,
        name: d.name,
        kind: 'effect',
        damageTypes: d.effects.direct?.damageTypes || []
      },
      roll: d.effects.direct ? rollFor(d.effects.direct.formula, faces) : null,
      price: e.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(d)
    };
  }

  async function approve(a) {
    const before = actors.clone(live().gameState);
    const r = await ack(owner, 'actor_spell_approve', a);
    assert.equal(r.code, 'awaiting_gm', JSON.stringify(r));
    assert.deepEqual(live().gameState, before, 'owner spell approval must not pre-spend resources');
    return r;
  }

  function command(a, { branch } = {}) {
    const p = actors.resources(token(a.source), 'character');
    const pay = {};
    for (const k of ['ap', 'mana']) {
      if (a.price[k]) pay[k] = payments.tempFirst(p[k].current, p[k].temp, a.price[k]);
    }
    if (!Object.keys(pay).length) pay.ap = payments.tempFirst(p.ap.current, p.ap.temp, 0);
    const applies = branch !== undefined ? effect.conditionApplies(a.effectTerms, branch) : true;
    const plan = applies ? effect.conditionPlan(a, token(a.target).state.conditions || []) : { ops: null, combination: null };
    const h = actors.resources(token(a.target), 'creature').hp;
    const amount = a.roll ? a.roll.total : 0;
    const fromTemp = Math.min(h.temp, amount);
    const targetEntry = {
      ref: a.target,
      expectedRevision: revisionOf(a.target),
      ...(applies ? { conditions: plan.ops || [{ op: 'add', recordId: a.approvalId, record: effect.recordFor(a) }] } : {}),
      ...(a.effectTerms.direct ? {
        finalResources: {
          hp: {
            current: Math.max(0, h.current - (amount - fromTemp)),
            temp: h.temp - fromTemp
          }
        }
      } : {})
    };
    return {
      ...base(),
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: actors.hash(a) },
      actors: [
        { ref: a.source, expectedRevision: revisionOf(a.source), finalResources: pay },
        targetEntry
      ],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount: amount,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(a, resolutionFor({ timing: a.effectTerms.timing }), plan.combination, branch))
      }
    };
  }

  async function accept(c) {
    const r = await ack(gm, 'actor_consequence', c);
    assert.equal(r.success, true, JSON.stringify(r));
    return r;
  }

  function resolveReq(t, { faces = [4], mode = 'apply' } = {}) {
    if (mode === 'dismiss') {
      return { ...base(), tickId: t.tickId, mode, adjustmentReason: 'GM resolved manually' };
    }
    const roll = rollFor(t.tick.formula, faces);
    return {
      ...base(),
      tickId: t.tickId,
      mode,
      expectedRevision: revisionOf(t.ref),
      roll,
      finalAmount: roll.total,
      adjustmentReason: ''
    };
  }

  async function resolveTick(t, opts) {
    const c = resolveReq(t, opts);
    const r = await ack(gm, 'actor_periodic_resolve', c);
    assert.equal(r.success, true, JSON.stringify(r));
    return { c, r };
  }

  it('1. compiles & executes Toxicologist composed direct+periodic Blight venom (1d4 + 1d4 x2, 1 AP, 2 Mana) with counted expiry', async () => {
    await startCombat([pc, other, target]);
    await adopt();

    const rec = composedBlightVenomRecord();
    const compiled = pure.definitionFromWizard(actors.clone(rec), {
      roomId: room.id,
      definitionVersion: 1,
      classId: 'toxicologist'
    });
    assert.equal(compiled.ok, true, JSON.stringify(compiled));
    assert.equal(definitions.compileDefinition(compiled.definition).descriptor.compilerVersion, 'p14-m5-composition-1');
    assert.equal(compiled.definition.binding.classId, 'toxicologist');
    assert.deepEqual(compiled.definition.effects, {
      direct: { kind: 'damage', formula: '1d4', damageTypes: ['blight'] },
      condition: {
        kind: 'periodic',
        tick: { kind: 'damage', formula: '1d4', damageTypes: ['blight'] },
        label: 'Viperheart Venom',
        tickRoll: 'each-tick'
      }
    });

    const ref = await admitTox(rec);
    const listRes = await ack(owner, 'actor_authored_list', { roomId: room.id });
    assert.equal(listRes.success, true, JSON.stringify(listRes));
    assert.equal(listRes.entries.length, 1);
    assert.equal(listRes.entries[0].canonicalDefinition.binding.classId, 'toxicologist');
    assert.equal(listRes.entries[0].descriptor.binding.classId, 'toxicologist');

    const beforePools = pools(pc);
    const startHp = hp(target); // { current: 20, temp: 1 }

    const approval = pcApproval(ref, { faces: [3] }); // 3 immediate blight (1 temp + 2 hp)
    await approve(approval);

    const castCmd = command(approval);
    const castAck = await accept(castCmd);
    assert.equal(chosen(castAck).direct.damageTypes[0], 'blight');
    assert.equal(chosen(castAck).roll.total, 3);

    const afterCastPools = pools(pc);
    assert.equal(afterCastPools.ap.current, beforePools.ap.current - 1);
    assert.equal(afterCastPools.mana.current, beforePools.mana.current - 2);
    assert.deepEqual(hp(target), { current: startHp.current - 2, temp: 0 });
    assert.equal(periodic(target).length, 1);
    assert.equal(due().length, 0);

    // Privacy: public receipt & observer snapshot leak no PRIVATE GM note or pc ownerUid
    const pub = actors.publicReceipt(actors.ledger(live()).receipts.at(-1));
    assert.ok(!JSON.stringify(pub).includes('PRIVATE'));
    const obsView = await ack(observer, 'actor_snapshot', { roomId: room.id });
    assert.equal(obsView.success, true);
    assert.ok(!JSON.stringify(obsView).includes('PRIVATE'));

    // Order [pc, other, target]: advance(1)->other start, advance(2)->target start (tick 1)
    const ticks = [];
    for (let s = 1; s <= 5; s++) {
      for (const t of ticksOf(await advance())) {
        ticks.push([s, t.occurrence, t.of, t.final]);
      }
      assert.deepEqual(hp(target), { current: 18, temp: 0 }, 'turn boundaries never alter HP');
      assert.deepEqual(pools(pc), afterCastPools, 'periodic ticks never double-charge AP/Mana');
    }
    assert.deepEqual(ticks, [[2, 1, 2, false], [5, 2, 2, true]]);
    assert.equal(periodic(target).length, 0, 'periodic venom condition expires after 2 target-start occurrences');
    assert.equal(due().length, 2);

    // Resolve each tick with independent cast-independent rolls: 4 + 2 = 6 total periodic blight
    await resolveTick(due()[0], { faces: [4] });
    assert.deepEqual(hp(target), { current: 14, temp: 0 });
    await resolveTick(due()[0], { faces: [2] });
    assert.deepEqual(hp(target), { current: 12, temp: 0 });
    assert.equal(due().length, 0);
  });

  it('2. compiles & resolves Toxicologist timed -10 ft CON-save slow across both failed and saved branches', async () => {
    await startCombat([pc, other, target]);
    await adopt();

    const rec = timedConSlowRecord();
    const compiled = pure.definitionFromWizard(actors.clone(rec), {
      roomId: room.id,
      definitionVersion: 1,
      classId: 'toxicologist'
    });
    assert.equal(compiled.ok, true, JSON.stringify(compiled));
    assert.equal(definitions.compileDefinition(compiled.definition).descriptor.compilerVersion, 'p14-save-branch-timed-1');
    assert.deepEqual(compiled.definition.effects.save, {
      scope: 'condition',
      ability: 'constitution',
      dc: 12,
      outcome: 'negates'
    });
    assert.equal(compiled.definition.timing.expiryPolicy, 'target-next-end');

    const ref = await admitTox(rec);

    // Branch A: Failed CON save -> direct damage + (-10 ft) movement slow until target-next-end
    const failAppr = pcApproval(ref, { faces: [4] }); // 4 blight (1 temp + 3 hp -> 17 hp)
    await approve(failAppr);
    const failAck = await accept(command(failAppr, { branch: 'failed' }));
    assert.equal(chosen(failAck).branch, 'failed');
    assert.equal(chosen(failAck).conditionApplied, true);
    assert.deepEqual(hp(target), { current: 17, temp: 0 });
    assert.equal(moves(target).length, 1);
    assert.equal(speed(target), 20);
    assert.equal(scheduled(target).length, 1);

    // Order [pc, other, target]: 1->other start, 2->target start, 3->pc start (target ends)
    await advance();
    assert.equal(speed(target), 20);
    await advance();
    assert.equal(speed(target), 20, 'still slowed through target turn until target-next-end');
    await advance();
    assert.equal(moves(target).length, 0, 'slow expires at target-next-end');
    assert.equal(speed(target), 30);
    assert.equal(scheduled(target).length, 0);

    // Branch B: Saved CON save -> direct damage + cost only, zero slow condition & zero schedule
    const saveAppr = pcApproval(ref, { faces: [2] }); // 17 -> 15 hp
    await approve(saveAppr);
    const saveAck = await accept(command(saveAppr, { branch: 'saved' }));
    assert.equal(chosen(saveAck).branch, 'saved');
    assert.equal(chosen(saveAck).conditionApplied, false);
    assert.deepEqual(hp(target), { current: 15, temp: 0 });
    assert.equal(moves(target).length, 0);
    assert.equal(speed(target), 30);
    assert.equal(scheduled(target).length, 0);
  });

  it('3. preserves recovery/checkpoint state, enforces hidden-token redaction, and fails closed on unapproved class payments', async () => {
    // 3a. Fail closed on unapproved Toxicologist class-payment domains
    assert.equal(Boolean(classResourceRuntime.getCatalogEntryForClass('toxicologist')?.signed), false);
    assert.equal(classResourceRuntime.getSignedAdapter('toxinVialsContraptions'), null);

    const beforePools = pools(pc);
    const beforeRev = revisionOf(pc);
    const beforeSeq = actors.ledger(live()).commitSequence;

    for (const [domain, value] of [
      ['toxinVialsContraptions', { type: 'toxinVialsContraptions', toxinVials: 3, toxinVialsMax: 6, contraptionParts: 2, contraptionPartsMax: 5 }],
      ['toxicologistPotency', { type: 'toxicologistPotency', potencyDie: 'd8' }]
    ]) {
      assert.throws(
        () => payments.validateValue(domain, value),
        (err) => err.code === 'unsupported_class_payment'
      );

      const syncAck = await ack(owner, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        actors: [{
          ref: pc,
          expectedRevision: revisionOf(pc),
          classPayment: { mode: 'sync', before: null, after: { domain, value } }
        }]
      });
      assert.equal(syncAck.success, false);
      assert.equal(syncAck.code, 'unsupported_class_payment');
    }
    assert.deepEqual(pools(pc), beforePools);
    assert.equal(revisionOf(pc), beforeRev);
    assert.equal(actors.ledger(live()).commitSequence, beforeSeq);

    // 3b. Install composed venom partway, reconnect + actor_recovery + roomCheckpoint + replay
    await startCombat([pc, other, target]);
    await adopt();
    const ref = await admitTox(composedBlightVenomRecord({ occurrences: 2 }));
    const appr = pcApproval(ref, { faces: [2] });
    await approve(appr);
    const castCmd = command(appr);
    const castAck = await accept(castCmd);
    await advance(); // step 1
    await advance(); // step 2 -> target start -> tick 1 due
    assert.equal(due().length, 1);

    const hpMid = hp(target);
    const paidMid = pools(pc);

    owner.disconnect();
    const ownerRejoined = server.connect({ token: 'owner' });
    await once(ownerRejoined, 'connect');
    const rejoinedP = once(ownerRejoined, 'room_joined');
    ownerRejoined.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await rejoinedP;

    const obsRec = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(obsRec.success, false);
    assert.equal(obsRec.code, 'forbidden');

    const ownerRec = await ack(ownerRejoined, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(ownerRec.success, true, JSON.stringify(ownerRec));
    assert.deepEqual(ownerRec.recovery.rawToken.character.classResource, {
      type: 'toxinVialsContraptions',
      current: 4,
      max: 6,
      toxinVials: 4,
      toxinVialsMax: 6,
      contraptionParts: 3,
      contraptionPartsMax: 5,
      potencyDie: 'd8'
    });

    const built = checkpoint.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    assert.equal(built.ok, true, built.reason);
    const decoded = checkpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map((m) => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true, decoded.reason);
    server.rooms.set(room.id, {
      ...live(),
      gameState: {
        ...decoded.global,
        maps: decoded.maps,
        ...checkpoint.deriveRootMirrors(decoded.maps)
      },
      checkpointRevision: 1
    });

    const hydrated = checkpoint.hydrateSnapshotToGameState(decoded);
    assert.deepEqual(hydrated.maps.default.characterTokens.pc.character.classResource, {
      type: 'toxinVialsContraptions',
      current: 4,
      max: 6,
      toxinVials: 4,
      toxinVialsMax: 6,
      contraptionParts: 3,
      contraptionPartsMax: 5,
      potencyDie: 'd8'
    });
    assert.equal(due().length, 1);
    assert.equal(periodic(target).length, 1);

    const replayAck = await ack(gm, 'actor_consequence', castCmd);
    assert.equal(replayAck.success, true);
    assert.deepEqual(replayAck.receipt, castAck.receipt);
    assert.deepEqual(hp(target), hpMid);
    assert.deepEqual(pools(pc), paidMid);

    // 3c. Hidden-token privacy strips unapproved Toxicologist subfields and hides actor_snapshot/actor_recovery from observer
    token(pc).state.hiddenFromPlayers = true;
    const obsProjected = roomAccess.projectGameStateForClient(live().gameState, { uid: observerUid, isGM: false });
    const ownerProjected = roomAccess.projectGameStateForClient(live().gameState, { uid: ownerUid, isGM: false });
    const gmProjected = roomAccess.projectGameStateForClient(live().gameState, { uid: gmUid, isGM: true });
    assert.equal(roomAccess.isHiddenFromViewer(token(pc), { uid: observerUid, isGM: false }), true);
    assert.equal(roomAccess.isHiddenFromViewer(token(pc), { uid: ownerUid, isGM: false }), false);
    assert.equal(roomAccess.isHiddenFromViewer(token(pc), { uid: gmUid, isGM: true }), false);
    assert.equal(obsProjected.maps.default.characterTokens.pc.state.hiddenFromPlayers, true);
    assert.equal(obsProjected.maps.default.characterTokens.pc.character.classResource.potencyDie, undefined);
    assert.equal(obsProjected.maps.default.characterTokens.pc.character.classResource.contraptionParts, undefined);
    assert.equal(obsProjected.maps.default.characterTokens.pc.character.classResource.toxinVials, undefined);
    assert.equal(ownerProjected.maps.default.characterTokens.pc.character.classResource.current, 4);
    assert.equal(gmProjected.maps.default.characterTokens.pc.character.classResource.current, 4);

    const obsSyncP = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
    const obsSync = await obsSyncP;
    assert.equal(obsSync.characterTokens.pc.state.hiddenFromPlayers, true);
    assert.equal(obsSync.characterTokens.pc.character.classResource.potencyDie, undefined);
    assert.equal(obsSync.characterTokens.pc.character.classResource.contraptionParts, undefined);
    assert.equal(obsSync.characterTokens.pc.character.classResource.toxinVials, undefined);

    const obsHiddenSnap = await ack(observer, 'actor_snapshot', { roomId: room.id });
    assert.equal(obsHiddenSnap.success, true);
    const obsSnapToken = obsHiddenSnap.maps.default.characterTokens.pc;
    assert.equal(obsSnapToken.state.hiddenFromPlayers, true);
    assert.equal(obsSnapToken.character.classResource.potencyDie, undefined);
    assert.equal(obsSnapToken.character.classResource.contraptionParts, undefined);
    assert.equal(obsSnapToken.character.classResource.toxinVials, undefined);

    const hiddenObsRec = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(hiddenObsRec.success, false);
    assert.equal(hiddenObsRec.code, 'forbidden');

    ownerRejoined.disconnect();
  });
});
