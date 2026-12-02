/**
 * Spellguard Flat DR Loop (registered production stack):
 * - Compile & admit Aegis Ward (authored-effect:v1, damageReduction: 3, gm-manual, 1 AP, 2 Mana, classId: 'spellguard')
 * - Full player turn against creature target: owner approves (awaiting_gm) -> GM confirms (actor_consequence) ->
 *   +3 Flat DR committed on target & 1 AP, 2 Mana deducted cleanly once ->
 *   P12A basic weapon strike against that target automatically subtracts +3 Flat DR once
 *   (defense.automated.kind === 'flatDr', amount === 3) -> replay idempotency
 * - Full player turn targeting another PC: owner approves (awaiting_gm) -> GM confirm blocked until target consent
 *   (target_acceptance_required) -> target owner accepts (actor_spell_target_respond) -> GM confirms ->
 *   +3 Flat DR committed on target PC & 1 AP, 2 Mana deducted cleanly once
 * - roomCheckpoint round-trip & reconnect + actor_recovery preserve committed Flat DR
 * - Fail-closed rejection (unsupported_class_payment) of unapproved arcaneEnergyPoints / spellguardAep class payments
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const roomCheckpoint = require('../services/roomCheckpoint');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const registry = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const strikes = require('../services/strikeApprovals');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const profile = require('../shared/services/sharedConditionProfile');

const once = (s, e) => new Promise(resolve => s.once(e, resolve));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`ack timeout: ${e}`)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function aegisWardRecord({ name = 'Aegis Ward', amount = 3, label = 'Aegis Ward', policy = 'gm-manual', ap = 1, mana = 2 } = {}) {
  const c = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'damageReduction',
    drAmount: amount,
    label,
    expiryPolicy: policy,
    durationText: 'Until the ward fades',
    gmNote: 'GM resolves eligibility, range and line of effect before confirming.'
  };
  const d = {
    name,
    description: 'Spellguard protective ward granting +3 Flat DR.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition: c },
    effectResolutions: { control: 'MANUAL' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
    resourceCost: { actionPoints: ap, mana }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

describe('Spellguard Flat DR Loop — registered production handlers', function() {
  this.timeout(30000);
  let server, room, gm, owner, observer, tgtOwner, writer, foe, pc, pc2, ownerUid, tgtUid, gmUid, clients;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async() => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_recovery',
      'actor_authored_admit', 'actor_authored_list',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_target_respond',
      'actor_strike_approve', 'actor_strike_list',
      'request_full_sync'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    tgtUid = server.nextUserId();
    const obsUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('tgt', tgtUid);
    server.registerAuthToken('observer', obsUid);

    gm = server.connect({ token: 'gm' });
    clients.push(gm);
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

    for (const role of ['owner', 'observer', 'tgt']) {
      const s = server.connect({ token: role });
      clients.push(s);
      await once(s, 'connect');
      const j = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await j;
      if (role === 'owner') owner = s;
      else if (role === 'tgt') tgtOwner = s;
      else observer = s;
    }

    server.setCharacterOwner('c-sg', ownerUid);
    server.setCharacterOwner('c-ally', tgtUid);
    server.players.get(owner.id).character = { id: 'c-sg', class: 'Spellguard' };
    server.players.get(tgtOwner.id).character = { id: 'c-ally', class: 'Spellguard' };

    const map = () => room.gameState.maps.default;
    map().tokens.foe = {
      id: 'foe',
      name: 'Arcane Sentinel',
      stats: { maxHp: 60, maxMana: 0, maxAP: 4 },
      state: { currentHp: 40, currentMana: 0, currentActionPoints: 4, tempHealth: 0, conditions: [] }
    };
    foe = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map().tokens.foe)
    })).ref;

    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c-sg',
        name: 'Damon',
        class: 'Spellguard',
        health: { current: 24, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'arcaneEnergyPoints', current: 20, max: 100 }
      },
      state: { conditions: [] }
    };
    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c-sg' },
      snapshotHash: actors.hash(map().characterTokens.pc)
    })).ref;

    map().characterTokens.pc2 = {
      id: 'pc2',
      ownerUserId: tgtUid,
      character: {
        id: 'c-ally',
        name: 'Seraphina',
        class: 'Spellguard',
        stats: { agility: 14 },
        baseStats: { agility: 14 },
        damageReduction: 0,
        health: { current: 25, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 10, max: 10 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'arcaneEnergyPoints', current: 10, max: 100 }
      },
      state: { conditions: [] }
    };
    pc2 = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc2', ownerUid: tgtUid, characterId: 'c-ally' },
      snapshotHash: actors.hash(map().characterTokens.pc2)
    })).ref;

    assert.ok(foe && pc && pc2);
  });

  afterEach(async() => {
    for (const s of clients) {
      if (s && s.connected) s.disconnect();
    }
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => token(ref).state.actorContract.revision;
  const base = () => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });
  const drOf = ref => profile.damageReductionBreakdown(0, token(ref).state.conditions || []);

  async function admitAegisWard(overrides = {}) {
    const record = aegisWardRecord(overrides);
    const res = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: 1,
      classId: 'spellguard'
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return installed.list(live()).entries.find(e => e.definitionRef.definitionId === record.authoredDefinitionId);
  }

  const spellOf = e => ({
    definitionId: pure.actionId(e.definitionRef),
    definitionHash: `${pure.EFFECT_CAPABILITY}/${e.definitionRef.definitionHash}`,
    name: e.canonicalDefinition.name,
    kind: 'effect',
    damageTypes: []
  });

  function wardApproval(e, { s = pc, t = foe } = {}) {
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: s,
      target: t,
      spell: spellOf(e),
      roll: null,
      price: e.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(e.canonicalDefinition)
    };
  }

  function wardCommand(a, approvalHash) {
    const pools = actors.resources(token(a.source), 'character');
    const pay = {
      ap: payments.tempFirst(pools.ap.current, pools.ap.temp, a.price.ap),
      mana: payments.tempFirst(pools.mana.current, pools.mana.temp, a.price.mana)
    };
    const plan = effect.conditionPlan(a, token(a.target).state.conditions || []);
    assert.ok(!plan.refused, JSON.stringify(plan.refused));
    const res = {
      gmConfirmed: true,
      timing: a.effectTerms.timing,
      timingNote: 'GM ruling: target and range resolved at the table',
      evidence: 'GM resolution'
    };
    return {
      ...base(),
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: approvalHash || actors.hash(a) },
      actors: [
        { ref: a.source, expectedRevision: rev(a.source), finalResources: pay },
        { ref: a.target, expectedRevision: rev(a.target), conditions: plan.ops }
      ],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(a, res, plan.combination || null))
      }
    };
  }

  function strikeApproval({ faces = [5], score = 14 } = {}) {
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc2,
      target: foe,
      weapon: {
        slot: 'ranged',
        itemId: 'short-bow',
        name: 'Short Bow',
        weaponType: 'bow',
        typeSource: 'item',
        die: 8,
        damageType: 'stabbing',
        attribute: 'agility',
        score,
        modifier: Math.floor((score - 10) / 2)
      },
      roll: { mode: 'physical', faces },
      proficiency: { weaponType: 'bow', rank: 'TRAINED', rankSource: 'stored', die: 8, table: 'bow', roll: { mode: 'physical', faces: [3] } },
      price: { ap: 2 }
    };
  }

  function strikeCommand(a, contentHash) {
    const derived = strikes.derive(a.weapon, a.roll);
    const drConds = strikes.damageReductionConditions(token(foe));
    assert.equal(drConds.length, 1);
    const amount = drConds[0].effects.damageReduction;
    const defense = {
      damageType: 'stabbing',
      automated: { kind: 'flatDr', amount, recordId: drConds[0].recordId || drConds[0].id },
      afterDefense: Math.max(0, derived.proposed - amount),
      manual: [],
      ruling: null
    };
    const finalAmount = defense.afterDefense;
    const notApplied = [
      { source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] },
      { source: 'ammunition', text: strikes.FIXED_TEXT.ammunition }
    ];
    const chosen = {
      capability: 'p12a-strike:v1',
      approvalId: a.approvalId,
      gmConfirmed: true,
      names: { source: 'Seraphina', target: 'Arcane Sentinel' },
      weapon: a.weapon,
      roll: a.roll,
      proficiencyRecord: a.proficiency,
      rollOutcome: derived.rollOutcome,
      proposed: derived.proposed,
      proficiency: { kind: 'deferred' },
      defense,
      notApplied
    };
    const ap = actors.resources(token(pc2), 'character').ap;
    const hp = token(foe).state.currentHp;
    return {
      ...base(),
      source: pc2,
      target: foe,
      approval: { approvalId: a.approvalId, contentHash },
      actors: [
        { ref: pc2, expectedRevision: rev(pc2), finalResources: { ap: payments.tempFirst(ap.current, ap.temp, 2) } },
        { ref: foe, expectedRevision: rev(foe), finalResources: { hp: { current: Math.max(0, hp - finalAmount), temp: 0 } } }
      ],
      adjudication: {
        definitionId: 'basic-weapon-strike',
        definitionVersionOrHash: 'p12a-strike:v1/basic-weapon-strike',
        chosenResult: JSON.stringify(chosen),
        finalAmount,
        adjustmentReason: ''
      }
    };
  }

  it('1. compiles & admits Aegis Ward (authored-effect:v1, damageReduction: 3, gm-manual, 1 AP, 2 Mana, classId: spellguard)', async() => {
    const ward = await admitAegisWard();
    assert.equal(ward.descriptor.capabilityId, pure.EFFECT_CAPABILITY);
    assert.equal(ward.canonicalDefinition.binding.classId, 'spellguard');
    assert.deepEqual(ward.descriptor.price, { ap: 1, mana: 2 });
    assert.deepEqual(ward.canonicalDefinition.effects.condition, { kind: 'damageReduction', amount: 3, label: 'Aegis Ward' });
    assert.equal(ward.canonicalDefinition.timing.expiryPolicy, 'gm-manual');
    assert.match(pure.definitionSummary(ward.canonicalDefinition), /Aegis Ward \(Flat DR \+3\)/);

    const codec = registry.decodeRegistry(registry.encodeRegistry(installed.registry(live())).json);
    assert.equal(codec.ok, true, JSON.stringify(codec));
  });

  it('2. executes Aegis Ward on creature target, applies +3 Flat DR once in P12A weapon strike, and enforces replay idempotency', async() => {
    const ward = await admitAegisWard();
    const beforePcPools = actors.resources(token(pc), 'character');
    const beforeState = actors.clone(live().gameState);

    // Phase 1: Owner approves Aegis Ward -> awaiting_gm, zero pre-spend
    const approval = wardApproval(ward, { s: pc, t: foe });
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));
    assert.deepEqual(live().gameState, beforeState);

    // Phase 2: GM confirms actor_consequence -> +3 Flat DR committed, 1 AP & 2 Mana deducted cleanly once
    const cmd = wardCommand(approval, appRes.contentHash);
    const gmRes = await ack(gm, 'actor_consequence', cmd);
    assert.equal(gmRes.success, true, JSON.stringify(gmRes));
    assert.equal(drOf(foe).result, 3);
    assert.equal(actors.resources(token(pc), 'character').ap.current, beforePcPools.ap.current - 1);
    assert.equal(actors.resources(token(pc), 'character').mana.current, beforePcPools.mana.current - 2);

    // Replay idempotency for Aegis Ward: approval replay, exact command replay, and consumed guard
    const afterWard = actors.clone(live().gameState);
    const replayWardApprove = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(replayWardApprove.success, true);
    assert.equal(replayWardApprove.receipt.commandId, gmRes.receipt.commandId);
    const replayWardCmd = await ack(gm, 'actor_consequence', cmd);
    assert.equal(replayWardCmd.success, true);
    assert.equal(replayWardCmd.receipt.commandId, gmRes.receipt.commandId);
    const doubleWardCmd = await ack(gm, 'actor_consequence', { ...cmd, commandId: uuid() });
    assert.equal(doubleWardCmd.success, false);
    assert.equal(doubleWardCmd.code, 'approval_consumed');
    assert.deepEqual(live().gameState, afterWard);

    // P12A basic weapon strike (d8 face 5 + agility mod +2 = proposed 7) automatically subtracts +3 Flat DR once -> 4 HP loss
    const strikeApp = strikeApproval({ faces: [5], score: 14 });
    const strikeAppRes = await ack(tgtOwner, 'actor_strike_approve', strikeApp);
    assert.equal(strikeAppRes.code, 'awaiting_gm', JSON.stringify(strikeAppRes));

    const hpBeforeStrike = token(foe).state.currentHp;
    const strikeCmd = strikeCommand(strikeApp, strikeAppRes.contentHash);
    const chosen = JSON.parse(strikeCmd.adjudication.chosenResult);
    assert.equal(chosen.defense.automated.kind, 'flatDr');
    assert.equal(chosen.defense.automated.amount, 3);
    assert.equal(chosen.defense.afterDefense, 4);

    const strikeRes = await ack(gm, 'actor_consequence', strikeCmd);
    assert.equal(strikeRes.success, true, JSON.stringify(strikeRes));
    assert.equal(hpBeforeStrike - token(foe).state.currentHp, 4, '7 proposed - 3 flat DR = 4 HP damage applied once');
    assert.equal(drOf(foe).result, 3, 'gm-manual Aegis Ward stays active after strike');

    // Replay idempotency for P12A strike
    const afterStrike = actors.clone(live().gameState);
    const replayStrikeCmd = await ack(gm, 'actor_consequence', strikeCmd);
    assert.equal(replayStrikeCmd.success, true);
    assert.equal(replayStrikeCmd.receipt.commandId, strikeRes.receipt.commandId);
    const doubleStrikeCmd = await ack(gm, 'actor_consequence', { ...strikeCmd, commandId: uuid() });
    assert.equal(doubleStrikeCmd.success, false);
    assert.equal(doubleStrikeCmd.code, 'approval_consumed');
    assert.deepEqual(live().gameState, afterStrike);
  });

  it('3. enforces target consent when Aegis Ward targets another PC, then preserves committed Flat DR across roomCheckpoint & reconnect actor_recovery', async() => {
    const ward = await admitAegisWard();
    const beforePcPools = actors.resources(token(pc), 'character');

    // Owner approves Aegis Ward targeting pc2 -> awaiting_gm
    const approval = wardApproval(ward, { s: pc, t: pc2 });
    assert.equal(payments.targetConsent(approval), 'required');
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));

    // GM confirmation before pc2 owner consent refuses with target_acceptance_required
    const preConsentCmd = wardCommand(approval, appRes.contentHash);
    const refusedBeforeConsent = await ack(gm, 'actor_consequence', preConsentCmd);
    assert.equal(refusedBeforeConsent.success, false);
    assert.equal(refusedBeforeConsent.code, 'target_acceptance_required');

    // Only tgtOwner can respond to the target consent proposal
    const proposal = payments.targetProposal(payments.get(live(), approval.approvalId));
    const responsePayload = {
      roomId: room.id,
      approvalId: proposal.approvalId,
      proposalId: proposal.proposalId,
      termsHash: proposal.termsHash,
      target: proposal.target,
      accept: true
    };
    for (const sock of [gm, owner, observer]) {
      const rForbidden = await ack(sock, 'actor_spell_target_respond', responsePayload);
      assert.equal(rForbidden.success, false);
      assert.equal(rForbidden.code, 'forbidden');
    }

    const consentRes = await ack(tgtOwner, 'actor_spell_target_respond', responsePayload);
    assert.equal(consentRes.success, true, JSON.stringify(consentRes));

    // GM confirms -> +3 Flat DR committed on pc2 & 1 AP, 2 Mana deducted cleanly once on pc
    const charBefore = actors.clone(token(pc2).character);
    const gmCmd = wardCommand(approval, appRes.contentHash);
    const gmRes = await ack(gm, 'actor_consequence', gmCmd);
    assert.equal(gmRes.success, true, JSON.stringify(gmRes));
    assert.equal(drOf(pc2).result, 3);
    assert.deepEqual(token(pc2).character, charBefore, 'pc2 base stats and damageReduction untouched');
    assert.equal(actors.resources(token(pc), 'character').ap.current, beforePcPools.ap.current - 1);
    assert.equal(actors.resources(token(pc), 'character').mana.current, beforePcPools.mana.current - 2);

    // Durable roomCheckpoint round-trip preserves committed Flat DR +3 and deducted AP/Mana
    const retained = writer.getRetainedSnapshot(room.id) || live().gameState;
    const built = roomCheckpoint.buildCheckpointDocuments({
      roomId: room.id,
      gameState: retained,
      revision: gmRes.receipt.checkpointRevision || 1
    });
    assert.equal(built.ok, true, built.reason);
    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(doc => [doc.mapId, doc.data]))
    });
    assert.equal(decoded.ok, true, decoded.reason);
    const hydrated = roomCheckpoint.hydrateSnapshotToGameState(decoded);
    assert.equal(profile.damageReductionBreakdown(0, hydrated.maps.default.characterTokens.pc2.state.conditions).result, 3);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.actionPoints.current, beforePcPools.ap.current - 1);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.mana.current, beforePcPools.mana.current - 2);

    // Reconnect + actor_recovery preserves committed Flat DR +3 for target PC owner, while non-owner fails forbidden
    tgtOwner.disconnect();
    const tgtRejoined = server.connect({ token: 'tgt' });
    clients.push(tgtRejoined);
    await once(tgtRejoined, 'connect');
    const tgtJoinedP = once(tgtRejoined, 'room_joined');
    tgtRejoined.emit('join_room', { roomId: room.id, playerName: 'tgt', password: '' });
    const tgtJoined = await tgtJoinedP;
    assert.equal(
      profile.damageReductionBreakdown(0, tgtJoined.room.gameState.maps.default.characterTokens.pc2.state.conditions).result,
      3
    );

    const tgtRecovered = await ack(tgtRejoined, 'actor_recovery', { roomId: room.id, ref: pc2 });
    assert.equal(tgtRecovered.success, true, JSON.stringify(tgtRecovered));
    assert.equal(profile.damageReductionBreakdown(0, tgtRecovered.recovery.conditions).result, 3);
    assert.equal(profile.damageReductionBreakdown(0, tgtRecovered.recovery.rawToken.state.conditions).result, 3);

    const obsRecovery = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc2 });
    assert.equal(obsRecovery.success, false);
    assert.equal(obsRecovery.code, 'forbidden');
  });

  it('4. fails closed with unsupported_class_payment on unapproved arcaneEnergyPoints and spellguardAep class payments', async() => {
    const beforeSeq = actors.ledger(live()).commitSequence;
    const beforeRev = rev(pc);
    const beforePools = actors.resources(token(pc), 'character');

    for (const [domain, value] of [
      ['arcaneEnergyPoints', { type: 'arcaneEnergyPoints', current: 30, max: 100 }],
      ['spellguardAep', { type: 'spellguardAep', current: 30, max: 100 }]
    ]) {
      assert.throws(() => payments.validateValue(domain, value), err => err.code === 'unsupported_class_payment');

      const syncAck = await ack(owner, 'actor_consequence', {
        ...base(),
        actors: [{
          ref: pc,
          expectedRevision: rev(pc),
          classPayment: { mode: 'sync', before: null, after: { domain, value } }
        }]
      });
      assert.equal(syncAck.success, false);
      assert.equal(syncAck.code, 'unsupported_class_payment');

      const eventAck = await ack(gm, 'actor_consequence', {
        ...base(),
        actors: [{
          ref: pc,
          expectedRevision: rev(pc),
          classPayment: {
            mode: 'event',
            domain,
            event: { kind: 'magic_intercepted', amount: 10 },
            before: { type: domain, current: 20, max: 100 },
            after: value
          }
        }]
      });
      assert.equal(eventAck.success, false);
      assert.equal(eventAck.code, 'unsupported_class_payment');
    }

    assert.equal(actors.ledger(live()).commitSequence, beforeSeq);
    assert.equal(rev(pc), beforeRev);
    assert.deepEqual(actors.resources(token(pc), 'character'), beforePools);
  });
});
