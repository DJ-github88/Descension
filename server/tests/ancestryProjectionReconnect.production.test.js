'use strict';

const assert = require('node:assert/strict');
const { expect } = require('chai');
const roomAccess = require('../services/roomAccessService');
const roomCheckpoint = require('../services/roomCheckpoint');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { createPassiveHarness } = require('./helpers/passiveReadinessHarness');

const BEARER_URL = 'https://firebasestorage.googleapis.com/v0/b/mythrill/o/users%2Fgm%2Fportrait.png?alt=media&token=MARKER_ANCESTRY_BEARER';

const connected = (socket) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timeout waiting for connect')), 5000);
  socket.once('connect', () => { clearTimeout(timer); resolve(); });
  socket.once('connect_error', (err) => { clearTimeout(timer); reject(err); });
});

const once = (socket, event, timeoutMs = 4000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`timeout waiting for "${event}"`)), timeoutMs);
  socket.once(event, (payload) => { clearTimeout(timer); resolve(payload); });
});

const emitAck = (socket, event, payload, timeoutMs = 4000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout for "${event}"`)), timeoutMs);
  socket.emit(event, payload, (response) => { clearTimeout(timer); resolve(response); });
});

function makeAncestry(traversalPick, extra = {}) {
  return {
    heritageId: 'ithran_groven',
    core: 'ithran_vat_knit_flesh',
    catalogVersion: 1,
    finalizedAt: '2026-11-24T00:00:00.000Z',
    picks: {
      traversal: traversalPick,
      reading: 'toll_keepers_eye',
      hunt: 'fiber_cord_snare_ithran',
      ...(extra.picks || {})
    },
    ...(extra.root || {})
  };
}

describe('Ancestry & Group A derived-stat projection + reconnect persistence (production stack)', function() {
  this.timeout(20000);

  it('projectAncestryForClient and projectCharacterForClient preserve ancestry, canonical Mythrill resistances, durability, initiativeMod, and explicit null while stripping markers/URLs', () => {
    const dirtySpan = makeAncestry('ithran_span_reach', {
      picks: {
        secretPick: BEARER_URL,
        nestedPick: { secret: 'MARKER_ANCESTRY_NESTED' },
        bad_val: 'MARKER_ANCESTRY bad value!'
      },
      root: {
        secretBlob: 'MARKER_ANCESTRY_BLOB',
        inventory: [{ secret: 'MARKER_ANCESTRY_INV' }],
        image: BEARER_URL
      }
    });
    dirtySpan.picks['bad key!'] = 'MARKER_ANCESTRY_BAD_KEY';

    const spanProjected = roomAccess.projectCharacterForClient({
      id: 'c-span',
      name: 'Span Amordjin',
      race: 'groven',
      subrace: 'ithran_groven',
      movementSpeed: 40,
      durability: 1,
      stats: { strength: 10, agility: 14, initiativeMod: 2, secretStat: 'DROP_ME' },
      resistances: {
        smashing: { level: 75, multiplier: 0.75 },
        ember: { level: 200, multiplier: 2.0 },
        sacred: { level: 50, multiplier: 0.5 },
        blight: { level: 0, multiplier: 0 },
        storm: { level: 200, multiplier: 2.0 },
        wyrd: { level: 125, multiplier: 1.25 },
        secret_type: { level: 0, multiplier: 0 }
      },
      immunities: ['blight'],
      ancestry: dirtySpan,
      secretBlob: 'MARKER_CHAR_BLOB'
    });

    const text = JSON.stringify(spanProjected);
    expect(text.includes('MARKER_ANCESTRY')).to.equal(false);
    expect(text.includes('MARKER_CHAR_BLOB')).to.equal(false);
    expect(text.includes('firebasestorage.googleapis.com')).to.equal(false);
    expect(text.includes('secret_type')).to.equal(false);
    expect(text.includes('secretStat')).to.equal(false);

    expect(spanProjected.movementSpeed).to.equal(40);
    expect(spanProjected.durability).to.equal(1);
    expect(spanProjected.stats.initiativeMod).to.equal(2);
    expect(spanProjected.immunities).to.deep.equal(['blight']);
    expect(spanProjected.resistances).to.deep.equal({
      smashing: { level: 75, multiplier: 0.75 },
      ember: { level: 200, multiplier: 2.0 },
      sacred: { level: 50, multiplier: 0.5 },
      blight: { level: 0, multiplier: 0 },
      storm: { level: 200, multiplier: 2.0 },
      wyrd: { level: 125, multiplier: 1.25 }
    });
    expect(spanProjected.ancestry).to.deep.equal({
      heritageId: 'ithran_groven',
      core: 'ithran_vat_knit_flesh',
      catalogVersion: 1,
      finalizedAt: '2026-11-24T00:00:00.000Z',
      picks: {
        traversal: 'ithran_span_reach',
        reading: 'toll_keepers_eye',
        hunt: 'fiber_cord_snare_ithran'
      }
    });

    const legacyProjected = roomAccess.projectCharacterForClient({
      id: 'c-legacy',
      name: 'Legacy Morgh',
      race: 'groven',
      subrace: 'morgh_groven',
      movementSpeed: 25,
      durability: 1,
      resistances: {
        smashing: { level: 75, multiplier: 0.75 },
        ember: { level: 200, multiplier: 2.0 }
      },
      stats: { strength: 13, agility: 10, initiativeMod: 0 },
      ancestry: null
    });
    expect(legacyProjected.ancestry).to.equal(null);
    expect(legacyProjected.movementSpeed).to.equal(25);
    expect(legacyProjected.durability).to.equal(1);
    expect(legacyProjected.resistances.smashing).to.deep.equal({ level: 75, multiplier: 0.75 });
    expect(legacyProjected.resistances.ember).to.deep.equal({ level: 200, multiplier: 2.0 });

    expect(roomAccess.projectAncestryForClient(['bad'])).to.equal(null);
    expect(roomAccess.projectAncestryForClient({ heritageId: BEARER_URL })).to.equal(null);
    expect(roomAccess.projectAncestryForClient({ heritageId: 'x'.repeat(65) })).to.equal(null);

    const manyPicks = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`r${i}`, `p${i}`]));
    const overflow = roomAccess.projectAncestryForClient({ heritageId: 'ithran_groven', picks: manyPicks });
    expect(overflow).to.deep.equal({ heritageId: 'ithran_groven' });
  });

  it('preserves Span Reach, Chasm Leap, Group A resistances/durability/initiativeMod, legacy null after rejoin, and combat_started disadvantage metadata', async() => {
    const server = createProductionStackServer();
    let gmClient;
    let spanClient;
    let leapClient;
    let legacyClient;
    let morghClient;
    let observerClient;

    try {
      await server.start();
      const gmUid = server.nextUserId('gm');
      const spanUid = server.nextUserId('span');
      const leapUid = server.nextUserId('leap');
      const legacyUid = server.nextUserId('legacy');
      const morghUid = server.nextUserId('morgh');
      const obsUid = server.nextUserId('obs');

      for (const uid of [gmUid, spanUid, leapUid, legacyUid, morghUid, obsUid]) {
        server.registerAuthToken(`tok-${uid}`, uid);
      }

      gmClient = server.connect({ token: `tok-${gmUid}` });
      spanClient = server.connect({ token: `tok-${spanUid}` });
      leapClient = server.connect({ token: `tok-${leapUid}` });
      legacyClient = server.connect({ token: `tok-${legacyUid}` });
      morghClient = server.connect({ token: `tok-${morghUid}` });
      observerClient = server.connect({ token: `tok-${obsUid}` });
      await Promise.all([
        connected(gmClient),
        connected(spanClient),
        connected(leapClient),
        connected(legacyClient),
        connected(morghClient),
        connected(observerClient)
      ]);

      const room = await server.seedRoom(gmClient.id, {
        name: 'Group A & Ancestry Reconnect Room',
        gmName: 'GM',
        gmUserId: gmUid
      });
      server.setEventLimits('character_updated', { maxPerMinute: 2000, maxPerSecond: 200 });
      server.setEventLimits('character_token_created', { maxPerMinute: 2000, maxPerSecond: 200 });
      server.setEventLimits('actor_bind', { maxPerMinute: 2000, maxPerSecond: 200 });
      server.setEventLimits('actor_snapshot', { maxPerMinute: 2000, maxPerSecond: 200 });

      const joinPlayer = async(client, name) => {
        const joined = once(client, 'room_joined');
        client.emit('join_room', { roomId: room.id, playerName: name, password: '' });
        return joined;
      };

      await Promise.all([
        joinPlayer(spanClient, 'SpanPlayer'),
        joinPlayer(leapClient, 'LeapPlayer'),
        joinPlayer(legacyClient, 'LegacyPlayer'),
        joinPlayer(morghClient, 'MorghPlayer'),
        joinPlayer(observerClient, 'Observer')
      ]);

      const variants = [
        {
          client: spanClient,
          uid: spanUid,
          charId: 'char-span',
          tokenId: 'tok-span',
          name: 'Span Amordjin',
          race: 'groven',
          subrace: 'ithran_groven',
          ancestry: makeAncestry('ithran_span_reach', {
            root: { secretBlob: 'MARKER_SYNC_SECRET' },
            picks: { evilUrl: BEARER_URL }
          }),
          movementSpeed: 40,
          durability: 0,
          resistances: {},
          initiativeMod: 2
        },
        {
          client: leapClient,
          uid: leapUid,
          charId: 'char-leap',
          tokenId: 'tok-leap',
          name: 'Leap Amordjin',
          race: 'groven',
          subrace: 'ithran_groven',
          ancestry: makeAncestry('ithran_chasm_leap'),
          movementSpeed: 30,
          durability: 0,
          resistances: {},
          initiativeMod: 2
        },
        {
          client: legacyClient,
          uid: legacyUid,
          charId: 'char-legacy',
          tokenId: 'tok-legacy',
          name: 'Legacy Amordjin',
          race: 'groven',
          subrace: 'ithran_groven',
          ancestry: null,
          movementSpeed: 40,
          durability: 0,
          resistances: {},
          initiativeMod: 2
        },
        {
          client: morghClient,
          uid: morghUid,
          charId: 'char-morgh',
          tokenId: 'tok-morgh',
          name: 'Legacy Morgh',
          race: 'groven',
          subrace: 'morgh_groven',
          ancestry: null,
          movementSpeed: 25,
          durability: 1,
          resistances: {
            smashing: { level: 75, multiplier: 0.75 },
            ember: { level: 200, multiplier: 2.0 }
          },
          initiativeMod: 0
        }
      ];

      for (const v of variants) {
        server.setCharacterOwner(v.charId, v.uid);

        const updateAck = await emitAck(v.client, 'character_updated', {
          characterId: v.charId,
          character: {
            id: v.charId,
            name: v.name,
            race: v.race,
            subrace: v.subrace,
            ancestry: v.ancestry,
            movementSpeed: v.movementSpeed,
            durability: v.durability,
            resistances: v.resistances,
            class: 'Arcanoneer',
            level: 1,
            stats: { strength: 10, agility: 14, constitution: 10, intelligence: 10, spirit: 10, charisma: 10, initiativeMod: v.initiativeMod },
            health: { max: 40 },
            mana: { max: 50 },
            actionPoints: { max: 3 }
          }
        });
        expect(updateAck.success).to.equal(true);

        const tokenCreated = once(observerClient, 'character_token_created');
        v.client.emit('character_token_created', {
          roomId: room.id,
          mapId: 'default',
          tokenId: v.tokenId,
          position: { x: 100, y: 100 },
          token: {
            id: v.tokenId,
            mapId: 'default',
            position: { x: 100, y: 100 },
            character: {
              id: v.charId,
              name: v.name,
              race: v.race,
              subrace: v.subrace,
              ancestry: v.ancestry,
              movementSpeed: v.movementSpeed,
              durability: v.durability,
              resistances: v.resistances,
              class: 'Arcanoneer',
              level: 1,
              stats: { strength: 10, agility: 14, constitution: 10, intelligence: 10, spirit: 10, charisma: 10, initiativeMod: v.initiativeMod },
              health: { current: 40, max: 40 },
              mana: { current: 50, max: 50 },
              actionPoints: { current: 3, max: 3 }
            }
          }
        });
        const createdPayload = await tokenCreated;
        const createdText = JSON.stringify(createdPayload);
        expect(createdText.includes('MARKER_SYNC_SECRET')).to.equal(false);
        expect(createdText.includes('firebasestorage.googleapis.com')).to.equal(false);

        const snapHash = require('../services/actorConsequences').hash(
          room.gameState.maps.default.characterTokens[v.tokenId]
        );
        const bindAck = await emitAck(gmClient, 'actor_bind', {
          roomId: room.id,
          ref: {
            kind: 'character',
            roomId: room.id,
            mapId: 'default',
            tokenId: v.tokenId,
            ownerUid: v.uid,
            characterId: v.charId
          },
          snapshotHash: snapHash
        });
        expect(bindAck.success).to.equal(true);
      }

      // Start combat with integer d20Roll (Heightened Senses compatibility) + d20Rolls + initiativeRollMode
      const combatStartedObs = once(observerClient, 'combat_started');
      const startAck = await emitAck(gmClient, 'combat_started', {
        roomId: room.id,
        turnOrder: [
          {
            tokenId: 'tok-span',
            name: 'Span Amordjin',
            actorRef: {
              kind: 'character',
              roomId: room.id,
              mapId: 'default',
              tokenId: 'tok-span',
              ownerUid: spanUid,
              characterId: 'char-span'
            },
            initiative: 6,
            d20Roll: 4,
            d20Rolls: [19, 4],
            initiativeRollMode: 'disadvantage',
            initiativeMod: 2,
            isCharacterToken: true,
            currentActionPoints: 3,
            maxActionPoints: 3
          }
        ],
        round: 1
      });
      expect(startAck.success).to.equal(true, JSON.stringify(startAck));
      const startedPayload = await combatStartedObs;
      expect(startedPayload.combat.turnOrder[0].d20Roll).to.equal(4);
      expect(startedPayload.combat.turnOrder[0].d20Rolls).to.deep.equal([19, 4]);
      expect(startedPayload.combat.turnOrder[0].initiativeRollMode).to.equal('disadvantage');

      // Full sync check for observer
      const fullSyncPromise = once(observerClient, 'full_game_state_sync');
      observerClient.emit('request_full_sync', { roomId: room.id });
      const fullSync = await fullSyncPromise;
      const syncText = JSON.stringify(fullSync);
      expect(syncText.includes('MARKER_SYNC_SECRET')).to.equal(false);
      expect(syncText.includes('firebasestorage.googleapis.com')).to.equal(false);

      const syncedTokens = fullSync.characterTokens || fullSync.mapData?.characterTokens || {};
      expect(syncedTokens['tok-span'].character.ancestry.picks.traversal).to.equal('ithran_span_reach');
      expect(syncedTokens['tok-span'].character.movementSpeed).to.equal(40);
      expect(syncedTokens['tok-leap'].character.ancestry.picks.traversal).to.equal('ithran_chasm_leap');
      expect(syncedTokens['tok-leap'].character.movementSpeed).to.equal(30);
      expect(syncedTokens['tok-legacy'].character.ancestry).to.equal(null);
      expect(syncedTokens['tok-legacy'].character.movementSpeed).to.equal(40);
      expect(syncedTokens['tok-morgh'].character.ancestry).to.equal(null);
      expect(syncedTokens['tok-morgh'].character.durability).to.equal(1);
      expect(syncedTokens['tok-morgh'].character.resistances.smashing).to.deep.equal({ level: 75, multiplier: 0.75 });
      expect(syncedTokens['tok-morgh'].character.resistances.ember).to.deep.equal({ level: 200, multiplier: 2.0 });

      // Checkpoint round-trip check
      const built = roomCheckpoint.buildCheckpointDocuments({ roomId: room.id, gameState: room.gameState, revision: 1 });
      const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
        checkpoint: built.manifest,
        globalDoc: built.global.data,
        mapDocsById: Object.fromEntries(built.maps.map(m => [m.mapId, m.data]))
      });
      expect(decoded.ok).to.equal(true);
      expect(decoded.maps.default.characterTokens['tok-morgh'].character.durability).to.equal(1);
      expect(decoded.maps.default.characterTokens['tok-morgh'].character.resistances.smashing).to.deep.equal({ level: 75, multiplier: 0.75 });
      expect(decoded.maps.default.characterTokens['tok-legacy'].character.ancestry).to.equal(null);

      // Disconnect & reconnect Legacy Morgh and Chasm Leap players and verify room_joined + actor_snapshot
      morghClient.disconnect();
      leapClient.disconnect();
      await new Promise(resolve => setTimeout(resolve, 30));

      const reconnectedMorgh = server.connect({ token: `tok-${morghUid}` });
      await connected(reconnectedMorgh);
      try {
        const joinedPromise = once(reconnectedMorgh, 'room_joined');
        reconnectedMorgh.emit('join_room', {
          roomId: room.id,
          playerName: 'MorghPlayer',
          password: '',
          isReconnect: true,
          character: {
            id: 'char-morgh',
            name: 'Legacy Morgh',
            race: 'groven',
            subrace: 'morgh_groven',
            ancestry: null,
            movementSpeed: 25,
            durability: 1,
            resistances: {
              smashing: { level: 75, multiplier: 0.75 },
              ember: { level: 200, multiplier: 2.0 }
            },
            class: 'Arcanoneer',
            level: 1,
            stats: { strength: 10, agility: 14, constitution: 10, intelligence: 10, spirit: 10, charisma: 10, initiativeMod: 0 },
            health: { current: 40, max: 40 },
            mana: { current: 50, max: 50 },
            actionPoints: { current: 3, max: 3 }
          }
        });
        const rejoined = await joinedPromise;

        const roomPlayers = Array.isArray(rejoined.room.players) ? rejoined.room.players : Object.values(rejoined.room.players || {});
        const legacyAmordjinEntry = roomPlayers.find(p => p.userId === legacyUid || p.character?.id === 'char-legacy');
        expect(rejoined.player.character.ancestry).to.equal(null);
        expect(rejoined.player.character.durability).to.equal(1);
        expect(rejoined.player.character.movementSpeed).to.equal(25);
        expect(rejoined.player.character.resistances.smashing).to.deep.equal({ level: 75, multiplier: 0.75 });
        expect(rejoined.player.character.resistances.ember).to.deep.equal({ level: 200, multiplier: 2.0 });
        expect(legacyAmordjinEntry.character.ancestry).to.equal(null);
        expect(legacyAmordjinEntry.character.movementSpeed).to.equal(40);

        const snap = await emitAck(reconnectedMorgh, 'actor_snapshot', { roomId: room.id });
        expect(snap.success).to.equal(true);
        expect(snap.maps.default.characterTokens['tok-span'].character.ancestry.picks.traversal).to.equal('ithran_span_reach');
        expect(snap.maps.default.characterTokens['tok-span'].character.movementSpeed).to.equal(40);
        expect(snap.maps.default.characterTokens['tok-morgh'].character.ancestry).to.equal(null);
        expect(snap.maps.default.characterTokens['tok-morgh'].character.durability).to.equal(1);
        expect(snap.maps.default.characterTokens['tok-morgh'].character.resistances.smashing).to.deep.equal({ level: 75, multiplier: 0.75 });
        expect(snap.maps.default.characterTokens['tok-legacy'].character.ancestry).to.equal(null);
        expect(snap.maps.default.characterTokens['tok-legacy'].character.movementSpeed).to.equal(40);
      } finally {
        reconnectedMorgh.disconnect();
      }
    } finally {
      for (const c of [gmClient, spanClient, leapClient, legacyClient, morghClient, observerClient]) {
        if (c && c.connected) { c.disconnect(); }
      }
      await server.stop();
    }
  });

  it('allows ancestry and movementSpeed updates on primary bound tokens while rejecting them on secondary attachments', async() => {
    const h = await createPassiveHarness();
    try {
      h.server.setEventLimits('character_token_updated', { maxPerMinute: 2000, maxPerSecond: 200 });

      const map = h.live().gameState.maps.default;
      const base = h.token(h.pc);
      map.characterTokens.pc2 = {
        id: 'pc2',
        mapId: 'default',
        ownerUserId: h.uid,
        position: { x: 200, y: 100 },
        character: JSON.parse(JSON.stringify(base.character)),
        state: { conditions: [] }
      };

      const rebind = await h.ack(h.gm, 'actor_bind', {
        roomId: h.room.id,
        ref: { kind: 'character', roomId: h.room.id, mapId: 'default', tokenId: 'pc2', ownerUid: h.uid, characterId: h.pc.characterId },
        snapshotHash: h.actors.hash(map.characterTokens.pc2),
        replacePrimaryRef: h.pc
      });
      assert.equal(rebind.success, true);

      // Primary token accepts ancestry + movementSpeed + resistances
      const spanAncestry = makeAncestry('ithran_span_reach');
      const primaryRes = await h.ack(h.owner, 'character_token_updated', {
        roomId: h.room.id,
        mapId: 'default',
        tokenId: 'pc2',
        character: {
          id: h.pc.characterId,
          race: 'groven',
          subrace: 'ithran_groven',
          ancestry: spanAncestry,
          movementSpeed: 40,
          resistances: { smashing: { level: 75, multiplier: 0.75 } }
        }
      });
      assert.equal(primaryRes.success, true, JSON.stringify(primaryRes));
      const livePc2 = h.live().gameState.maps.default.characterTokens.pc2;
      assert.equal(livePc2.character.movementSpeed, 40);
      assert.equal(livePc2.character.ancestry.picks.traversal, 'ithran_span_reach');
      assert.deepEqual(livePc2.character.resistances.smashing, { level: 75, multiplier: 0.75 });

      // Secondary/demoted token rejects mechanical movementSpeed or ancestry writes
      const secSpeed = await h.ack(h.owner, 'character_token_updated', {
        roomId: h.room.id,
        mapId: 'default',
        tokenId: h.pc.tokenId,
        character: { id: h.pc.characterId, movementSpeed: 40 }
      });
      assert.equal(secSpeed.success, false);
      assert.equal(secSpeed.code, 'secondary_attachment');

      const secAncestry = await h.ack(h.owner, 'character_token_updated', {
        roomId: h.room.id,
        mapId: 'default',
        tokenId: h.pc.tokenId,
        character: { id: h.pc.characterId, ancestry: makeAncestry('ithran_chasm_leap') }
      });
      assert.equal(secAncestry.success, false);
      assert.equal(secAncestry.code, 'secondary_attachment');
    } finally {
      await h.stop();
    }
  });
});
