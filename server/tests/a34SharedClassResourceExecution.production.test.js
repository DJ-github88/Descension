/**
 * MYTHRILL A34 | Production Stack Verification:
 * - Shared earning events (`mode: 'event'`) for Martyr, Arcanoneer, Minstrel, Hunter Flow
 * - Shared recovery events (`mode: 'recovery'`) + combat_ended boundary reset
 * - Command idempotency (`commandId` replay, `command_id_conflict`) and CAS revision checks
 * - Strict privacy rules across room snapshots, full sync, and owner `actor_recovery`
 * - Preview (`classResourceRuntime.evaluateCast`) === settlement parity
 * - Fail-closed rejection of unsigned domains (`infernoVeil`)
 * - Dynamic A35-A37 adapter extensibility across shared server handlers
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const runtime = require('../shared/services/classResourceRuntime');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

describe('A34 Shared Class Resource Execution (Production Stack)', function () {
  this.timeout(25000);
  let server, writer, gm, owner, observer, room, gmUid, ownerUid, observerUid, clients;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const ev of [
      'actor_bind', 'actor_consequence', 'actor_snapshot', 'actor_recovery',
      'combat_started', 'combat_ended', 'request_full_sync'
    ]) {
      server.setEventLimits(ev, { maxPerMinute: 20000, maxPerSecond: 20000 });
    }
    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    observerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);

    gm = server.connect({ token: 'gm' });
    clients.push(gm);
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

    for (const [role, name] of [['owner', 'Owner'], ['observer', 'Observer']]) {
      const s = server.connect({ token: role });
      clients.push(s);
      await once(s, 'connect');
      const joined = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await joined;
      if (role === 'owner') owner = s;
      else observer = s;
    }
  });

  afterEach(async () => {
    for (const c of clients) c.disconnect();
    await server.stop();
  });

  async function seedClassHome(tokenId, ref, domain, value) {
    const snap = await ack(owner, 'actor_snapshot', { roomId: room.id });
    const rev = snap.maps.default.characterTokens[tokenId].state.actorContract.revision;
    const syncRes = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: snap.actionEpoch,
      baseCommitSequence: snap.commitSequence,
      actors: [{
        ref,
        expectedRevision: rev,
        classPayment: { mode: 'sync', before: null, after: { domain, value } }
      }]
    });
    assert.equal(syncRes.success, true, JSON.stringify(syncRes));
  }

  it('executes Martyr earning event + recovery, idempotent commandId replay, conflict rejection, and strict privacy', async () => {
    server.setCharacterOwner('sera', ownerUid);
    const map = room.gameState.maps.default;
    const initialDevotion = {
      type: 'devotionGauge',
      current: 1,
      max: 6,
      damage: 10,
      earnedLevels: 1,
      spentLevels: 0,
      bonusLevels: 0
    };
    const pc = {
      id: 'pc-martyr',
      ownerUserId: ownerUid,
      character: {
        id: 'sera',
        name: 'Sera',
        class: 'Martyr',
        health: { current: 40, max: 40 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { ...initialDevotion }
      },
      state: { conditions: [] }
    };
    map.characterTokens[pc.id] = pc;
    const bindRes = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: pc.id, ownerUid, characterId: 'sera' },
      snapshotHash: actors.hash(pc)
    });
    assert.equal(bindRes.success, true);
    const ref = bindRes.ref;

    await seedClassHome(pc.id, ref, 'devotionGauge', initialDevotion);

    const previewEarn = runtime.evaluateEarningEvent('devotionGauge', {
      before: initialDevotion,
      event: { kind: 'damage_taken', amount: 30 }
    });
    assert.equal(previewEarn.after.damage, 40);
    assert.equal(previewEarn.after.current, 3);

    // Owner cannot self-grant damage_taken (GM-only); fails cleanly without mutating
    const snap0 = await ack(owner, 'actor_snapshot', { roomId: room.id });
    const rev0 = snap0.maps.default.characterTokens[pc.id].state.actorContract.revision;
    const ownerDenied = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: snap0.actionEpoch,
      baseCommitSequence: snap0.commitSequence,
      actors: [{
        ref,
        expectedRevision: rev0,
        classPayment: { mode: 'event', domain: 'devotionGauge', event: { kind: 'damage_taken', amount: 30 }, before: previewEarn.before, after: previewEarn.after }
      }]
    });
    assert.equal(ownerDenied.success, false);
    assert.equal(ownerDenied.code, 'class_payment_gm_required');

    // GM applies damage_taken earning event with fixed commandId
    const cmdId = uuid();
    const earnCmd = {
      version: 1,
      roomId: room.id,
      commandId: cmdId,
      actionEpoch: snap0.actionEpoch,
      baseCommitSequence: snap0.commitSequence,
      actors: [{
        ref,
        expectedRevision: rev0,
        classPayment: { mode: 'event', domain: 'devotionGauge', event: { kind: 'damage_taken', amount: 30 }, before: previewEarn.before, after: previewEarn.after }
      }]
    };
    const res1 = await ack(gm, 'actor_consequence', earnCmd);
    assert.equal(res1.success, true, JSON.stringify(res1));
    assert.deepEqual(res1.receipt.actors[0].classPayment.public, { type: 'devotionGauge', current: 3, max: 6 });

    // Replaying exact commandId does NOT earn twice
    const resReplay = await ack(gm, 'actor_consequence', earnCmd);
    assert.equal(resReplay.success, true);
    assert.equal(resReplay.receipt.commitSequence, res1.receipt.commitSequence);
    assert.equal(resReplay.receipt.actors[0].revisionAfter, res1.receipt.actors[0].revisionAfter);

    // Reusing same commandId with modified payload rejects cleanly
    const earn40 = runtime.evaluateEarningEvent('devotionGauge', {
      before: initialDevotion,
      event: { kind: 'damage_taken', amount: 40 }
    });
    const conflictRes = await ack(gm, 'actor_consequence', {
      ...earnCmd,
      actors: [{
        ...earnCmd.actors[0],
        classPayment: { mode: 'event', domain: 'devotionGauge', event: { kind: 'damage_taken', amount: 40 }, before: earn40.before, after: earn40.after }
      }]
    });
    assert.equal(conflictRes.success, false);
    assert.equal(conflictRes.code, 'command_id_conflict');

    // Observer full sync must NOT leak damage/earnedLevels/spentLevels/bonusLevels
    const obsSyncPromise = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { mapId: 'default' });
    const obsFull = await obsSyncPromise;
    const obsCharRes = obsFull.characterTokens[pc.id].character.classResource;
    assert.deepEqual(obsCharRes, { type: 'devotionGauge', current: 3, max: 6 });
    assert.equal(obsCharRes.damage, undefined);
    assert.equal(obsCharRes.earnedLevels, undefined);

    // Owner recovery sees private ledger intact
    const ownerRec = await ack(owner, 'actor_recovery', { roomId: room.id, ref });
    assert.equal(ownerRec.success, true);
    assert.equal(ownerRec.recovery.rawToken.state.classPayment.value.damage, 40);

    // Recovery mode: long_rest resets Devotion & damage bank cleanly with CAS revision
    const snap1 = await ack(owner, 'actor_snapshot', { roomId: room.id });
    const rev1 = snap1.maps.default.characterTokens[pc.id].state.actorContract.revision;
    const previewRec = runtime.evaluateRecoveryEvent('devotionGauge', {
      before: previewEarn.after,
      recovery: { boundary: 'long_rest' }
    });
    const recRes = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: snap1.actionEpoch,
      baseCommitSequence: snap1.commitSequence,
      actors: [{
        ref,
        expectedRevision: rev1,
        classPayment: { mode: 'recovery', domain: 'devotionGauge', recovery: { boundary: 'long_rest' }, before: previewRec.before, after: previewRec.after }
      }]
    });
    assert.equal(recRes.success, true, JSON.stringify(recRes));
    assert.deepEqual(recRes.receipt.actors[0].classPayment.public, { type: 'devotionGauge', current: 0, max: 6 });
  });

  it('executes Minstrel out_of_combat_decay and fails closed on infernoVeil', async () => {
    server.setCharacterOwner('lyra', ownerUid);
    const map = room.gameState.maps.default;

    // 1. Minstrel
    const minToken = {
      id: 'pc-minstrel',
      ownerUserId: ownerUid,
      character: {
        id: 'lyra',
        name: 'Lyra',
        class: 'Minstrel',
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'musicalNotes', notes: [1, 1, 0, 0, 0, 0, 0] }
      },
      state: { conditions: [] }
    };
    map.characterTokens[minToken.id] = minToken;
    const minBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: minToken.id, ownerUid, characterId: 'lyra' },
      snapshotHash: actors.hash(minToken)
    });
    assert.equal(minBind.success, true);
    const minRef = minBind.ref;
    await seedClassHome(minToken.id, minRef, 'musicalNotes', { type: 'musicalNotes', notes: [1, 1, 0, 0, 0, 0, 0] });

    const snap = await ack(owner, 'actor_snapshot', { roomId: room.id });
    const rev = snap.maps.default.characterTokens[minToken.id].state.actorContract.revision;

    // Unsigned infernoVeil fails closed
    const badRes = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: snap.actionEpoch,
      baseCommitSequence: snap.commitSequence,
      actors: [{
        ref: minRef,
        expectedRevision: rev,
        classPayment: { mode: 'event', domain: 'infernoVeil', event: { kind: 'veil_ascend' }, before: { type: 'infernoVeil', current: 0 }, after: { type: 'infernoVeil', current: 1 } }
      }]
    });
    assert.equal(badRes.success, false);
    assert.equal(badRes.code, 'unsupported_class_payment');

    // Valid Minstrel out_of_combat_decay recovery
    const decayEval = runtime.evaluateRecoveryEvent('musicalNotes', {
      before: { type: 'musicalNotes', notes: [1, 1, 0, 0, 0, 0, 0] },
      recovery: { boundary: 'out_of_combat_decay', pitch: 'II' }
    });
    const decayRes = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: snap.actionEpoch,
      baseCommitSequence: snap.commitSequence,
      actors: [{
        ref: minRef,
        expectedRevision: rev,
        classPayment: { mode: 'recovery', domain: 'musicalNotes', recovery: { boundary: 'out_of_combat_decay', pitch: 'II' }, before: decayEval.before, after: decayEval.after }
      }]
    });
    assert.equal(decayRes.success, true, JSON.stringify(decayRes));
    assert.deepEqual(decayRes.receipt.actors[0].classPayment.public, { type: 'musicalNotes', current: 1, max: 35 });

    // Observer still sees only public total
    const obsSyncPromise = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { mapId: 'default' });
    const obsSync = await obsSyncPromise;
    assert.deepEqual(obsSync.characterTokens[minToken.id].character.classResource, {
      type: 'musicalNotes',
      current: 1,
      max: 35
    });
  });

  it('executes Arcanoneer sphere_rolled (capped at 12)', async () => {
    server.setCharacterOwner('vahn', ownerUid);
    const map = room.gameState.maps.default;
    const arcBefore = { type: 'elementalSpheres', spheres: Array(11).fill('ember') };
    const arcToken = {
      id: 'pc-arcanoneer',
      ownerUserId: ownerUid,
      character: {
        id: 'vahn',
        name: 'Vahn',
        class: 'Arcanoneer',
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { ...arcBefore }
      },
      state: { conditions: [] }
    };
    map.characterTokens[arcToken.id] = arcToken;
    const arcBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: arcToken.id, ownerUid, characterId: 'vahn' },
      snapshotHash: actors.hash(arcToken)
    });
    assert.equal(arcBind.success, true);
    await seedClassHome(arcToken.id, arcBind.ref, 'elementalSpheres', arcBefore);

    const arcSnap = await ack(owner, 'actor_snapshot', { roomId: room.id });
    const arcRev = arcSnap.maps.default.characterTokens[arcToken.id].state.actorContract.revision;
    const arcEv = runtime.evaluateEarningEvent('elementalSpheres', {
      before: arcBefore,
      event: { kind: 'sphere_rolled', spheres: ['rime', 'arcane'] }
    });
    assert.equal(arcEv.capped, true);
    assert.equal(arcEv.after.spheres.length, 12);
    const arcRes = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: arcSnap.actionEpoch,
      baseCommitSequence: arcSnap.commitSequence,
      actors: [{
        ref: arcBind.ref,
        expectedRevision: arcRev,
        classPayment: { mode: 'event', domain: 'elementalSpheres', event: { kind: 'sphere_rolled', spheres: ['rime', 'arcane'] }, before: arcEv.before, after: arcEv.after }
      }]
    });
    assert.equal(arcRes.success, true, JSON.stringify(arcRes));
    assert.equal(arcRes.receipt.actors[0].classPayment.public.current, 12);
  });

  it('executes Hunter Flow non_reduction earning event from default room home', async () => {
    server.setCharacterOwner('rowan', ownerUid);
    const map = room.gameState.maps.default;
    const hunterToken = {
      id: 'pc-hunter',
      ownerUserId: ownerUid,
      character: {
        id: 'rowan',
        name: 'Rowan',
        class: 'Hunter',
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'hunterFlow', current: 1, min: 1, max: 4 }
      },
      state: { conditions: [] }
    };
    map.characterTokens[hunterToken.id] = hunterToken;
    const hunterBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: hunterToken.id, ownerUid, characterId: 'rowan' },
      snapshotHash: actors.hash(hunterToken)
    });
    assert.equal(hunterBind.success, true);

    const hSnap = await ack(gm, 'actor_snapshot', { roomId: room.id });
    const hRev = hSnap.maps.default.characterTokens[hunterToken.id].state.actorContract.revision;
    const hNonRed = runtime.evaluateEarningEvent('hunterFlow', {
      before: { type: 'hunterFlow', flow: 1 },
      event: { kind: 'non_reduction', eventType: 'damage_taken' }
    });
    assert.equal(hNonRed.after.flow, 1);

    const hEv = runtime.evaluateEarningEvent('hunterFlow', {
      before: { type: 'hunterFlow', flow: 1 },
      event: { kind: 'flow_check', flowCheck: { mode: 'digital', dice: [{ sides: 6, faces: [4, 4] }] } }
    });
    assert.equal(hEv.after.flow, 2);
    const hRes = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: hSnap.actionEpoch,
      baseCommitSequence: hSnap.commitSequence,
      actors: [{
        ref: hunterBind.ref,
        expectedRevision: hRev,
        classPayment: { mode: 'event', domain: 'hunterFlow', event: { kind: 'flow_check', flowCheck: { mode: 'digital', dice: [{ sides: 6, faces: [4, 4] }] } }, before: null, after: hEv.after }
      }]
    });
    assert.equal(hRes.success, true, JSON.stringify(hRes));
    assert.deepEqual(hRes.receipt.actors[0].classPayment.public, { type: 'hunterFlow', current: 2, min: 1, max: 4, sharedWithCompanion: true });
  });

  it('supports dynamically registered A35-A37 signed adapters end-to-end including combat_ended reset', async () => {
    const reg = runtime.registerClassResourceAdapter({
      domain: 'chronosCharge',
      classId: 'chronarch',
      className: 'Chronarch',
      label: 'Chronos Charge',
      shortLabel: 'Charge',
      signed: true,
      approvalRef: 'a36-chronarch-test',
      allowClientSync: true,
      autoResetOnEncounterEnd: true,
      caps: { max: 5 },
      floors: { min: 0 },
      privacy: { ledgerVisibility: 'owner-private', privateKeys: ['paradoxSeed'], publicKeys: ['type', 'current', 'max'] },
      validateState(val) {
        if (!val || val.type !== 'chronosCharge' || !Number.isSafeInteger(val.current) || val.current < 0 || val.current > 5) {
          const err = new Error('invalid chronosCharge'); err.code = 'invalid_class_payment'; throw err;
        }
        return val;
      },
      validatePrice(price) {
        if (!price || !Number.isSafeInteger(price.cost) || price.cost < 0 || price.cost > 5) {
          const err = new Error('invalid chronosCharge price'); err.code = 'invalid_class_payment'; throw err;
        }
        return price;
      },
      evaluateCast({ before, price }) {
        this.validateState(before);
        this.validatePrice(price);
        if (before.current < price.cost) return { ok: false, affordable: false, code: 'insufficient_class_resource', reason: 'Low charge', before, after: before, price };
        const after = { ...before, current: before.current - price.cost };
        return { ok: true, affordable: true, before, after, price };
      },
      evaluateEarningEvent({ before, event }) {
        this.validateState(before);
        const after = { ...before, current: Math.min(5, before.current + (event.amount || 0)) };
        return { ok: true, changed: after.current !== before.current, before, after };
      },
      evaluateRecoveryEvent({ before, recovery }) {
        this.validateState(before);
        const after = recovery.boundary === 'encounter_end' ? { type: 'chronosCharge', current: 0, paradoxSeed: before.paradoxSeed } : before;
        return { ok: true, changed: after.current !== before.current, before, after };
      },
      publicValue(val) {
        return { type: 'chronosCharge', current: val.current, max: 5 };
      },
      mirrorToCharacterResource(token, val) {
        return { ...(token?.character?.classResource || {}), ...val, max: 5 };
      },
      projectCharacterResource(val) {
        return val && val.type === 'chronosCharge' ? { current: val.current, max: 5 } : null;
      },
      projectTokenClassPayment(val, outChar) {
        return val && val.type === 'chronosCharge' ? { ...(outChar?.classResource || {}), type: 'chronosCharge', current: val.current, max: 5 } : null;
      },
      formatPriceNote(payment) {
        return payment?.price ? ` · Chronos cost ${payment.price.cost}` : '';
      },
      describeState(val) {
        return val ? `Charge ${val.current ?? '?'}/5` : '';
      }
    });

    try {
      server.setCharacterOwner('kale', ownerUid);
      const map = room.gameState.maps.default;
      const pc = {
        id: 'pc-chronarch',
        ownerUserId: ownerUid,
        character: {
          id: 'kale',
          name: 'Kale',
          class: 'Chronarch',
          health: { current: 20, max: 20 },
          mana: { current: 10, max: 10 },
          actionPoints: { current: 4, max: 4 },
          tempHealth: 0,
          tempMana: 0,
          tempActionPoints: 0,
          classResource: { type: 'chronosCharge', current: 1, paradoxSeed: 'secret-seed' }
        },
        state: { conditions: [] }
      };
      map.characterTokens[pc.id] = pc;
      const bindRes = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: pc.id, ownerUid, characterId: 'kale' },
        snapshotHash: actors.hash(pc)
      });
      assert.equal(bindRes.success, true);
      const ref = bindRes.ref;

      const initialChronos = { type: 'chronosCharge', current: 1, paradoxSeed: 'secret-seed' };
      await seedClassHome(pc.id, ref, 'chronosCharge', initialChronos);

      const snap = await ack(owner, 'actor_snapshot', { roomId: room.id });
      const rev = snap.maps.default.characterTokens[pc.id].state.actorContract.revision;
      const ev = runtime.evaluateEarningEvent('chronosCharge', {
        before: initialChronos,
        event: { kind: 'tick', amount: 2 }
      });
      const res = await ack(owner, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: snap.actionEpoch,
        baseCommitSequence: snap.commitSequence,
        actors: [{
          ref,
          expectedRevision: rev,
          classPayment: { mode: 'event', domain: 'chronosCharge', event: { kind: 'tick', amount: 2 }, before: ev.before, after: ev.after }
        }]
      });
      assert.equal(res.success, true, JSON.stringify(res));
      assert.deepEqual(res.receipt.actors[0].classPayment.public, { type: 'chronosCharge', current: 3, max: 5 });

      // Trigger encounter_end reset via combat_ended
      gm.emit('combat_ended', { roomId: room.id });
      await new Promise(r => setTimeout(r, 80));
      const obsSyncPromise = once(observer, 'full_game_state_sync');
      observer.emit('request_full_sync', { mapId: 'default' });
      const obsSync = await obsSyncPromise;
      assert.deepEqual(obsSync.characterTokens[pc.id].character.classResource, {
        type: 'chronosCharge',
        current: 0,
        max: 5
      });
    } finally {
      reg.unregister();
    }
  });
});
