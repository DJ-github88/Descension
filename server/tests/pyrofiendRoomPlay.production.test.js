/**
 * Pyrofiend Room Projection, Privacy & Admitted Spell Execution on Production Stack
 *   1. roomAccessService preserves clamped infernoVeil (0..9), ring (0..3), and
 *      sanitized debtCall across cooling while stripping processedOwnTurns.
 *   2. Unapproved infernoVeil class-payment domain & Wizard inferno_ascend / inferno_descend
 *      compile fail closed until PYRO-S1a..e is ratified.
 *   3. Authoring, admitting, and casting a Pyrofiend immediate spell (Ember Bolt,
 *      1 AP, 3 Mana, 1d6 ember) enforces insufficient AP/Mana refusals, atomic commit,
 *      replay idempotency, owner withdraw, and GM decline with zero unapproved Veil auto-mutation.
 *   4. Live character_token_updated, actor_snapshot, full_game_state_sync, socket
 *      reconnect room_joined, roomCheckpoint round-trip, hidden-token privacy, and
 *      owner-only actor_recovery all preserve Pyrofiend state consistently.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const checkpoint = require('../services/roomCheckpoint');
const roomAccess = require('../services/roomAccessService');
const pure = require('../shared/services/authoredAbility');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout: ${e}`)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});
const clone = v => JSON.parse(JSON.stringify(v));

function wizardPyrofiendEmberBolt({
  name = 'Ember Bolt',
  ap = 1,
  mana = 3,
  formula = '1d6',
  id = uuid(),
  extraResourceValues = null
} = {}) {
  const draft = {
    name,
    description: 'Hurl a bolt of ember at one enemy.',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    typeConfig: { school: 'ember', icon: 'spell_fire_flamebolt', castTimeType: 'IMMEDIATE', tags: ['pyrofiend'] },
    effectTypes: ['damage'],
    damageConfig: { formula, damageTypes: ['ember'], resolution: 'DICE', damageType: 'direct' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 60,
      targetRestrictions: ['enemy'],
      maxTargets: 1,
      selectionMethod: 'manual'
    },
    resourceCost: {
      actionPoints: ap,
      mana,
      components: [],
      ...(extraResourceValues ? { resourceValues: extraResourceValues } : {})
    },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    tags: ['pyrofiend']
  };
  return Object.assign(clone(draft), {
    source: 'wizard',
    isCustom: true,
    categoryIds: ['offensive'],
    categories: ['all'],
    id: `lib-${id}`,
    authoredDefinitionId: id,
    authoredDraft: clone(draft),
    serializedData: JSON.stringify(draft)
  });
}

describe('Pyrofiend room projection, privacy, and admitted cast loop on production stack', function () {
  this.timeout(30000);
  let server, room, gm, owner, observer, writer, target, pc, ownerUid, observerUid;

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const revisionOf = ref => actors.locate(live(), ref).contract.revision;
  const hp = ref => ({ current: token(ref).state.currentHp, temp: token(ref).state.tempHealth });
  const pools = (ref = pc) => {
    const c = token(ref).character;
    return { ap: c.actionPoints.current, tempAp: c.tempActionPoints, mana: c.mana.current, tempMana: c.tempMana };
  };
  const entryFor = ref => installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(ref));

  async function admit(record, definitionVersion = 1, classId = 'pyrofiend') {
    return ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion,
      classId
    });
  }

  function approvalForEmberBolt(e, faces = [5], { targetRef = target, sourceRef = pc } = {}) {
    const d = e.canonicalDefinition;
    const total = faces.reduce((sum, face) => sum + face, 0);
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: sourceRef,
      target: targetRef,
      spell: {
        definitionId: pure.actionId(e.definitionRef),
        definitionHash: `${pure.CAPABILITY}/${e.definitionRef.definitionHash}`,
        name: d.name,
        kind: 'damage',
        damageTypes: d.effect.damageTypes || ['ember']
      },
      roll: {
        mode: 'physical',
        dice: [{ sides: 6, faces }],
        constant: 0,
        reading: d.effect.formula,
        total
      },
      price: e.descriptor.price,
      classPayment: null
    };
  }

  function commandForEmberBolt(a, { finalAmount = a.roll.total, reason = '' } = {}) {
    const p = actors.resources(token(a.source), 'character');
    const pay = {};
    for (const k of ['ap', 'mana']) {
      if (a.price[k] > 0) pay[k] = payments.tempFirst(p[k].current, p[k].temp, a.price[k]);
    }
    if (!Object.keys(pay).length) pay.ap = payments.tempFirst(p.ap.current, p.ap.temp, 0);
    const targetPools = actors.resources(token(a.target), 'creature').hp;
    const finalHp = payments.directPartResult(targetPools, 'damage', finalAmount).final;
    return {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: actors.hash(a) },
      actors: [
        { ref: a.source, expectedRevision: token(a.source).state.actorContract.revision, finalResources: pay },
        { ref: a.target, expectedRevision: token(a.target).state.actorContract.revision, finalResources: { hp: finalHp } }
      ],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount,
        adjustmentReason: reason,
        chosenResult: JSON.stringify({
          capability: pure.CAPABILITY,
          approvalId: a.approvalId,
          kind: 'damage',
          gmConfirmed: true,
          roll: a.roll
        })
      }
    };
  }

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline', 'actor_spell_list',
      'actor_recovery', 'actor_relationship_set', 'character_token_updated', 'request_room_checkpoint'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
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
      if (role === 'owner') owner = s; else observer = s;
    }

    server.setCharacterOwner('c-pyro', ownerUid);

    const m = () => room.gameState.maps.default;
    const ashRaider = {
      id: 'target',
      name: 'Ash Marauder',
      creatureId: 'disposable',
      stats: { maxHp: 30, maxMana: 10, maxAP: 4, speed: 30 },
      state: { currentHp: 30, currentMana: 10, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    m().tokens.target = ashRaider;
    const tr = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'target' },
      snapshotHash: actors.hash(ashRaider)
    });
    assert.equal(tr.success, true, JSON.stringify(tr));
    target = tr.ref;

    m().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c-pyro',
        name: 'Kaelen',
        class: 'Pyrofiend',
        health: { current: 34, max: 45 },
        mana: { current: 10, max: 40 },
        actionPoints: { current: 2, max: 2 },
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'infernoVeil',
          current: 0,
          max: 9,
          ring: 0,
          debtCall: { latched: false, turnsRemaining: 3, expired: false, status: 'inactive' }
        }
      },
      state: { conditions: [] }
    };
    const pr = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c-pyro' },
      snapshotHash: actors.hash(m().characterTokens.pc)
    });
    assert.equal(pr.success, true, JSON.stringify(pr));
    pc = pr.ref;

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: target }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(rel.success, true, JSON.stringify(rel));
  });

  afterEach(async () => {
    gm?.disconnect();
    owner?.disconnect();
    observer?.disconnect();
    await server.stop();
  });

  it('1. unit projection preserves cooled infernoVeil + latched debtCall while stripping processedOwnTurns and clamping legacy 20 max', () => {
    const projectedCooled = roomAccess.projectCharacterForClient({
      id: 'c-pyro',
      name: 'Kaelen',
      class: 'Pyrofiend',
      classResource: {
        type: 'infernoVeil',
        current: 5,
        max: 9,
        ring: 2,
        debtCall: {
          latched: true,
          turnsRemaining: 2,
          expired: false,
          status: 'called',
          processedOwnTurns: ['own-1']
        }
      }
    });
    assert.deepEqual(projectedCooled.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: {
        latched: true,
        turnsRemaining: 2,
        expired: false,
        status: 'called'
      }
    });
    assert.equal(projectedCooled.classResource.debtCall.processedOwnTurns, undefined);

    const projectedLegacy = roomAccess.projectTokenForClient({
      id: 'tok-legacy',
      character: {
        id: 'c-legacy',
        name: 'LegacyPyro',
        class: 'Pyrofiend',
        classResource: {
          type: 'infernoVeil',
          infernoLevel: 12,
          max: 20
        }
      }
    });
    assert.deepEqual(projectedLegacy.character.classResource, {
      type: 'infernoVeil',
      current: 9,
      max: 9,
      ring: 3,
      debtCall: {
        latched: true,
        turnsRemaining: 3,
        expired: false,
        status: 'called'
      }
    });
  });

  it('2. fails closed on unapproved infernoVeil domain and Wizard inferno_ascend / inferno_descend pending PYRO-S1', async () => {
    assert.throws(
      () => payments.validateValue('infernoVeil', { type: 'infernoVeil', current: 2, max: 9 }),
      err => err.code === 'unsupported_class_payment'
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
        classPayment: { mode: 'sync', before: null, after: { domain: 'infernoVeil', value: { type: 'infernoVeil', current: 1 } } }
      }]
    });
    assert.equal(syncAck.success, false);
    assert.equal(syncAck.code, 'unsupported_class_payment');

    for (const resourceValues of [
      { mana: 3, inferno_ascend: 1, inferno_required: 0 },
      { mana: 4, inferno_descend: 2, inferno_required: 0 }
    ]) {
      const rec = wizardPyrofiendEmberBolt({ name: 'Unruled Pyro', extraResourceValues: resourceValues });
      const mapped = pure.definitionFromWizard(rec, { roomId: room.id, classId: 'pyrofiend', definitionVersion: 1 });
      assert.equal(mapped.ok, false);
      const adm = await admit(rec, 1, 'pyrofiend');
      assert.equal(adm.success, false);
    }
  });

  it('3. enforces insufficient AP/Mana, atomic Ember Bolt commit, replay idempotency, withdraw, and decline', async () => {
    const costlyApAdm = await admit(wizardPyrofiendEmberBolt({ name: 'Costly AP Bolt', ap: 3, mana: 1 }));
    const costlyManaAdm = await admit(wizardPyrofiendEmberBolt({ name: 'Costly Mana Bolt', ap: 1, mana: 11 }));
    const boltAdm = await admit(wizardPyrofiendEmberBolt({ name: 'Ember Bolt', ap: 1, mana: 3 }));
    assert.equal(costlyApAdm.success, true, JSON.stringify(costlyApAdm));
    assert.equal(costlyManaAdm.success, true, JSON.stringify(costlyManaAdm));
    assert.equal(boltAdm.success, true, JSON.stringify(boltAdm));

    const seqBefore = actors.ledger(live()).commitSequence;
    const pcRevBefore = revisionOf(pc);

    // Insufficient AP (3 > 2) and Mana (11 > 10) refuse with zero spend
    const apFail = await ack(owner, 'actor_spell_approve', approvalForEmberBolt(entryFor(costlyApAdm.definitionRef)));
    assert.equal(apFail.success, false);
    assert.equal(apFail.code, 'insufficient_resources');

    const manaFail = await ack(owner, 'actor_spell_approve', approvalForEmberBolt(entryFor(costlyManaAdm.definitionRef)));
    assert.equal(manaFail.success, false);
    assert.equal(manaFail.code, 'insufficient_resources');
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 10, tempMana: 0 });
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);
    assert.equal(revisionOf(pc), pcRevBefore);

    const boltEntry = entryFor(boltAdm.definitionRef);

    // Owner withdraw -> zero spend
    const aWithdraw = approvalForEmberBolt(boltEntry, [4]);
    assert.equal((await ack(owner, 'actor_spell_approve', aWithdraw)).code, 'awaiting_gm');
    assert.equal((await ack(owner, 'actor_spell_withdraw', { roomId: room.id, approvalId: aWithdraw.approvalId, approval: aWithdraw })).code, 'withdrawn');
    assert.equal((await ack(gm, 'actor_consequence', commandForEmberBolt(aWithdraw))).code, 'approval_withdrawn');

    // GM decline -> zero spend
    const aDecline = approvalForEmberBolt(boltEntry, [4]);
    assert.equal((await ack(owner, 'actor_spell_approve', aDecline)).code, 'awaiting_gm');
    assert.equal((await ack(gm, 'actor_spell_decline', { roomId: room.id, approvalId: aDecline.approvalId })).code, 'declined');
    assert.equal((await ack(gm, 'actor_consequence', commandForEmberBolt(aDecline))).code, 'approval_declined');
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 10, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 30, temp: 0 });

    // Valid cast commits once: AP 2->1, Mana 10->7, HP 30->25
    const aCast = approvalForEmberBolt(boltEntry, [5]);
    assert.equal((await ack(owner, 'actor_spell_approve', aCast)).code, 'awaiting_gm');
    // Zero pre-spend before GM commit
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 10, tempMana: 0 });
    const cmd = commandForEmberBolt(aCast);
    const res = await ack(gm, 'actor_consequence', cmd);
    assert.equal(res.success, true, JSON.stringify(res));
    assert.deepEqual(pools(), { ap: 1, tempAp: 0, mana: 7, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 25, temp: 0 });
    assert.equal(actors.ledger(live()).commitSequence, seqBefore + 1);

    // Exact replay idempotency + consumed guard
    const replay = await ack(gm, 'actor_consequence', cmd);
    assert.equal(replay.success, true);
    assert.equal(replay.receipt.commandId, res.receipt.commandId);
    const doubleCommit = await ack(gm, 'actor_consequence', { ...cmd, commandId: uuid() });
    assert.equal(doubleCommit.success, false);
    assert.equal(doubleCommit.code, 'approval_consumed');
    assert.deepEqual(pools(), { ap: 1, tempAp: 0, mana: 7, tempMana: 0 });
  });

  it('4. preserves cooled infernoVeil + debtCall across character_token_updated, reconnect, checkpoint, and hidden privacy', async () => {
    const relayPromise = once(observer, 'character_token_updated');
    const updateAck = await ack(owner, 'character_token_updated', {
      roomId: room.id,
      tokenId: 'pc',
      mapId: 'default',
      character: {
        classResource: {
          type: 'infernoVeil',
          current: 5,
          max: 9,
          debtCall: {
            latched: true,
            turnsRemaining: 2,
            expired: false,
            status: 'called',
            processedOwnTurns: ['own-1']
          }
        }
      }
    });
    assert.equal(updateAck.success, true, JSON.stringify(updateAck));
    const relayed = await relayPromise;
    assert.deepEqual(relayed.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });
    assert.deepEqual(relayed.actorSnapshot.maps.default.characterTokens.pc.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });

    const obsSnap = await ack(observer, 'actor_snapshot', { roomId: room.id });
    assert.deepEqual(obsSnap.maps.default.characterTokens.pc.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });

    const syncP = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
    const fullSync = await syncP;
    assert.deepEqual(fullSync.characterTokens.pc.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });

    const cpRes = await ack(gm, 'request_room_checkpoint', { roomId: room.id });
    assert.equal(cpRes.success, true);
    assert.deepEqual(cpRes.projection.gameState.maps.default.characterTokens.pc.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });

    // Owner disconnect + reconnect preserves projected infernoVeil + debtCall
    owner.disconnect();
    const ownerRejoined = server.connect({ token: 'owner' });
    await once(ownerRejoined, 'connect');
    const joinedP = once(ownerRejoined, 'room_joined');
    ownerRejoined.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    const joined = await joinedP;
    assert.deepEqual(joined.room.gameState.maps.default.characterTokens.pc.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });

    // Non-owner actor_recovery refused; owner actor_recovery succeeds
    const obsRec = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(obsRec.success, false);
    assert.equal(obsRec.code, 'forbidden');
    const ownerRec = await ack(ownerRejoined, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(ownerRec.success, true);
    assert.equal(ownerRec.recovery.rawToken.character.classResource.current, 5);
    assert.equal(ownerRec.recovery.rawToken.character.classResource.ring, 2);
    assert.equal(ownerRec.recovery.rawToken.character.classResource.debtCall.turnsRemaining, 2);

    // Checkpoint encode -> decode -> hydrate round-trip preserves state
    const built = checkpoint.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    assert.equal(built.ok, true, built.reason);
    const decoded = checkpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(d => [d.mapId, d.data]))
    });
    assert.equal(decoded.ok, true, decoded.reason);
    const hydrated = checkpoint.hydrateSnapshotToGameState(decoded);
    assert.deepEqual(hydrated.maps.default.characterTokens.pc.character.classResource, {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    });

    // Hidden token privacy: unauthorized observer (and un-viewered default) receives zero infernoVeil/ring/debtCall while owner & GM still see it
    token(pc).state.hiddenFromPlayers = true;
    const expectedVeil = {
      type: 'infernoVeil',
      current: 5,
      max: 9,
      ring: 2,
      debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called' }
    };
    const hiddenUnviewered = roomAccess.projectGameStateForClient(live().gameState);
    const hiddenObs = roomAccess.projectGameStateForClient(live().gameState, { uid: observerUid, isGM: false });
    const hiddenOwner = roomAccess.projectGameStateForClient(live().gameState, { uid: ownerUid, isGM: false });
    const hiddenGm = roomAccess.projectGameStateForClient(live().gameState, { uid: live().gmId, isGM: true });
    assert.equal(hiddenUnviewered.maps.default.characterTokens.pc.character.classResource, undefined);
    assert.equal(hiddenObs.maps.default.characterTokens.pc.state.hiddenFromPlayers, true);
    assert.equal(hiddenObs.maps.default.characterTokens.pc.character.classResource, undefined);
    assert.deepEqual(hiddenOwner.maps.default.characterTokens.pc.character.classResource, expectedVeil);
    assert.deepEqual(hiddenGm.maps.default.characterTokens.pc.character.classResource, expectedVeil);

    // Live request_full_sync enforces viewer-scoped hidden-token redaction for observer while preserving owner & GM
    const obsHiddenSyncP = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
    const obsHiddenSync = await obsHiddenSyncP;
    assert.equal(obsHiddenSync.characterTokens.pc.state.hiddenFromPlayers, true);
    assert.equal(obsHiddenSync.characterTokens.pc.character.classResource, undefined);

    const ownerHiddenSyncP = once(ownerRejoined, 'full_game_state_sync');
    ownerRejoined.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
    const ownerHiddenSync = await ownerHiddenSyncP;
    assert.deepEqual(ownerHiddenSync.characterTokens.pc.character.classResource, expectedVeil);

    const gmHiddenSyncP = once(gm, 'full_game_state_sync');
    gm.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
    const gmHiddenSync = await gmHiddenSyncP;
    assert.deepEqual(gmHiddenSync.characterTokens.pc.character.classResource, expectedVeil);

    const hiddenObsRec = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(hiddenObsRec.success, false);
    assert.equal(hiddenObsRec.code, 'forbidden');

    ownerRejoined.disconnect();
  });
});
