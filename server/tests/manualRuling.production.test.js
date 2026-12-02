/**
 * Production-stack verification for narrowly GM-only manual rulings (`actor_manual_ruling`)
 * and normal-join `combat_log` identity stamping.
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => {
    clearTimeout(timer);
    resolve(result);
  });
});

const once = (client, event) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`event timeout: ${event}`)), 5000);
  client.once(event, payload => {
    clearTimeout(timer);
    resolve(payload);
  });
});

describe('GM manual ruling (actor_manual_ruling) over production stack', function() {
  this.timeout(20000);

  let server;
  let writer;
  let gm;
  let owner;
  let gmUid;
  let ownerUid;
  let room;
  let clients;
  let pcRef;
  let twin1Ref;
  let twin2Ref;
  let allyRef;
  let epoch;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async() => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];

    for (const event of [
      'actor_bind', 'actor_consequence', 'actor_manual_ruling', 'actor_snapshot', 'combat_log'
    ]) {
      server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);

    gm = server.connect({ token: 'gm' });
    clients.push(gm);
    await once(gm, 'connect');

    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: crypto.randomUUID() });

    owner = server.connect({ token: 'owner' });
    clients.push(owner);
    await once(owner, 'connect');
    const joined = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'Ilse', password: '' });
    await joined;

    const ownerPlayer = server.players.get(owner.id);
    ownerPlayer.character = { id: 'ilse', name: 'Ilse' };
    server.setCharacterOwner('ilse', ownerUid);

    const pc = {
      id: 'pc1',
      ownerUserId: ownerUid,
      character: {
        id: 'ilse',
        name: 'Ilse',
        health: { current: 24, max: 40 },
        mana: { current: 10, max: 30 },
        actionPoints: { current: 4, max: 5 },
        tempHealth: 0,
        tempMana: 3,
        tempActionPoints: 1
      },
      state: { conditions: [] }
    };
    const twin1 = {
      id: 'g1',
      name: 'Ash Goblin',
      creatureId: 'goblin',
      stats: { maxHp: 25, maxMana: 10, maxAP: 4 },
      state: {
        customName: 'Ash Goblin',
        currentHp: 25,
        tempHealth: 2,
        currentMana: 0,
        tempMana: 0,
        currentActionPoints: 2,
        tempActionPoints: 0,
        conditions: []
      }
    };
    const twin2 = {
      id: 'g2',
      name: 'Ash Goblin',
      creatureId: 'goblin',
      stats: { maxHp: 18, maxMana: 10, maxAP: 4 },
      state: {
        customName: 'Ash Goblin',
        currentHp: 18,
        tempHealth: 0,
        currentMana: 0,
        tempMana: 0,
        currentActionPoints: 2,
        tempActionPoints: 0,
        conditions: []
      }
    };
    const ally = {
      id: 'a1',
      name: 'Lantern Ward',
      creatureId: 'ward',
      stats: { maxHp: 30, maxMana: 10, maxAP: 4 },
      state: {
        customName: 'Lantern Ward',
        currentHp: 26,
        tempHealth: 0,
        currentMana: 0,
        tempMana: 0,
        currentActionPoints: 2,
        tempActionPoints: 0,
        conditions: []
      }
    };

    room.gameState.maps.default.characterTokens.pc1 = pc;
    room.gameState.maps.default.tokens.g1 = twin1;
    room.gameState.maps.default.tokens.g2 = twin2;
    room.gameState.maps.default.tokens.a1 = ally;

    pcRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc1', ownerUid, characterId: 'ilse' },
      snapshotHash: actors.hash(pc)
    })).ref;
    twin1Ref = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'g1' },
      snapshotHash: actors.hash(twin1)
    })).ref;
    twin2Ref = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'g2' },
      snapshotHash: actors.hash(twin2)
    })).ref;
    allyRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'a1' },
      snapshotHash: actors.hash(ally)
    })).ref;

    const snap = await ack(gm, 'actor_snapshot', { roomId: room.id });
    assert.equal(snap.success, true);
    epoch = snap.actionEpoch;
  });

  afterEach(async() => {
    for (const client of clients) {
      if (client.connected) {
        client.disconnect();
      }
    }
    await server.stop();
  });

  const rev = ref => actors.locate(room, ref).contract.revision;
  const seq = () => actors.ledger(room).commitSequence;

  const rulingRequest = (overrides = {}) => ({
    version: 1,
    roomId: room.id,
    commandId: crypto.randomUUID(),
    actionEpoch: epoch,
    baseCommitSequence: seq(),
    noticeId: `notice-${crypto.randomUUID()}`,
    actionName: 'Searing Cone',
    caster: { ref: pcRef, expectedRevision: rev(pcRef) },
    costs: { ap: 2, mana: 5 },
    target: { ref: twin1Ref, expectedRevision: rev(twin1Ref) },
    effect: { kind: 'damage', amount: 9 },
    ...overrides
  });

  it('commits caster temp-first AP/mana costs and target temp-first damage in one atomic receipt and broadcasts public receipt', async() => {
    const req = rulingRequest({ note: 'Caught cleanly in cone' });
    const broadcastPromise = once(owner, 'actor_consequence_accepted');

    const res = await ack(gm, 'actor_manual_ruling', req);
    const broadcast = await broadcastPromise;

    assert.equal(res.success, true, JSON.stringify(res));
    assert.equal(res.receipt.commandId, req.commandId);
    assert.equal(res.receipt.adjudication.definitionId, 'gm-manual-ruling:v1');
    assert.equal(res.receipt.adjudication.definitionVersionOrHash, 'gm-manual-ruling:v1');
    assert.equal(res.receipt.contentHash, undefined, 'public receipt must omit internal contentHash');

    const parsedChosen = JSON.parse(res.receipt.adjudication.chosenResult);
    assert.deepEqual(parsedChosen, {
      capability: 'gm-manual-ruling:v1',
      noticeId: req.noticeId,
      actionName: 'Searing Cone',
      costs: { ap: 2, mana: 5 },
      effect: { kind: 'damage', amount: 9, absorbed: 2, hpDamage: 7 },
      note: 'Caught cleanly in cone',
      gmConfirmed: true
    });

    const pcTok = actors.locate(room, pcRef).token;
    assert.equal(pcTok.character.actionPoints.current, 3);
    assert.equal(pcTok.character.tempActionPoints, 0);
    assert.equal(pcTok.character.mana.current, 8);
    assert.equal(pcTok.character.tempMana, 0);
    assert.equal(pcTok.state.actorContract.revision, 1);

    const goblinTok = actors.locate(room, twin1Ref).token;
    assert.equal(goblinTok.state.currentHp, 18);
    assert.equal(goblinTok.state.tempHealth, 0);
    assert.equal(goblinTok.state.actorContract.revision, 1);

    assert.equal(broadcast.receipt.commandId, req.commandId);
    assert.equal(actors.ledger(room).receipts.length, 1);
  });

  it('supports zero-cost healing capped at maxHp and self-target rulings with one actor entry', async() => {
    const healReq = rulingRequest({
      actionName: 'Tide of Mending',
      costs: { ap: 0, mana: 0 },
      target: { ref: allyRef, expectedRevision: rev(allyRef) },
      effect: { kind: 'healing', amount: 10 }
    });
    const healRes = await ack(gm, 'actor_manual_ruling', healReq);
    assert.equal(healRes.success, true, JSON.stringify(healRes));
    assert.equal(healRes.receipt.actors.length, 2);

    const allyTok = actors.locate(room, allyRef).token;
    assert.equal(allyTok.state.currentHp, 30);
    const chosenHeal = JSON.parse(healRes.receipt.adjudication.chosenResult);
    assert.deepEqual(chosenHeal.effect, { kind: 'healing', amount: 10, actualHealing: 4 });

    const selfReq = rulingRequest({
      actionName: 'Second Wind',
      costs: { ap: 1, mana: 0 },
      target: { ref: pcRef, expectedRevision: rev(pcRef) },
      effect: { kind: 'healing', amount: 6 }
    });
    const selfRes = await ack(gm, 'actor_manual_ruling', selfReq);
    assert.equal(selfRes.success, true, JSON.stringify(selfRes));
    assert.equal(selfRes.receipt.actors.length, 1);
    assert.equal(selfRes.receipt.actors[0].afterRevision, 2);

    const pcTok = actors.locate(room, pcRef).token;
    assert.equal(pcTok.character.actionPoints.current, 4);
    assert.equal(pcTok.character.tempActionPoints, 0);
    assert.equal(pcTok.character.health.current, 30);
    assert.equal(pcTok.state.actorContract.revision, 2);
  });

  it('enforces narrowly GM-only authorization and rejects generic actor_consequence route spoofing', async() => {
    const beforeState = actors.clone(room.gameState);
    const playerReq = rulingRequest();
    const playerRes = await ack(owner, 'actor_manual_ruling', playerReq);
    assert.equal(playerRes.success, false);
    assert.equal(playerRes.code, 'forbidden');
    assert.deepEqual(room.gameState, beforeState);

    const genericAttempt = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      actionEpoch: epoch,
      baseCommitSequence: seq(),
      source: pcRef,
      target: twin1Ref,
      actors: [
        { ref: pcRef, expectedRevision: rev(pcRef), finalResources: { ap: { current: 2, temp: 1 } } },
        { ref: twin1Ref, expectedRevision: rev(twin1Ref), finalResources: { hp: { current: 20, temp: 0 } } }
      ],
      adjudication: {
        definitionId: 'gm-manual-ruling:v1',
        definitionVersionOrHash: 'gm-manual-ruling:v1',
        chosenResult: JSON.stringify({ capability: 'gm-manual-ruling:v1', actionName: 'Spoof' }),
        finalAmount: 5
      }
    });
    assert.equal(genericAttempt.success, false);
    assert.equal(genericAttempt.code, 'manual_ruling_route_required');
    assert.deepEqual(room.gameState, beforeState);
  });

  it('pre-validates all pools, target identity, revisions, and non-zero ruling rules atomically with zero partial writes', async() => {
    const beforeState = actors.clone(room.gameState);

    // 1. Insufficient AP -> refuses and mutates nothing.
    const lowAp = await ack(gm, 'actor_manual_ruling', rulingRequest({ costs: { ap: 6, mana: 0 } }));
    assert.equal(lowAp.success, false);
    assert.equal(lowAp.code, 'insufficient_resources');
    assert.equal(lowAp.details.pool, 'ap');
    assert.deepEqual(room.gameState, beforeState);

    // 2. Sufficient AP (2 <= 5) + insufficient Mana (14 > 13) -> refuses atomically without charging AP.
    const lowMana = await ack(gm, 'actor_manual_ruling', rulingRequest({ costs: { ap: 2, mana: 14 } }));
    assert.equal(lowMana.success, false);
    assert.equal(lowMana.code, 'insufficient_resources');
    assert.equal(lowMana.details.pool, 'mana');
    assert.deepEqual(room.gameState, beforeState);

    // 3. Zero costs + zero effect amount -> invalid_ruling.
    const emptyRuling = await ack(gm, 'actor_manual_ruling', rulingRequest({
      costs: { ap: 0, mana: 0 },
      effect: { kind: 'damage', amount: 0 }
    }));
    assert.equal(emptyRuling.success, false);
    assert.equal(emptyRuling.code, 'invalid_ruling');
    assert.deepEqual(room.gameState, beforeState);

    // 4. Stale expected revision -> stale_actor_revision.
    const staleRev = await ack(gm, 'actor_manual_ruling', rulingRequest({
      target: { ref: twin1Ref, expectedRevision: 99 }
    }));
    assert.equal(staleRev.success, false);
    assert.equal(staleRev.code, 'stale_actor_revision');
    assert.deepEqual(room.gameState, beforeState);

    // 5. Wrong instanceId or wrong roomId -> refused with zero writes.
    const wrongInst = await ack(gm, 'actor_manual_ruling', rulingRequest({
      target: { ref: { ...twin1Ref, instanceId: crypto.randomUUID() }, expectedRevision: 0 }
    }));
    assert.equal(wrongInst.success, false);
    assert.equal(wrongInst.code, 'actor_binding_conflict');

    const wrongRoom = await ack(gm, 'actor_manual_ruling', rulingRequest({ roomId: crypto.randomUUID() }));
    assert.equal(wrongRoom.success, false);
    assert.equal(wrongRoom.code, 'room_target_mismatch');

    const crossRoomRef = await ack(gm, 'actor_manual_ruling', rulingRequest({
      target: { ref: { ...twin1Ref, roomId: crypto.randomUUID() }, expectedRevision: 0 }
    }));
    assert.equal(crossRoomRef.success, false);
    assert.equal(crossRoomRef.code, 'invalid_ruling');
    assert.deepEqual(room.gameState, beforeState);

    // 6. Disappeared target twin g2 while identical-name twin g1 remains -> actor_not_found (no name fallback!).
    const noticeForTwin = 'notice-twin-test';
    const capturedTargetReq = rulingRequest({
      noticeId: noticeForTwin,
      target: { ref: twin2Ref, expectedRevision: rev(twin2Ref) }
    });
    delete room.gameState.maps.default.tokens.g2;
    delete room.gameState.tokens.g2;

    const missingTwin = await ack(gm, 'actor_manual_ruling', capturedTargetReq);
    assert.equal(missingTwin.success, false);
    assert.equal(missingTwin.code, 'actor_not_found');
    assert.equal(actors.locate(room, pcRef).token.character.mana.current, 10);
    assert.equal(actors.locate(room, twin1Ref).token.state.currentHp, 25);
    assert.equal(actors.ledger(room).receipts.length, 0);

    // Prior refusal did NOT burn noticeId — retargeting the surviving twin succeeds.
    const retargeted = await ack(gm, 'actor_manual_ruling', {
      ...capturedTargetReq,
      commandId: crypto.randomUUID(),
      target: { ref: twin1Ref, expectedRevision: rev(twin1Ref) }
    });
    assert.equal(retargeted.success, true, JSON.stringify(retargeted));
    assert.equal(actors.ledger(room).receipts.length, 1);
  });

  it('replays duplicate confirmation identically after GM disconnect/reconnect and rejects conflicts or double notices', async() => {
    const req = rulingRequest({ noticeId: 'notice-reconnect-1' });
    const first = await ack(gm, 'actor_manual_ruling', req);
    assert.equal(first.success, true, JSON.stringify(first));
    const commitAfterFirst = actors.ledger(room).commitSequence;

    // Simulate GM dropping and reconnecting under a new socket for the same authenticated uid.
    gm.disconnect();
    const gmReconnected = server.connect({ token: 'gm' });
    clients.push(gmReconnected);
    await once(gmReconnected, 'connect');
    const rejoin = once(gmReconnected, 'room_joined');
    gmReconnected.emit('join_room', { roomId: room.id, playerName: 'GM', password: '' });
    await rejoin;

    // Identical commandId + payload after reconnect -> replay: true, single receipt, zero double charge.
    const replay = await ack(gmReconnected, 'actor_manual_ruling', req);
    assert.equal(replay.success, true, JSON.stringify(replay));
    assert.equal(replay.replay, true);
    assert.equal(replay.receipt.commandId, req.commandId);
    assert.equal(replay.receipt.commitSequence, first.receipt.commitSequence);
    assert.equal(actors.ledger(room).commitSequence, commitAfterFirst);
    assert.equal(actors.ledger(room).receipts.length, 1);

    const pcTok = actors.locate(room, pcRef).token;
    assert.equal(pcTok.character.actionPoints.current, 3);
    assert.equal(pcTok.character.tempActionPoints, 0);
    assert.equal(pcTok.character.mana.current, 8);
    assert.equal(pcTok.character.tempMana, 0);

    // Same commandId with modified payload -> command_id_conflict.
    const conflict = await ack(gmReconnected, 'actor_manual_ruling', {
      ...req,
      effect: { kind: 'damage', amount: 15 }
    });
    assert.equal(conflict.success, false);
    assert.equal(conflict.code, 'command_id_conflict');

    // New commandId reusing committed noticeId -> ruling_already_recorded.
    const doubleNotice = await ack(gmReconnected, 'actor_manual_ruling', {
      ...req,
      commandId: crypto.randomUUID(),
      baseCommitSequence: seq(),
      caster: { ref: pcRef, expectedRevision: rev(pcRef) },
      target: { ref: twin1Ref, expectedRevision: rev(twin1Ref) }
    });
    assert.equal(doubleNotice.success, false);
    assert.equal(doubleNotice.code, 'ruling_already_recorded');
    assert.equal(actors.ledger(room).receipts.length, 1);
  });

  it('relays combat_log with authoritative player.id and changes zero authoritative actor state', async() => {
    const beforeState = actors.clone(room.gameState);
    const gmNotice = once(gm, 'combat_log');

    owner.emit('combat_log', {
      roomId: room.id,
      playerId: 'spoofed-gm-id',
      playerName: 'Ilse',
      notification: {
        id: 'notice-relay-1',
        type: 'combat',
        sender: 'Ilse',
        content: 'Ilse uses Searing Cone — manual: resolved at the table',
        manualNotice: { version: 1, noticeId: 'notice-relay-1', roomId: room.id, actionName: 'Searing Cone' }
      }
    });

    const delivered = await gmNotice;
    const ownerPlayer = server.players.get(owner.id);
    assert.equal(delivered.playerId, ownerPlayer.id);
    assert.notEqual(delivered.playerId, 'spoofed-gm-id');
    assert.equal(delivered.notification.id, 'notice-relay-1');
    assert.deepEqual(room.gameState, beforeState);
  });
});
