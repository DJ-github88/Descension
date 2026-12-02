/**
 * MYTHRILL A38 | Use an Item's Ability in Combat — Production Socket Verification
 *
 * Verifies the full item-granted ability lifecycle over real registered production handlers:
 *  - projectEquipmentForClient safe authoredAbility projection
 *  - GM item-granted admission (itemGranted: true)
 *  - Bypass refusal without itemGrant (item_grant_required) & unequipped refusal (item_not_equipped)
 *  - Equipping Emberbrand Signet copy A -> owner approve -> GM confirm -> 1 atomic receipt (AP/Mana temp-first + HP)
 *  - Reconnect & checkpoint round-trip preserving equipped item ability and authoredItemAdmissions
 *  - Copy-binding refusal when equipping copy B with a different UUID (item_copy_mismatch)
 *  - Confirmation-time recheck closing stale approval on unequip, item breakage, and disabled offHand
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const blocks = require('../services/blockApprovals');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const roomAccess = require('../services/roomAccessService');
const roomCheckpoint = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');
const itemEligibility = require('../shared/services/itemAbilityEligibility');

const once = (socket, event) => new Promise(resolve => socket.once(event, resolve));
const ack = (socket, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  socket.emit(event, payload, result => {
    clearTimeout(timer);
    resolve(result);
  });
});

function buildEmberPulseRecord(definitionId = uuid()) {
  const draft = {
    name: 'Ember Pulse',
    description: 'Released ember burst from Emberbrand Signet',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'ember' },
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d6+2', resolution: 'DICE' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['enemy'] },
    resourceCost: { actionPoints: 1, mana: 2 }
  };
  return { ...actors.clone(draft), authoredDraft: draft, authoredDefinitionId: definitionId };
}

function buildSignetItem({ itemId, record, durability = 'd8', slot = 'ring1' }) {
  return {
    id: itemId,
    name: 'Emberbrand Signet',
    type: 'accessory',
    subtype: 'RING',
    slots: [slot === 'offHand' ? 'offHand' : 'ring'],
    durability,
    maxDurability: 'd8',
    isEquipped: true,
    authoredAbility: { schemaVersion: 1, record, librarySpellId: 'spell-ember-pulse' }
  };
}

describe('MYTHRILL A38 | Item-granted ability in combat — production handlers', function () {
  this.timeout(15000);

  let server, writer, room, gm, owner, gmUid, ownerUid, pcRef, enemyRef, record, definitionId;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const ev of [
      'actor_bind', 'actor_snapshot', 'actor_consequence',
      'actor_authored_admit', 'actor_authored_revoke', 'actor_authored_list',
      'actor_spell_approve', 'actor_spell_list', 'actor_spell_decline', 'actor_relationship_set',
      'actor_block_offer', 'actor_block_approve', 'actor_blocking_view',
      'character_updated'
    ]) {
      server.setEventLimits(ev, { maxPerMinute: 2000, maxPerSecond: 2000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    owner = server.connect({ token: 'owner' });
    await once(owner, 'connect');
    const joined = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'Kaelen', password: '' });
    await joined;

    const charId = 'char-kaelen-a38';
    server.setCharacterOwner(charId, ownerUid);

    const pcToken = {
      id: 'pc-token-a38',
      ownerUserId: ownerUid,
      character: {
        id: charId,
        name: 'Kaelen',
        class: 'Arcanoneer',
        health: { current: 40, max: 40 },
        mana: { current: 10, max: 20 },
        actionPoints: { current: 3, max: 5 },
        tempHealth: 0,
        tempMana: 1,
        tempActionPoints: 1,
        equipment: {}
      },
      state: { conditions: [] }
    };
    const enemyToken = {
      id: 'enemy-token-a38',
      name: 'Ashclaw',
      stats: { maxHp: 30, maxMana: 10, maxAP: 4 },
      state: { currentHp: 30, currentMana: 10, currentActionPoints: 4, tempHealth: 2, conditions: [] }
    };

    room.gameState.maps.default.characterTokens[pcToken.id] = pcToken;
    room.gameState.maps.default.tokens[enemyToken.id] = enemyToken;

    const bindPc = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: pcToken.id, ownerUid, characterId: charId },
      snapshotHash: actors.hash(pcToken)
    });
    assert.equal(bindPc.success, true, JSON.stringify(bindPc));
    pcRef = bindPc.ref;

    const bindEnemy = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: enemyToken.id },
      snapshotHash: actors.hash(enemyToken)
    });
    assert.equal(bindEnemy.success, true, JSON.stringify(bindEnemy));
    enemyRef = bindEnemy.ref;

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      pairs: [{ a: pcRef, b: enemyRef }],
      value: 'enemy',
      expectedRelationshipRevision: 0
    });
    assert.equal(rel.success, true, JSON.stringify(rel));

    definitionId = uuid();
    record = buildEmberPulseRecord(definitionId);
  });

  afterEach(async () => {
    gm.disconnect();
    owner.disconnect();
    await server.stop();
  });

  const token = ref => actors.locate(room, ref).token;

  async function admitItemGranted() {
    const res = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      record,
      definitionVersion: 1,
      classId: 'arcanoneer',
      itemGranted: true
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return res;
  }

  function buildPcApproval({ itemGrant, face = 4 } = {}) {
    const entry = installed.list(room).entries[0];
    const reading = pure.readFormula(entry.canonicalDefinition.effect.formula);
    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: entry.descriptor.effect.kind,
        damageTypes: entry.descriptor.effect.damageTypes
      },
      price: entry.descriptor.price,
      classPayment: null,
      roll: {
        mode: 'physical',
        dice: [{ sides: reading.dice[0].sides, faces: [face] }],
        constant: reading.constant,
        total: face + reading.constant,
        reading: reading.reading
      }
    };
    if (itemGrant !== undefined) approval.itemGrant = itemGrant;
    return approval;
  }

  function buildGmCommand(approval, contentHash = actors.hash(approval)) {
    const pools = actors.resources(token(pcRef), 'character');
    const hp = actors.resources(token(enemyRef), 'creature').hp;
    const payment = {
      ap: payments.tempFirst(pools.ap.current, pools.ap.temp, approval.price.ap),
      mana: payments.tempFirst(pools.mana.current, pools.mana.temp, approval.price.mana)
    };
    const amount = approval.roll.total;
    const fromTemp = Math.min(hp.temp, amount);
    const finalHp = { current: Math.max(0, hp.current - (amount - fromTemp)), temp: hp.temp - fromTemp };
    return {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcRef,
      target: enemyRef,
      approval: { approvalId: approval.approvalId, contentHash },
      actors: [
        { ref: pcRef, expectedRevision: token(pcRef).state.actorContract.revision, finalResources: payment },
        { ref: enemyRef, expectedRevision: token(enemyRef).state.actorContract.revision, finalResources: { hp: finalHp } }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        finalAmount: amount,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: pure.CAPABILITY,
          approvalId: approval.approvalId,
          kind: approval.spell.kind,
          roll: approval.roll,
          gmConfirmed: true
        })
      }
    };
  }

  async function syncEquipment(equipment) {
    const res = await ack(owner, 'character_updated', {
      roomId: room.id,
      characterId: pcRef.characterId,
      character: {
        id: pcRef.characterId,
        equipment: itemEligibility.projectEquipmentForSync(equipment)
      }
    });
    assert.equal(res.success, true, JSON.stringify(res));
  }

  it('projects equipment authoredAbility safely and strips secrets', async () => {
    const copyA = buildSignetItem({ itemId: 'copy-a', record });
    copyA.secretBlob = 'SECRET_TEST';
    copyA.authoredAbility.secret = 'SECRET_ABILITY';
    const projected = roomAccess.projectEquipmentForClient({ ring1: copyA });
    assert.equal(projected.ring1.id, 'copy-a');
    assert.equal(projected.ring1.secretBlob, undefined);
    assert.deepEqual(Object.keys(projected.ring1.authoredAbility).sort(), [
      'abilityName', 'capability', 'contentHash', 'definitionId', 'schemaVersion'
    ]);
    assert.equal(projected.ring1.authoredAbility.definitionId, definitionId);

    const blocked = await ack(owner, 'character_updated', {
      roomId: room.id,
      characterId: pcRef.characterId,
      character: {
        id: pcRef.characterId,
        equipment: { ring1: { id: 'bad', name: 'Bad', actionPoints: 99 } }
      }
    });
    assert.equal(blocked.success, false);
    assert.equal(blocked.code, 'actor_consequence_required');
  });

  it('refuses item-granted approval without itemGrant or while unequipped, then resolves once when equipped', async () => {
    const admitted = await admitItemGranted();
    assert.equal(admitted.entries[0].itemGranted, true);

    const listed = await ack(owner, 'actor_authored_list', { roomId: room.id });
    assert.equal(listed.entries[0].itemGranted, true);

    // Bypass attempt without itemGrant refused
    const beforeReceipts = actors.ledger(room).receipts.length;
    const noGrant = await ack(owner, 'actor_spell_approve', buildPcApproval());
    assert.equal(noGrant.success, false);
    assert.equal(noGrant.code, 'item_grant_required');

    // Attempt while item is unequipped refused
    const copyA = buildSignetItem({ itemId: 'copy-a', record });
    const grantA = itemEligibility.buildItemGrantForEquipped(copyA, 'ring1');
    const unequipped = await ack(owner, 'actor_spell_approve', buildPcApproval({ itemGrant: grantA }));
    assert.equal(unequipped.success, false);
    assert.equal(unequipped.code, 'item_not_equipped');
    assert.equal(actors.ledger(room).receipts.length, beforeReceipts);

    // Equip copy A in ring1, approve, and GM confirm
    await syncEquipment({ ring1: copyA });
    const approval = buildPcApproval({ itemGrant: grantA, face: 4 });
    const approved = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));

    const cmd = buildGmCommand(approval, approved.contentHash);
    const confirmed = await ack(gm, 'actor_consequence', cmd);
    assert.equal(confirmed.success, true, JSON.stringify(confirmed));

    // Temp-first payment: 1 AP (1 temp -> 0 temp, 3 current unchanged), 2 mana (1 temp + 1 current -> 0 temp, 9 current)
    assert.equal(token(pcRef).character.actionPoints.current, 3);
    assert.equal(token(pcRef).character.tempActionPoints, 0);
    assert.equal(token(pcRef).character.mana.current, 9);
    assert.equal(token(pcRef).character.tempMana, 0);
    // Damage 1d6+2 with face 4 = 6; target 30 HP + 2 temp -> 26 HP, 0 temp
    assert.equal(token(enemyRef).state.currentHp, 26);
    assert.equal(token(enemyRef).state.tempHealth, 0);
    assert.equal(actors.ledger(room).receipts.length, beforeReceipts + 1);
  });

  it('preserves equipped item ability and itemGranted admission across reconnect / checkpoint round-trip', async () => {
    await admitItemGranted();
    const copyA = buildSignetItem({ itemId: 'copy-a', record });
    await syncEquipment({ ring1: copyA });

    // Simulate reconnect + checkpoint hydration
    owner.disconnect();
    const built = roomCheckpoint.buildCheckpointDocuments({ roomId: room.id, gameState: room.gameState, revision: 1 });
    assert.equal(built.ok, true, JSON.stringify(built));
    const mapDocsById = {};
    for (const entry of built.maps) { mapDocsById[entry.mapId] = entry.data; }
    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
      checkpoint: { ...built.manifest, committedAt: Date.now() },
      globalDoc: built.global.data,
      mapDocsById
    });
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    room.gameState = roomCheckpoint.hydrateSnapshotToGameState(decoded);

    const owner2 = server.connect({ token: 'owner' });
    await once(owner2, 'connect');
    const rejoined = once(owner2, 'room_joined');
    owner2.emit('join_room', { roomId: room.id, playerName: 'Kaelen', password: '' });
    const joinPayload = await rejoined;

    assert.equal(joinPayload.room.gameState.maps.default.characterTokens[pcRef.tokenId].character.equipment.ring1.id, 'copy-a');
    assert.ok(joinPayload.room.gameState.maps.default.characterTokens[pcRef.tokenId].character.equipment.ring1.authoredAbility);

    const listedAfter = await ack(owner2, 'actor_authored_list', { roomId: room.id });
    assert.equal(listedAfter.entries[0].itemGranted, true);

    const grantA = itemEligibility.buildItemGrantForEquipped(copyA, 'ring1');
    const approval = buildPcApproval({ itemGrant: grantA, face: 3 });
    const approved = await ack(owner2, 'actor_spell_approve', approval);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));

    const confirmed = await ack(gm, 'actor_consequence', buildGmCommand(approval, approved.contentHash));
    assert.equal(confirmed.success, true, JSON.stringify(confirmed));
    assert.equal(token(enemyRef).state.currentHp, 27);
    owner2.disconnect();
  });

  it('ties access to the specific copy and blocks stale approvals when unequipped, swapped, broken, or offHand-disabled', async () => {
    await admitItemGranted();
    const copyA = buildSignetItem({ itemId: 'copy-a', record });
    const copyB = buildSignetItem({ itemId: 'copy-b', record });
    const grantA = itemEligibility.buildItemGrantForEquipped(copyA, 'ring1');

    // 1. Copy B in ring1 cannot satisfy approval bound to copy A
    await syncEquipment({ ring1: copyB });
    const wrongCopy = await ack(owner, 'actor_spell_approve', buildPcApproval({ itemGrant: grantA }));
    assert.equal(wrongCopy.success, false);
    assert.equal(wrongCopy.code, 'item_copy_mismatch');

    // 2. Approve with copy A equipped, then unequip copy A -> pending approval closed & GM confirm refused
    await syncEquipment({ ring1: copyA });
    const approval1 = buildPcApproval({ itemGrant: grantA, face: 5 });
    const appRes1 = await ack(owner, 'actor_spell_approve', approval1);
    assert.equal(appRes1.code, 'awaiting_gm');
    const closedPromise = once(owner, 'actor_spell_closed');
    await syncEquipment({ ring1: null });
    const closedEv = await closedPromise;
    assert.equal(closedEv.approvalId, approval1.approvalId);
    assert.equal(closedEv.code, 'item_not_equipped');

    const cmd1 = buildGmCommand(approval1, appRes1.contentHash);
    const confirmAfterUnequip = await ack(gm, 'actor_consequence', cmd1);
    assert.equal(confirmAfterUnequip.success, false);
    assert.equal(confirmAfterUnequip.code, 'approval_item_not_equipped');
    assert.equal(token(enemyRef).state.currentHp, 30);

    // Even re-equipping copy A cannot revive the closed approval
    await syncEquipment({ ring1: copyA });
    const confirmAfterReequip = await ack(gm, 'actor_consequence', cmd1);
    assert.equal(confirmAfterReequip.success, false);
    assert.equal(confirmAfterReequip.code, 'approval_item_not_equipped');

    // 3. Confirmation recheck if equipped item breaks directly on room actor without character_updated
    const approval2 = buildPcApproval({ itemGrant: grantA, face: 5 });
    const appRes2 = await ack(owner, 'actor_spell_approve', approval2);
    assert.equal(appRes2.code, 'awaiting_gm');
    token(pcRef).character.equipment.ring1.durability = 'broken';
    const confirmBroken = await ack(gm, 'actor_consequence', buildGmCommand(approval2, appRes2.contentHash));
    assert.equal(confirmBroken.success, false);
    assert.equal(confirmBroken.code, 'item_broken');
    assert.equal(token(enemyRef).state.currentHp, 30);
    // Closed so even repairing cannot resolve approval2
    token(pcRef).character.equipment.ring1.durability = 'd8';
    const confirmAfterRepair = await ack(gm, 'actor_consequence', buildGmCommand(approval2, appRes2.contentHash));
    assert.equal(confirmAfterRepair.success, false);
    assert.equal(confirmAfterRepair.code, 'approval_item_broken');

    // 4. Confirmation recheck when offHand granting item is disabled by a two-handed weapon in mainHand
    const offHandRelic = buildSignetItem({ itemId: 'offhand-relic', record, slot: 'offHand' });
    offHandRelic.type = 'armor';
    offHandRelic.subtype = 'SHIELD';
    offHandRelic.slots = ['offHand'];
    const offHandGrant = itemEligibility.buildItemGrantForEquipped(offHandRelic, 'offHand');
    await syncEquipment({ ring1: null, offHand: offHandRelic });

    const approval3 = buildPcApproval({ itemGrant: offHandGrant, face: 4 });
    const appRes3 = await ack(owner, 'actor_spell_approve', approval3);
    assert.equal(appRes3.code, 'awaiting_gm');

    token(pcRef).character.equipment.mainHand = {
      id: 'greatsword-1',
      name: 'Greatsword',
      type: 'weapon',
      subtype: 'GREATSWORD',
      weaponSlot: 'TWO_HANDED'
    };
    const confirmDisabledSlot = await ack(gm, 'actor_consequence', buildGmCommand(approval3, appRes3.contentHash));
    assert.equal(confirmDisabledSlot.success, false);
    assert.equal(confirmDisabledSlot.code, 'item_slot_disabled');
    assert.equal(token(enemyRef).state.currentHp, 30);
  });

  it('closes Copy A with exact reason/context on Copy B swap, exposes recentClosed to GM, and settles fresh Copy B cast atomically', async () => {
    await admitItemGranted();

    const copyA = buildSignetItem({ itemId: 'signet-copy-a', record, slot: 'ring1' });
    const copyB = buildSignetItem({ itemId: 'signet-copy-b', record, slot: 'ring1' });
    await syncEquipment({ ring1: copyA });

    const approvalA = buildPcApproval({
      itemGrant: itemEligibility.buildItemGrantForEquipped(copyA, 'ring1'),
      face: 4
    });
    const appResA = await ack(owner, 'actor_spell_approve', approvalA);
    assert.equal(appResA.code, 'awaiting_gm', JSON.stringify(appResA));

    const ownerClosedPromise = once(owner, 'actor_spell_closed');
    const gmClosedPromise = once(gm, 'actor_spell_closed');
    await syncEquipment({ ring1: copyB });

    const [ownerClosed, gmClosed] = await Promise.all([ownerClosedPromise, gmClosedPromise]);
    assert.equal(ownerClosed.approvalId, approvalA.approvalId);
    assert.equal(ownerClosed.code, 'item_copy_mismatch');
    assert.match(ownerClosed.reason, /not the exact .* copy/i);
    assert.equal(ownerClosed.spellName, 'Ember Pulse');
    assert.equal(ownerClosed.itemGrant.itemId, 'signet-copy-a');
    assert.equal(ownerClosed.itemGrant.slot, 'ring1');

    assert.equal(gmClosed.approvalId, approvalA.approvalId);
    assert.equal(gmClosed.code, 'item_copy_mismatch');
    assert.equal(gmClosed.spellName, 'Ember Pulse');
    assert.equal(gmClosed.itemGrant.itemId, 'signet-copy-a');

    const listRes = await ack(gm, 'actor_spell_list', { roomId: room.id, approvalId: approvalA.approvalId });
    assert.equal(listRes.success, true, JSON.stringify(listRes));
    assert.equal(listRes.pending.length, 0);
    assert.equal(listRes.closedApproval.code, 'item_copy_mismatch');
    assert.match(listRes.closedApproval.reason, /not the exact .* copy/i);
    assert.equal(listRes.closedApproval.spellName, 'Ember Pulse');
    assert.equal(listRes.closedApproval.itemGrant.itemId, 'signet-copy-a');
    assert.ok(Array.isArray(listRes.recentClosed));
    const closedEntry = listRes.recentClosed.find(e => e.approvalId === approvalA.approvalId);
    assert.ok(closedEntry, 'expected GM actor_spell_list recentClosed to include closed Copy A approval');
    assert.equal(closedEntry.code, 'item_copy_mismatch');
    assert.equal(closedEntry.spellName, 'Ember Pulse');
    assert.equal(closedEntry.itemGrant.itemId, 'signet-copy-a');

    // Owner immediately casts again using Copy B and GM confirms into 1 atomic receipt
    const approvalB = buildPcApproval({
      itemGrant: itemEligibility.buildItemGrantForEquipped(copyB, 'ring1'),
      face: 5
    });
    const appResB = await ack(owner, 'actor_spell_approve', approvalB);
    assert.equal(appResB.code, 'awaiting_gm', JSON.stringify(appResB));

    const receiptsBeforeConfirmB = actors.ledger(room).receipts.length;
    const confirmB = await ack(gm, 'actor_consequence', buildGmCommand(approvalB, appResB.contentHash));
    assert.equal(confirmB.success, true, JSON.stringify(confirmB));
    assert.equal(actors.ledger(room).receipts.length, receiptsBeforeConfirmB + 1);
    assert.equal(token(enemyRef).state.currentHp, 25); // 30 - (5 + 2 - 2 tempHealth)
    assert.equal(token(enemyRef).state.tempHealth, 0);
    assert.equal(token(pcRef).character.mana.current, 9);
    assert.equal(token(pcRef).character.tempMana, 0);
    assert.equal(token(pcRef).character.actionPoints.current, 3);
    assert.equal(token(pcRef).character.tempActionPoints, 0);
  });

  it('mirrors broken shield wear onto room equipment and immediately closes pending item-grant approval with item_broken', async () => {
    await admitItemGranted();

    const cinderBuckler = {
      id: 'cinder-buckler-d4',
      name: 'Cinder Buckler',
      type: 'armor',
      subtype: 'SHIELD',
      slots: ['offHand'],
      durability: 'd4',
      maxDurability: 'd4',
      isEquipped: true,
      authoredAbility: { schemaVersion: 1, record, librarySpellId: 'spell-ember-pulse' }
    };
    await syncEquipment({ offHand: cinderBuckler });

    const itemGrant = itemEligibility.buildItemGrantForEquipped(cinderBuckler, 'offHand');
    const spellApproval = buildPcApproval({ itemGrant, face: 4 });
    const appRes = await ack(owner, 'actor_spell_approve', spellApproval);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));

    // Owner declares offHand shield for blocking
    const declareRes = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      actors: [{
        ref: pcRef,
        expectedRevision: token(pcRef).state.actorContract.revision,
        blockingDeclaration: {
          beforeRevision: 0,
          mode: 'block',
          pieces: [{ slot: 'offHand', itemId: 'cinder-buckler-d4', name: 'Cinder Buckler', kind: 'shield', currentDie: 'd4' }]
        }
      }]
    });
    assert.equal(declareRes.success, true, JSON.stringify(declareRes));

    const attackCommandId = uuid();
    const attack = {
      capability: 'p12b-attack:v1',
      source: enemyRef,
      target: pcRef,
      sourceRevision: token(enemyRef).state.actorContract.revision,
      ability: { id: 'claw', name: 'Ashclaw Swipe' },
      roll: { mode: 'physical', dice: '1d10', faces: [6] },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 6,
      apCost: 2
    };
    const offerRes = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: attackCommandId, attack });
    assert.equal(offerRes.success, true, JSON.stringify(offerRes));

    const blockDecl = blocks.firstAvailable(token(pcRef));
    const blockApproval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: enemyRef,
      target: pcRef,
      attack: { commandId: attackCommandId, attackHash: offerRes.attackHash },
      blocking: {
        revision: blockDecl.declaration.revision,
        slot: 'offHand',
        itemId: 'cinder-buckler-d4',
        die: 'd4'
      },
      roll: { mode: 'physical', faces: [1] }
    };
    const blockAppRes = await ack(owner, 'actor_block_approve', blockApproval);
    assert.equal(blockAppRes.code, 'awaiting_gm', JSON.stringify(blockAppRes));

    const expectedWear = blocks.expectedWear(token(pcRef), blockApproval).entry;
    assert.equal(expectedWear.afterDie, 'broken');
    assert.equal(expectedWear.broken, true);

    const afterBlock = Math.max(0, attack.proposedDamage - 1);
    const chosen = {
      capability: 'p12b-block:v1',
      approvalId: blockApproval.approvalId,
      gmConfirmed: true,
      names: { source: 'Ashclaw', target: 'Kaelen' },
      attack,
      block: { slot: 'offHand', name: 'Cinder Buckler', kind: 'shield', die: 'd4', face: 1, defending: false, reduction: 1 },
      afterBlock,
      manual: []
    };

    const closedOwnerPromise = once(owner, 'actor_spell_closed');
    const closedGmPromise = once(gm, 'actor_spell_closed');
    const commitWearRes = await ack(gm, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: attackCommandId,
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: enemyRef,
      target: pcRef,
      approval: { approvalId: blockApproval.approvalId, contentHash: blockAppRes.contentHash },
      actors: [
        {
          ref: enemyRef,
          expectedRevision: token(enemyRef).state.actorContract.revision,
          finalResources: { ap: { current: token(enemyRef).state.currentActionPoints - attack.apCost, temp: 0 } }
        },
        {
          ref: pcRef,
          expectedRevision: token(pcRef).state.actorContract.revision,
          finalResources: { hp: { current: token(pcRef).character.health.current - afterBlock, temp: 0 } },
          equipmentWear: expectedWear
        }
      ],
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        chosenResult: JSON.stringify(chosen),
        finalAmount: afterBlock,
        adjustmentReason: ''
      }
    });
    assert.equal(commitWearRes.success, true, JSON.stringify(commitWearRes));

    const eqOffHand = token(pcRef).character.equipment.offHand;
    assert.equal(eqOffHand.durability, 'broken');
    assert.equal(eqOffHand.broken, true);

    const [closedOwner, closedGm] = await Promise.all([closedOwnerPromise, closedGmPromise]);
    assert.equal(closedOwner.approvalId, spellApproval.approvalId);
    assert.equal(closedOwner.code, 'item_broken');
    assert.match(closedOwner.reason, /broken/i);
    assert.equal(closedOwner.spellName, 'Ember Pulse');
    assert.equal(closedOwner.itemGrant.itemId, 'cinder-buckler-d4');
    assert.equal(closedGm.approvalId, spellApproval.approvalId);
    assert.equal(closedGm.code, 'item_broken');

    // Re-checking GM decline/list shows no pending approval left
    const postList = await ack(gm, 'actor_spell_list', { roomId: room.id, approvalId: spellApproval.approvalId });
    assert.equal(postList.pending.length, 0);
    assert.equal(postList.closedApproval.code, 'item_broken');
    assert.match(postList.closedApproval.reason, /broken/i);
  });
});
