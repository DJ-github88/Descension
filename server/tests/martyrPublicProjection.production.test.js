/**
 * Focused verification for Martyr devotionGauge authoritative public room projection:
 * - Outbound projections (`roomAccessService`) derive live public `{ type: 'devotionGauge', current, max: 6 }`
 *   from valid `devotionGauge` ledgers and from authoritative primary-token `token.state.classPayment`,
 *   even when `character.classResource` carries stale values (e.g. after a client `character_token_updated`).
 * - Private Martyr ledger internals (`damage`, `earnedLevels`, `spentLevels`, `bonusLevels`,
 *   `state.classPayment`) remain strictly stripped from non-owner outbound projections.
 * - Live production stack proves Restorative Prayer earn (`0/6 -> 1/6`), insufficient-pool refusal,
 *   exact retry idempotency, stale `character_token_updated` immunity, observer sync, owner rejoin + recovery,
 *   and durable `roomCheckpoint` preservation.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const codec = require('../services/roomCheckpoint');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const roomAccess = require('../services/roomAccessService');
const pure = require('../shared/services/authoredAbility');
const catalogue = require('../shared/services/catalogueAbility.cjs');

/** Complete catalogue record for Martyr Restorative Prayer (pinned M4B hash). */
const MARTYR_RECORD = {
  id: 'martyr_restorative_prayer',
  name: 'Restorative Prayer',
  description: 'Channel sacred energy through prayer to heal an ally. Scales with Spirit and can be amplified with Devotion.',
  level: 1,
  spellType: 'ACTION',
  icon: 'Healing/Golden Heart',
  typeConfig: { school: 'ember', icon: 'Healing/Golden Heart', tags: ['healing', 'basic', 'devotion amplifiable', 'level 1'], castTime: 1, castTimeType: 'IMMEDIATE' },
  targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['ally'] },
  resourceCost: {
    resourceTypes: ['mana'],
    resourceValues: { mana: 5, classResource: { type: 'devotion', gain: 1 } },
    useFormulas: {},
    actionPoints: 1,
    components: ['verbal', 'somatic'],
    verbalText: 'Sanatio Divina',
    somaticText: 'Hands clasped in prayer, golden light emanating from your fingers as sacred energy flows through you'
  },
  resolution: 'DICE',
  effectTypes: ['healing'],
  healingConfig: {
    formula: '1d4 + spirit',
    healingType: 'direct',
    hasHotEffect: false,
    description: 'The restorative prayer mends wounds with gentle sacred energy. Cuts close, bruises fade, and the target feels their pain ease as vitality is restored. The healing is accompanied by a sense of peace and comfort, as if the sacred itself is watching over them.'
  },
  devotionRequired: 0,
  devotionGain: 1,
  cooldownConfig: { cooldownType: 'turn_based', cooldownValue: 0 },
  tags: ['healing', 'basic', 'devotion amplifiable', 'level 1']
};

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

const PRIVATE_LEDGER_KEYS = ['damage', 'earnedLevels', 'spentLevels', 'bonusLevels'];
const assertNoPrivateLedgerFields = (obj, label) => {
  assert.ok(obj && typeof obj === 'object', `${label}: expected classResource object`);
  for (const key of PRIVATE_LEDGER_KEYS) {
    assert.equal(obj[key], undefined, `${label} leaked private ledger key "${key}"`);
  }
};

describe('Martyr devotionGauge public projection (authoritative ledger privacy)', function() {
  this.timeout(25000);

  describe('roomAccessService unit projection', () => {
    it('derives live public current/max from valid devotionGauge ledger when stored current is stale without leaking private ledger fields', () => {
      const projected = roomAccess.projectCharacterForClient({
        id: 'sera',
        name: 'Seraphine',
        class: 'Martyr',
        classResource: {
          type: 'devotionGauge',
          current: 0,
          max: 6,
          damage: 20,
          earnedLevels: 2,
          spentLevels: 0,
          bonusLevels: 1
        }
      });
      assert.deepEqual(projected.classResource, {
        type: 'devotionGauge',
        current: 3,
        max: 6
      });
      assertNoPrivateLedgerFields(projected.classResource, 'projectCharacterForClient');
    });

    it('projects authoritative primary-token devotionGauge classPayment onto token.character.classResource even when token.character.classResource is stale', () => {
      const projected = roomAccess.projectTokenForClient({
        id: 'pc',
        ownerUserId: 'owner-uid',
        character: {
          id: 'sera',
          name: 'Seraphine',
          class: 'Martyr',
          classResource: { type: 'devotion', current: 0, max: 6 }
        },
        state: {
          actorContract: {
            version: 1,
            kind: 'character',
            primary: true,
            roomId: 'room-1',
            mapId: 'default',
            tokenId: 'pc',
            instanceId: 'inst-1',
            ownerUid: 'owner-uid',
            characterId: 'sera',
            revision: 2
          },
          classPayment: {
            version: 1,
            domain: 'devotionGauge',
            value: {
              type: 'devotionGauge',
              current: 2,
              max: 6,
              damage: 20,
              earnedLevels: 2,
              spentLevels: 1,
              bonusLevels: 1
            }
          }
        }
      });
      assert.deepEqual(projected.character.classResource, {
        type: 'devotionGauge',
        current: 2,
        max: 6
      });
      assertNoPrivateLedgerFields(projected.character.classResource, 'projectTokenForClient');
      assert.equal(projected.state?.classPayment, undefined);
    });

    it('never fabricates a total for malformed devotionGauge ledgers and preserves partial public devotionGauge', () => {
      const malformedChar = roomAccess.projectCharacterForClient({
        id: 'sera',
        class: 'Martyr',
        classResource: {
          type: 'devotionGauge',
          current: 0,
          max: 6,
          damage: 10,
          earnedLevels: 5,
          spentLevels: 0,
          bonusLevels: 0
        }
      });
      assert.deepEqual(malformedChar.classResource, { type: 'devotionGauge', current: 0, max: 6 });
      assertNoPrivateLedgerFields(malformedChar.classResource, 'malformedChar');

      const partialPublic = roomAccess.projectCharacterForClient({
        id: 'sera',
        class: 'Martyr',
        classResource: { type: 'devotionGauge', current: 2, max: 6 }
      });
      assert.deepEqual(partialPublic.classResource, { type: 'devotionGauge', current: 2, max: 6 });
      assertNoPrivateLedgerFields(partialPublic.classResource, 'partialPublic');

      const malformedToken = roomAccess.projectTokenForClient({
        id: 'pc',
        ownerUserId: 'owner-uid',
        character: {
          id: 'sera',
          class: 'Martyr',
          classResource: { type: 'devotion', current: 0, max: 6 }
        },
        state: {
          actorContract: {
            version: 1,
            kind: 'character',
            primary: true,
            roomId: 'room-1',
            mapId: 'default',
            tokenId: 'pc',
            instanceId: 'inst-1',
            ownerUid: 'owner-uid',
            characterId: 'sera',
            revision: 2
          },
          classPayment: {
            version: 1,
            domain: 'devotionGauge',
            value: {
              type: 'devotionGauge',
              current: 4,
              max: 6,
              damage: 0,
              earnedLevels: 0,
              spentLevels: 0,
              bonusLevels: 1
            }
          }
        }
      });
      assert.deepEqual(malformedToken.character.classResource, { type: 'devotion', current: 0, max: 6 });
      assertNoPrivateLedgerFields(malformedToken.character.classResource, 'malformedToken');
    });
  });

  describe('live production stack: Restorative Prayer -> stale character_token_updated -> observer sync, exact retry, owner rejoin & checkpoint', () => {
    let server, writer, gm, owner, ally, gmUid, ownerUid, allyUid, room, pcRef, pc2Ref, clients, entry;

    beforeEach(async () => {
      writer = new FirebaseBatchWriter(60000, 50, {
        shouldPersist: () => true,
        persist: async () => ({ outcome: 'confirmed' })
      });
      server = createProductionStackServer({ firebaseBatchWriter: writer });
      await server.start();
      clients = [];
      for (const event of [
        'actor_bind',
        'actor_snapshot',
        'actor_consequence',
        'actor_authored_admit',
        'actor_authored_list',
        'actor_spell_approve',
        'actor_spell_target_respond',
        'actor_spell_list',
        'actor_relationship_set',
        'actor_recovery',
        'character_token_updated',
        'request_full_sync',
        'request_room_checkpoint'
      ]) {
        server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
      }

      gmUid = server.nextUserId();
      ownerUid = server.nextUserId();
      allyUid = server.nextUserId();
      server.registerAuthToken('gm', gmUid);
      server.registerAuthToken('owner', ownerUid);
      server.registerAuthToken('ally', allyUid);

      gm = server.connect({ token: 'gm' });
      clients.push(gm);
      await once(gm, 'connect');
      room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

      for (const [tokenName, playerName, uid, charId, charClass] of [
        ['owner', 'Seraphine', ownerUid, 'sera', 'Martyr'],
        ['ally', 'Elara', allyUid, 'elara', 'Martyr']
      ]) {
        const client = server.connect({ token: tokenName });
        clients.push(client);
        await once(client, 'connect');
        const joined = once(client, 'room_joined');
        client.emit('join_room', { roomId: room.id, playerName, password: '' });
        await joined;
        server.setCharacterOwner(charId, uid);
        server.players.get(client.id).character = { id: charId, class: charClass };
        if (tokenName === 'owner') owner = client;
        else ally = client;
      }

      const map = room.gameState.maps.default;
      const beforeLedger = {
        type: 'devotionGauge',
        current: 0,
        max: 6,
        damage: 0,
        earnedLevels: 0,
        spentLevels: 0,
        bonusLevels: 0
      };
      map.characterTokens.pc = {
        id: 'pc',
        ownerUserId: ownerUid,
        character: {
          id: 'sera',
          name: 'Seraphine',
          class: 'Martyr',
          stats: { spirit: 18 },
          classResource: { type: 'devotion', current: 0, max: 6 },
          health: { current: 20, max: 30 },
          mana: { current: 10, max: 10 },
          actionPoints: { current: 4, max: 4 },
          tempHealth: 0,
          tempMana: 0,
          tempActionPoints: 0
        },
        state: { conditions: [] }
      };
      map.characterTokens.pc2 = {
        id: 'pc2',
        ownerUserId: allyUid,
        character: {
          id: 'elara',
          name: 'Elara',
          class: 'Martyr',
          health: { current: 20, max: 30 },
          tempHealth: 3,
          mana: { current: 10, max: 10 },
          actionPoints: { current: 4, max: 4 }
        },
        state: { conditions: [] }
      };

      pcRef = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'sera' },
        snapshotHash: actors.hash(map.characterTokens.pc)
      })).ref;
      pc2Ref = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc2', ownerUid: allyUid, characterId: 'elara' },
        snapshotHash: actors.hash(map.characterTokens.pc2)
      })).ref;

      const synced = await ack(owner, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(room),
        baseCommitSequence: actors.ledger(room).commitSequence,
        actors: [{
          ref: pcRef,
          expectedRevision: actors.locate(room, pcRef).token.state.actorContract.revision,
          classPayment: { mode: 'sync', before: null, after: { domain: 'devotionGauge', value: beforeLedger } }
        }]
      });
      assert.equal(synced.success, true, JSON.stringify(synced));

      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(room),
        baseCommitSequence: actors.ledger(room).commitSequence,
        pairs: [{ a: pcRef, b: pc2Ref }],
        value: 'ally',
        expectedRelationshipRevision: relationships.revision(room)
      });

      const prepared = catalogue.catalogueDraft(MARTYR_RECORD, 'martyr', {
        authoredDefinitionId: uuid(),
        id: 'catalogue-martyr-proj'
      });
      assert.equal(prepared.ok, true, prepared.reason);
      const admitted = await ack(gm, 'actor_authored_admit', {
        roomId: room.id,
        requestId: uuid(),
        expectedRegistryRevision: installed.registry(room).revision,
        record: prepared.draft,
        definitionVersion: 1,
        classId: 'martyr'
      });
      assert.equal(admitted.success, true, JSON.stringify(admitted));
      entry = installed.list(room).entries.find(e => e.canonicalDefinition.catalogueSource?.spellId === MARTYR_RECORD.id);
      assert.ok(entry);
    });

    afterEach(async () => {
      for (const client of clients) { client.disconnect(); }
      await server.stop();
    });

    const token = ref => actors.locate(room, ref).token;
    const projected = ref => roomAccess.projectTokenForClient(token(ref));
    const snap = client => ack(client, 'actor_snapshot', { roomId: room.id });

    function makeApproval(overrides = {}) {
      const source = token(pcRef);
      const reading = pure.readScaledFormula(entry.canonicalDefinition.effect.formula, { spirit: 18 });
      const before = source.state.classPayment.value;
      const after = { type: 'devotionGauge', current: 1, max: 6, damage: 0, earnedLevels: 0, spentLevels: 0, bonusLevels: 1 };
      return {
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: actors.epoch(room),
        baseCommitSequence: actors.ledger(room).commitSequence,
        source: pcRef,
        target: pc2Ref,
        spell: {
          definitionId: pure.actionId(entry.definitionRef),
          definitionHash: `${pure.FORMULA_CAPABILITY}/${entry.definitionRef.definitionHash}`,
          name: entry.canonicalDefinition.name,
          kind: 'healing',
          damageTypes: []
        },
        roll: {
          mode: 'physical',
          dice: [{ sides: 4, faces: [4] }],
          constant: reading.constant,
          reading: reading.reading,
          total: 4 + reading.constant
        },
        rollAttributes: { spirit: 18 },
        formulaSourceRevision: source.state.actorContract.revision,
        formulaSourceHash: actors.hash({ character: projected(pcRef).character, conditions: projected(pcRef).state?.conditions || [] }),
        price: entry.descriptor.price,
        classPayment: {
          domain: 'devotionGauge',
          before,
          after,
          price: entry.descriptor.classPayment.price
        },
        ...overrides
      };
    }

    it('keeps authoritative 1/6 devotionGauge across Restorative Prayer, exact retry, stale character_token_updated, observer sync, owner rejoin & checkpoint', async () => {
      // 1. Insufficient mana & forged gain refuse atomically with zero mutation
      token(pcRef).character.mana.current = 4;
      const beforePoor = actors.clone(room.gameState);
      const poorApproval = makeApproval();
      const poorRes = await ack(owner, 'actor_spell_approve', poorApproval);
      assert.equal(poorRes.success, false);
      assert.equal(poorRes.code, 'insufficient_resources');
      assert.deepEqual(room.gameState, beforePoor);
      token(pcRef).character.mana.current = 10;

      const forgedApproval = makeApproval();
      forgedApproval.classPayment.price = { cost: 0, gain: 2, required: 0 };
      const forgedRes = await ack(owner, 'actor_spell_approve', forgedApproval);
      assert.equal(forgedRes.success, false);
      assert.equal(forgedRes.code, 'class_payment_mismatch');

      // 2. Real earn via Restorative Prayer (1 AP, 5 Mana, +1 Devotion, 1d4=[4]+18=22)
      const approval = makeApproval();
      const approveRes = await ack(owner, 'actor_spell_approve', approval);
      assert.equal(approveRes.code, 'awaiting_gm', JSON.stringify(approveRes));
      const pending = payments.get(room, approval.approvalId);
      const proposal = payments.targetProposal(pending);
      assert.ok(proposal?.healing);

      const allyAccept = await ack(ally, 'actor_spell_target_respond', {
        roomId: room.id,
        approvalId: proposal.approvalId,
        proposalId: proposal.proposalId,
        termsHash: proposal.termsHash,
        target: pc2Ref,
        accept: true
      });
      assert.equal(allyAccept.success, true, JSON.stringify(allyAccept));

      const sourcePools = actors.resources(token(pcRef), 'character');
      const targetPools = actors.resources(token(pc2Ref), 'character');
      const finalHp = {
        current: Math.min(targetPools.hp.max, targetPools.hp.current + approval.roll.total),
        temp: targetPools.hp.temp
      };
      const commandOnce = {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(room),
        baseCommitSequence: actors.ledger(room).commitSequence,
        source: pcRef,
        target: pc2Ref,
        approval: { approvalId: approval.approvalId, contentHash: approveRes.contentHash },
        actors: [
          {
            ref: pcRef,
            expectedRevision: token(pcRef).state.actorContract.revision,
            finalResources: {
              ap: payments.tempFirst(sourcePools.ap.current, sourcePools.ap.temp, 1),
              mana: payments.tempFirst(sourcePools.mana.current, sourcePools.mana.temp, 5)
            },
            classPayment: { mode: 'spell', domain: 'devotionGauge', approvalHash: approveRes.contentHash }
          },
          {
            ref: pc2Ref,
            expectedRevision: token(pc2Ref).state.actorContract.revision,
            finalResources: { hp: finalHp }
          }
        ],
        adjudication: {
          definitionId: approval.spell.definitionId,
          definitionVersionOrHash: approval.spell.definitionHash,
          chosenResult: JSON.stringify({
            capability: pure.FORMULA_CAPABILITY,
            approvalId: approval.approvalId,
            roll: approval.roll,
            kind: 'healing',
            damageTypes: [],
            spellName: approval.spell.name,
            sourceName: 'Seraphine',
            targetName: 'Elara',
            gmConfirmed: true,
            actualHealing: finalHp.current - targetPools.hp.current
          }),
          finalAmount: approval.roll.total,
          adjustmentReason: ''
        }
      };

      const accepted = await ack(gm, 'actor_consequence', commandOnce);
      assert.equal(accepted.success, true, JSON.stringify(accepted));
      assert.equal(token(pcRef).character.actionPoints.current, 3);
      assert.equal(token(pcRef).character.mana.current, 5);
      assert.equal(token(pc2Ref).character.health.current, 30);
      assert.equal(token(pc2Ref).character.tempHealth, 3);
      assert.deepEqual(token(pcRef).state.classPayment.value, {
        type: 'devotionGauge',
        current: 1,
        max: 6,
        damage: 0,
        earnedLevels: 0,
        spentLevels: 0,
        bonusLevels: 1
      });
      assert.deepEqual(accepted.receipt.actors[0].classPayment.public, {
        type: 'devotionGauge',
        current: 1,
        max: 6
      });
      assertNoPrivateLedgerFields(accepted.receipt.actors[0].classPayment.public, 'receipt.classPayment.public');

      // 3. Exact retry idempotency returns original receipt without double-spending/gaining
      const retry = await ack(gm, 'actor_consequence', commandOnce);
      assert.equal(retry.success, true);
      assert.deepEqual(retry.receipt, accepted.receipt);
      assert.equal(token(pcRef).character.actionPoints.current, 3);
      assert.equal(token(pcRef).character.mana.current, 5);
      assert.equal(token(pcRef).state.classPayment.value.current, 1);

      // 4. Stale client character_token_updated must NEVER regress public devotionGauge to 0/6
      const relayEvent = once(ally, 'character_token_updated');
      const tokenUpdateAck = await ack(owner, 'character_token_updated', {
        roomId: room.id,
        mapId: 'default',
        tokenId: 'pc',
        character: {
          classResource: { type: 'devotion', current: 0, max: 6 }
        }
      });
      assert.equal(tokenUpdateAck.success, true, JSON.stringify(tokenUpdateAck));

      const relayed = await relayEvent;
      const relayedResource = relayed.actorSnapshot?.maps?.default?.characterTokens?.pc?.character?.classResource;
      assert.deepEqual(relayedResource, { type: 'devotionGauge', current: 1, max: 6 });
      assertNoPrivateLedgerFields(relayedResource, 'character_token_updated.actorSnapshot');

      // 5. Observer actor_snapshot, full_game_state_sync, and GM request_room_checkpoint all stay 1/6 with private fields stripped
      const obsSnap = await snap(ally);
      const obsSnapRes = obsSnap.maps.default.characterTokens.pc.character.classResource;
      assert.deepEqual(obsSnapRes, { type: 'devotionGauge', current: 1, max: 6 });
      assertNoPrivateLedgerFields(obsSnapRes, 'observer actor_snapshot');
      assert.equal(obsSnap.maps.default.characterTokens.pc.state?.classPayment, undefined);

      const fullSyncPromise = once(ally, 'full_game_state_sync');
      ally.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
      const fullSync = await fullSyncPromise;
      const fullSyncRes = fullSync.characterTokens.pc.character.classResource;
      assert.deepEqual(fullSyncRes, { type: 'devotionGauge', current: 1, max: 6 });
      assertNoPrivateLedgerFields(fullSyncRes, 'full_game_state_sync');

      const checkpointRes = await ack(gm, 'request_room_checkpoint', { roomId: room.id });
      assert.equal(checkpointRes.success, true);
      const checkpointCharRes = checkpointRes.projection.gameState.maps.default.characterTokens.pc.character.classResource;
      assert.deepEqual(checkpointCharRes, { type: 'devotionGauge', current: 1, max: 6 });
      assertNoPrivateLedgerFields(checkpointCharRes, 'request_room_checkpoint');

      // 6. Owner rejoin + actor_recovery returns full private ledger; observer recovery stays forbidden; durable codec preserves classPayment
      owner.disconnect();
      const ownerRejoined = server.connect({ token: 'owner' });
      clients.push(ownerRejoined);
      await once(ownerRejoined, 'connect');
      const joinedPromise = once(ownerRejoined, 'room_joined');
      ownerRejoined.emit('join_room', { roomId: room.id, playerName: 'Seraphine', password: '' });
      const joinedPayload = await joinedPromise;
      const joinedRes = joinedPayload.room.gameState.maps.default.characterTokens.pc.character.classResource;
      assert.deepEqual(joinedRes, { type: 'devotionGauge', current: 1, max: 6 });
      assertNoPrivateLedgerFields(joinedRes, 'room_joined');

      const rec = await ack(ownerRejoined, 'actor_recovery', { roomId: room.id, ref: pcRef });
      assert.equal(rec.success, true, JSON.stringify(rec));
      assert.deepEqual(rec.recovery.rawToken.state.classPayment.value, {
        type: 'devotionGauge',
        current: 1,
        max: 6,
        damage: 0,
        earnedLevels: 0,
        spentLevels: 0,
        bonusLevels: 1
      });

      const forbiddenRec = await ack(ally, 'actor_recovery', { roomId: room.id, ref: pcRef });
      assert.equal(forbiddenRec.success, false);
      assert.equal(forbiddenRec.code, 'forbidden');

      const retained = writer.getRetainedSnapshot(room.id);
      const preparedCheckpoint = codec.buildCheckpointDocuments({
        roomId: room.id,
        gameState: retained,
        revision: accepted.receipt.checkpointRevision
      });
      assert.equal(preparedCheckpoint.ok, true);
      const decoded = codec.decodeCanonicalCheckpoint({
        checkpoint: preparedCheckpoint.manifest,
        globalDoc: preparedCheckpoint.global.data,
        mapDocsById: Object.fromEntries(preparedCheckpoint.maps.map(doc => [doc.mapId, doc.data]))
      });
      assert.equal(decoded.ok, true);
      assert.deepEqual(decoded.maps.default.characterTokens.pc.state.classPayment, token(pcRef).state.classPayment);

      // Concise telemetry line for handoff verification evidence
      console.log('[MARTYR-PROJECTION-EVIDENCE]', JSON.stringify({
        roomId: room.id,
        actor: pcRef,
        target: pc2Ref,
        roll: approval.roll,
        ap: { before: 4, after: token(pcRef).character.actionPoints.current },
        mana: { before: 10, after: token(pcRef).character.mana.current },
        targetHp: { before: 20, after: token(pc2Ref).character.health.current, tempHealth: token(pc2Ref).character.tempHealth },
        receipt: {
          commandId: accepted.receipt.commandId,
          commitSequence: accepted.receipt.commitSequence,
          checkpointRevision: accepted.receipt.checkpointRevision,
          publicClassPayment: accepted.receipt.actors[0].classPayment.public
        },
        projectedAfterStaleTokenUpdate: {
          relayedResource,
          obsSnapRes,
          fullSyncRes,
          checkpointCharRes,
          joinedRes
        },
        ownerRecoveryLedger: rec.recovery.rawToken.state.classPayment.value
      }));
    });
  });
});
