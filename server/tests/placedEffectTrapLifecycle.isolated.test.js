const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');

const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const definitions = require('../services/installedDefinitionRegistry');
const relationships = require('../services/actorRelationships');
const placed = require('../services/placedEffect');
const placedMovementTrigger = require('../services/placedMovementTrigger');
const roomAccessService = require('../services/roomAccessService');
const roomCheckpoint = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');
const placedTestPolicy = require('./helpers/placedEffectTestPolicy');

const once = (s, e) => new Promise(r => s.once(e, r));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout for ${e}`)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function buildWizardTrapControlDraft({
  id = uuid(),
  name = 'Frost Snare',
  effect = 'movement',
  movementFeet = -10,
  attribute = 'agility',
  attributeAmount = -2,
  label = 'Snared',
  mana = 2,
  actionPoints = 1
} = {}) {
  const authoredCondition = {
    profile: pure.EFFECT_CAPABILITY,
    effect,
    expiryPolicy: 'gm-manual',
    durationText: 'Until GM clears',
    gmNote: 'Manual placement timing.'
  };
  if (effect === 'movement') {
    authoredCondition.movementFeet = movementFeet;
    authoredCondition.label = label;
  } else if (effect === 'attribute') {
    authoredCondition.attribute = attribute;
    authoredCondition.attributeAmount = attributeAmount;
    authoredCondition.label = label;
  }

  const draft = {
    name,
    description: `Ordinary Wizard draft for ${name} (${effect}).`,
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
    resourceCost: { actionPoints, mana }
  };

  return {
    ...actors.clone(draft),
    authoredDraft: actors.clone(draft),
    authoredDefinitionId: id
  };
}

function buildManualTrapDraft({ id = uuid(), name = 'Manual Snare Draft' } = {}) {
  const draft = {
    name,
    description: 'Manual Wizard TRAP draft that stays non-compilable.',
    level: 1,
    spellType: 'TRAP',
    typeConfig: { school: 'arcane' },
    effectTypes: ['damage'],
    damageConfig: { formula: '1d6', damageTypes: ['frost'] },
    targetingConfig: {
      targetingType: 'location',
      rangeType: 'ranged',
      rangeDistance: 30,
      selectionMethod: 'manual',
      aoeShape: 'circle',
      aoeParameters: { radius: 10 },
      targetRestrictions: ['enemy']
    },
    trapConfig: {
      placementRadius: 10,
      maxTriggers: 1,
      trapDuration: 'permanent'
    },
    resourceCost: { actionPoints: 1, mana: 2 }
  };
  return {
    ...actors.clone(draft),
    authoredDraft: actors.clone(draft),
    authoredDefinitionId: id
  };
}

describe('Placed-effect two-trap lifecycle — isolated test configuration', function() {
  this.timeout(30000);

  let server, room, gm, owner, opponent, writer, gmUid, ownerUid, opponentUid;
  let pc, oppPc, enemyA, enemyB, enemyInside, allyCreature, neutralCreature;
  let trap1Draft, trap2Draft, manualTrapDraft, trap1DefRef, trap2DefRef;

  const live = () => server.rooms.get(room.id);

  function captureSnapshot() {
    const r = live();
    const map = r.gameState.maps.default;
    const ledger = actors.ledger(r);
    return {
      pc: {
        health: actors.clone(map.characterTokens.pc.character.health),
        mana: actors.clone(map.characterTokens.pc.character.mana),
        actionPoints: actors.clone(map.characterTokens.pc.character.actionPoints),
        tempHealth: map.characterTokens.pc.character.tempHealth,
        tempMana: map.characterTokens.pc.character.tempMana,
        tempActionPoints: map.characterTokens.pc.character.tempActionPoints,
        conditions: actors.clone(map.characterTokens.pc.state.conditions)
      },
      oppPc: {
        health: actors.clone(map.characterTokens.oppPc.character.health),
        mana: actors.clone(map.characterTokens.oppPc.character.mana),
        actionPoints: actors.clone(map.characterTokens.oppPc.character.actionPoints),
        tempHealth: map.characterTokens.oppPc.character.tempHealth,
        tempMana: map.characterTokens.oppPc.character.tempMana,
        tempActionPoints: map.characterTokens.oppPc.character.tempActionPoints,
        conditions: actors.clone(map.characterTokens.oppPc.state.conditions)
      },
      creatures: Object.fromEntries(
        ['enemyA', 'enemyB', 'enemyInside', 'allyCreature', 'neutralCreature'].map(id => [
          id,
          {
            currentHp: map.tokens[id].state.currentHp,
            tempHealth: map.tokens[id].state.tempHealth,
            currentMana: map.tokens[id].state.currentMana,
            tempMana: map.tokens[id].state.tempMana,
            currentActionPoints: map.tokens[id].state.currentActionPoints,
            tempActionPoints: map.tokens[id].state.tempActionPoints,
            conditions: actors.clone(map.tokens[id].state.conditions)
          }
        ])
      ),
      commitSequence: ledger.commitSequence,
      receiptCount: (ledger.receipts || []).length
    };
  }

  async function rejoinClient(token, name) {
    const sock = server.connect({ token });
    await once(sock, 'connect');
    const joined = once(sock, 'room_joined');
    sock.emit('join_room', { roomId: room.id, playerName: name, password: '' });
    await joined;
    return sock;
  }

  async function moveCreature(tokenId, x, y, extra = {}) {
    gm.emit('token_moved', {
      roomId: room.id,
      tokenId,
      mapId: extra.mapId || 'default',
      position: { x, y },
      actionId: extra.actionId !== undefined ? extra.actionId : uuid(),
      ...(extra.isDragging !== undefined ? { isDragging: extra.isDragging } : {}),
      ...(extra.isTeleport !== undefined ? { isTeleport: extra.isTeleport } : {}),
      ...(extra.forcedMovement !== undefined ? { forcedMovement: extra.forcedMovement } : {}),
      ...(extra.movementKind !== undefined ? { movementKind: extra.movementKind } : {})
    });
    await sleep(120);
  }

  async function moveCharacter(sock, tokenId, characterId, x, y, extra = {}) {
    sock.emit('character_moved', {
      roomId: room.id,
      tokenId,
      characterId,
      mapId: extra.mapId || 'default',
      position: { x, y },
      ...(extra.isDragging !== undefined ? { isDragging: extra.isDragging } : {}),
      ...(extra.isTeleport !== undefined ? { isTeleport: extra.isTeleport } : {}),
      ...(extra.forcedMovement !== undefined ? { forcedMovement: extra.forcedMovement } : {}),
      ...(extra.movementKind !== undefined ? { movementKind: extra.movementKind } : {}),
      ...(extra.isDragging ? {} : { actionId: extra.actionId !== undefined ? extra.actionId : uuid() })
    });
    await sleep(100);
  }

  before(function() {
    placedTestPolicy.requirePolicySwapLoader(
      this,
      'Isolated trap lifecycle tests require --require tests/helpers/placedEffectTestLoader.cjs'
    );
  });

  beforeEach(async() => {
    placedTestPolicy.resetPolicyForTest();

    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async() => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer, debounceMs: 25 });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_placed_effect_list', 'actor_placed_effect_place', 'actor_placed_effect_disarm', 'actor_placed_effect_reveal', 'actor_placed_effect_remove',
      'actor_relationship_set', 'token_moved', 'character_moved', 'join_room'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    opponentUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('opponent', opponentUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    owner = await rejoinClient('owner', 'owner');
    opponent = await rejoinClient('opponent', 'opponent');

    server.setCharacterOwner('c-pc', ownerUid);
    server.setCharacterOwner('c-opp', opponentUid);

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
      position: { x: 125, y: 125 },
      character: {
        id: 'c-pc',
        name: 'Ilse',
        class: 'Arcanoneer',
        health: { current: 25, max: 25 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 2,
        tempActionPoints: 1
      },
      state: { conditions: [] }
    };
    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c-pc' },
      snapshotHash: actors.hash(map().characterTokens.pc)
    })).ref;

    map().characterTokens.oppPc = {
      id: 'oppPc',
      mapId: 'default',
      ownerUserId: opponentUid,
      position: { x: 125, y: 325 },
      character: {
        id: 'c-opp',
        name: 'Vex',
        class: 'Spellguard',
        health: { current: 30, max: 30 },
        mana: { current: 12, max: 12 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    oppPc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'oppPc', ownerUid: opponentUid, characterId: 'c-opp' },
      snapshotHash: actors.hash(map().characterTokens.oppPc)
    })).ref;

    const creatureStarts = [
      ['enemyA', 225, 325],
      ['enemyB', 225, 225],
      ['enemyInside', 425, 325],
      ['allyCreature', 225, 425],
      ['neutralCreature', 225, 525]
    ];
    const refs = {};
    for (const [id, x, y] of creatureStarts) {
      map().tokens[id] = {
        id,
        name: id,
        mapId: 'default',
        creatureId: 'goblin',
        position: { x, y },
        stats: { maxHp: 30, maxMana: 5, maxAP: 4, speed: 30 },
        state: {
          currentHp: 30,
          tempHealth: 0,
          currentMana: 5,
          tempMana: 0,
          currentActionPoints: 4,
          tempActionPoints: 0,
          conditions: []
        }
      };
      const bindRes = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
        snapshotHash: actors.hash(map().tokens[id])
      });
      assert.equal(bindRes.success, true, JSON.stringify(bindRes));
      refs[id] = bindRes.ref;
    }
    ({ enemyA, enemyB, enemyInside, allyCreature, neutralCreature } = refs);

    let relRes = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      expectedRelationshipRevision: relationships.revision(live()),
      pairs: [{ a: pc, b: enemyA }, { a: pc, b: enemyB }, { a: pc, b: enemyInside }, { a: pc, b: oppPc }],
      value: 'enemy'
    });
    assert.equal(relRes.success, true, JSON.stringify(relRes));

    relRes = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      expectedRelationshipRevision: relationships.revision(live()),
      pairs: [{ a: pc, b: allyCreature }],
      value: 'ally'
    });
    assert.equal(relRes.success, true, JSON.stringify(relRes));

    manualTrapDraft = buildManualTrapDraft();
    trap1Draft = buildWizardTrapControlDraft({
      name: 'Frost Snare',
      effect: 'movement',
      movementFeet: -10,
      label: 'Snared',
      mana: 2,
      actionPoints: 1
    });
    trap2Draft = buildWizardTrapControlDraft({
      name: 'Sapping Sigil',
      effect: 'attribute',
      attribute: 'agility',
      attributeAmount: -2,
      label: 'Sapped',
      mana: 3,
      actionPoints: 1
    });

    const admit1 = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      definitionVersion: 1,
      record: trap1Draft,
      classId: 'arcanoneer'
    });
    assert.equal(admit1.success, true, JSON.stringify(admit1));
    trap1DefRef = admit1.definitionRef;

    const admit2 = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      definitionVersion: 1,
      record: trap2Draft,
      classId: 'arcanoneer'
    });
    assert.equal(admit2.success, true, JSON.stringify(admit2));
    trap2DefRef = admit2.definitionRef;
  });

  afterEach(async() => {
    gm?.disconnect();
    owner?.disconnect();
    opponent?.disconnect();
    await server?.stop();
  });

  after(() => {
    placedTestPolicy.resetPolicyForTest();
  });

  it('Trap #1 (Frost Snare, movement -10 ft, 10 ft radius): author, exact GM admit, arm, visibility, non-triggers, crossing trigger, payment/target proof, repeated move, rejoin/checkpoint consumed state, and GM removal', async() => {
    // Verify manual TRAP stays uncompilable while ordinary Wizard ACTION draft compiles cleanly
    const manualCompiled = pure.definitionFromWizard(manualTrapDraft, { roomId: room.id, classId: 'arcanoneer', definitionVersion: 1 });
    assert.equal(manualCompiled.ok, false);
    const compiled1 = pure.definitionFromWizard(trap1Draft, { roomId: room.id, classId: 'arcanoneer', definitionVersion: 1 });
    assert.equal(compiled1.ok, true, JSON.stringify(compiled1));
    assert.equal(compiled1.definition.definitionId, trap1DefRef.definitionId);
    assert.equal(definitions.compileDefinition(compiled1.definition).definitionHash, trap1DefRef.definitionHash);

    // Non-GM cannot place armed trap
    const nonGmPlace = await ack(owner, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: 0,
      owner: pc,
      definitionRef: trap1DefRef,
      family: 'trap',
      armed: true,
      location: { mapId: 'default', position: { x: 425, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(nonGmPlace.success, false);
    assert.equal(nonGmPlace.code, 'forbidden');

    const baseline = captureSnapshot();
    let opponentChanges = 0;
    opponent.on('actor_placed_effect_changed', () => { opponentChanges += 1; });
    const ownerNotice = once(owner, 'actor_placed_effect_changed');

    // Exact GM placement & arming at (425, 325), 10 ft radius — pays 1 AP + 2 Mana once from temp pools first!
    const placeRes = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: 0,
      owner: pc,
      definitionRef: trap1DefRef,
      family: 'trap',
      armed: true,
      location: { mapId: 'default', position: { x: 425, y: 325 }, radiusFeet: 10 }
    });
    assert.equal(placeRes.success, true, JSON.stringify(placeRes));
    const trap1 = placeRes.placement;
    assert.equal(trap1.state, 'armed');
    assert.equal(trap1.armed, true);
    assert.equal(trap1.visibility, 'owner-and-gm');
    assert.equal(trap1.targetingRestriction, 'enemy');
    assert.equal(trap1.rulesSnapshot.payment, 'pay-once-at-placement');
    assert.equal(trap1.rulesSnapshot.refundOnDisarmOrRemove, false);
    assert.equal(trap1.rulesSnapshot.expiry, 'disarm-on-first-trigger');
    assert.deepEqual(trap1.rulesSnapshot.triggerEligibility, {
      actorKind: 'any',
      relationship: 'authored',
      voluntaryMoveOnly: true,
      triggersRegardlessOfDiscovery: true
    });

    await ownerNotice;
    await sleep(30);
    assert.equal(opponentChanges, 0, 'opponent must not receive placed-effect ping for owner-and-gm trap');

    // PE2 payment proof at placement: 1 AP + 2 Mana paid upfront (temp-first) with 1 placement receipt
    const afterPlace = captureSnapshot();
    assert.deepEqual(afterPlace.pc.mana, baseline.pc.mana);
    assert.deepEqual(afterPlace.pc.actionPoints, baseline.pc.actionPoints);
    assert.equal(afterPlace.pc.tempMana, 0);
    assert.equal(afterPlace.pc.tempActionPoints, 0);
    assert.equal(afterPlace.commitSequence, baseline.commitSequence + 1);
    assert.equal(afterPlace.receiptCount, baseline.receiptCount + 1);

    // 3-viewer visibility before reveal + raw state scrubbing
    const gmBefore = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(gmBefore.placements.length, 1);
    assert.equal(gmBefore.placements[0].state, 'armed');
    assert.equal(gmBefore.placements[0].gmUid, gmUid);

    const ownerBefore = await ack(owner, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(ownerBefore.placements.length, 1);
    assert.equal(ownerBefore.placements[0].state, 'armed');
    assert.equal(ownerBefore.placements[0].gmUid, undefined);

    const oppBefore = await ack(opponent, 'actor_placed_effect_list', { roomId: room.id });
    assert.deepEqual(oppBefore.placements, []);

    const projectedRaw = roomAccessService.projectGameStateForClient(live(), { uid: opponentUid, isGM: false });
    assert.equal(Object.prototype.hasOwnProperty.call(projectedRaw, placed.LEDGER_KEY), false);

    // Non-triggers:
    // 1) Actor already inside area (enemyInside at 425,325 -> 475,325 inside -> 225,325 outside)
    await moveCreature('enemyInside', 475, 325);
    await moveCreature('enemyInside', 225, 325);
    // 2) Ineligible creatures (ally, neutral)
    await moveCreature('allyCreature', 425, 325);
    await moveCreature('neutralCreature', 425, 325);
    // 3) Owner PC self-entry & Hostile opponent PC dragging frame (note: committed entry by hostile PC WOULD trigger under PE1!)
    await moveCharacter(owner, 'pc', 'c-pc', 425, 325);
    await moveCharacter(opponent, 'oppPc', 'c-opp', 425, 325, { isDragging: true });
    // Restore oppPc back to outside before committed moves
    await moveCharacter(opponent, 'oppPc', 'c-opp', 125, 325);
    // 4) Ineligible enemy moves: direct isDragging evaluation, zero displacement, teleport, forced movement
    const dragResult = placedMovementTrigger.evaluateMovement(live(), {
      moverToken: actors.locate(live(), enemyA).token,
      mapId: 'default',
      fromPosition: { x: 225, y: 325 },
      toPosition: { x: 425, y: 325 },
      isDragging: true,
      actionId: uuid()
    });
    assert.deepEqual(dragResult, []);
    await moveCreature('enemyA', 225, 325);
    await moveCreature('enemyA', 425, 325, { isTeleport: true, movementKind: 'teleport' });
    await moveCreature('enemyA', 225, 325);
    await moveCreature('enemyA', 425, 325, { forcedMovement: true, movementKind: 'forced' });
    await moveCreature('enemyA', 225, 325);
    assert.deepEqual(actors.locate(live(), neutralCreature).token.state.conditions, []);

    assert.deepEqual(captureSnapshot(), afterPlace, 'none of the ineligible actors or movements may trigger or charge resources');
    assert.equal((await ack(gm, 'actor_placed_effect_list', { roomId: room.id })).placements[0].state, 'armed');

    // Approved crossing: undiscovered enemyA moves voluntarily from outside (225,325) into Trap #1 (425,325)
    const moveActionId = uuid();
    const acceptedPromise = once(owner, 'actor_consequence_accepted');
    const ownerConsumedNotice = once(owner, 'actor_placed_effect_changed');
    await moveCreature('enemyA', 425, 325, { actionId: moveActionId });
    const accepted = await acceptedPromise;
    await ownerConsumedNotice;
    await sleep(30);
    assert.equal(opponentChanges, 0, 'opponent must still not receive placed-effect pings on trigger disarm');

    // Target & payment verification
    assert.equal(accepted.success, true);
    assert.deepEqual(accepted.receipt.target, enemyA);
    assert.deepEqual(accepted.receipt.source, pc);

    const afterTrigger = captureSnapshot();
    // Only enemyA received the condition; everyone else remains clean
    assert.equal(afterTrigger.creatures.enemyA.conditions.length, 1);
    const cond = afterTrigger.creatures.enemyA.conditions[0];
    assert.equal(cond.conditionKey, 'movement-modifier');
    assert.equal(cond.name, 'Snared');
    assert.deepEqual(cond.effects, { movementSpeed: -10 });
    assert.equal(cond.effectDefinition, trap1.sourceRecordId);

    assert.deepEqual(afterTrigger.pc.mana, afterPlace.pc.mana, 'PE2: no second charge on trigger');
    assert.deepEqual(afterTrigger.pc.actionPoints, afterPlace.pc.actionPoints, 'PE2: no second charge on trigger');
    assert.equal(afterTrigger.pc.tempMana, afterPlace.pc.tempMana);
    assert.equal(afterTrigger.pc.tempActionPoints, afterPlace.pc.tempActionPoints);
    assert.deepEqual(afterTrigger.pc.conditions, []);
    assert.deepEqual(afterTrigger.oppPc.conditions, []);
    assert.deepEqual(afterTrigger.creatures.enemyB.conditions, []);
    assert.deepEqual(afterTrigger.creatures.enemyInside.conditions, []);
    assert.deepEqual(afterTrigger.creatures.allyCreature.conditions, []);
    assert.deepEqual(afterTrigger.creatures.neutralCreature.conditions, []);
    assert.equal(afterTrigger.commitSequence, afterPlace.commitSequence + 1);
    assert.equal(afterTrigger.receiptCount, afterPlace.receiptCount + 1);

    // Repeated move checks: same actionId replay, new actionId re-entry, and second enemy crossing
    await moveCreature('enemyA', 425, 325, { actionId: moveActionId });
    await moveCreature('enemyA', 225, 325);
    await moveCreature('enemyA', 425, 325);
    await moveCreature('enemyB', 425, 325);

    const afterRepeats = captureSnapshot();
    assert.equal(afterRepeats.creatures.enemyA.conditions.length, 1);
    assert.deepEqual(afterRepeats.creatures.enemyB.conditions, []);
    assert.equal(afterRepeats.commitSequence, afterTrigger.commitSequence);

    // Socket rejoin for all 3 viewers -> verify disarmed state & visibility persist
    gm.disconnect();
    owner.disconnect();
    opponent.disconnect();
    gm = await rejoinClient('gm', 'gm');
    owner = await rejoinClient('owner', 'owner');
    opponent = await rejoinClient('opponent', 'opponent');

    const gmRejoined = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(gmRejoined.placements.length, 1);
    assert.equal(gmRejoined.placements[0].state, 'disarmed');
    assert.equal(gmRejoined.placements[0].armed, false);
    assert.equal(gmRejoined.placements[0].disarmedReason, 'triggered');
    assert.deepEqual(gmRejoined.placements[0].consumedBy, enemyA);
    assert.equal(gmRejoined.placements[0].consumedActionId, moveActionId);
    assert.equal(gmRejoined.placements[0].gmUid, gmUid);

    const ownerRejoined = await ack(owner, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(ownerRejoined.placements.length, 1);
    assert.equal(ownerRejoined.placements[0].state, 'disarmed');
    assert.equal(ownerRejoined.placements[0].gmUid, undefined);

    const oppRejoined = await ack(opponent, 'actor_placed_effect_list', { roomId: room.id });
    assert.deepEqual(oppRejoined.placements, []);

    // Post-rejoin crossing on disarmed trap must remain inert
    await moveCreature('enemyB', 225, 225);
    await moveCreature('enemyB', 425, 325);
    assert.deepEqual(actors.locate(live(), enemyB).token.state.conditions, []);

    // Canonical checkpoint encode/decode/hydrate preserves disarmed state + visibility + condition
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
    const hydratedRoom = { id: room.id, gmId: gmUid, gameState: roomCheckpoint.hydrateSnapshotToGameState(decoded) };
    assert.equal(placed.project(hydratedRoom, { uid: gmUid, gm: true }).placements[0].state, 'disarmed');
    assert.equal(placed.project(hydratedRoom, { uid: ownerUid, gm: false }).placements[0].state, 'disarmed');
    assert.deepEqual(placed.project(hydratedRoom, { uid: opponentUid, gm: false }).placements, []);
    assert.equal(actors.locate(hydratedRoom, enemyA).token.state.conditions.length, 1);

    // Removal: non-GM forbidden; GM removes cleanly with zero refund and rejoin keeps empty
    for (const sock of [owner, opponent]) {
      const denied = await ack(sock, 'actor_placed_effect_remove', {
        version: 1,
        roomId: room.id,
        requestId: uuid(),
        expectedRevision: gmRejoined.revision,
        placementId: trap1.placementId
      });
      assert.equal(denied.success, false);
      assert.equal(denied.code, 'forbidden');
    }

    const ownerRmPing = once(owner, 'actor_placed_effect_changed');
    const rmRes = await ack(gm, 'actor_placed_effect_remove', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: gmRejoined.revision,
      placementId: trap1.placementId
    });
    assert.equal(rmRes.success, true, JSON.stringify(rmRes));
    assert.deepEqual(rmRes.placements, []);
    await ownerRmPing;
    const afterRemove = captureSnapshot();
    assert.equal(afterRemove.commitSequence, afterTrigger.commitSequence, 'removal gives zero refund and writes 0 actor receipts');
    assert.equal(afterRemove.pc.tempMana, 0);
    assert.equal(afterRemove.pc.tempActionPoints, 0);

    gm.disconnect();
    owner.disconnect();
    opponent.disconnect();
    gm = await rejoinClient('gm', 'gm');
    owner = await rejoinClient('owner', 'owner');
    opponent = await rejoinClient('opponent', 'opponent');
    assert.deepEqual((await ack(gm, 'actor_placed_effect_list', { roomId: room.id })).placements, []);
    assert.deepEqual((await ack(owner, 'actor_placed_effect_list', { roomId: room.id })).placements, []);
    assert.deepEqual((await ack(opponent, 'actor_placed_effect_list', { roomId: room.id })).placements, []);
  });

  it('Trap #2 (Sapping Sigil, attribute agility -2, 15 ft radius): same full lifecycle with different effect and 15 ft radius boundary', async() => {
    const compiled2 = pure.definitionFromWizard(trap2Draft, { roomId: room.id, classId: 'arcanoneer', definitionVersion: 1 });
    assert.equal(compiled2.ok, true, JSON.stringify(compiled2));
    assert.equal(compiled2.definition.definitionId, trap2DefRef.definitionId);
    assert.equal(definitions.compileDefinition(compiled2.definition).definitionHash, trap2DefRef.definitionHash);

    // Move enemyInside inside Trap #2's 15 ft radius (center 625, 325 -> 725, 325 is 10 ft from center) before placing
    await moveCreature('enemyInside', 725, 325);
    // Move enemyB to 25 ft away (875, 325)
    await moveCreature('enemyB', 875, 325);

    const baseline = captureSnapshot();
    let opponentChanges = 0;
    opponent.on('actor_placed_effect_changed', () => { opponentChanges += 1; });
    const ownerNotice = once(owner, 'actor_placed_effect_changed');

    const placeRes = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: 0,
      owner: pc,
      definitionRef: trap2DefRef,
      family: 'trap',
      armed: true,
      location: { mapId: 'default', position: { x: 625, y: 325 }, radiusFeet: 15 }
    });
    assert.equal(placeRes.success, true, JSON.stringify(placeRes));
    const trap2 = placeRes.placement;
    assert.equal(trap2.state, 'armed');
    assert.equal(trap2.location.radiusFeet, 15);
    await ownerNotice;
    await sleep(30);
    assert.equal(opponentChanges, 0);
    const afterPlace = captureSnapshot();
    assert.equal(afterPlace.pc.actionPoints.current, baseline.pc.actionPoints.current); // tempAP 1 paid first!
    assert.equal(afterPlace.pc.tempActionPoints, 0);
    assert.equal(afterPlace.pc.mana.current, 19); // tempMana 2 + 1 base = 3 mana paid upfront!
    assert.equal(afterPlace.pc.tempMana, 0);

    // 3-viewer visibility before reveal, then GM Reveal to opponent player
    assert.equal((await ack(gm, 'actor_placed_effect_list', { roomId: room.id })).placements[0].gmUid, gmUid);
    assert.equal((await ack(owner, 'actor_placed_effect_list', { roomId: room.id })).placements[0].gmUid, undefined);
    assert.deepEqual((await ack(opponent, 'actor_placed_effect_list', { roomId: room.id })).placements, []);

    const revealNotice = once(opponent, 'actor_placed_effect_changed');
    const revRes = await ack(gm, 'actor_placed_effect_reveal', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: placeRes.revision,
      placementId: trap2.placementId,
      targetUid: opponentUid
    });
    assert.equal(revRes.success, true, JSON.stringify(revRes));
    await revealNotice;
    const oppRevealed = await ack(opponent, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(oppRevealed.placements.length, 1);
    assert.equal(oppRevealed.placements[0].revealedToViewer, true);

    // Outside -> outside step (25 ft -> 20 ft = 825, 325) does NOT trigger
    await moveCreature('enemyB', 825, 325);
    // Already-inside -> inside step (725, 325 -> 675, 325) does NOT trigger
    await moveCreature('enemyInside', 675, 325);
    // Ineligible ally creature crossing into 15 ft radius does NOT trigger
    await moveCreature('allyCreature', 775, 325);
    assert.deepEqual(captureSnapshot(), afterPlace);

    // Approved crossing across 15 ft perimeter by revealed hostile PC (proves PC & creature targeting parity + firing even after discovery):
    // oppPc moves from outside (125,325) to 775,325 (15 ft from trap center 625,325)!
    const moveActionId = uuid();
    const acceptedPromise = once(owner, 'actor_consequence_accepted');
    await moveCharacter(opponent, 'oppPc', 'c-opp', 775, 325, { actionId: moveActionId });
    const accepted = await acceptedPromise;
    await sleep(30);

    assert.equal(accepted.success, true);
    assert.deepEqual(accepted.receipt.target, oppPc);
    const afterTrigger = captureSnapshot();
    assert.equal(afterTrigger.oppPc.conditions.length, 1);
    const cond = afterTrigger.oppPc.conditions[0];
    assert.equal(cond.conditionKey, 'attribute-modifier');
    assert.equal(cond.name, 'Sapped');
    assert.deepEqual(cond.effects, { agility: -2 });
    assert.equal(cond.effectDefinition, trap2.sourceRecordId);

    // 0 extra AP / 0 Mana / 0 temp charged on trigger; other actors unaffected
    assert.deepEqual(afterTrigger.pc.mana, afterPlace.pc.mana);
    assert.deepEqual(afterTrigger.pc.actionPoints, afterPlace.pc.actionPoints);
    assert.deepEqual(afterTrigger.creatures.enemyA.conditions, []);
    assert.deepEqual(afterTrigger.creatures.enemyB.conditions, []);
    assert.deepEqual(afterTrigger.creatures.enemyInside.conditions, []);
    assert.deepEqual(afterTrigger.creatures.allyCreature.conditions, []);

    // Repeated move & second enemy crossing do not re-trigger (now disarmed)
    await moveCharacter(opponent, 'oppPc', 'c-opp', 775, 325, { actionId: moveActionId });
    await moveCreature('enemyA', 625, 325);
    assert.equal(captureSnapshot().oppPc.conditions.length, 1);
    assert.deepEqual(captureSnapshot().creatures.enemyA.conditions, []);

    // Rejoin & canonical checkpoint preserve disarmed state and revealed player visibility
    gm.disconnect();
    owner.disconnect();
    opponent.disconnect();
    gm = await rejoinClient('gm', 'gm');
    owner = await rejoinClient('owner', 'owner');
    opponent = await rejoinClient('opponent', 'opponent');

    const gmAfter = await ack(gm, 'actor_placed_effect_list', { roomId: room.id });
    assert.equal(gmAfter.placements[0].state, 'disarmed');
    assert.equal(gmAfter.placements[0].armed, false);
    assert.equal(gmAfter.placements[0].location.radiusFeet, 15);
    assert.deepEqual(gmAfter.placements[0].consumedBy, oppPc);
    assert.equal((await ack(owner, 'actor_placed_effect_list', { roomId: room.id })).placements[0].state, 'disarmed');
    assert.equal((await ack(opponent, 'actor_placed_effect_list', { roomId: room.id })).placements[0].state, 'disarmed');

    const docs = roomCheckpoint.buildCheckpointDocuments({
      roomId: room.id,
      gameState: live().gameState,
      revision: 1,
      serverTimestamp: () => ({ __ts: 1 }),
      deleteField: () => ({ __del: true })
    });
    assert.equal(docs.ok, true);
    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
      checkpoint: docs.manifest,
      globalDoc: docs.global.data,
      mapDocsById: Object.fromEntries(docs.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true);
    const hydrated = { id: room.id, gmId: gmUid, gameState: roomCheckpoint.hydrateSnapshotToGameState(decoded) };
    assert.equal(placed.project(hydrated, { uid: gmUid, gm: true }).placements[0].state, 'disarmed');
    assert.equal(placed.project(hydrated, { uid: opponentUid, gm: false }).placements[0].revealedToViewer, true);
    assert.equal(actors.locate(hydrated, oppPc).token.state.conditions[0].name, 'Sapped');

    // GM removes Trap #2 cleanly
    const rmRes = await ack(gm, 'actor_placed_effect_remove', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: gmAfter.revision,
      placementId: trap2.placementId
    });
    assert.equal(rmRes.success, true);
    assert.deepEqual(rmRes.placements, []);
  });

  it('Fail-closed verification: toggling test policy approval off refuses armed placement for both traps while allowing unarmed placement', async() => {
    placedTestPolicy.setArmedApprovedForTest(false);

    for (const [defRef, radiusFeet] of [[trap1DefRef, 10], [trap2DefRef, 15]]) {
      const armedRefused = await ack(gm, 'actor_placed_effect_place', {
        version: 1,
        roomId: room.id,
        requestId: uuid(),
        expectedRevision: 0,
        owner: pc,
        definitionRef: defRef,
        family: 'trap',
        armed: true,
        location: { mapId: 'default', position: { x: 425, y: 325 }, radiusFeet }
      });
      assert.equal(armedRefused.success, false);
      assert.equal(armedRefused.code, 'placed_effect_arming_unapproved');
    }

    const unarmedRes = await ack(gm, 'actor_placed_effect_place', {
      version: 1,
      roomId: room.id,
      requestId: uuid(),
      expectedRevision: 0,
      owner: pc,
      definitionRef: trap2DefRef,
      family: 'trap',
      armed: false,
      location: { mapId: 'default', position: { x: 425, y: 325 }, radiusFeet: 15 }
    });
    assert.equal(unarmedRes.success, true, JSON.stringify(unarmedRes));
    assert.equal(unarmedRes.placement.state, 'placed');
    assert.equal(unarmedRes.placement.armed, false);
    assert.equal(unarmedRes.armingApproved, false);

    await moveCreature('enemyA', 425, 325);
    assert.deepEqual(actors.locate(live(), enemyA).token.state.conditions, []);
  });
});
