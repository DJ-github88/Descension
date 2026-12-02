/**
 * Witch Doctor 3-Fair-Coin Spirit Invocation (authored-outcome:v1 + random-outcome:v1)
 * on the production stack:
 *   1. Wizard COINS compilation & exact-version GM admission under classId: 'witch_doctor'
 *   2. Fail-closed unapproved class-resource server boundary ('juju', 'witchDoctorJuju', 'bog_tallow')
 *   3. Insufficient AP/Mana refusal (zero spend, unchanged actor revision & commitSequence)
 *   4. Two authorized 3-coin outcomes (0 heads vs 2 heads), single payment, exact revision,
 *      replay/retry idempotency, digital/physical parity
 *   5. Target selection refusals (self-target, PC-target, cross-map target)
 *   6. Cancellation (owner withdraw, GM decline) & checkpoint / actor_recovery durability
 *   7. Role privacy & authority (non-owner/non-GM refusal, hidden token & bog_tallow projection)
 *   8. Strictly test-only proposed 3-Juju reserve/cancel/timing & spirit taxonomy verifier
 *      (PROPOSED CREATOR RULE FIXTURE — AWAITING WD-JUJU-1..4; zero production code activation)
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const checkpoint = require('../services/roomCheckpoint');
const roomAccess = require('../services/roomAccessService');
const pure = require('../shared/services/authoredAbility');
const randomOutcome = require('../shared/services/randomOutcome');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout: ${e}`)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});
const clone = v => JSON.parse(JSON.stringify(v));

function wizardWitchDoctorThreeCoinRecord({
  name = 'Ember Petition',
  ap = 1,
  mana = 3,
  coinCount = 3,
  coinType = 'standard',
  entries = [
    {
      id: 'b0',
      name: 'All Tails (Fizzle)',
      description: 'Zero heads deals zero damage.',
      coinPattern: 'All Tails',
      effectType: 'damage',
      effectConfig: { damageFormula: '0', damageType: 'ember' }
    },
    {
      id: 'b1',
      name: 'One Head Spark',
      description: 'One head deals 1d6 ember damage.',
      coinPattern: 'Exactly 1 Heads',
      effectType: 'damage',
      effectConfig: { damageFormula: '1d6', damageType: 'ember' }
    },
    {
      id: 'b2',
      name: 'Two Heads Surge',
      description: 'Two heads deal 2d6 ember damage.',
      coinPattern: 'Exactly 2 Heads',
      effectType: 'damage',
      effectConfig: { damageFormula: '2d6', damageType: 'ember' }
    },
    {
      id: 'b3',
      name: 'Three Heads Pyre',
      description: 'Three heads deal 3d6 ember damage.',
      coinPattern: 'All Heads',
      effectType: 'damage',
      effectConfig: { damageFormula: '3d6', damageType: 'ember' }
    }
  ],
  id = uuid()
} = {}) {
  const draft = {
    name,
    description: 'Effect-only three-coin spirit petition (AP/Mana; Juju gated by WD-JUJU-1..4).',
    level: 1,
    spellType: 'ACTION',
    resolution: 'COINS',
    typeConfig: { school: 'ember', icon: 'spell_fire_flamebolt', castTimeType: 'IMMEDIATE', tags: ['outcome', 'witch_doctor'] },
    effectTypes: [],
    effectsMap: {},
    rollableTable: {
      enabled: true,
      name: `${name} Coins`,
      description: 'Resolves 3 fair coins by exact heads count.',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount, coinType },
      entries
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['any'],
      maxTargets: 1,
      selectionMethod: 'manual'
    },
    resourceCost: { actionPoints: ap, mana, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    tags: ['outcome', 'witch_doctor']
  };
  return Object.assign(clone(draft), {
    source: 'wizard',
    isCustom: true,
    categoryIds: ['offensive'],
    categories: ['all'],
    id: `lib-${id}`,
    authoredDefinitionId: id,
    authoredDraft: clone(draft),
    serializedData: JSON.stringify(draft)
  });
}

describe('Witch Doctor 3-coin effect-only invocation & Juju rule boundary on production stack', function() {
  this.timeout(30000);
  let server, room, gm, owner, observer, writer, target, pc, pc2, ownerUid, observerUid;

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const revisionOf = ref => actors.locate(live(), ref).contract.revision;
  const hp = ref => ({ current: token(ref).state.currentHp, temp: token(ref).state.tempHealth });
  const pools = (ref = pc) => {
    const c = token(ref).character;
    return { ap: c.actionPoints.current, tempAp: c.tempActionPoints, mana: c.mana.current, tempMana: c.tempMana };
  };
  const entryFor = ref => installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(ref));

  async function admit(record, definitionVersion = 1, classId = 'witch_doctor') {
    return ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion,
      classId
    });
  }

  function rollForBranch(branch, faces = [], mode = 'physical') {
    const r = randomOutcome.readBranchFormula(branch.effect.formula);
    if (r.dice.length === 0) {
      return { mode: 'deterministic', dice: [], constant: r.constant, reading: r.reading, total: r.constant };
    }
    return {
      mode,
      dice: [{ sides: r.dice[0].sides, faces }],
      constant: r.constant,
      reading: r.reading,
      total: faces.reduce((a, b) => a + b, r.constant)
    };
  }

  function approvalForCoinOutcome(e, flips, faces = [], { outcomeMode = 'digital', rollMode = 'physical', targetRef = target, sourceRef = pc } = {}) {
    const d = e.canonicalDefinition;
    const outcome = randomOutcome.fromCoinFlip(flips, outcomeMode);
    const resolved = randomOutcome.resolveBranch(d.outcomeTable, outcome);
    assert.equal(resolved.ok, true, resolved.reason);
    const roll = rollForBranch(resolved.branch, faces, rollMode);
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: sourceRef,
      target: targetRef,
      spell: {
        definitionId: pure.actionId(e.definitionRef),
        definitionHash: `${e.descriptor.capabilityId}/${e.definitionRef.definitionHash}`,
        name: d.name,
        kind: 'outcome',
        damageTypes: []
      },
      outcome: resolved.outcome,
      chosenBranch: resolved.branch,
      roll,
      price: e.descriptor.price,
      classPayment: null
    };
  }

  function commandForCoinOutcome(a, { finalAmount = a.roll.total, reason = '' } = {}) {
    const p = actors.resources(token(a.source), 'character');
    const pay = {};
    for (const k of ['ap', 'mana']) {
      if (a.price[k] > 0) {pay[k] = payments.tempFirst(p[k].current, p[k].temp, a.price[k]);}
    }
    if (!Object.keys(pay).length) {pay.ap = payments.tempFirst(p.ap.current, p.ap.temp, 0);}
    const targetPools = actors.resources(token(a.target), 'creature').hp;
    const finalHp = payments.directPartResult(targetPools, a.chosenBranch.effect.kind, finalAmount).final;
    return {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: actors.hash(a) },
      actors: [
        { ref: a.source, expectedRevision: token(a.source).state.actorContract.revision, finalResources: pay },
        { ref: a.target, expectedRevision: token(a.target).state.actorContract.revision, finalResources: { hp: finalHp } }
      ],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount,
        adjustmentReason: reason,
        chosenResult: JSON.stringify({
          capability: pure.OUTCOME_CAPABILITY,
          approvalId: a.approvalId,
          roll: a.roll,
          kind: a.chosenBranch.effect.kind,
          outcome: a.outcome,
          chosenBranch: a.chosenBranch,
          damageTypes: a.chosenBranch.effect.damageTypes || [],
          spellName: a.spell.name,
          sourceName: 'Mirela',
          targetName: 'Bog Stalker',
          gmConfirmed: true
        })
      }
    };
  }

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline', 'actor_spell_list',
      'actor_recovery', 'actor_relationship_set'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    observerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);
    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });
    for (const role of ['owner', 'observer']) {
      const s = server.connect({ token: role });
      await once(s, 'connect');
      const j = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await j;
      if (role === 'owner') {owner = s;} else {observer = s;}
    }

    server.setCharacterOwner('c-wd', ownerUid);
    server.setCharacterOwner('c-ally', observerUid);

    const m = () => room.gameState.maps.default;
    const bogStalker = {
      id: 'target',
      name: 'Bog Stalker',
      creatureId: 'disposable',
      stats: { maxHp: 40, maxMana: 20, maxAP: 10, speed: 30 },
      state: { currentHp: 30, currentMana: 20, currentActionPoints: 10, tempHealth: 4, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    m().tokens.target = bogStalker;
    const tr = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'target' },
      snapshotHash: actors.hash(bogStalker)
    });
    assert.equal(tr.success, true, JSON.stringify(tr));
    target = tr.ref;

    m().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c-wd',
        name: 'Mirela',
        class: 'Witch Doctor',
        health: { current: 24, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 3, max: 4 },
        tempMana: 0,
        tempActionPoints: 0,
        classResource: {
          type: 'bog_tallow',
          current: 65,
          max: 100,
          preparedSpirits: [{ id: 'ember_petition', name: 'Ember Petition', requiredJuju: 3 }]
        }
      },
      state: { conditions: [] }
    };
    const pr = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c-wd' },
      snapshotHash: actors.hash(m().characterTokens.pc)
    });
    assert.equal(pr.success, true, JSON.stringify(pr));
    pc = pr.ref;

    m().characterTokens.pc2 = {
      id: 'pc2',
      ownerUserId: observerUid,
      character: {
        id: 'c-ally',
        name: 'Bram',
        class: 'Crusader',
        health: { current: 30, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 3, max: 3 },
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    const pr2 = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc2', ownerUid: observerUid, characterId: 'c-ally' },
      snapshotHash: actors.hash(m().characterTokens.pc2)
    });
    assert.equal(pr2.success, true, JSON.stringify(pr2));
    pc2 = pr2.ref;

    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: target }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(rel.success, true, JSON.stringify(rel));
  });

  afterEach(async() => {
    gm.disconnect();
    owner.disconnect();
    observer.disconnect();
    await server.stop();
  });

  it('1. compiles and admits a 3-fair-coin Witch Doctor spell and refuses weighted coins, cards, and gaps', async() => {
    const rec = wizardWitchDoctorThreeCoinRecord();
    const adm = await admit(rec, 1, 'witch_doctor');
    assert.equal(adm.success, true, JSON.stringify(adm));
    const entry = entryFor(adm.definitionRef);
    assert.equal(entry.descriptor.capabilityId, pure.OUTCOME_CAPABILITY);
    assert.equal(entry.canonicalDefinition.binding.classId, 'witch_doctor');
    assert.equal(entry.canonicalDefinition.outcomeTable.spec.count, 3);
    assert.equal(entry.canonicalDefinition.outcomeTable.spec.coinType, 'standard');

    // Weighted coins refuse fail-closed
    const weighted = wizardWitchDoctorThreeCoinRecord({ name: 'Weighted Petition', coinType: 'weighted' });
    const wAdm = await admit(weighted, 1, 'witch_doctor');
    assert.equal(wAdm.success, false);
    assert.match(wAdm.error || wAdm.code || '', /Weighted coins|weighted/i);

    // Cards refuse fail-closed
    const cardRec = wizardWitchDoctorThreeCoinRecord({ name: 'Bone Tarot' });
    cardRec.rollableTable.resolutionType = 'CARDS';
    cardRec.rollableTable.resolutionConfig = { cardCount: 3, deckType: 'standard' };
    cardRec.authoredDraft = clone(cardRec);
    cardRec.serializedData = JSON.stringify(cardRec.authoredDraft);
    const cAdm = await admit(cardRec, 1, 'witch_doctor');
    assert.equal(cAdm.success, false);

    // Incomplete heads coverage (missing 2 heads) refuses
    const gapRec = wizardWitchDoctorThreeCoinRecord({
      name: 'Gap Petition',
      entries: [
        { id: 'g0', name: 'Zero', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '0', damageType: 'ember' } },
        { id: 'g1', name: 'One', coinPattern: 'Exactly 1 Heads', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'ember' } },
        { id: 'g3', name: 'Three', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '3d6', damageType: 'ember' } }
      ]
    });
    const gAdm = await admit(gapRec, 1, 'witch_doctor');
    assert.equal(gAdm.success, false);
  });

  it('2. fails closed on unapproved juju / witchDoctorJuju / bog_tallow class-payment domains', async() => {
    for (const [domain, value] of [
      ['juju', { type: 'juju', current: 3, max: 4 }],
      ['witchDoctorJuju', { type: 'witchDoctorJuju', current: 3, max: 4 }],
      ['bog_tallow', { type: 'bog_tallow', current: 65, max: 100 }]
    ]) {
      assert.throws(() => payments.validateValue(domain, value), err => err.code === 'unsupported_class_payment');

      const syncAck = await ack(owner, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        actors: [{
          ref: pc,
          expectedRevision: revisionOf(pc),
          classPayment: { mode: 'sync', before: null, after: { domain, value } }
        }]
      });
      assert.equal(syncAck.success, false);
      assert.equal(syncAck.code, 'unsupported_class_payment');
    }
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 10, tempMana: 0 });
  });

  it('3. refuses insufficient AP or Mana cleanly with zero spend, unchanged revision, and unchanged commitSequence', async() => {
    const tooMuchAp = wizardWitchDoctorThreeCoinRecord({ name: 'Costly AP Petition', ap: 4, mana: 1 });
    const tooMuchMana = wizardWitchDoctorThreeCoinRecord({ name: 'Costly Mana Petition', ap: 1, mana: 11 });
    const apAdm = await admit(tooMuchAp);
    const manaAdm = await admit(tooMuchMana);
    assert.equal(apAdm.success, true);
    assert.equal(manaAdm.success, true);

    const beforeSeq = actors.ledger(live()).commitSequence;
    const beforePcRev = revisionOf(pc);
    const beforeTargetRev = revisionOf(target);

    const aAp = approvalForCoinOutcome(entryFor(apAdm.definitionRef), ['tails', 'tails', 'tails']);
    const rAp = await ack(owner, 'actor_spell_approve', aAp);
    assert.equal(rAp.success, false);
    assert.equal(rAp.code, 'insufficient_resources');

    const aMana = approvalForCoinOutcome(entryFor(manaAdm.definitionRef), ['heads', 'tails', 'heads'], [3, 4]);
    const rMana = await ack(owner, 'actor_spell_approve', aMana);
    assert.equal(rMana.success, false);
    assert.equal(rMana.code, 'insufficient_resources');

    assert.equal(actors.ledger(live()).commitSequence, beforeSeq);
    assert.equal(revisionOf(pc), beforePcRev);
    assert.equal(revisionOf(target), beforeTargetRev);
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 10, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 30, temp: 4 });
  });

  it('4. executes 0 heads and 2 heads outcomes atomically with payment once, exact revision, replay idempotency, and digital/physical parity', async() => {
    const adm = await admit(wizardWitchDoctorThreeCoinRecord());
    assert.equal(adm.success, true, JSON.stringify(adm));
    const entry = entryFor(adm.definitionRef);

    // Outcome A: 3 fair coins -> 0 heads (['tails', 'tails', 'tails']) -> deterministic 0 damage, paid once
    const a0 = approvalForCoinOutcome(entry, ['tails', 'tails', 'tails'], [], { outcomeMode: 'digital' });
    assert.equal(a0.chosenBranch.label, 'All Tails (Fizzle)');
    assert.equal((await ack(owner, 'actor_spell_approve', a0)).code, 'awaiting_gm');
    const revBefore0 = revisionOf(pc);
    const targetRevBefore0 = revisionOf(target);
    const cmd0 = commandForCoinOutcome(a0);
    const res0 = await ack(gm, 'actor_consequence', cmd0);
    assert.equal(res0.success, true, JSON.stringify(res0));
    assert.equal(revisionOf(pc), revBefore0 + 1);
    assert.equal(revisionOf(target), targetRevBefore0 + 1);
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 7, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 30, temp: 4 });

    // Exact replay idempotency (approve replay, commandId replay, fresh commandId consumed guard)
    const replayApprove = await ack(owner, 'actor_spell_approve', a0);
    assert.equal(replayApprove.success, true);
    assert.equal(replayApprove.receipt.commandId, res0.receipt.commandId);
    const replayCmd = await ack(gm, 'actor_consequence', cmd0);
    assert.equal(replayCmd.success, true);
    assert.equal(replayCmd.receipt.commandId, res0.receipt.commandId);
    const doubleCmd = await ack(gm, 'actor_consequence', { ...cmd0, commandId: uuid() });
    assert.equal(doubleCmd.success, false);
    assert.equal(doubleCmd.code, 'approval_consumed');
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 7, tempMana: 0 });

    // Outcome B: 3 fair coins -> 2 heads (['heads', 'tails', 'heads']), physical 2d6 [5, 4] = 9 ember -> temp 4->0, hp 30->25
    const a2 = approvalForCoinOutcome(entry, ['heads', 'tails', 'heads'], [5, 4], { outcomeMode: 'physical', rollMode: 'physical' });
    assert.equal(a2.chosenBranch.label, 'Two Heads Surge');
    assert.equal((await ack(owner, 'actor_spell_approve', a2)).code, 'awaiting_gm');
    const revBefore2 = revisionOf(pc);
    const res2 = await ack(gm, 'actor_consequence', commandForCoinOutcome(a2));
    assert.equal(res2.success, true, JSON.stringify(res2));
    assert.equal(revisionOf(pc), revBefore2 + 1);
    assert.deepEqual(pools(), { ap: 1, tempAp: 0, mana: 4, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 25, temp: 0 });

    // Digital vs physical outcome & dice parity on identical 2 heads [5, 4]
    const a2Digital = approvalForCoinOutcome(entry, ['heads', 'tails', 'heads'], [5, 4], { outcomeMode: 'digital', rollMode: 'digital' });
    assert.equal(a2Digital.chosenBranch.branchId, a2.chosenBranch.branchId);
    assert.equal(a2Digital.roll.total, a2.roll.total);
    assert.equal((await ack(owner, 'actor_spell_approve', a2Digital)).code, 'awaiting_gm');
    const res2Digital = await ack(gm, 'actor_consequence', commandForCoinOutcome(a2Digital));
    assert.equal(res2Digital.success, true, JSON.stringify(res2Digital));
    assert.deepEqual(pools(), { ap: 0, tempAp: 0, mana: 1, tempMana: 0 });
    assert.deepEqual(hp(target), { current: 16, temp: 0 });
  });

  it('5. refuses self-target, PC-target, and cross-map targets cleanly with zero spend', async() => {
    const adm = await admit(wizardWitchDoctorThreeCoinRecord());
    assert.equal(adm.success, true);
    const entry = entryFor(adm.definitionRef);
    const beforePools = pools();
    const beforeSeq = actors.ledger(live()).commitSequence;

    const rSelf = await ack(owner, 'actor_spell_approve', approvalForCoinOutcome(entry, ['tails', 'tails', 'tails'], [], { targetRef: pc }));
    assert.equal(rSelf.success, false);
    assert.equal(rSelf.code, 'invalid_spell_approval');

    const rPc = await ack(owner, 'actor_spell_approve', approvalForCoinOutcome(entry, ['tails', 'tails', 'tails'], [], { targetRef: pc2 }));
    assert.equal(rPc.success, false);
    assert.equal(rPc.code, 'invalid_spell_approval');

    // Cross-map creature target
    room.gameState.maps.vault = { id: 'vault', tokens: {}, characterTokens: {} };
    const offMapCreature = {
      id: 'offmap',
      name: 'Vault Shade',
      creatureId: 'disposable',
      stats: { maxHp: 20, maxMana: 10, maxAP: 4, speed: 30 },
      state: { currentHp: 20, currentMana: 10, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    room.gameState.maps.vault.tokens.offmap = offMapCreature;
    const offBind = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'vault', tokenId: 'offmap' },
      snapshotHash: actors.hash(offMapCreature)
    });
    assert.equal(offBind.success, true);
    const rCross = await ack(owner, 'actor_spell_approve', approvalForCoinOutcome(entry, ['tails', 'tails', 'tails'], [], { targetRef: offBind.ref }));
    assert.equal(rCross.success, false);
    assert.equal(rCross.code, 'invalid_spell_approval');

    assert.deepEqual(pools(), beforePools);
    assert.equal(actors.ledger(live()).commitSequence, beforeSeq); // actor_bind sets contract only; all 3 rejected approvals leave commitSequence unchanged
  });

  it('6. handles owner withdraw, GM decline, checkpoint round-trip, and owner actor_recovery cleanly', async() => {
    const adm = await admit(wizardWitchDoctorThreeCoinRecord());
    assert.equal(adm.success, true);
    const entry = entryFor(adm.definitionRef);

    // Owner withdraws pending approval -> zero spend, subsequent confirm fails
    const aWithdraw = approvalForCoinOutcome(entry, ['heads', 'tails', 'heads'], [3, 3]);
    assert.equal((await ack(owner, 'actor_spell_approve', aWithdraw)).code, 'awaiting_gm');
    const wAck = await ack(owner, 'actor_spell_withdraw', { roomId: room.id, approvalId: aWithdraw.approvalId, approval: aWithdraw });
    assert.equal(wAck.success, true);
    assert.equal(wAck.code, 'withdrawn');
    const afterWithdrawConfirm = await ack(gm, 'actor_consequence', commandForCoinOutcome(aWithdraw));
    assert.equal(afterWithdrawConfirm.success, false);
    assert.equal(afterWithdrawConfirm.code, 'approval_withdrawn');
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 10, tempMana: 0 });

    // GM declines pending approval -> zero spend
    const aDecline = approvalForCoinOutcome(entry, ['tails', 'tails', 'tails']);
    assert.equal((await ack(owner, 'actor_spell_approve', aDecline)).code, 'awaiting_gm');
    const dAck = await ack(gm, 'actor_spell_decline', { roomId: room.id, approvalId: aDecline.approvalId });
    assert.equal(dAck.success, true);
    assert.equal(dAck.code, 'declined');
    const afterDeclineConfirm = await ack(gm, 'actor_consequence', commandForCoinOutcome(aDecline));
    assert.equal(afterDeclineConfirm.success, false);
    assert.equal(afterDeclineConfirm.code, 'approval_declined');
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 10, tempMana: 0 });

    // Commit one cast then verify checkpoint round-trip + owner recovery
    const aCommit = approvalForCoinOutcome(entry, ['heads', 'tails', 'heads'], [4, 2]);
    assert.equal((await ack(owner, 'actor_spell_approve', aCommit)).code, 'awaiting_gm');
    const cRes = await ack(gm, 'actor_consequence', commandForCoinOutcome(aCommit));
    assert.equal(cRes.success, true);

    const built = checkpoint.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    assert.equal(built.ok, true, built.reason);
    const decoded = checkpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(d => [d.mapId, d.data]))
    });
    assert.equal(decoded.ok, true, decoded.reason);
    const hydrated = checkpoint.hydrateSnapshotToGameState(decoded);
    assert.equal(hydrated.actorConsequences.receipts.some(r => r.commandId === cRes.receipt.commandId), true);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.actionPoints.current, 2);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.mana.current, 7);

    const ownerRec = await ack(owner, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(ownerRec.success, true);
    assert.equal(ownerRec.recovery.rawToken.character.actionPoints.current, 2);
    assert.equal(ownerRec.recovery.rawToken.character.classResource.preparedSpirits[0].name, 'Ember Petition');
  });

  it('7. enforces role privacy and authority across approval, recovery, hidden tokens, and legacy bog_tallow projection', async() => {
    const adm = await admit(wizardWitchDoctorThreeCoinRecord());
    assert.equal(adm.success, true);
    const entry = entryFor(adm.definitionRef);

    // Non-owner observer cannot submit owner approval
    const aForPc = approvalForCoinOutcome(entry, ['tails', 'tails', 'tails']);
    const obsApprove = await ack(observer, 'actor_spell_approve', aForPc);
    assert.equal(obsApprove.success, false);
    assert.equal(obsApprove.code, 'forbidden');

    // Owner submits valid approval; owner cannot self-confirm (GM authority required); observer cannot withdraw
    assert.equal((await ack(owner, 'actor_spell_approve', aForPc)).code, 'awaiting_gm');
    const ownerSelfConfirm = await ack(owner, 'actor_consequence', commandForCoinOutcome(aForPc));
    assert.equal(ownerSelfConfirm.success, false);
    assert.equal(ownerSelfConfirm.code, 'authorization_required');
    const obsWithdraw = await ack(observer, 'actor_spell_withdraw', { roomId: room.id, approvalId: aForPc.approvalId, approval: aForPc });
    assert.equal(obsWithdraw.success, false);
    assert.equal(obsWithdraw.code, 'forbidden');

    // Observer cannot call actor_recovery on Mirela
    const obsRecovery = await ack(observer, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(obsRecovery.success, false);
    assert.equal(obsRecovery.code, 'forbidden');

    // Cleanly withdraw Mirela's pending approval
    assert.equal((await ack(owner, 'actor_spell_withdraw', { roomId: room.id, approvalId: aForPc.approvalId, approval: aForPc })).success, true);

    // Public token projection keeps legacy bog_tallow read-only without converting to juju AND strips private preparedSpirits
    const rawToken = token(pc);
    const projectedPublic = roomAccess.projectTokenForClient(rawToken);
    assert.equal(projectedPublic.character.classResource.type, 'bog_tallow');
    assert.equal(projectedPublic.character.classResource.current, 65);
    assert.equal(projectedPublic.character.classResource.juju, undefined);
    assert.equal(projectedPublic.character.classResource.preparedSpirits, undefined);

    const hiddenToken = { ...clone(rawToken), state: { ...clone(rawToken.state), hiddenFromPlayers: true } };
    const projectedHidden = roomAccess.projectTokenForClient(hiddenToken);
    assert.equal(projectedHidden.state.hiddenFromPlayers, true);
  });

  it('8. [TEST-ONLY PROPOSED FIXTURE — AWAITING WD-JUJU-1..4] verifies 3-Juju reserve/cancel/timing/0-heads/2-heads and summon-boundary taxonomy', () => {
    // Strictly test-only reference model (never imported by production server/client).
    const classifySpiritTaxonomy = (spec) => {
      if (spec.occupiesRoster && spec.hasOwnHp && spec.controlRangeFeet !== undefined) {
        return { route: 'authored-summon:v1', targetBoundary: 'Chat 06 ACTOR_BOUNDARY_CONTRACT' };
      }
      if (spec.durationTurns > 0 || spec.isAura) {
        return { route: 'authored-effect:v1', targetBoundary: 'sharedEffectLifecycle' };
      }
      return { route: 'authored-outcome:v1', targetBoundary: 'randomOutcome COINS (effect-only)' };
    };

    const resolveProposedThreeJujuInvocation = ({ state, committedJuju, flips, cancelledBeforeCommit = false }) => {
      const cap = state.hasFifthSlot ? 5 : 4;
      if (committedJuju < 1 || committedJuju > cap) {return { ok: false, code: 'invalid_juju_commit', jujuAfter: state.juju };}
      if (state.juju < committedJuju) {return { ok: false, code: 'insufficient_juju', jujuAfter: state.juju };}
      // Phase 1 proposal / cancellation before GM commit spends ZERO Juju
      if (cancelledBeforeCommit) {return { ok: true, committed: false, jujuSpent: 0, jujuAfter: state.juju, effect: null };}
      const heads = flips.filter(f => f === 'heads').length;
      const jujuAfter = state.juju - committedJuju; // All N committed Juju spent at GM commit; 0 refund on 0 heads
      const branch = heads === 0 ? 'zero-heads-fizzle' : heads <= 2 ? 'standard-1-2' : heads === 3 ? 'strong-3' : heads === 4 ? 'exceptional-4' : 'pinnacle-5';
      const effectByHeads = { 0: null, 1: '1d6 ember', 2: '2d6 ember', 3: '3d6 ember + slow', 4: '4d6 ember' };
      return { ok: true, committed: true, jujuSpent: committedJuju, jujuAfter, heads, branch, effect: effectByHeads[heads] ?? null };
    };

    // Insufficient Juju: 2/4 cannot commit 3
    assert.deepEqual(
      resolveProposedThreeJujuInvocation({ state: { juju: 2, hasFifthSlot: false }, committedJuju: 3, flips: ['heads', 'heads', 'tails'] }),
      { ok: false, code: 'insufficient_juju', jujuAfter: 2 }
    );
    // Cancel before GM commit reserves/spends 0 Juju (4 -> 4)
    assert.deepEqual(
      resolveProposedThreeJujuInvocation({ state: { juju: 4, hasFifthSlot: false }, committedJuju: 3, flips: ['heads', 'tails', 'heads'], cancelledBeforeCommit: true }),
      { ok: true, committed: false, jujuSpent: 0, jujuAfter: 4, effect: null }
    );
    // Commit 3 Juju with 0 heads -> 4 -> 1 (zero refund), effect null
    assert.deepEqual(
      resolveProposedThreeJujuInvocation({ state: { juju: 4, hasFifthSlot: false }, committedJuju: 3, flips: ['tails', 'tails', 'tails'] }),
      { ok: true, committed: true, jujuSpent: 3, jujuAfter: 1, heads: 0, branch: 'zero-heads-fizzle', effect: null }
    );
    // Commit 3 Juju with 2 heads -> 4 -> 1, 2d6 ember
    assert.deepEqual(
      resolveProposedThreeJujuInvocation({ state: { juju: 4, hasFifthSlot: false }, committedJuju: 3, flips: ['heads', 'tails', 'heads'] }),
      { ok: true, committed: true, jujuSpent: 3, jujuAfter: 1, heads: 2, branch: 'standard-1-2', effect: '2d6 ember' }
    );
    // Taxonomy routing: effect-only first vs persistent summon actor to Chat 06 boundary
    assert.equal(classifySpiritTaxonomy({ occupiesRoster: false, durationTurns: 0 }).route, 'authored-outcome:v1');
    assert.equal(classifySpiritTaxonomy({ occupiesRoster: false, durationTurns: 3, isAura: true }).route, 'authored-effect:v1');
    assert.equal(classifySpiritTaxonomy({ occupiesRoster: true, hasOwnHp: true, controlRangeFeet: 60 }).route, 'authored-summon:v1');
  });
});
