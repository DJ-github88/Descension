const assert = require('assert/strict');
const crypto = require('crypto');

const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const access = require('../services/roomAccessService');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const pure = require('../../vtt-react/src/services/authoredAbility');

const uuid = () => crypto.randomUUID();
const ack = (s, event, data) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(event)), 5000);
  s.emit(event, data, (r) => { clearTimeout(t); resolve(r); });
});
const once = (s, event) => new Promise((resolve) => s.once(event, resolve));
const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));

function loadPenitentReckoningV1(definitionId) {
  const draft = {
    name: 'Penitent Reckoning',
    description: 'Martyr Missing-Base-HP strike.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'sacred' },
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: 'sacred', damageTypes: ['sacred'], formula: '1d6 + caster_missing_health/4', resolution: 'DICE' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'], selectionMethod: 'manual' },
    resourceCost: { actionPoints: 0, mana: 2, resourceValues: { actionPoints: 0, mana: 2 } },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  };
  return { ...actors.clone(draft), authoredDefinitionId: definitionId, authoredDraft: actors.clone(draft) };
}

function makePenitentV2(v1Record) {
  const v2 = actors.clone(v1Record);
  v2.description = 'Martyr Missing-Base-HP strike (v2): 0 AP, 3 mana.';
  v2.resourceCost = {
    ...v2.resourceCost,
    actionPoints: 0,
    mana: 3,
    resourceValues: { ...v2.resourceCost.resourceValues, actionPoints: 0, mana: 3 }
  };
  v2.authoredDraft = actors.clone({
    ...v1Record.authoredDraft,
    description: v2.description,
    resourceCost: v2.resourceCost
  });
  v2.serializedData = JSON.stringify(v2.authoredDraft, null, 2);
  return v2;
}

describe('B29 shared spell revision lifecycle (Creator + Second Player + GM)', function () {
  this.timeout(25000);
  let server, room, gm, creator, playerB, pcB, foe, uidCreator, uidPlayerB, writer;
  let creatorEvents, playerBEvents;

  const attachListeners = (bag, sock) => {
    for (const ev of ['authored_review_pending', 'authored_review_updated', 'actor_authored_updated']) {
      sock.on(ev, (payload) => bag.push({ event: ev, payload }));
    }
  };

  async function joinRole(role, bag) {
    const s = server.connect({ token: role });
    await once(s, 'connect');
    const joined = once(s, 'room_joined');
    s.emit('join_room', { roomId: room.id, playerName: role, password: '' });
    await joined;
    attachListeners(bag, s);
    return s;
  }

  beforeEach(async () => {
    creatorEvents = [];
    playerBEvents = [];
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence',
      'actor_spell_approve', 'actor_spell_list', 'actor_spell_withdraw',
      'actor_authored_admit', 'actor_authored_revoke', 'actor_authored_list',
      'authored_review_submit', 'authored_review_list', 'authored_review_decide',
      'actor_relationship_set'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 2000, maxPerSecond: 2000 });
    }

    const gmUid = server.nextUserId();
    uidCreator = server.nextUserId();
    uidPlayerB = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('creator', uidCreator);
    server.registerAuthToken('playerB', uidPlayerB);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });
    creator = await joinRole('creator', creatorEvents);
    playerB = await joinRole('playerB', playerBEvents);

    server.setCharacterOwner('char-b', uidPlayerB);
    const map = room.gameState.maps.default;
    map.tokens.foe = {
      id: 'foe',
      stats: { maxHp: 40, maxMana: 0, maxAP: 4 },
      state: { currentHp: 40, currentMana: 0, currentActionPoints: 4, tempHealth: 0, conditions: [] }
    };
    map.characterTokens.pcB = {
      id: 'pcB',
      ownerUserId: uidPlayerB,
      character: {
        id: 'char-b',
        name: 'Ilse',
        class: 'Martyr',
        health: { current: 24, max: 40 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 6,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    pcB = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pcB', ownerUid: uidPlayerB, characterId: 'char-b' },
      snapshotHash: actors.hash(map.characterTokens.pcB)
    })).ref;
    foe = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map.tokens.foe)
    })).ref;
    assert.ok(pcB && foe);
    const relationships = require('../services/actorRelationships');
    assert.equal((await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      pairs: [{ a: pcB, b: foe }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(room)
    })).success, true);
  });

  afterEach(async () => {
    for (const s of [gm, creator, playerB]) s?.disconnect();
    await server.stop();
  });

  const token = (ref) => actors.locate(room, ref).token;

  function buildApprovalForEntry(entry, rollFace = 3) {
    const pcTok = token(pcB);
    const projected = access.projectTokenForClient(pcTok);
    const hp = actors.resources(pcTok, 'character').hp;
    const rollHealth = { current: hp.current, max: hp.max };
    const reading = pure.readHealthFormula(entry.canonicalDefinition.effect.formula, {}, rollHealth);
    assert.equal(reading.supported, true);
    const total = rollFace + reading.constant; // 3 + floor((40 - 24)/4) = 7
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcB,
      target: foe,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${entry.descriptor.capabilityId}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: entry.descriptor.effect.kind,
        damageTypes: entry.descriptor.effect.damageTypes
      },
      rollAttributes: {},
      rollHealth,
      formulaSourceRevision: pcTok.state.actorContract.revision,
      formulaSourceHash: actors.hash({ character: projected.character, conditions: projected.state?.conditions || [] }),
      roll: {
        mode: 'physical',
        dice: [{ sides: 6, faces: [rollFace] }],
        constant: reading.constant,
        total,
        reading: reading.reading
      },
      price: actors.clone(entry.descriptor.price),
      classPayment: null
    };
  }

  function buildCommandForApproval(approval, contentHash, entry) {
    const src = actors.resources(token(pcB), 'character');
    const tgt = actors.resources(token(foe), 'creature');
    const amount = approval.roll.total;
    const finalResources = {};
    if (approval.price.ap > 0) finalResources.ap = payments.tempFirst(src.ap.current, src.ap.temp, approval.price.ap);
    if (approval.price.mana > 0) finalResources.mana = payments.tempFirst(src.mana.current, src.mana.temp, approval.price.mana);
    if (!Object.keys(finalResources).length) finalResources.ap = payments.tempFirst(src.ap.current, src.ap.temp, 0);
    return {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: pcB,
      target: foe,
      approval: { approvalId: approval.approvalId, contentHash },
      actors: [
        { ref: pcB, expectedRevision: token(pcB).state.actorContract.revision, finalResources },
        { ref: foe, expectedRevision: token(foe).state.actorContract.revision, finalResources: { hp: payments.directPartResult(tgt.hp, 'damage', amount).final } }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        finalAmount: amount,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: entry.descriptor.capabilityId,
          approvalId: approval.approvalId,
          kind: 'damage',
          roll: approval.roll,
          rollHealth: approval.rollHealth,
          gmConfirmed: true
        })
      }
    };
  }

  it('routes v1 before v2 approval, broadcasts actor_authored_updated on v2 admit and v1 revoke, and settles both revisions cleanly', async () => {
    const defId = uuid();
    const v1Record = loadPenitentReckoningV1(defId);
    const v2Record = makePenitentV2(v1Record);

    // 1. Creator submits v1 -> GM approves v1 -> room emits actor_authored_updated to Player B.
    const reqV1 = await ack(creator, 'authored_review_submit', {
      roomId: room.id,
      requestId: uuid(),
      record: v1Record,
      classId: 'martyr'
    });
    assert.equal(reqV1.success, true, JSON.stringify(reqV1));

    const approveV1 = await ack(gm, 'authored_review_decide', {
      roomId: room.id,
      requestId: reqV1.request.requestId,
      decision: 'approve',
      expectedRegistryRevision: installed.registry(room).revision
    });
    assert.equal(approveV1.success, true);
    await settle();

    assert.ok(
      playerBEvents.some((e) => e.event === 'actor_authored_updated' && e.payload.roomId === room.id),
      'Player B must receive actor_authored_updated on v1 approval'
    );
    assert.equal(
      playerBEvents.some((e) => e.event.startsWith('authored_review_')),
      false,
      'Player B must not receive private review events for Creator'
    );

    const entryV1 = installed.list(room).entries.find((e) => e.definitionRef.definitionVersion === 1);
    assert.equal(entryV1.descriptor.price.ap, 0);
    assert.equal(entryV1.descriptor.price.mana, 2);

    // 2. Creator edits cost (2 -> 3 mana) and submits v2 (NOT approved yet).
    playerBEvents.length = 0;
    const reqV2 = await ack(creator, 'authored_review_submit', {
      roomId: room.id,
      requestId: uuid(),
      record: v2Record,
      classId: 'martyr'
    });
    assert.equal(reqV2.success, true);
    await settle();
    assert.equal(playerBEvents.length, 0, 'Submitting v2 for review must not notify Player B or alter room registry');

    // Before GM approval: unapproved v2 fails closed, while Player B casts and settles v1.
    const compiledV2Preview = require('../services/authoredReviewRequests').compileRecord(room.id, v2Record, 'martyr', 2);
    const prematureV2Entry = {
      definitionRef: compiledV2Preview.descriptor.definitionRef,
      canonicalDefinition: compiledV2Preview.canonicalDefinition,
      descriptor: compiledV2Preview.descriptor
    };
    const prematureAppr = buildApprovalForEntry(prematureV2Entry);
    assert.equal((await ack(playerB, 'actor_spell_approve', prematureAppr)).code, 'definition_not_admitted');

    const apprV1 = buildApprovalForEntry(entryV1, 3);
    const pendingV1 = await ack(playerB, 'actor_spell_approve', apprV1);
    assert.equal(pendingV1.code, 'awaiting_gm');
    const resV1 = await ack(gm, 'actor_consequence', buildCommandForApproval(apprV1, pendingV1.contentHash, entryV1));
    assert.equal(resV1.success, true);
    assert.equal(token(pcB).character.actionPoints.current, 4);
    assert.equal(token(pcB).character.mana.current, 18);
    assert.equal(token(foe).state.currentHp, 33);

    // 3. GM approves v2 -> Player B receives actor_authored_updated -> Player B reconnects and settles v2.
    playerBEvents.length = 0;
    const approveV2 = await ack(gm, 'authored_review_decide', {
      roomId: room.id,
      requestId: reqV2.request.requestId,
      decision: 'approve',
      expectedRegistryRevision: installed.registry(room).revision
    });
    assert.equal(approveV2.success, true);
    await settle();
    assert.ok(
      playerBEvents.some((e) => e.event === 'actor_authored_updated' && e.payload.roomId === room.id),
      'Player B must receive actor_authored_updated on v2 approval'
    );

    // Simulate second-account reload (disconnect + rejoin) before casting approved v2.
    playerB.disconnect();
    playerB = await joinRole('playerB', playerBEvents);
    const listedAfterReload = await ack(playerB, 'actor_authored_list', { roomId: room.id });
    assert.equal(listedAfterReload.success, true);
    const entryV2 = listedAfterReload.entries.find((e) => e.definitionRef.definitionVersion === 2);
    assert.ok(entryV2 && !entryV2.revoked);
    assert.equal(entryV2.descriptor.price.ap, 0);
    assert.equal(entryV2.descriptor.price.mana, 3);

    const apprV2 = buildApprovalForEntry(entryV2, 3);
    const pendingV2 = await ack(playerB, 'actor_spell_approve', apprV2);
    assert.equal(pendingV2.code, 'awaiting_gm');
    const resV2 = await ack(gm, 'actor_consequence', buildCommandForApproval(apprV2, pendingV2.contentHash, entryV2));
    assert.equal(resV2.success, true);
    assert.equal(token(pcB).character.actionPoints.current, 4);
    assert.equal(token(pcB).character.mana.current, 15);
    assert.equal(token(foe).state.currentHp, 26);

    // 4. GM revokes retired v1 -> actor_authored_updated broadcast -> v1 refused (0 spend), v1 receipt immutable, v2 still settles.
    playerBEvents.length = 0;
    const revokeV1 = await ack(gm, 'actor_authored_revoke', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(room).revision,
      definitionRef: entryV1.definitionRef
    });
    assert.equal(revokeV1.success, true);
    await settle();
    assert.ok(
      playerBEvents.some((e) => e.event === 'actor_authored_updated' && e.payload.roomId === room.id),
      'Player B must receive actor_authored_updated on v1 revocation'
    );

    const staleV1Appr = buildApprovalForEntry(entryV1, 3);
    assert.equal((await ack(playerB, 'actor_spell_approve', staleV1Appr)).code, 'definition_revoked');
    assert.equal(token(pcB).character.mana.current, 15);
    assert.equal(token(foe).state.currentHp, 26);

    // Earlier v1 receipt replay remains intact.
    assert.deepEqual((await ack(playerB, 'actor_spell_approve', apprV1)).receipt, resV1.receipt);

    // Active v2 still casts and settles after v1 revocation.
    const apprV2AfterRevoke = buildApprovalForEntry(entryV2, 3);
    const pendingV2AfterRevoke = await ack(playerB, 'actor_spell_approve', apprV2AfterRevoke);
    assert.equal(pendingV2AfterRevoke.code, 'awaiting_gm');
    const resV2AfterRevoke = await ack(gm, 'actor_consequence', buildCommandForApproval(apprV2AfterRevoke, pendingV2AfterRevoke.contentHash, entryV2));
    assert.equal(resV2AfterRevoke.success, true);
    assert.equal(token(pcB).character.mana.current, 12);
    assert.equal(token(foe).state.currentHp, 19);
  });
});
