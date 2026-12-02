'use strict';

/**
 * Inscriptor Signed Placed-Effect Loop — Production Stack Verification
 *
 * Runs directly against the live signed PE1-PE4 policy (`PE1-PE4:first-armed-trap:2026-11-29`)
 * without activating the isolated `placedEffectTestPolicy` swap loader:
 *   1. Wizard compile + GM admit of an Inscriptor `authored-effect:v1` manual-expiry `-15 ft`
 *      movement slow (`enemy`, `1 AP`, `2 Mana`, `classId: 'inscriptor'`).
 *   2. GM places armed `placed-effect:v1` (`family: 'inscription'`, `armed: true`, `radiusFeet: 10`)
 *      bound to Inscriptor PC -> owner pays `1 AP, 2 Mana` once at placement.
 *   3. Privacy scoping (`actor_placed_effect_list` visible to owner & GM; hidden from unrelated
 *      observer until GM calls `actor_placed_effect_reveal`).
 *   4. Enemy voluntary non-teleport displacement into radius (`token_moved`) commits `-15 ft`
 *      movement condition on enemy and auto-disarms inscription (`disarmedReason: 'triggered'`);
 *      teleport entry and second voluntary entry do not fire.
 *   5. GM manual disarm & remove grant zero AP/Mana refund.
 *   6. Unapproved `inscriptorSlots` / `runicResonance` class-payment sync attempts fail closed.
 *   7. Reconnect (`actor_placed_effect_list`, owner-only `actor_recovery`, `roomCheckpoint`
 *      round-trip) preserves the placement and committed `-15 ft` enemy condition.
 */

const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');

const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const placed = require('../services/placedEffect');
const policy = require('../shared/services/placedEffectPolicy');
const roomAccessService = require('../services/roomAccessService');
const roomCheckpoint = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');

const once = (s, e) => new Promise(r => s.once(e, r));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout for ${e}`)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function buildInscriptorSlowDraft({
  id = uuid(),
  name = 'Frostbite Inscription',
  movementFeet = -15,
  label = 'Runic Hobble',
  ap = 1,
  mana = 2
} = {}) {
  const authoredCondition = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'movement',
    movementFeet,
    label,
    expiryPolicy: 'gm-manual',
    durationText: 'Until GM clears it',
    gmNote: 'Inscriptor ground inscription movement penalty.'
  };
  const draft = {
    name,
    description: 'Etches a runic snare that slows an enemy by 15 ft on voluntary entry.',
    level: 1,
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 60,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return {
    ...actors.clone(draft),
    authoredDraft: actors.clone(draft),
    authoredDefinitionId: id
  };
}

describe('Inscriptor signed placed-effect loop (placed-effect:v1) — production mode', function () {
  this.timeout(25000);

  let server, room, gm, owner, observer, scout, writer;
  let gmUid, ownerUid, observerUid, scoutUid;
  let pc, enemyA, enemyB, slowDefRef;

  const live = () => server.rooms.get(room.id);
  const pools = (ref = pc) => {
    const c = actors.locate(live(), ref).token.character;
    return {
      ap: c.actionPoints.current,
      tempAp: c.tempActionPoints || 0,
      mana: c.mana.current,
      tempMana: c.tempMana || 0
    };
  };

  beforeEach(async () => {
    assert.equal(policy.POLICY.creatorApproval.reference, 'PE1-PE4:first-armed-trap:2026-11-29');
    assert.equal(policy.armedApproved(), true);

    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer, debounceMs: 25 });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_placed_effect_list', 'actor_placed_effect_place', 'actor_placed_effect_disarm',
      'actor_placed_effect_reveal', 'actor_placed_effect_remove',
      'actor_relationship_set', 'actor_recovery', 'token_moved', 'character_moved',
      'join_room', 'request_room_checkpoint'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    observerUid = server.nextUserId();
    scoutUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);
    server.registerAuthToken('scout', scoutUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    for (const [role, tokenName] of [['owner', 'owner'], ['observer', 'observer'], ['scout', 'scout']]) {
      const sock = server.connect({ token: tokenName });
      await once(sock, 'connect');
      const joined = once(sock, 'room_joined');
      sock.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await joined;
      if (role === 'owner') owner = sock;
      else if (role === 'observer') observer = sock;
      else scout = sock;
    }

    server.setCharacterOwner('c-inscriptor', ownerUid);
    server.setCharacterOwner('c-observer', observerUid);
    server.setCharacterOwner('c-scout', scoutUid);

    const map = () => room.gameState.maps.default;
    map().gridType = 'square';
    map().gridSize = 50;
    map().feetPerTile = 5;
    map().offsetX = 0;
    map().offsetY = 0;

    map().characterTokens.pc = {
      id: 'pc',
      mapId: 'default',
      ownerUserId: ownerUid,
      position: { x: 125, y: 325 },
      character: {
        id: 'c-inscriptor',
        name: 'Theron',
        class: 'Inscriptor',
        health: { current: 26, max: 26 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'inscriptor-slots',
          current: 4,
          max: 4,
          slots: ['available', 'available', 'available', 'available']
        }
      },
      state: { conditions: [] }
    };
    const pcBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c-inscriptor' },
      snapshotHash: actors.hash(map().characterTokens.pc)
    });
    assert.equal(pcBind.success, true, JSON.stringify(pcBind));
    pc = pcBind.ref;

    map().tokens.enemyA = {
      id: 'enemyA',
      name: 'Ash Raider',
      mapId: 'default',
      creatureId: 'raider-a',
      position: { x: 225, y: 325 },
      stats: { maxHp: 30, maxMana: 0, maxAP: 4, speed: 30 },
      state: { currentHp: 30, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    const enemyABind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'enemyA' },
      snapshotHash: actors.hash(map().tokens.enemyA)
    });
    assert.equal(enemyABind.success, true, JSON.stringify(enemyABind));
    enemyA = enemyABind.ref;

    map().tokens.enemyB = {
      id: 'enemyB',
      name: 'Cinder Hound',
      mapId: 'default',
      creatureId: 'raider-b',
      position: { x: 225, y: 375 },
      stats: { maxHp: 24, maxMana: 0, maxAP: 4, speed: 35 },
      state: { currentHp: 24, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    const enemyBBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'enemyB' },
      snapshotHash: actors.hash(map().tokens.enemyB)
    });
    assert.equal(enemyBBind.success, true, JSON.stringify(enemyBBind));
    enemyB = enemyBBind.ref;

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      expectedRelationshipRevision: relationships.revision(live()),
      pairs: [
        { a: pc, b: enemyA },
        { a: pc, b: enemyB }
      ],
      value: 'enemy'
    });
    assert.equal(rel.success, true, JSON.stringify(rel));

    const draft = buildInscriptorSlowDraft();
    const compiled = pure.definitionFromWizard(draft, {
      roomId: room.id,
      classId: 'inscriptor',
      definitionVersion: 1
    });
    assert.equal(compiled.ok, true, JSON.stringify(compiled));
    assert.equal(compiled.definition.capability, pure.EFFECT_CAPABILITY);
    assert.equal(compiled.definition.binding.classId, 'inscriptor');
    assert.equal(compiled.definition.timing.expiryPolicy, 'gm-manual');
    assert.equal(compiled.definition.targeting.restriction, 'enemy');
    assert.deepEqual(compiled.definition.effects.condition, {
      kind: 'movement',
      feet: -15,
      label: 'Runic Hobble'
    });
    assert.deepEqual(compiled.definition.resourceCost, { actionPoints: 1, mana: 2 });

    const admitRes = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      definitionVersion: 1,
      record: draft,
      classId: 'inscriptor'
    });
    assert.equal(admitRes.success, true, JSON.stringify(admitRes));
    slowDefRef = admitRes.definitionRef;
  });

  afterEach(async () => {
    gm?.disconnect();
    owner?.disconnect();
    observer?.disconnect();
    scout?.disconnect();
    await server?.stop();
  });

  it('runs the full signed PE1-PE4 Inscriptor placed-effect loop across placement, privacy reveal, movement trigger, disarm/remove zero refund, fail-closed class sync, and reconnect', async () => {
    // 1. Live policy check (no swap loader)
    assert.deepEqual(JSON.parse(JSON.stringify(policy.activeRules())), {
      armedAllowed: true,
      triggerEligibility: {
        actorKind: 'any',
        relationship: 'authored',
        voluntaryMoveOnly: true,
        triggersRegardlessOfDiscovery: true
      },
      payment: 'pay-once-at-placement',
      refundOnDisarmOrRemove: false,
      visibility: 'owner-and-gm',
      revealMode: 'gm-context-menu-per-player',
      expiry: 'disarm-on-first-trigger'
    });

    // 2. GM places armed inscription (family: 'inscription', armed: true, radiusFeet: 10)
    const obsReceiptPromise = once(observer, 'actor_consequence_accepted');
    const ownerChangedPromise = once(owner, 'actor_placed_effect_changed');
    const placeRes = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: 0,
      owner: pc,
      definitionRef: slowDefRef,
      family: 'inscription',
      armed: true,
      location: { mapId: 'default', position: { x: 425, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(placeRes.success, true, JSON.stringify(placeRes));
    const insc1 = placeRes.placement;
    assert.equal(insc1.contract, 'placed-effect:v1');
    assert.equal(insc1.family, 'inscription');
    assert.equal(insc1.armed, true);
    assert.equal(insc1.state, 'armed');
    assert.equal(insc1.location.radiusFeet, 10);
    assert.equal(insc1.targetingRestriction, 'enemy');
    assert.equal(insc1.payment.mode, 'pay-once-at-placement');
    assert.equal(insc1.payment.ap, 1);
    assert.equal(insc1.payment.mana, 2);
    assert.equal(insc1.payment.refunded, false);

    // Paid once at placement: AP 4 -> 3, Mana 10 -> 8
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 8, tempMana: 0 });
    await ownerChangedPromise;

    // Observer receipt scrubs placed-effect identity & coordinates
    const obsReceipt = await obsReceiptPromise;
    assert.deepEqual(JSON.parse(obsReceipt.receipt.adjudication.chosenResult), {
      placedContract: 'placed-effect:v1',
      action: 'place',
      undisclosed: true
    });

    // 3. Privacy: owner & GM see placement; unrelated observers do NOT see it until GM reveal
    const gmList = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(gmList.success, true);
    assert.equal(gmList.placements.length, 1);
    assert.equal(gmList.placements[0].family, 'inscription');

    const ownerList = await ack(owner, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(ownerList.success, true);
    assert.equal(ownerList.placements.length, 1);
    assert.equal(ownerList.placements[0].gmUid, undefined);

    assert.deepEqual((await ack(observer, 'actor_placed_effect_list', { roomId: room.id })).placements, []);
    assert.deepEqual((await ack(scout, 'actor_placed_effect_list', { roomId: room.id })).placements, []);
    const clientState = roomAccessService.projectGameStateForClient(live(), { uid: ownerUid, isGM: false });
    assert.equal(Object.prototype.hasOwnProperty.call(clientState, placed.LEDGER_KEY), false);

    // Non-GM reveal refused; GM reveal to observer succeeds without leaking to scout
    const nonGmReveal = await ack(owner, 'actor_placed_effect_reveal', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: placeRes.revision,
      placementId: insc1.placementId,
      targetUid: observerUid
    });
    assert.equal(nonGmReveal.success, false);
    assert.equal(nonGmReveal.code, 'forbidden');

    const scoutEvents = [];
    scout.on('actor_placed_effect_changed', payload => scoutEvents.push(payload));
    const obsChanged = once(observer, 'actor_placed_effect_changed');
    const revealRes = await ack(gm, 'actor_placed_effect_reveal', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: placeRes.revision,
      placementId: insc1.placementId,
      targetUid: observerUid
    });
    assert.equal(revealRes.success, true, JSON.stringify(revealRes));
    await obsChanged;
    await sleep(30);
    assert.equal(scoutEvents.length, 0);

    const obsAfterReveal = await ack(observer, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(obsAfterReveal.placements.length, 1);
    assert.equal(obsAfterReveal.placements[0].placementId, insc1.placementId);
    assert.equal(obsAfterReveal.placements[0].revealedToViewer, true);
    assert.equal(obsAfterReveal.placements[0].revealedToUids, undefined);
    assert.deepEqual((await ack(scout, 'actor_placed_effect_list', { roomId: room.id })).placements, []);

    // 4. Teleport entry does NOT trigger; voluntary non-teleport displacement commits -15 ft condition & disarms
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyB',
      mapId: 'default',
      position: { x: 425, y: 325 },
      isTeleport: true,
      movementKind: 'teleport',
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);
    assert.equal((await ack(gm, 'actor_placed_effect_list', { roomId: room.id })).placements[0].state, 'armed');

    const triggerReceiptPromise = once(owner, 'actor_consequence_accepted');
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyA',
      mapId: 'default',
      position: { x: 425, y: 325 },
      actionId: uuid()
    });
    const triggerAccepted = await triggerReceiptPromise;
    await sleep(60);

    assert.equal(triggerAccepted.success, true);
    assert.deepEqual(triggerAccepted.receipt.target, enemyA);
    const triggerChosen = JSON.parse(triggerAccepted.receipt.adjudication.chosenResult);
    assert.equal(triggerChosen.placedContract, 'placed-effect:v1');
    assert.equal(triggerChosen.family, 'inscription');
    assert.equal(triggerChosen.disarmed, true);

    const enemyConditions = actors.locate(live(), enemyA).token.state.conditions;
    assert.equal(enemyConditions.length, 1);
    assert.equal(enemyConditions[0].name, 'Runic Hobble');
    assert.equal(enemyConditions[0].conditionKey, 'movement-modifier');
    assert.deepEqual(enemyConditions[0].effects, { movementSpeed: -15 });
    assert.equal(enemyConditions[0].sharedTiming, 'manual');

    const afterTriggerList = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(afterTriggerList.placements[0].state, 'disarmed');
    assert.equal(afterTriggerList.placements[0].armed, false);
    assert.equal(afterTriggerList.placements[0].disarmedReason, 'triggered');
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 8, tempMana: 0 });

    // Second voluntary entry does NOT fire again (move enemyB out and back in)
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyB',
      mapId: 'default',
      position: { x: 225, y: 375 },
      actionId: uuid()
    });
    await sleep(80);
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyB',
      mapId: 'default',
      position: { x: 425, y: 325 },
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);
    assert.equal(actors.locate(live(), enemyA).token.state.conditions.length, 1);

    // 5. Place inscription #2, verify GM disarm & remove grant zero AP/Mana refund
    const place2Res = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: afterTriggerList.revision,
      owner: pc,
      definitionRef: slowDefRef,
      family: 'inscription',
      armed: true,
      location: { mapId: 'default', position: { x: 625, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(place2Res.success, true, JSON.stringify(place2Res));
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 6, tempMana: 0 });

    const disarmRes = await ack(gm, 'actor_placed_effect_disarm', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: place2Res.revision,
      placementId: place2Res.placement.placementId
    });
    assert.equal(disarmRes.success, true, JSON.stringify(disarmRes));
    assert.equal(disarmRes.placement.state, 'disarmed');
    assert.equal(disarmRes.placement.armed, false);
    assert.equal(disarmRes.placement.disarmedReason, 'gm-disarm');
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 6, tempMana: 0 });

    // Entering manually disarmed inscription #2 does not trigger
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyB',
      mapId: 'default',
      position: { x: 625, y: 325 },
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);

    const removeRes = await ack(gm, 'actor_placed_effect_remove', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: disarmRes.revision,
      placementId: place2Res.placement.placementId
    });
    assert.equal(removeRes.success, true, JSON.stringify(removeRes));
    assert.equal(removeRes.placements.length, 1);
    assert.equal(removeRes.placements[0].placementId, insc1.placementId);
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 6, tempMana: 0 });

    // 6. Unapproved `inscriptorSlots` / `runicResonance` class payments fail closed
    assert.throws(
      () => payments.validateValue('inscriptorSlots', { type: 'inscriptorSlots', current: 4, max: 4 }),
      err => err.code === 'unsupported_class_payment'
    );
    assert.throws(
      () => payments.validateValue('runicResonance', { type: 'runicResonance', current: 2, max: 6 }),
      err => err.code === 'unsupported_class_payment'
    );

    const pcRev = actors.locate(live(), pc).contract.revision;
    for (const [domain, val] of [
      ['inscriptorSlots', { type: 'inscriptorSlots', current: 3, max: 4 }],
      ['runicResonance', { type: 'runicResonance', current: 2, max: 6 }]
    ]) {
      const failAck = await ack(owner, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        actors: [{
          ref: pc,
          expectedRevision: pcRev,
          classPayment: { mode: 'sync', before: null, after: { domain, value: val } }
        }]
      });
      assert.equal(failAck.success, false);
      assert.equal(failAck.code, 'unsupported_class_payment');
    }

    // 7. Reconnect + actor_recovery + actor_placed_effect_list + roomCheckpoint preserve placement & committed condition
    owner.disconnect();
    const ownerRejoined = server.connect({ token: 'owner' });
    await once(ownerRejoined, 'connect');
    const joined = once(ownerRejoined, 'room_joined');
    ownerRejoined.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await joined;
    owner = ownerRejoined;

    const listAfterReconnect = await ack(ownerRejoined, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(listAfterReconnect.success, true);
    assert.equal(listAfterReconnect.placements.length, 1);
    assert.equal(listAfterReconnect.placements[0].placementId, insc1.placementId);
    assert.equal(listAfterReconnect.placements[0].family, 'inscription');
    assert.equal(listAfterReconnect.placements[0].state, 'disarmed');
    assert.equal(listAfterReconnect.placements[0].disarmedReason, 'triggered');

    const obsRec = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(obsRec.success, false);
    assert.equal(obsRec.code, 'forbidden');

    const ownerRec = await ack(ownerRejoined, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(ownerRec.success, true, JSON.stringify(ownerRec));
    assert.equal(ownerRec.recovery.rawToken.character.class, 'Inscriptor');
    assert.equal(ownerRec.recovery.rawToken.character.actionPoints.current, 2);
    assert.equal(ownerRec.recovery.rawToken.character.mana.current, 6);
    assert.deepEqual(ownerRec.recovery.rawToken.character.classResource, {
      type: 'inscriptor-slots',
      current: 4,
      max: 4,
      slots: ['available', 'available', 'available', 'available']
    });

    const cpRes = await ack(gm, 'request_room_checkpoint', { roomId: room.id });
    assert.equal(cpRes.success, true, JSON.stringify(cpRes));

    const docs = roomCheckpoint.buildCheckpointDocuments({
      roomId: room.id,
      gameState: live().gameState,
      revision: 1,
      serverTimestamp: () => ({ __ts: 1 }),
      deleteField: () => ({ __del: true })
    });
    assert.equal(docs.ok, true, JSON.stringify(docs));
    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
      checkpoint: docs.manifest,
      globalDoc: docs.global.data,
      mapDocsById: Object.fromEntries(docs.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    const hydrated = roomCheckpoint.hydrateSnapshotToGameState(decoded);
    assert.equal(hydrated[placed.LEDGER_KEY].placements.length, 1);
    assert.equal(hydrated[placed.LEDGER_KEY].placements[0].placementId, insc1.placementId);
    assert.equal(hydrated[placed.LEDGER_KEY].placements[0].disarmedReason, 'triggered');
    assert.equal(hydrated.maps.default.tokens.enemyA.state.conditions.length, 1);
    assert.equal(hydrated.maps.default.tokens.enemyA.state.conditions[0].name, 'Runic Hobble');
    assert.deepEqual(hydrated.maps.default.tokens.enemyA.state.conditions[0].effects, { movementSpeed: -15 });
  });
});
