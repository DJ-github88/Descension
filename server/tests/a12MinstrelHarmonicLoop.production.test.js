/**
 * A12 Minstrel Harmonic Loop (production stack):
 * - Harmonic Strike earn ([0,0,0,0,0,0,0] -> [1,0,2,0,0,0,0], foe 60 -> 53, rawToken mirror current=3, max=35)
 * - Pitch-exact insufficient_class_resource, simultaneous cost+gain invalid_class_payment,
 *   and forged price p9_class_payment_mismatch / class_payment_mismatch refusals
 * - Opening Chord earn ([1,0,2,0,0,0,0] -> [3,0,2,0,1,0,0], foe 53 -> 49, current=6) + cap-5 clamp proof
 * - Resolving Strike spend ([3,0,2,0,1,0,0] -> [2,0,2,0,0,0,0], 1d8+[6]+14 SPI=20, foe 49 -> 29, current=4, max=35) + replay idempotency
 * - Turn boundary continuity (combat_started + actor_turn_boundary adopt/advance)
 * - Viewer privacy across observer actor_snapshot, full_game_state_sync, room_joined (Minstrel 7-pitch stripped + hidden Pyrofiend classResource redacted, GM sees normalized infernoVeil without processedOwnTurns, non-owner actor_recovery forbidden)
 * - Owner reconnect + actor_recovery + durable roomCheckpoint round-trip
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const roomCheckpoint = require('../services/roomCheckpoint');
const actors = require('../services/actorConsequences');
const p9Definitions = require('../services/p9AbilityDefinitions');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

const HARMONIC_SPEC = p9Definitions.specsForClass('minstrel').minstrel_harmonic_strike;
const OPENING_SPEC = p9Definitions.specsForClass('minstrel').minstrel_opening_chord;
const RESOLVING_SPEC = p9Definitions.specsForClass('minstrel').minstrel_resolving_strike;

describe('A12 Minstrel Harmonic Loop (production stack)', function() {
  this.timeout(25000);
  let server, writer, gm, owner, observer, gmUid, ownerUid, observerUid, room, pcRef, pyroRef, foeRef, clients, epoch;

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const revision = ref => actors.locate(live(), ref).contract.revision;
  const bank = notes => ({ type: 'musicalNotes', notes });

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const event of [
      'actor_bind', 'actor_consequence', 'actor_snapshot',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline',
      'actor_spell_list', 'actor_recovery', 'combat_started', 'actor_turn_boundary',
      'request_full_sync', 'request_room_checkpoint', 'character_token_updated'
    ]) {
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
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

    for (const [role, name] of [['owner', 'Wren'], ['observer', 'Observer']]) {
      const client = server.connect({ token: role });
      clients.push(client);
      await once(client, 'connect');
      const joined = once(client, 'room_joined');
      client.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await joined;
      if (role === 'owner') owner = client;
      else observer = client;
    }

    server.setCharacterOwner('wren', ownerUid);
    server.setCharacterOwner('pyro-hidden', gmUid);
    server.players.get(owner.id).character = {
      id: 'wren',
      class: 'Minstrel',
      classResource: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0], current: 0, max: 35 }
    };

    const pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'wren',
        name: 'Wren',
        class: 'Minstrel',
        stats: { spirit: 14, agility: 14 },
        health: { current: 24, max: 24 },
        mana: { current: 30, max: 30 },
        actionPoints: { current: 6, max: 6 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0], current: 0, max: 35 }
      },
      state: { conditions: [] }
    };

    const pyro = {
      id: 'pyro-hidden',
      ownerUserId: gmUid,
      hiddenFromPlayers: true,
      character: {
        id: 'pyro-hidden',
        name: 'Hidden Pyrofiend',
        class: 'Pyrofiend',
        health: { current: 30, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'infernoVeil',
          current: 5,
          max: 9,
          ring: 2,
          debtCall: {
            latched: false,
            turnsRemaining: 3,
            expired: false,
            status: 'inactive',
            processedOwnTurns: ['turn-1']
          }
        }
      },
      state: { hiddenFromPlayers: true, conditions: [] }
    };

    const foe = {
      id: 'foe',
      creatureId: 'grimmstalk',
      stats: { maxHp: 60, maxMana: 10, maxAP: 4, agility: 10 },
      state: { currentHp: 60, tempHealth: 0, currentMana: 0, tempMana: 0, currentActionPoints: 4, tempActionPoints: 0, conditions: [] }
    };

    const map = room.gameState.maps.default;
    map.characterTokens.pc = pc;
    map.characterTokens['pyro-hidden'] = pyro;
    map.tokens.foe = foe;

    pcRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'wren' },
      snapshotHash: actors.hash(pc)
    })).ref;
    pyroRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pyro-hidden', ownerUid: gmUid, characterId: 'pyro-hidden' },
      snapshotHash: actors.hash(pyro)
    })).ref;
    foeRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(foe)
    })).ref;

    assert.ok(pcRef && pyroRef && foeRef);
    epoch = (await ack(owner, 'actor_snapshot', { roomId: room.id })).actionEpoch;
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    if (typeof writer?.stop === 'function') writer.stop();
    await server.stop();
  });

  const makeCommand = async (client, entries, extra = {}) => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: epoch,
    baseCommitSequence: (await ack(client, 'actor_snapshot', { roomId: room.id })).commitSequence,
    actors: entries,
    ...extra
  });

  const syncBank = async (before, after) => ack(owner, 'actor_consequence', await makeCommand(owner, [{
    ref: pcRef,
    expectedRevision: revision(pcRef),
    classPayment: { mode: 'sync', before, after }
  }]));

  const makeApproval = (spec, beforeNotes, afterNotes, roll, classPriceOverride = null) => ({
    version: 1,
    roomId: room.id,
    approvalId: uuid(),
    actionEpoch: epoch,
    baseCommitSequence: actors.ledger(live()).commitSequence,
    source: pcRef,
    target: foeRef,
    spell: {
      definitionId: spec.definitionId,
      definitionHash: spec.definitionHash,
      name: spec.name,
      kind: spec.kind,
      damageTypes: spec.damageTypes
    },
    roll,
    price: { ap: spec.price.ap, mana: spec.price.mana },
    classPayment: {
      domain: 'musicalNotes',
      before: bank(beforeNotes),
      after: bank(afterNotes),
      price: classPriceOverride || spec.classPrice
    }
  });

  const commitSpell = async (approval, contentHash, finalAmount, apAfter, manaAfter) => {
    const chosenResult = JSON.stringify({
      capability: 'p9-spell:v1',
      approvalId: approval.approvalId,
      roll: approval.roll,
      kind: approval.spell.kind,
      damageTypes: approval.spell.damageTypes,
      gmConfirmed: true
    });
    const cmd = await makeCommand(gm, [
      {
        ref: pcRef,
        expectedRevision: revision(pcRef),
        finalResources: { ap: { current: apAfter, temp: 0 }, mana: { current: manaAfter, temp: 0 } },
        classPayment: { mode: 'spell', domain: 'musicalNotes', approvalHash: contentHash }
      },
      {
        ref: foeRef,
        expectedRevision: revision(foeRef),
        finalResources: { hp: { current: token(foeRef).state.currentHp - finalAmount, temp: 0 } }
      }
    ], {
      source: pcRef,
      target: foeRef,
      approval: { approvalId: approval.approvalId, contentHash },
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult,
        finalAmount,
        adjustmentReason: ''
      }
    });
    return { cmd, result: await ack(gm, 'actor_consequence', cmd) };
  };

  it('proves full Minstrel harmonic loop, refusals, turn continuity, viewer privacy, reconnect, and checkpoint', async () => {
    assert.equal((await syncBank(null, { domain: 'musicalNotes', value: bank([0, 0, 0, 0, 0, 0, 0]) })).success, true);

    // 1. Earn via minstrel_harmonic_strike (1 AP, 4 Mana, 1d8=[7], gains ['III','III','I'])
    const harmonicApproval = makeApproval(
      HARMONIC_SPEC,
      [0, 0, 0, 0, 0, 0, 0],
      [1, 0, 2, 0, 0, 0, 0],
      { mode: 'physical', dice: [{ sides: 8, faces: [7] }], constant: 0, total: 7, reading: '1d8 → 7' }
    );
    const harmonicReg = await ack(owner, 'actor_spell_approve', harmonicApproval);
    assert.equal(harmonicReg.code, 'awaiting_gm', JSON.stringify(harmonicReg));
    const harmonicCommit = await commitSpell(harmonicApproval, harmonicReg.contentHash, 7, 5, 26);
    assert.equal(harmonicCommit.result.success, true, JSON.stringify(harmonicCommit.result));
    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [1, 0, 2, 0, 0, 0, 0]);
    assert.equal(token(foeRef).state.currentHp, 53);
    assert.deepEqual(token(pcRef).character.classResource, {
      type: 'musicalNotes',
      notes: [1, 0, 2, 0, 0, 0, 0],
      current: 3,
      max: 35
    });

    // 2. Pitch-exact insufficient-resource refusal, simultaneous cost+gain refusal, and forged price refusal
    const seqBeforeRefusals = actors.ledger(live()).commitSequence;
    const insufficientResolving = makeApproval(
      RESOLVING_SPEC,
      [1, 0, 2, 0, 0, 0, 0],
      [0, 0, 2, 0, 0, 0, 0],
      { mode: 'physical', dice: [{ sides: 8, faces: [6] }], constant: 14, total: 20, reading: '1d8 + spirit → 1d8 + 14 (SPI score)' }
    );
    const refusedInsufficient = await ack(owner, 'actor_spell_approve', insufficientResolving);
    assert.equal(refusedInsufficient.success, false);
    assert.equal(refusedInsufficient.code, 'insufficient_class_resource');

    const simultaneousCostGain = makeApproval(
      HARMONIC_SPEC,
      [1, 0, 2, 0, 0, 0, 0],
      [0, 0, 3, 0, 0, 0, 0],
      { mode: 'physical', dice: [{ sides: 8, faces: [5] }], constant: 0, total: 5, reading: '1d8 → 5' },
      { costs: ['I'], gains: ['III'] }
    );
    const refusedSimultaneous = await ack(owner, 'actor_spell_approve', simultaneousCostGain);
    assert.equal(refusedSimultaneous.success, false);
    assert.equal(refusedSimultaneous.code, 'invalid_class_payment');

    const forgedPrice = makeApproval(
      HARMONIC_SPEC,
      [1, 0, 2, 0, 0, 0, 0],
      [4, 0, 2, 0, 0, 0, 0],
      { mode: 'physical', dice: [{ sides: 8, faces: [5] }], constant: 0, total: 5, reading: '1d8 → 5' },
      { costs: [], gains: ['I', 'I', 'I'] }
    );
    const refusedForged = await ack(owner, 'actor_spell_approve', forgedPrice);
    assert.equal(refusedForged.success, false);
    assert.ok(['p9_class_payment_mismatch', 'class_payment_mismatch'].includes(refusedForged.code), refusedForged.code);

    assert.equal(actors.ledger(live()).commitSequence, seqBeforeRefusals);
    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [1, 0, 2, 0, 0, 0, 0]);
    assert.equal(token(foeRef).state.currentHp, 53);
    assert.equal(token(pcRef).character.actionPoints.current, 5);
    assert.equal(token(pcRef).character.mana.current, 26);

    // 3. Second earn via minstrel_opening_chord (1 AP, 4 Mana, 1d6=[4] storm, gains ['I','I','V'])
    const openingApproval = makeApproval(
      OPENING_SPEC,
      [1, 0, 2, 0, 0, 0, 0],
      [3, 0, 2, 0, 1, 0, 0],
      { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6 → 4' }
    );
    const openingReg = await ack(owner, 'actor_spell_approve', openingApproval);
    assert.equal(openingReg.code, 'awaiting_gm', JSON.stringify(openingReg));
    const openingCommit = await commitSpell(openingApproval, openingReg.contentHash, 4, 4, 22);
    assert.equal(openingCommit.result.success, true, JSON.stringify(openingCommit.result));
    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [3, 0, 2, 0, 1, 0, 0]);
    assert.equal(token(foeRef).state.currentHp, 49);
    assert.equal(token(pcRef).character.classResource.current, 6);
    assert.equal(token(pcRef).character.classResource.max, 35);

    // 4. Successful spend via minstrel_resolving_strike (1d8=[6] + 14 SPI = 20 storm, costs ['I','V']) + replay idempotency
    const resolvingApproval = makeApproval(
      RESOLVING_SPEC,
      [3, 0, 2, 0, 1, 0, 0],
      [2, 0, 2, 0, 0, 0, 0],
      { mode: 'physical', dice: [{ sides: 8, faces: [6] }], constant: 14, total: 20, reading: '1d8 + spirit → 1d8 + 14 (SPI score)' }
    );
    const resolvingReg = await ack(owner, 'actor_spell_approve', resolvingApproval);
    assert.equal(resolvingReg.code, 'awaiting_gm', JSON.stringify(resolvingReg));
    const resolvingCommit = await commitSpell(resolvingApproval, resolvingReg.contentHash, 20, 3, 18);
    assert.equal(resolvingCommit.result.success, true, JSON.stringify(resolvingCommit.result));
    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [2, 0, 2, 0, 0, 0, 0]);
    assert.equal(token(foeRef).state.currentHp, 29);
    assert.equal(token(pcRef).character.actionPoints.current, 3);
    assert.equal(token(pcRef).character.mana.current, 18);
    assert.equal(token(pcRef).character.classResource.current, 4);
    assert.equal(token(pcRef).character.classResource.max, 35);

    const resolvingReplay = await ack(gm, 'actor_consequence', resolvingCommit.cmd);
    assert.equal(resolvingReplay.success, true);
    assert.deepEqual(resolvingReplay.receipt, resolvingCommit.result.receipt);
    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [2, 0, 2, 0, 0, 0, 0]);
    assert.equal(token(foeRef).state.currentHp, 29);

    // 5. Turn boundary continuity: combat_started + actor_turn_boundary (adopt then advance)
    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [pcRef, foeRef].map(ref => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(started.success, true, JSON.stringify(started));

    const adopted = await ack(gm, 'actor_turn_boundary', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      mode: 'adopt',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: null
    });
    assert.equal(adopted.success, true, JSON.stringify(adopted));

    const clock = live().gameState.combat.effectLifecycle;
    const advanced = await ack(gm, 'actor_turn_boundary', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      mode: 'advance',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: { id: clock.id, sequence: clock.sequence }
    });
    assert.equal(advanced.success, true, JSON.stringify(advanced));
    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [2, 0, 2, 0, 0, 0, 0]);
    assert.equal(token(pcRef).character.classResource.current, 4);
    assert.equal(token(pcRef).character.classResource.max, 35);

    // 6. Viewer privacy across observer actor_snapshot, full_game_state_sync, room_joined
    const assertObserverPrivacy = (characterTokens, label) => {
      const minstrelTok = characterTokens.pc;
      assert.deepEqual(minstrelTok.character.classResource, { type: 'musicalNotes', current: 4, max: 35 }, label);
      assert.equal(minstrelTok.character.classResource.notes, undefined, `${label}: leaked notes`);
      assert.equal(minstrelTok.state?.classPayment, undefined, `${label}: leaked state.classPayment`);
      const hiddenPyro = characterTokens['pyro-hidden'];
      assert.equal(hiddenPyro.character.classResource, undefined, `${label}: leaked hidden Pyrofiend classResource`);
    };

    const obsSnap = await ack(observer, 'actor_snapshot', { roomId: room.id });
    assertObserverPrivacy(obsSnap.maps.default.characterTokens, 'observer actor_snapshot');

    const obsSyncP = once(observer, 'full_game_state_sync');
    observer.emit('request_full_sync', { roomId: room.id, mapId: 'default' });
    const obsSync = await obsSyncP;
    assertObserverPrivacy(obsSync.characterTokens, 'observer full_game_state_sync');

    observer.disconnect();
    const obsRejoined = server.connect({ token: 'observer' });
    clients.push(obsRejoined);
    await once(obsRejoined, 'connect');
    const obsJoinedP = once(obsRejoined, 'room_joined');
    obsRejoined.emit('join_room', { roomId: room.id, playerName: 'Observer', password: '' });
    const obsJoined = await obsJoinedP;
    assertObserverPrivacy(obsJoined.room.gameState.maps.default.characterTokens, 'observer room_joined');

    const gmSnap = await ack(gm, 'actor_snapshot', { roomId: room.id });
    const gmPyro = gmSnap.maps.default.characterTokens['pyro-hidden'].character.classResource;
    assert.equal(gmPyro.type, 'infernoVeil');
    assert.equal(gmPyro.current, 5);
    assert.equal(gmPyro.max, 9);
    assert.equal(gmPyro.ring, 2);
    assert.ok(gmPyro.debtCall && typeof gmPyro.debtCall === 'object');
    assert.equal(gmPyro.debtCall.processedOwnTurns, undefined);

    const nonOwnerRecovery = await ack(obsRejoined, 'actor_recovery', { roomId: room.id, ref: pcRef });
    assert.equal(nonOwnerRecovery.success, false);
    assert.equal(nonOwnerRecovery.code, 'forbidden');

    // 7. Owner reconnect + actor_recovery + durable checkpoint round-trip
    owner.disconnect();
    const ownerRejoined = server.connect({ token: 'owner' });
    clients.push(ownerRejoined);
    await once(ownerRejoined, 'connect');
    const ownerJoinedP = once(ownerRejoined, 'room_joined');
    ownerRejoined.emit('join_room', { roomId: room.id, playerName: 'Wren', password: '' });
    const ownerJoined = await ownerJoinedP;
    assert.deepEqual(
      ownerJoined.room.gameState.maps.default.characterTokens.pc.character.classResource,
      { type: 'musicalNotes', current: 4, max: 35 }
    );

    const recovered = await ack(ownerRejoined, 'actor_recovery', { roomId: room.id, ref: pcRef });
    assert.equal(recovered.success, true, JSON.stringify(recovered));
    assert.deepEqual(recovered.recovery.rawToken.state.classPayment.value.notes, [2, 0, 2, 0, 0, 0, 0]);
    assert.equal(recovered.recovery.rawToken.character.classResource.current, 4);
    assert.equal(recovered.recovery.rawToken.character.classResource.max, 35);
    assert.deepEqual(recovered.recovery.rawToken.character.classResource.notes, [2, 0, 2, 0, 0, 0, 0]);

    const retained = writer.getRetainedSnapshot(room.id);
    assert.ok(retained, 'expected retained snapshot in FirebaseBatchWriter');
    const built = roomCheckpoint.buildCheckpointDocuments({
      roomId: room.id,
      gameState: retained,
      revision: advanced.receipt.checkpointRevision
    });
    assert.equal(built.ok, true, built.reason);
    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(doc => [doc.mapId, doc.data]))
    });
    assert.equal(decoded.ok, true, decoded.reason);
    const checkpointPc = decoded.maps.default.characterTokens.pc;
    assert.deepEqual(checkpointPc.state.classPayment.value.notes, [2, 0, 2, 0, 0, 0, 0]);
    assert.equal(checkpointPc.character.classResource.current, 4);
    assert.equal(checkpointPc.character.classResource.max, 35);
  });

  it('clamps pitch I at cap 5 when casting minstrel_opening_chord from [4,0,0,0,0,0,0]', async () => {
    assert.equal((await syncBank(null, { domain: 'musicalNotes', value: bank([4, 0, 0, 0, 0, 0, 0]) })).success, true);

    const unclampedRejected = makeApproval(
      OPENING_SPEC,
      [4, 0, 0, 0, 0, 0, 0],
      [6, 0, 0, 0, 1, 0, 0],
      { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6 → 4' }
    );
    const refusedOverflow = await ack(owner, 'actor_spell_approve', unclampedRejected);
    assert.equal(refusedOverflow.success, false);
    assert.equal(refusedOverflow.code, 'invalid_class_payment');

    const clampedApproval = makeApproval(
      OPENING_SPEC,
      [4, 0, 0, 0, 0, 0, 0],
      [5, 0, 0, 0, 1, 0, 0],
      { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6 → 4' }
    );
    const reg = await ack(owner, 'actor_spell_approve', clampedApproval);
    assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));
    const committed = await commitSpell(clampedApproval, reg.contentHash, 4, 5, 26);
    assert.equal(committed.result.success, true, JSON.stringify(committed.result));

    assert.deepEqual(token(pcRef).state.classPayment.value.notes, [5, 0, 0, 0, 1, 0, 0]);
    assert.equal(token(pcRef).state.classPayment.value.notes[0], 5);
    assert.equal(token(pcRef).character.classResource.current, 6);
    assert.equal(token(pcRef).character.classResource.max, 35);
    assert.deepEqual(token(pcRef).character.classResource.notes, [5, 0, 0, 0, 1, 0, 0]);
  });
});
