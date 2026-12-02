'use strict';

/**
 * Totemist Signed Placed-Effect Loop — Production Stack Verification
 *
 * Runs directly against the live signed PE1-PE4 policy (`PE1-PE4:first-armed-trap:2026-11-29`)
 * without activating the isolated `placedEffectTestPolicy` swap loader:
 *   1. Wizard compile + GM admit of Totemist `authored-effect:v1` manual-expiry Flat DR
 *      (`+2 DR`, `ally`, `1 AP`, `2 Mana`, `classId: 'totemist'`) AND movement slow
 *      (`-10 ft`, `enemy`, `1 AP`, `2 Mana`, `classId: 'totemist'`).
 *   2. GM places armed `placed-effect:v1` (`family: 'totem'`, `armed: true`, `radiusFeet: 10`)
 *      bound to Totemist PC -> owner pays `1 AP, 2 Mana` once at placement.
 *   3. Privacy scoping (`actor_placed_effect_list` visible to owner & GM; hidden from unrelated
 *      observers until GM calls `actor_placed_effect_reveal`).
 *   4. Voluntary `token_moved` entry triggers canonical condition (`+2 DR` on ally, `-10 ft`
 *      movement slow on enemy) and auto-disarms totem (`disarmedReason: 'triggered'`);
 *      second entry does NOT refire; teleport entry is ignored.
 *   5. GM manual disarm & remove grant zero AP/Mana refund.
 *   6. Unapproved `totemistVessels` / `totemicAttunement` class-payment sync attempts fail closed.
 *   7. Reconnect (`actor_placed_effect_list`, owner-only `actor_recovery`, `roomCheckpoint`
 *      round-trip) preserves placements and committed `+2 DR` / `-10 ft` conditions.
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

const once = (s, e) => new Promise((r) => s.once(e, r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout for ${e}`)), 5000);
  s.emit(e, d, (r) => { clearTimeout(t); resolve(r); });
});

function buildTotemistFlatDrDraft({
  id = uuid(),
  name = 'Hearthward Totem',
  drAmount = 2,
  label = 'Hearth Ward',
  ap = 1,
  mana = 2
} = {}) {
  const authoredCondition = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'damageReduction',
    drAmount,
    label,
    expiryPolicy: 'gm-manual',
    durationText: 'Until GM clears it',
    gmNote: 'Totemist hearth vessel flat damage reduction.'
  };
  const draft = {
    name,
    description: 'Plants a hearth totem granting +2 flat DR to an ally on voluntary entry.',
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
      targetRestrictions: ['ally']
    },
    resourceCost: { actionPoints: ap, mana }
  };
  return {
    ...actors.clone(draft),
    authoredDraft: actors.clone(draft),
    authoredDefinitionId: id
  };
}

function buildTotemistSlowDraft({
  id = uuid(),
  name = 'Cragmire Totem',
  movementFeet = -10,
  label = 'Earth Bind',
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
    gmNote: 'Totemist earth vessel movement penalty.'
  };
  const draft = {
    name,
    description: 'Plants an earth totem slowing an enemy by 10 ft on voluntary entry.',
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

describe('Totemist signed placed-effect loop (placed-effect:v1) — production mode', function () {
  this.timeout(25000);

  let server, room, gm, owner, observer, scout, writer;
  let gmUid, ownerUid, observerUid, scoutUid;
  let pc, allyBeast, allyBeast2, enemyA, enemyB;
  let hearthDrDefRef, mireSlowDefRef;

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

    server.setCharacterOwner('c-totemist', ownerUid);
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
        id: 'c-totemist',
        name: 'Kaelen',
        class: 'Totemist',
        health: { current: 28, max: 28 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'totemist-vessels',
          current: 0,
          max: 3,
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' },
            { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
            { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' }
          ]
        }
      },
      state: { conditions: [] }
    };
    const pcBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c-totemist' },
      snapshotHash: actors.hash(map().characterTokens.pc)
    });
    assert.equal(pcBind.success, true, JSON.stringify(pcBind));
    pc = pcBind.ref;

    map().tokens.allyBeast = {
      id: 'allyBeast',
      name: 'Hearth Ram',
      mapId: 'default',
      creatureId: 'ram-1',
      position: { x: 175, y: 275 },
      stats: { maxHp: 26, maxMana: 0, maxAP: 4, speed: 30 },
      state: { currentHp: 26, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    const ally1Bind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'allyBeast' },
      snapshotHash: actors.hash(map().tokens.allyBeast)
    });
    assert.equal(ally1Bind.success, true, JSON.stringify(ally1Bind));
    allyBeast = ally1Bind.ref;

    map().tokens.allyBeast2 = {
      id: 'allyBeast2',
      name: 'Crag Stag',
      mapId: 'default',
      creatureId: 'stag-2',
      position: { x: 175, y: 225 },
      stats: { maxHp: 26, maxMana: 0, maxAP: 4, speed: 35 },
      state: { currentHp: 26, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    const ally2Bind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'allyBeast2' },
      snapshotHash: actors.hash(map().tokens.allyBeast2)
    });
    assert.equal(ally2Bind.success, true, JSON.stringify(ally2Bind));
    allyBeast2 = ally2Bind.ref;

    map().tokens.enemyA = {
      id: 'enemyA',
      name: 'Bog Stalker',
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

    const relAlly = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      expectedRelationshipRevision: relationships.revision(live()),
      pairs: [
        { a: pc, b: allyBeast },
        { a: pc, b: allyBeast2 }
      ],
      value: 'ally'
    });
    assert.equal(relAlly.success, true, JSON.stringify(relAlly));

    const relEnemy = await ack(gm, 'actor_relationship_set', {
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
    assert.equal(relEnemy.success, true, JSON.stringify(relEnemy));

    // Compile + admit Totemist Flat DR (+2 DR, ally, 1 AP, 2 Mana)
    const drDraft = buildTotemistFlatDrDraft();
    const compiledDr = pure.definitionFromWizard(drDraft, {
      roomId: room.id,
      classId: 'totemist',
      definitionVersion: 1
    });
    assert.equal(compiledDr.ok, true, JSON.stringify(compiledDr));
    assert.equal(compiledDr.definition.capability, pure.EFFECT_CAPABILITY);
    assert.equal(compiledDr.definition.binding.classId, 'totemist');
    assert.equal(compiledDr.definition.timing.expiryPolicy, 'gm-manual');
    assert.equal(compiledDr.definition.targeting.restriction, 'ally');
    assert.deepEqual(compiledDr.definition.effects.condition, {
      kind: 'damageReduction',
      amount: 2,
      label: 'Hearth Ward'
    });
    assert.deepEqual(compiledDr.definition.resourceCost, { actionPoints: 1, mana: 2 });

    const admitDr = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      definitionVersion: 1,
      record: drDraft,
      classId: 'totemist'
    });
    assert.equal(admitDr.success, true, JSON.stringify(admitDr));
    hearthDrDefRef = admitDr.definitionRef;

    // Compile + admit Totemist movement slow (-10 ft, enemy, 1 AP, 2 Mana)
    const slowDraft = buildTotemistSlowDraft();
    const compiledSlow = pure.definitionFromWizard(slowDraft, {
      roomId: room.id,
      classId: 'totemist',
      definitionVersion: 1
    });
    assert.equal(compiledSlow.ok, true, JSON.stringify(compiledSlow));
    assert.equal(compiledSlow.definition.capability, pure.EFFECT_CAPABILITY);
    assert.equal(compiledSlow.definition.binding.classId, 'totemist');
    assert.equal(compiledSlow.definition.timing.expiryPolicy, 'gm-manual');
    assert.equal(compiledSlow.definition.targeting.restriction, 'enemy');
    assert.deepEqual(compiledSlow.definition.effects.condition, {
      kind: 'movement',
      feet: -10,
      label: 'Earth Bind'
    });
    assert.deepEqual(compiledSlow.definition.resourceCost, { actionPoints: 1, mana: 2 });

    const admitSlow = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      definitionVersion: 1,
      record: slowDraft,
      classId: 'totemist'
    });
    assert.equal(admitSlow.success, true, JSON.stringify(admitSlow));
    mireSlowDefRef = admitSlow.definitionRef;
  });

  afterEach(async () => {
    gm?.disconnect();
    owner?.disconnect();
    observer?.disconnect();
    scout?.disconnect();
    await server?.stop();
  });

  it('runs the full signed PE1-PE4 Totemist placed-effect loop across placement, privacy reveal, Flat DR & movement slow triggers, disarm/remove zero refund, fail-closed class sync, and reconnect', async () => {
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

    // 2. GM places armed Totem #1 (Flat DR +2 DR, ally, family: 'totem', armed: true, radiusFeet: 10)
    const obsReceiptPromise = once(observer, 'actor_consequence_accepted');
    const ownerChangedPromise = once(owner, 'actor_placed_effect_changed');
    const placeDrRes = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: 0,
      owner: pc,
      definitionRef: hearthDrDefRef,
      family: 'totem',
      armed: true,
      location: { mapId: 'default', position: { x: 425, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(placeDrRes.success, true, JSON.stringify(placeDrRes));
    const totemDr = placeDrRes.placement;
    assert.equal(totemDr.contract, 'placed-effect:v1');
    assert.equal(totemDr.family, 'totem');
    assert.equal(totemDr.armed, true);
    assert.equal(totemDr.state, 'armed');
    assert.equal(totemDr.location.radiusFeet, 10);
    assert.equal(totemDr.targetingRestriction, 'ally');
    assert.equal(totemDr.payment.mode, 'pay-once-at-placement');
    assert.equal(totemDr.payment.ap, 1);
    assert.equal(totemDr.payment.mana, 2);
    assert.equal(totemDr.payment.refunded, false);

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
    assert.equal(gmList.placements[0].family, 'totem');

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
      expectedRevision: placeDrRes.revision,
      placementId: totemDr.placementId,
      targetUid: observerUid
    });
    assert.equal(nonGmReveal.success, false);
    assert.equal(nonGmReveal.code, 'forbidden');

    const scoutEvents = [];
    scout.on('actor_placed_effect_changed', (payload) => scoutEvents.push(payload));
    const obsChanged = once(observer, 'actor_placed_effect_changed');
    const revealRes = await ack(gm, 'actor_placed_effect_reveal', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: placeDrRes.revision,
      placementId: totemDr.placementId,
      targetUid: observerUid
    });
    assert.equal(revealRes.success, true, JSON.stringify(revealRes));
    await obsChanged;
    await sleep(30);
    assert.equal(scoutEvents.length, 0);

    const obsAfterReveal = await ack(observer, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(obsAfterReveal.placements.length, 1);
    assert.equal(obsAfterReveal.placements[0].placementId, totemDr.placementId);
    assert.equal(obsAfterReveal.placements[0].revealedToViewer, true);
    assert.equal(obsAfterReveal.placements[0].revealedToUids, undefined);
    assert.deepEqual((await ack(scout, 'actor_placed_effect_list', { roomId: room.id })).placements, []);

    // 4a. Teleport entry by allyBeast2 is ignored; voluntary entry by allyBeast triggers +2 DR & auto-disarms
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'allyBeast2',
      mapId: 'default',
      position: { x: 425, y: 325 },
      isTeleport: true,
      movementKind: 'teleport',
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), allyBeast2).token.state.conditions, []);
    assert.equal((await ack(gm, 'actor_placed_effect_list', { roomId: room.id })).placements[0].state, 'armed');

    const drReceiptPromise = once(owner, 'actor_consequence_accepted');
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'allyBeast',
      mapId: 'default',
      position: { x: 425, y: 325 },
      actionId: uuid()
    });
    const drAccepted = await drReceiptPromise;
    await sleep(60);

    assert.equal(drAccepted.success, true);
    assert.deepEqual(drAccepted.receipt.target, allyBeast);
    const drChosen = JSON.parse(drAccepted.receipt.adjudication.chosenResult);
    assert.equal(drChosen.placedContract, 'placed-effect:v1');
    assert.equal(drChosen.family, 'totem');
    assert.equal(drChosen.disarmed, true);

    const allyConditions = actors.locate(live(), allyBeast).token.state.conditions;
    assert.equal(allyConditions.length, 1);
    assert.equal(allyConditions[0].name, 'Hearth Ward');
    assert.equal(allyConditions[0].conditionKey, 'damage-reduction-modifier');
    assert.deepEqual(allyConditions[0].effects, { damageReduction: 2 });
    assert.equal(allyConditions[0].sharedTiming, 'manual');

    const afterDrList = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(afterDrList.placements[0].state, 'disarmed');
    assert.equal(afterDrList.placements[0].armed, false);
    assert.equal(afterDrList.placements[0].disarmedReason, 'triggered');
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 8, tempMana: 0 });

    // Second voluntary entry does NOT refire on disarmed DR totem
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'allyBeast2',
      mapId: 'default',
      position: { x: 175, y: 225 },
      actionId: uuid()
    });
    await sleep(80);
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'allyBeast2',
      mapId: 'default',
      position: { x: 425, y: 325 },
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), allyBeast2).token.state.conditions, []);
    assert.equal(actors.locate(live(), allyBeast).token.state.conditions.length, 1);

    // 4b. Place armed Totem #2 (-10 ft slow, enemy, family: 'totem', armed: true, radiusFeet: 10)
    const placeSlowRes = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: afterDrList.revision,
      owner: pc,
      definitionRef: mireSlowDefRef,
      family: 'totem',
      armed: true,
      location: { mapId: 'default', position: { x: 625, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(placeSlowRes.success, true, JSON.stringify(placeSlowRes));
    const totemSlow = placeSlowRes.placement;
    assert.equal(totemSlow.family, 'totem');
    assert.equal(totemSlow.targetingRestriction, 'enemy');
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 6, tempMana: 0 });

    // Teleport ignored on slow totem; voluntary enemyA entry triggers -10 ft & auto-disarms
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyB',
      mapId: 'default',
      position: { x: 625, y: 325 },
      isTeleport: true,
      movementKind: 'teleport',
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);

    const slowReceiptPromise = once(owner, 'actor_consequence_accepted');
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyA',
      mapId: 'default',
      position: { x: 625, y: 325 },
      actionId: uuid()
    });
    const slowAccepted = await slowReceiptPromise;
    await sleep(60);

    assert.equal(slowAccepted.success, true);
    assert.deepEqual(slowAccepted.receipt.target, enemyA);
    const slowChosen = JSON.parse(slowAccepted.receipt.adjudication.chosenResult);
    assert.equal(slowChosen.placedContract, 'placed-effect:v1');
    assert.equal(slowChosen.family, 'totem');
    assert.equal(slowChosen.disarmed, true);

    const enemyConditions = actors.locate(live(), enemyA).token.state.conditions;
    assert.equal(enemyConditions.length, 1);
    assert.equal(enemyConditions[0].name, 'Earth Bind');
    assert.equal(enemyConditions[0].conditionKey, 'movement-modifier');
    assert.deepEqual(enemyConditions[0].effects, { movementSpeed: -10 });
    assert.equal(enemyConditions[0].sharedTiming, 'manual');

    const afterSlowList = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    const slowEntry = afterSlowList.placements.find((p) => p.placementId === totemSlow.placementId);
    assert.equal(slowEntry.state, 'disarmed');
    assert.equal(slowEntry.armed, false);
    assert.equal(slowEntry.disarmedReason, 'triggered');

    // Second voluntary enemy entry does NOT refire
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
      position: { x: 625, y: 325 },
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);

    // 5. Place Totem #3, verify GM manual disarm & remove grant zero AP/Mana refund
    const place3Res = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: afterSlowList.revision,
      owner: pc,
      definitionRef: mireSlowDefRef,
      family: 'totem',
      armed: true,
      location: { mapId: 'default', position: { x: 825, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(place3Res.success, true, JSON.stringify(place3Res));
    assert.deepEqual(pools(), { ap: 1, tempAp: 0, mana: 4, tempMana: 0 });

    const disarmRes = await ack(gm, 'actor_placed_effect_disarm', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: place3Res.revision,
      placementId: place3Res.placement.placementId
    });
    assert.equal(disarmRes.success, true, JSON.stringify(disarmRes));
    assert.equal(disarmRes.placement.state, 'disarmed');
    assert.equal(disarmRes.placement.armed, false);
    assert.equal(disarmRes.placement.disarmedReason, 'gm-disarm');
    assert.deepEqual(pools(), { ap: 1, tempAp: 0, mana: 4, tempMana: 0 });

    // Entering manually disarmed Totem #3 does not trigger
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId: 'enemyB',
      mapId: 'default',
      position: { x: 825, y: 325 },
      actionId: uuid()
    });
    await sleep(120);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);

    const removeRes = await ack(gm, 'actor_placed_effect_remove', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: disarmRes.revision,
      placementId: place3Res.placement.placementId
    });
    assert.equal(removeRes.success, true, JSON.stringify(removeRes));
    assert.equal(removeRes.placements.length, 2);
    assert.deepEqual(pools(), { ap: 1, tempAp: 0, mana: 4, tempMana: 0 });

    // 6. Unapproved `totemistVessels` / `totemicAttunement` class payments fail closed
    assert.throws(
      () => payments.validateValue('totemistVessels', { type: 'totemistVessels', vessels: [{ id: 'hearth', die: 'd6', state: 'awake' }] }),
      (err) => err.code === 'unsupported_class_payment'
    );
    assert.throws(
      () => payments.validateValue('totemicAttunement', { type: 'totemicAttunement', current: 2, max: 10 }),
      (err) => err.code === 'unsupported_class_payment'
    );

    const pcRev = actors.locate(live(), pc).contract.revision;
    for (const [domain, val] of [
      ['totemistVessels', { type: 'totemistVessels', vessels: [{ id: 'hearth', die: 'd6', state: 'awake' }] }],
      ['totemicAttunement', { type: 'totemicAttunement', current: 2, max: 10 }]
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

    // 7. Reconnect + actor_placed_effect_list + owner-only actor_recovery + roomCheckpoint preserve placements & conditions
    owner.disconnect();
    const ownerRejoined = server.connect({ token: 'owner' });
    await once(ownerRejoined, 'connect');
    const joined = once(ownerRejoined, 'room_joined');
    ownerRejoined.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await joined;
    owner = ownerRejoined;

    const listAfterReconnect = await ack(ownerRejoined, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(listAfterReconnect.success, true);
    assert.equal(listAfterReconnect.placements.length, 2);
    assert.equal(listAfterReconnect.placements[0].placementId, totemDr.placementId);
    assert.equal(listAfterReconnect.placements[0].family, 'totem');
    assert.equal(listAfterReconnect.placements[0].state, 'disarmed');
    assert.equal(listAfterReconnect.placements[0].disarmedReason, 'triggered');
    assert.equal(listAfterReconnect.placements[1].placementId, totemSlow.placementId);
    assert.equal(listAfterReconnect.placements[1].family, 'totem');
    assert.equal(listAfterReconnect.placements[1].state, 'disarmed');
    assert.equal(listAfterReconnect.placements[1].disarmedReason, 'triggered');

    const obsRec = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(obsRec.success, false);
    assert.equal(obsRec.code, 'forbidden');

    const ownerRec = await ack(ownerRejoined, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(ownerRec.success, true, JSON.stringify(ownerRec));
    assert.equal(ownerRec.recovery.rawToken.character.class, 'Totemist');
    assert.equal(ownerRec.recovery.rawToken.character.actionPoints.current, 1);
    assert.equal(ownerRec.recovery.rawToken.character.mana.current, 4);
    assert.deepEqual(ownerRec.recovery.rawToken.character.classResource, {
      type: 'totemist-vessels',
      current: 0,
      max: 3,
      vessels: [
        { id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' },
        { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
        { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' }
      ]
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
      mapDocsById: Object.fromEntries(docs.maps.map((m) => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    const hydrated = roomCheckpoint.hydrateSnapshotToGameState(decoded);
    assert.equal(hydrated[placed.LEDGER_KEY].placements.length, 2);
    assert.equal(hydrated[placed.LEDGER_KEY].placements[0].placementId, totemDr.placementId);
    assert.equal(hydrated[placed.LEDGER_KEY].placements[0].disarmedReason, 'triggered');
    assert.equal(hydrated[placed.LEDGER_KEY].placements[1].placementId, totemSlow.placementId);
    assert.equal(hydrated[placed.LEDGER_KEY].placements[1].disarmedReason, 'triggered');

    assert.equal(hydrated.maps.default.tokens.allyBeast.state.conditions.length, 1);
    assert.equal(hydrated.maps.default.tokens.allyBeast.state.conditions[0].name, 'Hearth Ward');
    assert.deepEqual(hydrated.maps.default.tokens.allyBeast.state.conditions[0].effects, { damageReduction: 2 });

    assert.equal(hydrated.maps.default.tokens.enemyA.state.conditions.length, 1);
    assert.equal(hydrated.maps.default.tokens.enemyA.state.conditions[0].name, 'Earth Bind');
    assert.deepEqual(hydrated.maps.default.tokens.enemyA.state.conditions[0].effects, { movementSpeed: -10 });
  });
});
