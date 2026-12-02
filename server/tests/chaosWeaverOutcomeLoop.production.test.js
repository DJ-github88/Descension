/**
 * Chaos Weaver signed class loop (authored-outcome:v1 + random-outcome:v1) on the production stack:
 *   - Admits both 1d6 (3 contiguous branches: damage/healing/damage) and 2 fair coins (standard 50/50)
 *     under classId: 'chaos_weaver'
 *   - Refuses CARDS (card_rules_unsettled), weighted coins (weighted_coin_unsupported), branch gaps,
 *     and unapproved class-payment domains (chaosMayhem, chaosWeaverTiles)
 *   - Refuses insufficient AP/Mana with zero spend, unchanged actor revision, unchanged commitSequence
 *   - Executes two full player turns (1d6 damage in digital mode + 2 fair coins healing/damage in physical mode)
 *     with single AP/Mana payment, committed HP/AP/Mana change, and exact replay idempotency
 *   - Verifies owner withdraw, GM decline leave pools unchanged, and roomCheckpoint + actor_recovery reconnect durability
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
const classResourceRuntime = require('../shared/services/classResourceRuntime');
const pure = require('../shared/services/authoredAbility');
const randomOutcome = require('../shared/services/randomOutcome');

const once = (s, e) => new Promise((r) => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout: ${e}`)), 5000);
  s.emit(e, d, (r) => { clearTimeout(t); resolve(r); });
});
const clone = (v) => JSON.parse(JSON.stringify(v));

function chaosOutcomeRecord({
  name = 'Wyrd Variance',
  resolutionType = 'DICE',
  resolutionConfig = { diceType: 'd6', coinCount: 1, coinType: 'standard', cardCount: 1, deckType: 'standard' },
  entries = [
    {
      id: 'cw-b1',
      name: 'Wyrd Fracture',
      description: 'Tears at the target.',
      range: { min: 1, max: 2 },
      effectType: 'damage',
      effectConfig: { damageFormula: '2d6', damageType: 'wyrd' }
    },
    {
      id: 'cw-b2',
      name: 'Stabilizer Mend',
      description: 'Stabilizes vitality.',
      range: { min: 3, max: 4 },
      effectType: 'healing',
      effectConfig: { healingFormula: '8' }
    },
    {
      id: 'cw-b3',
      name: 'Chaos Surge',
      description: 'Strikes with amplified wyrd.',
      range: { min: 5, max: 6 },
      effectType: 'damage',
      effectConfig: { damageFormula: '1d8+2', damageType: 'wyrd' }
    }
  ],
  ap = 1,
  mana = 3,
  id = uuid()
} = {}) {
  const draft = {
    name,
    description: 'Chaos Weaver outcome-branched spell.',
    level: 1,
    spellType: 'ACTION',
    resolution: resolutionType,
    typeConfig: { school: 'wyrd', icon: 'spell_arcane_arcane01', castTimeType: 'IMMEDIATE', tags: ['outcome', 'chaos_weaver'] },
    effectTypes: [],
    effectsMap: {},
    rollableTable: {
      enabled: true,
      name: `${name} Table`,
      description: 'Fair die or coin outcome branches.',
      resolutionType,
      resolutionConfig,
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
    tags: ['outcome']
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

describe('Chaos Weaver signed outcome loop (1d6 + 2 fair coins) on production stack', function () {
  this.timeout(30000);
  let server, room, gm, owner, observer, writer, target, pc, ownerUid;
  const extraSockets = [];

  const live = () => server.rooms.get(room.id);
  const token = (ref) => actors.locate(live(), ref).token;
  const hp = (ref) => ({ current: token(ref).state.currentHp, temp: token(ref).state.tempHealth });
  const pools = () => {
    const c = token(pc).character;
    return { ap: c.actionPoints.current, tempAp: c.tempActionPoints, mana: c.mana.current, tempMana: c.tempMana };
  };
  const entryFor = (ref) => installed.list(live()).entries.find((e) => pure.actionId(e.definitionRef) === pure.actionId(ref));

  async function admit(record, definitionVersion = 1) {
    return ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion,
      classId: 'chaos_weaver'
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

  function approvalForOutcome(e, outcome, faces = [], rollMode = 'physical', extra = {}) {
    const d = e.canonicalDefinition;
    const resolved = randomOutcome.resolveBranch(d.outcomeTable, outcome);
    assert.equal(resolved.ok, true, resolved.reason);
    const roll = rollForBranch(resolved.branch, faces, rollMode);
    return Object.assign({
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target,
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
    }, extra);
  }

  function commandForOutcome(a, { finalAmount = a.roll.total, reason = '' } = {}) {
    const p = actors.resources(token(a.source), 'character');
    const pay = {};
    for (const k of ['ap', 'mana']) {
      if (a.price[k] > 0) pay[k] = payments.tempFirst(p[k].current, p[k].temp, a.price[k]);
    }
    if (!Object.keys(pay).length) pay.ap = payments.tempFirst(p.ap.current, p.ap.temp, 0);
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
          sourceName: 'pc',
          targetName: 'Target Creature',
          gmConfirmed: true
        })
      }
    };
  }

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline',
      'actor_spell_list', 'actor_recovery', 'actor_relationship_set'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', server.nextUserId());
    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });
    for (const role of ['owner', 'observer']) {
      const s = server.connect({ token: role });
      await once(s, 'connect');
      const j = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await j;
      if (role === 'owner') owner = s; else observer = s;
    }
    server.setCharacterOwner('cw-char', ownerUid);
    const m = () => room.gameState.maps.default;
    const t = {
      id: 'target',
      name: 'Target Creature',
      creatureId: 'disposable',
      stats: { maxHp: 40, maxMana: 20, maxAP: 10, speed: 30 },
      state: { currentHp: 30, currentMana: 20, currentActionPoints: 10, tempHealth: 2, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    m().tokens.target = t;
    const tr = await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'target' }, snapshotHash: actors.hash(t) });
    assert.equal(tr.success, true, JSON.stringify(tr));
    target = tr.ref;
    m().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'cw-char',
        name: 'Vespera',
        class: 'Chaos Weaver',
        health: { current: 24, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 1,
        tempActionPoints: 1
      },
      state: { conditions: [] }
    };
    const pr = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'cw-char' },
      snapshotHash: actors.hash(m().characterTokens.pc)
    });
    assert.equal(pr.success, true, JSON.stringify(pr));
    pc = pr.ref;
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

  afterEach(async () => {
    while (extraSockets.length) {
      const s = extraSockets.pop();
      try { s.disconnect(); } catch (_) {}
    }
    try { gm.disconnect(); } catch (_) {}
    try { owner.disconnect(); } catch (_) {}
    try { observer.disconnect(); } catch (_) {}
    await server.stop();
  });

  it('compiles and admits both 1d6 (3 contiguous branches: damage/healing/damage) and 2 fair coins under classId chaos_weaver', async () => {
    const diceRec = chaosOutcomeRecord({ name: 'Wyrd Triplet Die' });
    const diceAdm = await admit(diceRec);
    assert.equal(diceAdm.success, true, JSON.stringify(diceAdm));
    const diceEntry = entryFor(diceAdm.definitionRef);
    assert.equal(diceEntry.canonicalDefinition.binding.classId, 'chaos_weaver');
    assert.equal(diceEntry.descriptor.capabilityId, pure.OUTCOME_CAPABILITY);
    assert.equal(diceEntry.descriptor.outcomeTable.mechanic, 'dice');
    assert.equal(diceEntry.descriptor.outcomeTable.spec.sides, 6);
    assert.equal(diceEntry.descriptor.outcomeTable.branches.length, 3);
    assert.deepEqual(
      diceEntry.descriptor.outcomeTable.branches.map((b) => b.effect.kind),
      ['damage', 'healing', 'damage']
    );

    const twoCoinRec = chaosOutcomeRecord({
      name: 'Twin Coin Entropy',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount: 2, coinType: 'standard' },
      entries: [
        { id: 'c1', name: 'Double Flare', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '10', damageType: 'wyrd' } },
        { id: 'c2', name: 'Equilibrium Mend', coinPattern: 'Tie', effectType: 'healing', effectConfig: { healingFormula: '6' } },
        { id: 'c3', name: 'Shadow Toll', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'wyrd' } }
      ],
      ap: 1,
      mana: 2
    });
    const coinAdm = await admit(twoCoinRec);
    assert.equal(coinAdm.success, true, JSON.stringify(coinAdm));
    const coinEntry = entryFor(coinAdm.definitionRef);
    assert.equal(coinEntry.canonicalDefinition.binding.classId, 'chaos_weaver');
    assert.equal(coinEntry.descriptor.capabilityId, pure.OUTCOME_CAPABILITY);
    assert.deepEqual(coinEntry.descriptor.outcomeTable.spec, { count: 2, coinType: 'standard' });
    assert.equal(coinEntry.descriptor.outcomeTable.branches.length, 3);
  });

  it('refuses CARDS (card_rules_unsettled), weighted coins (weighted_coin_unsupported), branch gaps, and unapproved class-payment domains (chaosMayhem, chaosWeaverTiles)', async () => {
    // 1. CARDS refused at compile, admission, and forged approval
    const cardRecord = chaosOutcomeRecord({
      name: 'Unsettled Deck',
      resolutionType: 'CARDS',
      resolutionConfig: { cardCount: 1, deckType: 'standard' },
      entries: [
        { id: 'cd1', name: 'Red', cardPattern: 'Red Cards', effectType: 'damage', effectConfig: { damageFormula: '2d6', damageType: 'wyrd' } },
        { id: 'cd2', name: 'Black', cardPattern: 'Black Cards', effectType: 'healing', effectConfig: { healingFormula: '8' } }
      ]
    });
    assert.equal(randomOutcome.compileOutcomeTable(cardRecord.rollableTable).code, 'card_rules_unsettled');
    const cardCompiled = pure.definitionFromWizard(cardRecord, { roomId: room.id, definitionVersion: 1, classId: 'chaos_weaver' });
    assert.equal(cardCompiled.ok, false);
    const cardAdm = await admit(cardRecord);
    assert.equal(cardAdm.success, false);

    // 2. Weighted coins refused at compile, runtime normalization, and admission
    const weightedRecord = chaosOutcomeRecord({
      name: 'Weighted Coin',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount: 2, coinType: 'weighted' },
      entries: [
        { id: 'w1', name: 'All Heads', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '8', damageType: 'wyrd' } },
        { id: 'w2', name: 'Tie', coinPattern: 'Tie', effectType: 'healing', effectConfig: { healingFormula: '6' } },
        { id: 'w3', name: 'All Tails', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '4', damageType: 'wyrd' } }
      ]
    });
    assert.equal(randomOutcome.compileOutcomeTable(weightedRecord.rollableTable).code, 'weighted_coin_unsupported');
    assert.equal(pure.definitionFromWizard(weightedRecord, { roomId: room.id, definitionVersion: 1, classId: 'chaos_weaver' }).ok, false);
    assert.equal((await admit(weightedRecord)).success, false);
    assert.throws(
      () => randomOutcome.fromCoinFlip({ coinType: 'weighted', coins: [{ result: 'heads' }, { result: 'tails' }] }, 'digital'),
      (err) => err.code === 'weighted_coin_unsupported'
    );

    // 3. Branch gaps refused (1d6 missing face 3, and 2 fair coins missing Tie / 1 head)
    const dieGapRecord = chaosOutcomeRecord({
      name: 'Gap Die',
      entries: [
        { id: 'g1', name: 'Low', range: { min: 1, max: 2 }, effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'wyrd' } },
        { id: 'g2', name: 'High', range: { min: 4, max: 6 }, effectType: 'healing', effectConfig: { healingFormula: '6' } }
      ]
    });
    assert.equal(randomOutcome.compileOutcomeTable(dieGapRecord.rollableTable).code, 'incomplete_outcome_coverage');
    assert.equal(pure.definitionFromWizard(dieGapRecord, { roomId: room.id, definitionVersion: 1, classId: 'chaos_weaver' }).ok, false);
    assert.equal((await admit(dieGapRecord)).success, false);

    const coinGapRecord = chaosOutcomeRecord({
      name: 'Gap Two Coins',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount: 2, coinType: 'standard' },
      entries: [
        { id: 'cg1', name: 'All Heads', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '6', damageType: 'wyrd' } },
        { id: 'cg2', name: 'All Tails', coinPattern: 'All Tails', effectType: 'healing', effectConfig: { healingFormula: '6' } }
      ]
    });
    assert.equal(randomOutcome.compileOutcomeTable(coinGapRecord.rollableTable).code, 'incomplete_outcome_coverage');
    assert.equal((await admit(coinGapRecord)).success, false);

    // 4. Unapproved class-payment domains (chaosMayhem, chaosWeaverTiles) remain unsigned & refused
    assert.equal(classResourceRuntime.getSignedAdapter('chaosMayhem'), null);
    assert.equal(classResourceRuntime.getSignedAdapter('chaosWeaverTiles'), null);
    assert.equal(classResourceRuntime.getCatalogEntryForClass('chaos_weaver').signed, false);

    const validAdm = await admit(chaosOutcomeRecord({ name: 'Chaos Guarded' }));
    assert.equal(validAdm.success, true);
    const validEntry = entryFor(validAdm.definitionRef);
    const validOutcome = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [1] }], constant: 0 });
    const baseApproval = approvalForOutcome(validEntry, validOutcome, [3, 2], 'digital');

    // Forged card payload at approval returns card_rules_unsettled
    const forgedCard = randomOutcome.fromCardDraw({ cards: [{ suit: 'Spades', rank: 'A' }], manual: false }, 'digital');
    const cardApproveAck = await ack(owner, 'actor_spell_approve', { ...baseApproval, approvalId: uuid(), outcome: forgedCard });
    assert.equal(cardApproveAck.success, false);
    assert.equal(cardApproveAck.code, 'card_rules_unsettled');

    for (const domain of ['chaosMayhem', 'chaosWeaverTiles']) {
      // Outcome approvals forbid any non-null classPayment
      const approveAttempt = await ack(owner, 'actor_spell_approve', {
        ...baseApproval,
        approvalId: uuid(),
        classPayment: {
          domain,
          before: { type: domain, current: 2 },
          after: { type: domain, current: 1 },
          price: { cost: 1 }
        }
      });
      assert.equal(approveAttempt.success, false);
      assert.equal(approveAttempt.code, 'invalid_spell_approval');

      // Runtime and direct classPayment consequence routes fail closed with unsupported_class_payment
      assert.throws(
        () => classResourceRuntime.evaluateCast(domain, { before: { type: domain, current: 2 }, price: { cost: 1 } }),
        (err) => err.code === 'unsupported_class_payment'
      );

      const eventCmd = await ack(gm, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        actors: [{
          ref: pc,
          expectedRevision: token(pc).state.actorContract.revision,
          classPayment: {
            mode: 'event',
            domain,
            event: { kind: 'shift', delta: 1 },
            before: { type: domain, current: 2 },
            after: { type: domain, current: 1 }
          }
        }]
      });
      assert.equal(eventCmd.success, false);
      assert.equal(eventCmd.code, 'unsupported_class_payment');
    }
  });

  it('refuses insufficient AP and insufficient Mana with zero spend, unchanged actor revision, and unchanged commitSequence', async () => {
    const highApAdm = await admit(chaosOutcomeRecord({ name: 'Costly AP Spell', ap: 6, mana: 1 }));
    assert.equal(highApAdm.success, true);
    const highManaAdm = await admit(chaosOutcomeRecord({ name: 'Costly Mana Spell', ap: 1, mana: 15 }));
    assert.equal(highManaAdm.success, true);

    const revBefore = token(pc).state.actorContract.revision;
    const seqBefore = actors.ledger(live()).commitSequence;
    const poolsBefore = pools();
    const hpBefore = hp(target);

    const apEntry = entryFor(highApAdm.definitionRef);
    const apOut = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [2] }], constant: 0 });
    const apRefusal = await ack(owner, 'actor_spell_approve', approvalForOutcome(apEntry, apOut, [4, 3], 'digital'));
    assert.equal(apRefusal.success, false);
    assert.equal(apRefusal.code, 'insufficient_resources');

    const manaEntry = entryFor(highManaAdm.definitionRef);
    const manaOut = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [4] }], constant: 0 });
    const manaRefusal = await ack(owner, 'actor_spell_approve', approvalForOutcome(manaEntry, manaOut, [], 'digital'));
    assert.equal(manaRefusal.success, false);
    assert.equal(manaRefusal.code, 'insufficient_resources');

    assert.deepEqual(pools(), poolsBefore);
    assert.deepEqual(hp(target), hpBefore);
    assert.equal(token(pc).state.actorContract.revision, revBefore);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);
  });

  it('executes two full player turns (1d6 digital damage + 2 fair coins physical healing/damage) with single AP/Mana payment and exact replay idempotency', async () => {
    const diceAdm = await admit(chaosOutcomeRecord({ name: 'Wyrd Triplet', ap: 1, mana: 3 }));
    assert.equal(diceAdm.success, true);
    const diceEntry = entryFor(diceAdm.definitionRef);

    const coinAdm = await admit(chaosOutcomeRecord({
      name: 'Twin Fair Flip',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount: 2, coinType: 'standard' },
      entries: [
        { id: 'f1', name: 'Double Flare', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '10', damageType: 'wyrd' } },
        { id: 'f2', name: 'Equilibrium Mend', coinPattern: 'Tie', effectType: 'healing', effectConfig: { healingFormula: '6' } },
        { id: 'f3', name: 'Shadow Snap', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'wyrd' } }
      ],
      ap: 1,
      mana: 2
    }));
    assert.equal(coinAdm.success, true);
    const coinEntry = entryFor(coinAdm.definitionRef);

    // Turn 1 (1d6 digital): d6 = 2 -> Wyrd Fracture (2d6 wyrd damage, faces [4, 3] = 7)
    // Target: 30 HP / 2 temp -> 25 HP / 0 temp.
    // Caster: AP 4+1temp -> 4+0temp; Mana 10+1temp -> 8+0temp (single payment, temp-first).
    const out1 = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [2] }], constant: 0 });
    const a1 = approvalForOutcome(diceEntry, out1, [4, 3], 'digital');
    const apAck1 = await ack(owner, 'actor_spell_approve', a1);
    assert.equal(apAck1.code, 'awaiting_gm');
    const cmd1 = commandForOutcome(a1);
    const res1 = await ack(gm, 'actor_consequence', cmd1);
    assert.equal(res1.success, true, JSON.stringify(res1));
    assert.deepEqual(hp(target), { current: 25, temp: 0 });
    assert.deepEqual(pools(), { ap: 4, tempAp: 0, mana: 8, tempMana: 0 });

    // Exact replay idempotency on Turn 1
    const seqAfter1 = actors.ledger(live()).commitSequence;
    const retryApprove1 = await ack(owner, 'actor_spell_approve', a1);
    assert.equal(retryApprove1.success, true);
    assert.equal(retryApprove1.receipt.commandId, res1.receipt.commandId);

    const retryCmd1 = await ack(gm, 'actor_consequence', cmd1);
    assert.equal(retryCmd1.success, true);
    assert.equal(retryCmd1.receipt.commandId, res1.receipt.commandId);

    const duplicateApprovalClaim = await ack(gm, 'actor_consequence', { ...cmd1, commandId: uuid() });
    assert.equal(duplicateApprovalClaim.success, false);
    assert.equal(duplicateApprovalClaim.code, 'approval_consumed');

    assert.equal(actors.ledger(live()).commitSequence, seqAfter1);
    assert.deepEqual(hp(target), { current: 25, temp: 0 });
    assert.deepEqual(pools(), { ap: 4, tempAp: 0, mana: 8, tempMana: 0 });

    // Turn 2 (2 fair coins physical): ['heads', 'tails'] -> Tie -> Equilibrium Mend (6 healing)
    // Target: 25 HP -> 31 HP. Caster: AP 4 -> 3; Mana 8 -> 6.
    const out2 = randomOutcome.fromCoinFlip({ coinType: 'standard', coins: [{ result: 'heads' }, { result: 'tails' }] }, 'physical');
    const a2 = approvalForOutcome(coinEntry, out2, [], 'physical');
    assert.equal(a2.chosenBranch.label, 'Equilibrium Mend');
    const apAck2 = await ack(owner, 'actor_spell_approve', a2);
    assert.equal(apAck2.code, 'awaiting_gm');
    const cmd2 = commandForOutcome(a2);
    const res2 = await ack(gm, 'actor_consequence', cmd2);
    assert.equal(res2.success, true, JSON.stringify(res2));
    assert.deepEqual(hp(target), { current: 31, temp: 0 });
    assert.deepEqual(pools(), { ap: 3, tempAp: 0, mana: 6, tempMana: 0 });

    // Bonus verification: physical 2-coin damage branch ['tails', 'tails'] -> Shadow Snap (1d6 = 5)
    const out3 = randomOutcome.fromCoinFlip({ coinType: 'standard', coins: [{ result: 'tails' }, { result: 'tails' }] }, 'physical');
    const a3 = approvalForOutcome(coinEntry, out3, [5], 'physical');
    assert.equal(a3.chosenBranch.label, 'Shadow Snap');
    assert.equal((await ack(owner, 'actor_spell_approve', a3)).code, 'awaiting_gm');
    const res3 = await ack(gm, 'actor_consequence', commandForOutcome(a3));
    assert.equal(res3.success, true, JSON.stringify(res3));
    assert.deepEqual(hp(target), { current: 26, temp: 0 });
    assert.deepEqual(pools(), { ap: 2, tempAp: 0, mana: 4, tempMana: 0 });
  });

  it('owner withdraw and GM decline leave pools unchanged, and roomCheckpoint + actor_recovery survive reconnect', async () => {
    const diceAdm = await admit(chaosOutcomeRecord({ name: 'Reversible Surge', ap: 1, mana: 3 }));
    assert.equal(diceAdm.success, true);
    const entry = entryFor(diceAdm.definitionRef);

    const poolsStart = pools();
    const hpStart = hp(target);
    const seqStart = actors.ledger(live()).commitSequence;

    // 1. Owner withdraw leaves pools, HP, and commitSequence unchanged
    const outW = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [1] }], constant: 0 });
    const aWithdraw = approvalForOutcome(entry, outW, [3, 4], 'digital');
    assert.equal((await ack(owner, 'actor_spell_approve', aWithdraw)).code, 'awaiting_gm');
    const wAck = await ack(owner, 'actor_spell_withdraw', { roomId: room.id, approvalId: aWithdraw.approvalId, approval: aWithdraw });
    assert.equal(wAck.success, true);
    assert.equal(wAck.code, 'withdrawn');
    assert.deepEqual(pools(), poolsStart);
    assert.deepEqual(hp(target), hpStart);
    assert.equal(actors.ledger(live()).commitSequence, seqStart);

    // 2. GM decline leaves pools, HP, and commitSequence unchanged
    const outD = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [5] }], constant: 0 });
    const aDecline = approvalForOutcome(entry, outD, [6], 'digital');
    assert.equal((await ack(owner, 'actor_spell_approve', aDecline)).code, 'awaiting_gm');
    const dAck = await ack(gm, 'actor_spell_decline', { roomId: room.id, approvalId: aDecline.approvalId });
    assert.equal(dAck.success, true);
    assert.equal(dAck.code, 'declined');
    assert.deepEqual(pools(), poolsStart);
    assert.deepEqual(hp(target), hpStart);
    assert.equal(actors.ledger(live()).commitSequence, seqStart);

    // 3. Commit one real outcome spell cast, then test roomCheckpoint round-trip & actor_recovery reconnect
    const outCommit = randomOutcome.fromDiceRoll({ mode: 'digital', dice: [{ sides: 6, faces: [6] }], constant: 0 });
    const aCommit = approvalForOutcome(entry, outCommit, [4], 'digital'); // 1d8+2 = 6 wyrd damage
    assert.equal((await ack(owner, 'actor_spell_approve', aCommit)).code, 'awaiting_gm');
    const cmdCommit = commandForOutcome(aCommit);
    const resCommit = await ack(gm, 'actor_consequence', cmdCommit);
    assert.equal(resCommit.success, true, JSON.stringify(resCommit));

    const postCastPools = pools();
    const postCastRevision = token(pc).state.actorContract.revision;

    // Checkpoint encode/decode durability
    const built = checkpoint.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    assert.equal(built.ok, true, built.reason);
    const decoded = checkpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map((d) => [d.mapId, d.data]))
    });
    assert.equal(decoded.ok, true, decoded.reason);
    const hydrated = checkpoint.hydrateSnapshotToGameState(decoded);
    assert.equal(hydrated.actorConsequences.receipts.some((r) => r.commandId === resCommit.receipt.commandId), true);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.actionPoints.current, postCastPools.ap);
    assert.equal(hydrated.maps.default.characterTokens.pc.character.mana.current, postCastPools.mana);

    // Reconnect durability via fresh socket + actor_recovery
    owner.disconnect();
    const reconnectedOwner = server.connect({ token: 'owner' });
    extraSockets.push(reconnectedOwner);
    await once(reconnectedOwner, 'connect');
    const rejoined = once(reconnectedOwner, 'room_joined');
    reconnectedOwner.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await rejoined;

    const recoveryAck = await ack(reconnectedOwner, 'actor_recovery', { roomId: room.id, ref: pc });
    assert.equal(recoveryAck.success, true, JSON.stringify(recoveryAck));
    assert.equal(recoveryAck.recovery.rawToken.character.actionPoints.current, postCastPools.ap);
    assert.equal(recoveryAck.recovery.rawToken.character.mana.current, postCastPools.mana);
    assert.equal(recoveryAck.recovery.rawToken.state.actorContract.revision, postCastRevision);
  });
});
