const assert = require('assert').strict;
const crypto = require('crypto');

const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const relationships = require('../services/actorRelationships');
const installed = require('../services/installedAuthoredAbilities');
const registry = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const checkpoint = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');
const authoredChanneled = require('../shared/services/authoredChanneled');
const conditionProfile = require('../shared/services/sharedConditionProfile');
const timing = require('../shared/services/sharedEffectTiming');

const uuid = () => crypto.randomUUID();
const clone = (value) => JSON.parse(JSON.stringify(value));
const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ack = (socket, event, payload) =>
  new Promise((resolve) => {
    socket.emit(event, payload, (response) => resolve(response));
  });

const RATE_LIMITED_EVENTS = [
  'actor_bind',
  'actor_snapshot',
  'actor_consequence',
  'actor_authored_admit',
  'actor_spell_approve',
  'actor_spell_prepare_creature',
  'actor_spell_withdraw',
  'actor_spell_list',
  'actor_recovery',
  'actor_relationship_set',
  'actor_turn_boundary',
  'actor_combat_roster',
  'actor_periodic_resolve',
  'combat_started',
  'combat_ended',
  'join_room',
  'token_moved'
];

function buildWizardChanneledRecord({
  name = 'Crescendo Beam',
  description = 'Sustained arcane beam with escalating per-tick formulas.',
  effectKind = 'damage',
  elementType = 'arcane',
  tickFrequency = 'START_OF_TURN',
  rangeDistance = 30,
  restriction = 'enemy',
  ap = 2,
  mana = 10,
  concentrationDC = 12,
  dcType = 'CONSTITUTION',
  perRoundEntries = [
    { round: 1, formula: '1d4', description: 'Tick 1 beam' },
    { round: 2, formula: '1d6', description: 'Tick 2 beam' },
    { round: 3, formula: '2d6+1', description: 'Tick 3 beam' }
  ],
  perRoundKey = effectKind === 'healing' ? 'hot_healing' : 'dot_damage',
  baseFormula = perRoundEntries[0]?.formula || '1d4',
  maxChannelDuration = perRoundEntries.length
} = {}) {
  const isHealing = effectKind === 'healing';
  const draft = {
    name,
    description,
    level: '',
    school: '',
    icon: isHealing ? 'spell_holy_heal' : 'spell_fire_flamebolt',
    spellType: 'CHANNELED',
    typeConfig: {
      school: elementType,
      maxChannelDuration,
      durationUnit: 'TURNS',
      tickFrequency,
      concentrationDC,
      dcType,
      breakEffect: 'none',
      interruptible: true,
      movementAllowed: false
    },
    effectTypes: [effectKind],
    effectsMap: { [effectKind]: true },
    damageConfig: isHealing
      ? null
      : {
          formula: baseFormula,
          damageType: 'direct',
          elementType,
          secondaryElementType: null,
          canCrit: false,
          hasDotEffect: false,
          resolution: 'DICE',
          savingThrow: false,
          partialEffect: false
        },
    healingConfig: isHealing
      ? {
          formula: baseFormula,
          healingType: 'direct',
          hasHotEffect: false,
          hasShieldEffect: false,
          canCrit: false,
          resolution: 'DICE',
          savingThrow: false,
          partialEffect: false
        }
      : null,
    buffConfig: null,
    debuffConfig: null,
    utilityConfig: null,
    controlConfig: null,
    summoningConfig: null,
    transformationConfig: null,
    purificationConfig: null,
    restorationConfig: null,
    rollableTable: null,
    effectResolutions: { [effectKind]: 'DICE' },
    effectMechanicsConfigs: {},
    mechanicsAvailableEffects: [],
    combinedEffects: [],
    mechanicsAvailableCombinedEffects: [],
    targetingConfig: {
      rangeType: 'ranged',
      rangeDistance,
      targetingType: 'single',
      maxTargets: 1,
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      movementBehavior: 'static',
      targetRestrictions: [restriction],
      aoeShape: 'circle',
      aoeType: 'sphere',
      aoeParameters: {}
    },
    targetingMode: 'unified',
    targetingTags: {},
    effectTargeting: {},
    durationConfig: { durationType: 'instant' },
    persistentConfig: {},
    propagation: { method: 'none', behavior: '', parameters: {} },
    resourceCost: {
      components: [],
      materialComponents: '',
      actionPoints: ap,
      actionPointsSelected: true,
      resourceTypes: ['actionPoints', 'mana'],
      resourceValues: { actionPoints: ap, mana },
      resourceFormulas: {},
      useFormulas: { actionPoints: false, mana: false },
      primaryResourceType: 'actionPoints'
    },
    mechanicsConfig: {
      cards: null,
      combos: null,
      coins: null,
      stateRequirements: [],
      stateOptions: { thresholds: [] }
    },
    prophecyOptions: null,
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    triggerConfig: {},
    trapConfig: {},
    channelingConfig: {
      type: 'channeled',
      maxDuration: maxChannelDuration,
      durationUnit: 'turns',
      tickFrequency,
      concentrationDC,
      dcType,
      interruptible: true,
      movementAllowed: false,
      breakEffect: 'none',
      costValue: 0,
      costTrigger: 'none',
      perRoundFormulas: {
        [perRoundKey]: clone(perRoundEntries)
      }
    }
  };

  return {
    ...clone(draft),
    id: `b44-${uuid()}`,
    authoredDefinitionId: uuid(),
    effectType: effectKind,
    ...(isHealing ? {} : { damageTypes: [elementType] }),
    source: 'wizard',
    isCustom: true,
    categoryIds: [isHealing ? 'healing' : 'offensive'],
    categories: ['all'],
    authoredDraft: clone(draft),
    serializedData: JSON.stringify(draft)
  };
}

function rollFor(formula, faces) {
  const r = pure.readFormula(formula);
  return {
    mode: 'physical',
    dice: [{ sides: r.dice[0].sides, faces }],
    constant: r.constant,
    reading: r.reading,
    total: faces.reduce((sum, face) => sum + face, r.constant)
  };
}

function chosen(receipt) {
  return JSON.parse(receipt.adjudication.chosenResult);
}

describe('MYTHRILL B44 â€” Approved Per-Tick Channel Formulas & Restart Continuity', function () {
  this.timeout(60000);

  let server, writer, room, gm, owner, observer;
  let gmUid, ownerUid, observerUid;
  let pc, target, allyTarget;

  async function bootServer({ checkpointRevision = 0, persistentRoomId = null, initialGameState = null } = {}) {
    let persistedRevision = checkpointRevision;
    const w = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => {
        persistedRevision += 1;
        return { outcome: 'confirmed', revision: persistedRevision };
      }
    });
    const srv = createProductionStackServer({ firebaseBatchWriter: w });
    await srv.start();
    for (const event of RATE_LIMITED_EVENTS) {
      srv.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
    }
    srv.registerAuthToken('gm', gmUid);
    srv.registerAuthToken('owner', ownerUid);
    srv.registerAuthToken('observer', observerUid);
    srv.setCharacterOwner('char-arcanoneer', ownerUid);

    const g = srv.connect({ token: 'gm' });
    await once(g, 'connect');
    const r = await srv.seedRoom(g.id, {
      gmUserId: gmUid,
      members: [gmUid, ownerUid, observerUid],
      ...(persistentRoomId ? { persistentRoomId } : {}),
      ...(initialGameState ? { initialGameState } : {})
    });
    if (checkpointRevision > 0) {
      r.checkpointRevision = checkpointRevision;
    }

    const o = srv.connect({ token: 'owner' });
    await once(o, 'connect');
    const oJoined = once(o, 'room_joined');
    o.emit('join_room', { roomId: r.id, playerName: 'owner', password: '' });
    await oJoined;

    const obs = srv.connect({ token: 'observer' });
    await once(obs, 'connect');
    const obsJoined = once(obs, 'room_joined');
    obs.emit('join_room', { roomId: r.id, playerName: 'observer', password: '' });
    await obsJoined;

    server = srv;
    writer = w;
    room = r;
    gm = g;
    owner = o;
    observer = obs;
  }

  async function shutdownServer() {
    if (gm) gm.disconnect();
    if (owner) owner.disconnect();
    if (observer) observer.disconnect();
    if (server) await server.stop();
    gm = null;
    owner = null;
    observer = null;
    server = null;
  }

  async function restartServerFromCheckpoint() {
    await writer.flush();
    const roomId = room.id;
    const status = writer.getStatus(roomId);
    const snapshotState = writer.getRetainedSnapshot(roomId) || live().gameState;
    const rev = Number.isSafeInteger(status?.confirmedRevision) && status.confirmedRevision > 0
      ? status.confirmedRevision
      : (room.checkpointRevision || 1);
    const built = checkpoint.buildCheckpointDocuments({ roomId, gameState: snapshotState, revision: rev });
    const decoded = checkpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map((m) => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true, `Checkpoint decode failed: ${JSON.stringify(decoded)}`);
    const restoredGameState = {
      ...decoded.global,
      maps: decoded.maps,
      ...checkpoint.deriveRootMirrors(decoded.maps)
    };
    const priorEpoch = actors.epoch(live());
    await shutdownServer();
    await bootServer({
      checkpointRevision: rev,
      persistentRoomId: roomId,
      initialGameState: restoredGameState
    });
    assert.notEqual(actors.epoch(live()), priorEpoch, 'Restarted server must issue a fresh actionEpoch');
  }

  beforeEach(async () => {
    gmUid = `gm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    ownerUid = `owner-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    observerUid = `obs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    await bootServer();

    const map = live().gameState.maps.default;
    map.gridSettings = {
      gridType: 'square',
      gridSize: 50,
      feetPerTile: 5,
      gridOffsetX: 0,
      gridOffsetY: 0
    };
    map.tokens['target-near'] = {
      id: 'target-near',
      name: 'Near Raider',
      creatureId: 'target-near',
      position: { x: 125, y: 25 },
      stats: { maxHp: 40, maxMana: 20, maxAP: 10, speed: 30 },
      state: {
        currentHp: 40,
        currentMana: 20,
        currentActionPoints: 10,
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        conditions: []
      }
    };
    map.tokens['target-ally'] = {
      id: 'target-ally',
      name: 'Wounded Ally',
      creatureId: 'target-ally',
      position: { x: 75, y: 25 },
      stats: { maxHp: 40, maxMana: 20, maxAP: 10, speed: 30 },
      state: {
        currentHp: 15,
        currentMana: 20,
        currentActionPoints: 10,
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        conditions: []
      }
    };
    map.characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      position: { x: 25, y: 25 },
      character: {
        id: 'char-arcanoneer',
        class: 'Arcanoneer',
        health: { current: 30, max: 30 },
        mana: { current: 30, max: 30 },
        actionPoints: { current: 6, max: 6 },
        tempMana: 5,
        tempActionPoints: 1
      },
      state: { conditions: [] }
    };

    const bindCreature = async (tok) => {
      const res = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: tok.id },
        snapshotHash: actors.hash(tok)
      });
      assert.equal(res.success, true, JSON.stringify(res));
      return res.ref;
    };
    target = await bindCreature(map.tokens['target-near']);
    allyTarget = await bindCreature(map.tokens['target-ally']);

    const pr = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'char-arcanoneer' },
      snapshotHash: actors.hash(map.characterTokens.pc)
    });
    assert.equal(pr.success, true, JSON.stringify(pr));
    pc = pr.ref;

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

    const allyRel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: allyTarget }],
      value: 'ally',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(allyRel.success, true, JSON.stringify(allyRel));

    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [pc, target].map((ref) => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(started.success, true, JSON.stringify(started));

    const adopted = await ack(gm, 'actor_turn_boundary', {
      ...baseCmd(),
      mode: 'adopt',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: null
    });
    assert.equal(adopted.success, true, JSON.stringify(adopted));
  });

  afterEach(async () => {
    await shutdownServer();
  });

  const live = () => server.rooms.get(room.id);
  const token = (ref) => actors.locate(live(), ref).token;
  const clock = () => live().gameState.combat.effectLifecycle;
  const baseCmd = () => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });
  const pcPools = () => {
    const c = token(pc).character;
    return {
      ap: c.actionPoints.current,
      tempAp: c.tempActionPoints,
      mana: c.mana.current,
      tempMana: c.tempMana,
      hp: c.health.current
    };
  };
  const creatureHp = (ref) => ({
    current: token(ref).state.currentHp,
    temp: token(ref).state.tempHealth
  });
  const entryFor = (defRef) =>
    installed.list(live()).entries.find((e) => pure.actionId(e.definitionRef) === pure.actionId(defRef));

  async function admitRecord(record) {
    const res = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(res.success, true, `admit failed: ${JSON.stringify(res)}`);
    return entryFor(res.definitionRef);
  }

  function makeApproval(entry, targetRef = target) {
    const d = entry.canonicalDefinition;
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
        definitionHash: `${authoredChanneled.CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: d.name,
        kind: 'channeled',
        damageTypes: d.tickEffect.kind === 'damage' ? d.tickEffect.damageTypes : []
      },
      roll: null,
      channelTerms: authoredChanneled.termsFor(d),
      price: entry.descriptor.price,
      classPayment: null
    };
  }

  function buildStartCommand(a) {
    const pay = {};
    const p = actors.resources(token(a.source), 'character');
    for (const k of ['ap', 'mana']) {
      if (a.price[k]) pay[k] = payments.tempFirst(p[k].current, p[k].temp, a.price[k]);
    }
    if (!Object.keys(pay).length) pay.ap = payments.tempFirst(p.ap.current, p.ap.temp, 0);
    const casterChannels = installed.findActiveChannelsByCaster(live(), a.source);
    const plan = authoredChanneled.conditionPlan(a, token(a.target).state.conditions || [], casterChannels);
    assert.equal(plan.refused, undefined, JSON.stringify(plan.refused));
    return {
      ...baseCmd(),
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: actors.hash(a) },
      actors: [
        { ref: a.source, expectedRevision: token(a.source).state.actorContract.revision, finalResources: pay },
        { ref: a.target, expectedRevision: token(a.target).state.actorContract.revision, conditions: plan.ops }
      ],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(
          authoredChanneled.resultFor(
            a,
            {
              gmConfirmed: true,
              timing: a.channelTerms.timing,
              timingNote: 'GM confirmed per-tick channeled start',
              evidence: 'GM table B44 channeled start'
            },
            plan.combination
          )
        )
      }
    };
  }

  async function startChannel(entry, targetRef = target) {
    const a = makeApproval(entry, targetRef);
    const appRes = await ack(owner, 'actor_spell_approve', a);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));
    const cmd = buildStartCommand(a);
    const conRes = await ack(gm, 'actor_consequence', cmd);
    assert.equal(conRes.success, true, JSON.stringify(conRes));
    return { approval: a, command: cmd, receipt: conRes.receipt };
  }

  async function advanceTurn() {
    const combat = live().gameState.combat;
    const res = await ack(gm, 'actor_turn_boundary', {
      ...baseCmd(),
      mode: 'advance',
      combatHash: actors.hash(combat),
      expectedClock: { id: combat.effectLifecycle.id, sequence: combat.effectLifecycle.sequence }
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return {
      receipt: res.receipt,
      result: chosen(res.receipt)
    };
  }

  async function resolveTickWithFormula(tickId, formula, faces, mode = 'apply', reason = 'Rolled tick', fallbackTargetRef = target) {
    const payload = {
      ...baseCmd(),
      tickId,
      mode,
      adjustmentReason: reason
    };
    if (mode === 'apply') {
      const tick = clock().dueTicks?.[tickId];
      const targetRef = tick?.ref || fallbackTargetRef;
      const roll = rollFor(formula, faces);
      payload.expectedRevision = token(targetRef).state.actorContract.revision;
      payload.roll = roll;
      payload.finalAmount = roll.total;
    }
    return ack(gm, 'actor_periodic_resolve', payload);
  }

  async function moveTokenViaSocket(tokenId, position) {
    gm.emit('token_moved', {
      roomId: room.id,
      mapId: 'default',
      tokenId,
      position,
      actionId: uuid()
    });
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      const cur = live().gameState.maps.default.tokens[tokenId]?.position;
      if (cur && cur.x === position.x && cur.y === position.y) return;
      await sleep(20);
    }
    assert.fail(`token_moved did not flush to (${position.x}, ${position.y})`);
  }

  it('proves a 3-formula channel (1d4, 1d6, 2d6+1) with server restart while Tick 1 is pending, one upfront payment, and each formula landing once at its own boundary', async () => {
    const record = buildWizardChanneledRecord({
      name: 'Crescendo Beam',
      perRoundEntries: [
        { round: 1, formula: '1d4', description: 'Tick 1 beam' },
        { round: 2, formula: '1d6', description: 'Tick 2 beam' },
        { round: 3, formula: '2d6+1', description: 'Tick 3 beam' }
      ]
    });
    const entry = await admitRecord(record);
    assert.deepEqual(entry.canonicalDefinition.tickEffect.formulas, ['1d4', '1d6', '2d6+1']);
    assert.equal(entry.canonicalDefinition.tickEffect.formula, '1d4');

    const { approval } = await startChannel(entry, target);

    // One upfront payment (2 AP = 1 temp + 1 current; 10 mana = 5 temp + 5 current)
    assert.deepEqual(pcPools(), { ap: 5, tempAp: 0, mana: 25, tempMana: 0, hp: 30 });
    assert.deepEqual(creatureHp(target), { current: 40, temp: 0 });

    const activeCond = token(target).state.conditions.find((c) => c.recordId === approval.approvalId);
    assert.ok(activeCond);
    assert.deepEqual(activeCond.channelTickFormulas, ['1d4', '1d6', '2d6+1']);
    assert.equal(activeCond.overTimeFormula, '1d4');

    const schedKey = timing.instanceKey(target, approval.approvalId);
    assert.equal(clock().schedules[schedKey].nextTickIndex, 1);
    assert.equal(timing.progress(activeCond, live().gameState.combat).nextTickIndex, 1);
    assert.equal(timing.progress(activeCond, live().gameState.combat).nextFormula, '1d4');
    assert.match(timing.label(activeCond, live().gameState.combat), /next tick 1 of 3: 1d4/);

    // seq=1 (PC -> target): not caster's start of turn -> 0 ticks, nextTickIndex stays 1
    const t1 = await advanceTurn();
    assert.equal(t1.result.ticks, undefined);
    assert.equal(clock().schedules[schedKey].nextTickIndex, 1);

    // seq=2 (target -> PC): Tick 1 boundary -> dueTicks gets formula 1d4, nextTickIndex advances to 2
    const t2 = await advanceTurn();
    assert.equal(t2.result.sequence, 2);
    assert.equal(t2.result.ticks.length, 1);
    assert.equal(t2.result.ticks[0].occurrence, 1);
    assert.equal(t2.result.ticks[0].final, false);
    const tick1Id = t2.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[tick1Id].tick.formula, '1d4');
    assert.equal(clock().schedules[schedKey].nextTickIndex, 2);
    // HP unchanged before GM resolves pending roll
    assert.deepEqual(creatureHp(target), { current: 40, temp: 0 });

    // REAL SERVER RESTART between Tick 1 and Tick 2 while Tick 1's pending roll is still open!
    await restartServerFromCheckpoint();

    // Reconnected GM snapshot preserves nextTickIndex=2 and pending Tick 1 obligation (1d4)
    const snapAfterRestart = await ack(gm, 'actor_snapshot', { roomId: room.id });
    assert.equal(snapAfterRestart.success, true, JSON.stringify(snapAfterRestart));
    assert.equal(snapAfterRestart.combat.effectLifecycle.schedules[schedKey].nextTickIndex, 2);
    assert.equal(snapAfterRestart.combat.effectLifecycle.dueTicks[tick1Id].tick.formula, '1d4');
    assert.deepEqual(
      timing.dueTicks(snapAfterRestart.combat).map((t) => [t.occurrence, t.tick.formula, t.live]),
      [[1, '1d4', true]]
    );
    const condAfterRestart = token(target).state.conditions.find((c) => c.recordId === approval.approvalId);
    assert.deepEqual(condAfterRestart.channelTickFormulas, ['1d4', '1d6', '2d6+1']);
    assert.equal(timing.progress(condAfterRestart, live().gameState.combat).nextTickIndex, 2);
    assert.equal(timing.progress(condAfterRestart, live().gameState.combat).nextFormula, '1d6');

    // Wrong formula (1d6) refused for Tick 1
    const wrongTick1 = await resolveTickWithFormula(tick1Id, '1d6', [4]);
    assert.equal(wrongTick1.success, false);
    assert.equal(wrongTick1.code, 'periodic_roll_mismatch');

    // Correct formula (1d4) resolves Tick 1 once
    const r1 = await resolveTickWithFormula(tick1Id, '1d4', [3]);
    assert.equal(r1.success, true, JSON.stringify(r1));
    assert.deepEqual(creatureHp(target), { current: 37, temp: 0 });
    assert.deepEqual(pcPools(), { ap: 5, tempAp: 0, mana: 25, tempMana: 0, hp: 30 });

    // Tick 1 cannot apply twice
    const dup1 = await resolveTickWithFormula(tick1Id, '1d4', [3]);
    assert.equal(dup1.success, false);
    assert.equal(dup1.code, 'tick_already_resolved');

    // seq=3 -> 0 ticks, nextTickIndex remains 2
    const t3 = await advanceTurn();
    assert.equal(t3.result.ticks, undefined);
    assert.equal(clock().schedules[schedKey].nextTickIndex, 2);

    // seq=4 -> Tick 2 boundary -> dueTicks gets formula 1d6, nextTickIndex becomes 3
    const t4 = await advanceTurn();
    assert.equal(t4.result.sequence, 4);
    assert.equal(t4.result.ticks.length, 1);
    assert.equal(t4.result.ticks[0].occurrence, 2);
    assert.equal(t4.result.ticks[0].final, false);
    const tick2Id = t4.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[tick2Id].tick.formula, '1d6');
    assert.equal(clock().schedules[schedKey].nextTickIndex, 3);

    // Wrong formulas refused for Tick 2
    assert.equal((await resolveTickWithFormula(tick2Id, '1d4', [2])).code, 'periodic_roll_mismatch');
    assert.equal((await resolveTickWithFormula(tick2Id, '2d6+1', [2, 3])).code, 'periodic_roll_mismatch');

    // Correct formula (1d6) resolves Tick 2 once
    const r2 = await resolveTickWithFormula(tick2Id, '1d6', [5]);
    assert.equal(r2.success, true, JSON.stringify(r2));
    assert.deepEqual(creatureHp(target), { current: 32, temp: 0 });
    assert.equal((await resolveTickWithFormula(tick2Id, '1d6', [5])).code, 'tick_already_resolved');

    // seq=5 -> 0 ticks, nextTickIndex stays 3
    const t5 = await advanceTurn();
    assert.equal(t5.result.ticks, undefined);
    assert.equal(clock().schedules[schedKey].nextTickIndex, 3);

    // seq=6 -> Tick 3 boundary (final) -> formula 2d6+1, condition & schedule removed, endedChannels='completed'
    const t6 = await advanceTurn();
    assert.equal(t6.result.sequence, 6);
    assert.equal(t6.result.ticks.length, 1);
    assert.equal(t6.result.ticks[0].occurrence, 3);
    assert.equal(t6.result.ticks[0].final, true);
    assert.deepEqual(t6.result.expired, [approval.approvalId]);
    assert.equal(t6.result.endedChannels.length, 1);
    assert.equal(t6.result.endedChannels[0].reason, 'completed');
    assert.equal(token(target).state.conditions.length, 0);
    assert.equal(clock().schedules[schedKey], undefined);

    const tick3Id = t6.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[tick3Id].tick.formula, '2d6+1');

    // Wrong formula refused for Tick 3
    assert.equal((await resolveTickWithFormula(tick3Id, '1d6', [6])).code, 'periodic_roll_mismatch');

    // Correct formula (2d6+1) resolves Tick 3 once: 4 + 5 + 1 = 10 -> 32 - 10 = 22
    const r3 = await resolveTickWithFormula(tick3Id, '2d6+1', [4, 5]);
    assert.equal(r3.success, true, JSON.stringify(r3));
    assert.deepEqual(creatureHp(target), { current: 22, temp: 0 });
    assert.equal((await resolveTickWithFormula(tick3Id, '2d6+1', [4, 5])).code, 'tick_already_resolved');

    // Zero extra ticks over 4 more boundaries (seq=7..10), and still only one upfront payment ever charged
    for (let i = 0; i < 4; i += 1) {
      const after = await advanceTurn();
      assert.equal(after.result.ticks, undefined);
      assert.equal(after.result.endedChannels, undefined);
    }
    assert.deepEqual(creatureHp(target), { current: 22, temp: 0 });
    assert.deepEqual(pcPools(), { ap: 5, tempAp: 0, mana: 25, tempMana: 0, hp: 30 });
    assert.deepEqual(clock().dueTicks || {}, {});
  });

  it('persists nextTickIndex=2 and resolvedTicks when restarting after Tick 1 is already resolved', async () => {
    const record = buildWizardChanneledRecord({
      name: 'Resolved-Before-Restart Beam',
      perRoundEntries: [
        { round: 1, formula: '1d4' },
        { round: 2, formula: '1d8' },
        { round: 3, formula: '2d6+2' }
      ]
    });
    const entry = await admitRecord(record);
    const { approval } = await startChannel(entry, target);
    const schedKey = timing.instanceKey(target, approval.approvalId);

    await advanceTurn(); // seq=1
    const t2 = await advanceTurn(); // seq=2 -> Tick 1 (1d4)
    const tick1Id = t2.result.ticks[0].tickId;
    assert.equal((await resolveTickWithFormula(tick1Id, '1d4', [2])).success, true);
    assert.deepEqual(creatureHp(target), { current: 38, temp: 0 });
    assert.equal(clock().schedules[schedKey].nextTickIndex, 2);

    // Restart server after Tick 1 resolution
    await restartServerFromCheckpoint();

    // Re-applying Tick 1 is refused with tick_already_resolved
    const replayTick1 = await resolveTickWithFormula(tick1Id, '1d4', [2], 'apply');
    assert.equal(replayTick1.success, false);
    assert.equal(replayTick1.code, 'tick_already_resolved');

    await advanceTurn(); // seq=3
    const t4 = await advanceTurn(); // seq=4 -> Tick 2 (1d8)
    const tick2Id = t4.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[tick2Id].tick.formula, '1d8');
    assert.equal(clock().schedules[schedKey].nextTickIndex, 3);
    assert.equal((await resolveTickWithFormula(tick2Id, '1d8', [6])).success, true);
    assert.deepEqual(creatureHp(target), { current: 32, temp: 0 });

    await advanceTurn(); // seq=5
    const t6 = await advanceTurn(); // seq=6 -> Tick 3 (2d6+2)
    const tick3Id = t6.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[tick3Id].tick.formula, '2d6+2');
    assert.equal((await resolveTickWithFormula(tick3Id, '2d6+2', [3, 4])).success, true); // 3+4+2 = 9
    assert.deepEqual(creatureHp(target), { current: 23, temp: 0 });
  });

  it('executes END_OF_TURN healing per-tick formulas (hot_healing: 1d4, 1d6, 2d4+2) with approved caster-turn timing', async () => {
    const record = buildWizardChanneledRecord({
      name: 'Blooming Tether',
      effectKind: 'healing',
      elementType: 'sacred',
      tickFrequency: 'END_OF_TURN',
      restriction: 'ally',
      ap: 1,
      mana: 6,
      perRoundEntries: [
        { round: 1, formula: '1d4', description: 'Initial mend' },
        { round: 2, formula: '1d6', description: 'Deep mend' },
        { round: 3, formula: '2d4+2', description: 'Surging mend' }
      ]
    });
    const entry = await admitRecord(record);
    const { approval } = await startChannel(entry, allyTarget);
    assert.deepEqual(pcPools(), { ap: 6, tempAp: 0, mana: 29, tempMana: 0, hp: 30 }); // 1 temp AP + 5 temp mana + 1 current mana

    // seq=1 (end of cast turn already in progress) -> skipped!
    assert.equal((await advanceTurn()).result.ticks, undefined);
    // seq=2 (target end) -> 0 ticks
    assert.equal((await advanceTurn()).result.ticks, undefined);

    // seq=3 (caster END_OF_TURN 1 of 3) -> 1d4
    const s3 = await advanceTurn();
    assert.equal(s3.result.ticks.length, 1);
    const h1 = s3.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[h1].tick.kind, 'healing');
    assert.equal(clock().dueTicks[h1].tick.formula, '1d4');
    assert.equal((await resolveTickWithFormula(h1, '1d4', [3])).success, true);
    assert.deepEqual(creatureHp(allyTarget), { current: 18, temp: 0 });

    // seq=4 -> 0 ticks; seq=5 -> Tick 2 (1d6)
    assert.equal((await advanceTurn()).result.ticks, undefined);
    const s5 = await advanceTurn();
    const h2 = s5.result.ticks[0].tickId;
    assert.equal(clock().dueTicks[h2].tick.formula, '1d6');
    assert.equal((await resolveTickWithFormula(h2, '1d6', [5])).success, true);
    assert.deepEqual(creatureHp(allyTarget), { current: 23, temp: 0 });

    // seq=6 -> 0 ticks; seq=7 -> Tick 3 (2d4+2, final)
    assert.equal((await advanceTurn()).result.ticks, undefined);
    const s7 = await advanceTurn();
    const h3 = s7.result.ticks[0].tickId;
    assert.equal(s7.result.ticks[0].final, true);
    assert.deepEqual(s7.result.expired, [approval.approvalId]);
    assert.equal(s7.result.endedChannels[0].reason, 'completed');
    assert.equal(clock().dueTicks[h3].tick.formula, '2d4+2');
    assert.equal((await resolveTickWithFormula(h3, '2d4+2', [2, 3])).success, true); // +7 => 30
    assert.deepEqual(creatureHp(allyTarget), { current: 30, temp: 0 });

    for (let i = 0; i < 3; i += 1) {
      assert.equal((await advanceTurn()).result.ticks, undefined);
    }
  });

  it('preserves interruption rules across restart (out-of-range break and GM removal staling open tick)', async () => {
    const record = buildWizardChanneledRecord({
      name: 'Fragile Crescent',
      perRoundEntries: [
        { round: 1, formula: '1d4' },
        { round: 2, formula: '1d6' },
        { round: 3, formula: '1d8' }
      ]
    });
    const entry = await admitRecord(record);
    const { approval } = await startChannel(entry, target);

    await advanceTurn(); // seq=1
    const t2 = await advanceTurn(); // seq=2 -> Tick 1 open (1d4)
    const tick1Id = t2.result.ticks[0].tickId;

    await restartServerFromCheckpoint();

    // GM removes channel condition manually -> earlier open tick becomes periodic_tick_stale and must be dismissed
    const removeRes = await ack(gm, 'actor_consequence', {
      ...baseCmd(),
      actors: [
        {
          ref: target,
          expectedRevision: token(target).state.actorContract.revision,
          conditions: [{ op: 'remove', recordId: approval.approvalId }]
        }
      ],
      adjudication: {
        definitionId: 'gm-channel-interrupt',
        definitionVersionOrHash: 'manual-gm-ruling',
        finalAmount: 0,
        adjustmentReason: 'Manual concentration break after restart',
        chosenResult: JSON.stringify({ interrupted: true })
      }
    });
    assert.equal(removeRes.success, true, JSON.stringify(removeRes));

    const staleApply = await resolveTickWithFormula(tick1Id, '1d4', [2], 'apply');
    assert.equal(staleApply.success, false);
    assert.equal(staleApply.code, 'periodic_tick_stale');
    assert.equal((await resolveTickWithFormula(tick1Id, '1d4', [2], 'dismiss', 'Broken after restart')).success, true);

    // Start a fresh channel, restart after Tick 1, then move target out of range (40 ft > 30 ft)
    const second = await startChannel(entry, target);
    await advanceTurn(); // seq=3
    const t4 = await advanceTurn(); // seq=4 -> Tick 1 open
    assert.equal((await resolveTickWithFormula(t4.result.ticks[0].tickId, '1d4', [1])).success, true);

    await restartServerFromCheckpoint();
    await moveTokenViaSocket(target.tokenId, { x: 425, y: 25 }); // 40 ft > 30 ft

    const brokenBoundary = await advanceTurn(); // seq=5
    assert.equal(brokenBoundary.result.ticks, undefined);
    assert.deepEqual(brokenBoundary.result.expired, [second.approval.approvalId]);
    assert.equal(brokenBoundary.result.endedChannels[0].reason, 'target_out_of_range');

    // Returning into range never resumes the channel
    await moveTokenViaSocket(target.tokenId, { x: 125, y: 25 });
    for (let i = 0; i < 4; i += 1) {
      assert.equal((await advanceTurn()).result.ticks, undefined);
    }
  });

  it('fails closed on invalid perRoundFormulas in Wizard compiler and server registry', async () => {
    const compile = (record) =>
      pure.definitionFromWizard(record, {
        roomId: room.id,
        definitionVersion: 1,
        classId: 'arcanoneer'
      });

    const expectCompilerRefusal = (record, pattern) => {
      const res = compile(record);
      assert.equal(res.ok, false, `Expected compiler refusal for ${pattern}, got: ${JSON.stringify(res)}`);
      assert.equal(res.code, 'unsupported_wizard_record');
      assert.match(res.reason, pattern);
    };

    expectCompilerRefusal(
      buildWizardChanneledRecord({
        maxChannelDuration: 3,
        perRoundEntries: [
          { round: 1, formula: '1d4' },
          { round: 2, formula: '1d6' }
        ]
      }),
      /entry count must equal maxChannelDuration/
    );

    // 2. Non-sequential round indices
    expectCompilerRefusal(
      buildWizardChanneledRecord({
        perRoundEntries: [
          { round: 1, formula: '1d4' },
          { round: 3, formula: '1d6' },
          { round: 4, formula: '1d8' }
        ]
      }),
      /strictly sequential/
    );

    // 3. Mismatched key (hot_healing on damage spell)
    expectCompilerRefusal(
      buildWizardChanneledRecord({
        effectKind: 'damage',
        perRoundKey: 'hot_healing',
        perRoundEntries: [
          { round: 1, formula: '1d4' },
          { round: 2, formula: '1d6' },
          { round: 3, formula: '1d8' }
        ]
      }),
      /must contain exactly one key/
    );

    // 4. Duplicate keys (both dot_damage and damage)
    const dupKeyRecord = buildWizardChanneledRecord();
    dupKeyRecord.channelingConfig.perRoundFormulas.damage = clone(dupKeyRecord.channelingConfig.perRoundFormulas.dot_damage);
    dupKeyRecord.authoredDraft.channelingConfig = clone(dupKeyRecord.channelingConfig);
    dupKeyRecord.serializedData = JSON.stringify(dupKeyRecord.authoredDraft);
    expectCompilerRefusal(dupKeyRecord, /must contain exactly one key/);

    // 5. Whitespace or attribute scaling in per-tick formula
    expectCompilerRefusal(
      buildWizardChanneledRecord({
        perRoundEntries: [
          { round: 1, formula: '1d4' },
          { round: 2, formula: '1d6 + 1' },
          { round: 3, formula: '2d6' }
        ]
      }),
      /use NdM/
    );
    expectCompilerRefusal(
      buildWizardChanneledRecord({
        perRoundEntries: [
          { round: 1, formula: '1d4' },
          { round: 2, formula: '1d6 + INT' },
          { round: 3, formula: '2d6' }
        ]
      }),
      /use NdM/
    );

    // 6. Non-null areaInfo refused
    expectCompilerRefusal(
      buildWizardChanneledRecord({
        perRoundEntries: [
          { round: 1, formula: '1d4', areaInfo: { radius: 10, isExpanded: false } },
          { round: 2, formula: '1d6', areaInfo: { radius: 15, isExpanded: true } },
          { round: 3, formula: '2d6', areaInfo: { radius: 20, isExpanded: true } }
        ]
      }),
      /areaInfo/
    );

    // 7. Round 1 vs base damageConfig.formula mismatch refused
    expectCompilerRefusal(
      buildWizardChanneledRecord({
        baseFormula: '1d6',
        perRoundEntries: [
          { round: 1, formula: '1d4' },
          { round: 2, formula: '1d6' },
          { round: 3, formula: '2d6' }
        ]
      }),
      /round 1 formula conflicts/
    );

    // 8. Unapproved channelingConfig.type ('power_up') or sustain cost still refused
    const powerUp = buildWizardChanneledRecord();
    powerUp.channelingConfig.type = 'power_up';
    powerUp.authoredDraft.channelingConfig.type = 'power_up';
    powerUp.serializedData = JSON.stringify(powerUp.authoredDraft);
    expectCompilerRefusal(powerUp, /channelingConfig\.type/);

    const sustain = buildWizardChanneledRecord();
    sustain.channelingConfig.costTrigger = 'per_turn';
    sustain.channelingConfig.costValue = 2;
    sustain.authoredDraft.channelingConfig.costTrigger = 'per_turn';
    sustain.authoredDraft.channelingConfig.costValue = 2;
    sustain.serializedData = JSON.stringify(sustain.authoredDraft);
    expectCompilerRefusal(sustain, /costTrigger/);

    // 9. Server registry compileChanneled refuses mismatched formulas length / formula[0] mismatch / bad formula
    const compiledValid = compile(buildWizardChanneledRecord());
    assert.equal(compiledValid.ok, true);

    const badLengthDef = clone(compiledValid.definition);
    badLengthDef.tickEffect.formulas = ['1d4', '1d6'];
    assert.equal(registry.compileDefinition(badLengthDef).ok, false);

    const badFirstDef = clone(compiledValid.definition);
    badFirstDef.tickEffect.formulas = ['1d6', '1d8', '2d6'];
    assert.equal(registry.compileDefinition(badFirstDef).ok, false);

    const badSyntaxDef = clone(compiledValid.definition);
    badSyntaxDef.tickEffect.formulas = ['1d4', '1d6 + 1', '2d6'];
    assert.equal(registry.compileDefinition(badSyntaxDef).ok, false);
  });
});
