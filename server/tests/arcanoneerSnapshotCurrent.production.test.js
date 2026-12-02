/**
 * Focused verification for Arcanoneer elementalSpheres snapshot current projection:
 * - Actor consequence mutations (`actorConsequences`) project live `current: spheres.length`
 *   and `max: 12` onto `token.character.classResource` instead of stale `current: 0`.
 * - Outbound projections (`roomAccessService`) derive `current: spheres.length` across
 *   `projectCharacterForClient`, `projectTokenForClient`, and live `actor_snapshot` broadcasts,
 *   including preserving `spheres: []` with `current: 0` when drained.
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const p9Definitions = require('../services/p9AbilityDefinitions');
const roomAccess = require('../services/roomAccessService');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

const ARC_SPEC = p9Definitions.specsForClass('arcanoneer').arc_spark_bolt;

describe('Arcanoneer elementalSpheres live current snapshot projection', function() {
  this.timeout(20000);

  describe('roomAccessService unit projection', () => {
    it('derives live current/max from elementalSpheres array even when stored current is stale', () => {
      const projected = roomAccess.projectCharacterForClient({
        id: 'ilse',
        name: 'Ilse',
        class: 'Arcanoneer',
        classResource: { type: 'elementalSpheres', spheres: ['arcane', 'ember'], current: 0, max: 12 }
      });
      assert.deepEqual(projected.classResource, {
        type: 'elementalSpheres',
        spheres: ['arcane', 'ember'],
        current: 2,
        max: 12
      });

      const drained = roomAccess.projectCharacterForClient({
        id: 'ilse',
        name: 'Ilse',
        class: 'Arcanoneer',
        classResource: { type: 'elementalSpheres', spheres: [], current: 3, max: 12 }
      });
      assert.deepEqual(drained.classResource, {
        type: 'elementalSpheres',
        spheres: [],
        current: 0,
        max: 12
      });
    });

    it('projects authoritative primary-token elementalSpheres classPayment total onto token.character.classResource', () => {
      const baseState = {
        actorContract: {
          version: 1,
          kind: 'character',
          primary: true,
          roomId: 'room-1',
          mapId: 'default',
          tokenId: 'pc',
          instanceId: 'inst-1',
          ownerUid: 'owner-uid',
          characterId: 'ilse',
          revision: 2
        },
        classPayment: {
          version: 1,
          domain: 'elementalSpheres',
          value: { type: 'elementalSpheres', spheres: ['arcane', 'ember', 'arcane'] }
        }
      };
      const projected = roomAccess.projectTokenForClient({
        id: 'pc',
        ownerUserId: 'owner-uid',
        character: {
          id: 'ilse',
          name: 'Ilse',
          class: 'Arcanoneer',
          classResource: { type: 'elementalSpheres', spheres: [], current: 0, max: 12 }
        },
        state: baseState
      });
      assert.deepEqual(projected.character.classResource, {
        type: 'elementalSpheres',
        spheres: ['arcane', 'ember', 'arcane'],
        current: 3,
        max: 12
      });
      assert.equal(projected.state?.classPayment, undefined);

      const drainedProjected = roomAccess.projectTokenForClient({
        id: 'pc',
        ownerUserId: 'owner-uid',
        character: {
          id: 'ilse',
          name: 'Ilse',
          class: 'Arcanoneer',
          classResource: { type: 'elementalSpheres', spheres: ['arcane'], current: 1, max: 12 }
        },
        state: {
          ...baseState,
          classPayment: {
            version: 1,
            domain: 'elementalSpheres',
            value: { type: 'elementalSpheres', spheres: [] }
          }
        }
      });
      assert.deepEqual(drainedProjected.character.classResource, {
        type: 'elementalSpheres',
        spheres: [],
        current: 0,
        max: 12
      });
    });
  });

  describe('live production stack: sync -> Marrow-Piercing Slug -> drain -> reconnect', () => {
    let server, writer, gm, owner, observer, gmUid, ownerUid, observerUid, room, pcRef, foeRef, clients, epoch;

    beforeEach(async () => {
      writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
      server = createProductionStackServer({ firebaseBatchWriter: writer });
      await server.start();
      clients = [];
      for (const event of ['actor_bind', 'actor_consequence', 'actor_snapshot', 'actor_spell_approve', 'actor_spell_list', 'actor_recovery']) {
        server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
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
      room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: crypto.randomUUID() });

      owner = server.connect({ token: 'owner' });
      clients.push(owner);
      await once(owner, 'connect');
      const ownerJoined = once(owner, 'room_joined');
      owner.emit('join_room', { roomId: room.id, playerName: 'Ilse', password: '' });
      await ownerJoined;

      observer = server.connect({ token: 'observer' });
      clients.push(observer);
      await once(observer, 'connect');
      const obsJoined = once(observer, 'room_joined');
      observer.emit('join_room', { roomId: room.id, playerName: 'Bram', password: '' });
      await obsJoined;

      server.players.get(owner.id).character = {
        id: 'ilse',
        class: 'Arcanoneer',
        classResource: { type: 'elementalSpheres', spheres: [], current: 0, max: 12 }
      };
      server.setCharacterOwner('ilse', ownerUid);

      const pc = {
        id: 'pc',
        ownerUserId: ownerUid,
        character: {
          id: 'ilse',
          name: 'Ilse',
          class: 'Arcanoneer',
          health: { current: 24, max: 24 },
          mana: { current: 20, max: 20 },
          actionPoints: { current: 4, max: 4 },
          tempHealth: 0,
          tempMana: 0,
          tempActionPoints: 0,
          classResource: { type: 'elementalSpheres', spheres: [], current: 0, max: 12 }
        },
        state: { conditions: [] }
      };
      const foe = {
        id: 'foe',
        creatureId: 'grimmstalk',
        stats: { maxHp: 60, maxMana: 10, maxAP: 4 },
        state: { currentHp: 60, tempHealth: 0, currentMana: 0, tempMana: 0, currentActionPoints: 2, tempActionPoints: 0, conditions: [] }
      };
      room.gameState.maps.default.characterTokens.pc = pc;
      room.gameState.maps.default.tokens.foe = foe;

      pcRef = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'ilse' },
        snapshotHash: actors.hash(pc)
      })).ref;
      foeRef = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
        snapshotHash: actors.hash(foe)
      })).ref;
      epoch = (await ack(owner, 'actor_snapshot', { roomId: room.id })).actionEpoch;
    });

    afterEach(async () => {
      for (const client of clients) { client.disconnect(); }
      await server.stop();
    });

    const snap = async client => ack(client, 'actor_snapshot', { roomId: room.id });
    const revision = ref => actors.locate(room, ref).contract.revision;
    const command = async (client, entries, extra = {}) => ({
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      actionEpoch: epoch,
      baseCommitSequence: (await snap(client)).commitSequence,
      actors: entries,
      ...extra
    });
    const bank = spheres => ({ type: 'elementalSpheres', spheres });

    it('mirrors spheres.length into classResource.current across sync, spend, drain, and reconnect', async () => {
      const initialSync = await ack(owner, 'actor_consequence', await command(owner, [{
        ref: pcRef,
        expectedRevision: revision(pcRef),
        classPayment: { mode: 'sync', before: null, after: { domain: 'elementalSpheres', value: bank(['arcane', 'arcane', 'ember']) } }
      }]));
      assert.equal(initialSync.success, true, JSON.stringify(initialSync));
      assert.deepEqual(actors.locate(room, pcRef).token.character.classResource, {
        type: 'elementalSpheres',
        spheres: ['arcane', 'arcane', 'ember'],
        current: 3,
        max: 12
      });

      for (const viewer of [gm, observer]) {
        const s = await snap(viewer);
        assert.deepEqual(s.maps.default.characterTokens.pc.character.classResource, {
          type: 'elementalSpheres',
          spheres: ['arcane', 'arcane', 'ember'],
          current: 3,
          max: 12
        });
      }

      // Spend ['arcane', 'arcane'] via arc_spark_bolt -> leaves ['ember'] (current: 1)
      const approval = {
        version: 1,
        roomId: room.id,
        approvalId: crypto.randomUUID(),
        actionEpoch: epoch,
        baseCommitSequence: actors.ledger(room).commitSequence,
        source: pcRef,
        target: foeRef,
        spell: {
          definitionId: ARC_SPEC.definitionId,
          definitionHash: ARC_SPEC.definitionHash,
          name: ARC_SPEC.name,
          kind: ARC_SPEC.kind,
          damageTypes: ARC_SPEC.damageTypes
        },
        roll: { mode: 'physical', dice: [{ sides: 8, faces: [6] }], constant: 4, total: 10, reading: '1d8 + intelligence/4 → 1d8 + 4 (INT 16 ÷ 4, rounded down)' },
        price: { ap: ARC_SPEC.price.ap, mana: ARC_SPEC.price.mana },
        classPayment: {
          domain: 'elementalSpheres',
          before: bank(['arcane', 'arcane', 'ember']),
          after: bank(['ember']),
          price: ARC_SPEC.classPrice
        }
      };
      const reg = await ack(owner, 'actor_spell_approve', approval);
      assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));

      const chosen = JSON.stringify({
        capability: 'p9-spell:v1',
        approvalId: approval.approvalId,
        roll: approval.roll,
        kind: approval.spell.kind,
        damageTypes: approval.spell.damageTypes,
        gmConfirmed: true
      });
      const castRes = await ack(gm, 'actor_consequence', await command(gm, [
        {
          ref: pcRef,
          expectedRevision: revision(pcRef),
          finalResources: { ap: { current: 3, temp: 0 }, mana: { current: 16, temp: 0 } },
          classPayment: { mode: 'spell', domain: 'elementalSpheres', approvalHash: reg.contentHash }
        },
        {
          ref: foeRef,
          expectedRevision: revision(foeRef),
          finalResources: { hp: { current: 50, temp: 0 } }
        }
      ], {
        source: pcRef,
        target: foeRef,
        approval: { approvalId: approval.approvalId, contentHash: reg.contentHash },
        adjudication: {
          definitionId: approval.spell.definitionId,
          definitionVersionOrHash: approval.spell.definitionHash,
          chosenResult: chosen,
          finalAmount: 10,
          adjustmentReason: ''
        }
      }));
      assert.equal(castRes.success, true, JSON.stringify(castRes));
      assert.deepEqual(castRes.actorSnapshot.maps.default.characterTokens.pc.character.classResource, {
        type: 'elementalSpheres',
        spheres: ['ember'],
        current: 1,
        max: 12
      });
      assert.deepEqual(castRes.receipt.actors[0].classPayment.public, {
        type: 'elementalSpheres',
        spheres: ['ember'],
        current: 1,
        max: 12
      });

      const rec = await ack(owner, 'actor_recovery', { roomId: room.id, ref: pcRef });
      assert.equal(rec.success, true);
      assert.equal(rec.recovery.rawToken.character.classResource.current, 1);
      assert.deepEqual(rec.recovery.rawToken.state.classPayment.value.spheres, ['ember']);

      // Drain remaining sphere to [] -> current: 0
      const drainRes = await ack(owner, 'actor_consequence', await command(owner, [{
        ref: pcRef,
        expectedRevision: revision(pcRef),
        classPayment: { mode: 'sync', before: { domain: 'elementalSpheres', value: bank(['ember']) }, after: { domain: 'elementalSpheres', value: bank([]) } }
      }]));
      assert.equal(drainRes.success, true, JSON.stringify(drainRes));
      const obsSnap = await snap(observer);
      assert.deepEqual(obsSnap.maps.default.characterTokens.pc.character.classResource, {
        type: 'elementalSpheres',
        spheres: [],
        current: 0,
        max: 12
      });
    });
  });
});
