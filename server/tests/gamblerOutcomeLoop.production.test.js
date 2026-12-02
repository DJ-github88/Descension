const assert = require('assert');
const crypto = require('crypto');

const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const checkpoint = require('../services/roomCheckpoint');
const roomAccess = require('../services/roomAccessService');
const classResourceRuntime = require('../shared/services/classResourceRuntime');
const pure = require('../shared/services/authoredAbility');
const randomOutcome = require('../shared/services/randomOutcome');

const GAMBLER_CARDS = Object.freeze([
  '1C', '2C', '3C', '4C', '5C',
  '1S', '2S', '3S', '4S', '5S',
  '1H', '2H', '3H', '4H', '5H',
  '1D', '2D', '3D', '4D', '5D',
]);

function makeInitialGamblerClassResource() {
  return {
    type: 'gambler-hand',
    current: 3,
    max: 7,
    state: {
      version: 1,
      type: 'gambler-hand',
      fortune: 3,
      escrow: 0,
      pending: null,
      cards: {
        hand: GAMBLER_CARDS.slice(0, 5),
        deck: GAMBLER_CARDS.slice(5),
        discard: [],
        'pending-wager': [],
      },
    },
  };
}

function emitAck(socket, event, payload, label = '') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ack on ${event}${label ? ` (${label})` : ''}`)), 5000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timeout waiting for event ${event}`));
    }, 5000);
    function onEvent(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(payload);
    }
    socket.on(event, onEvent);
  });
}

function buildWizardOutcomeRecord({
  id = crypto.randomUUID(),
  name = 'Two-Coin Wager',
  description = 'Flip two fair coins and resolve the matching fate.',
  ap = 1,
  mana = 2,
  rollableTable,
}) {
  const targetingConfig = {
    targetingType: 'single',
    rangeType: 'ranged',
    rangeDistance: 30,
    maxTargets: 1,
    targetRestrictions: ['any'],
    selectionMethod: 'manual',
    movementBehavior: 'static',
  };
  const resourceCost = {
    actionPoints: ap,
    mana,
    components: [],
    resourceTypes: ['actionPoints', 'mana'],
    resourceValues: { actionPoints: ap, mana },
  };
  const draft = {
    id,
    authoredDefinitionId: id,
    name,
    description,
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'Fate' },
    effectTypes: [],
    effectsMap: {},
    targetingConfig,
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    resourceCost,
    mechanicsConfig: {
      cards: null,
      combos: null,
      coins: null,
      stateRequirements: [],
      stateOptions: { thresholds: [] },
    },
    rollableTable,
  };
  return {
    ...draft,
    authoredDraft: draft,
  };
}

function twoCoinTable() {
  return {
    enabled: true,
    name: 'Two-Coin Odds',
    resolutionType: 'COINS',
    resolutionConfig: { coinCount: 2, coinType: 'standard' },
    entries: [
      {
        name: 'Double Heads',
        coinPattern: 'All Heads',
        effectType: 'damage',
        effectConfig: { damageFormula: '2d6', damageType: 'wyrd' },
      },
      {
        name: 'Split Odd',
        coinPattern: 'Tie',
        effectType: 'healing',
        effectConfig: { healingFormula: '6' },
      },
      {
        name: 'Double Tails',
        coinPattern: 'All Tails',
        effectType: 'damage',
        effectConfig: { damageFormula: '1d4', damageType: 'wyrd' },
      },
    ],
  };
}

function singleDieTable() {
  return {
    enabled: true,
    name: 'House Die Odds',
    resolutionType: 'DICE',
    resolutionConfig: { diceType: 'd6' },
    entries: [
      {
        name: 'Low House Edge',
        range: { min: 1, max: 3 },
        effectType: 'damage',
        effectConfig: { damageFormula: '2d4', damageType: 'wyrd' },
      },
      {
        name: 'High House Payoff',
        range: { min: 4, max: 6 },
        effectType: 'healing',
        effectConfig: { healingFormula: '8' },
      },
    ],
  };
}

describe('Gambler Signed Outcome Loop & Fail-Closed Production Suite', function () {
  this.timeout(15000);

  let server;
  let roomId;
  let gm;
  let owner;
  let observer;

  const coinSpellId = crypto.randomUUID();
  const dieSpellId = crypto.randomUUID();
  const expensiveSpellId = crypto.randomUUID();
  const cardsSpellId = crypto.randomUUID();
  const weightedSpellId = crypto.randomUUID();

  let ownerUid;
  let observerUid;
  let gmUid;
  const characterId = 'char-gambler-1';
  const tokenId = 'token-gambler-1';
  const creatureTokenId = 'token-foe-1';
  const mapId = 'map-1';

  let gamblerRef;
  let foeRef;

  function buildOutcomeApproval({ room, entry, outcome, branchIndex, roll, price }) {
    return {
      version: 1,
      roomId,
      approvalId: crypto.randomUUID(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: gamblerRef,
      target: foeRef,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.OUTCOME_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: 'outcome',
        damageTypes: [],
      },
      outcome,
      chosenBranch: entry.canonicalDefinition.outcomeTable.branches[branchIndex],
      roll,
      price,
      classPayment: null,
    };
  }

  function buildOutcomeCommitCommand({
    room,
    approval,
    approveAck,
    expectedSourceRevision,
    expectedTargetRevision,
    currentAp,
    currentMana,
    currentHp,
  }) {
    const branch = approval.chosenBranch;
    const expectedSource = {};
    if (approval.price.ap > 0) expectedSource.ap = { current: Math.max(0, currentAp - approval.price.ap), temp: 0 };
    if (approval.price.mana > 0) expectedSource.mana = { current: Math.max(0, currentMana - approval.price.mana), temp: 0 };
    if (!Object.keys(expectedSource).length) expectedSource.ap = { current: currentAp, temp: 0 };
    const finalAmount = approval.roll.total;
    const nextHp = branch.effect.kind === 'healing'
      ? Math.min(40, currentHp + finalAmount)
      : Math.max(0, currentHp - finalAmount);
    return {
      version: 1,
      roomId,
      commandId: crypto.randomUUID(),
      actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence,
      source: approval.source,
      target: approval.target,
      approval: { approvalId: approval.approvalId, contentHash: approveAck.contentHash },
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: pure.OUTCOME_CAPABILITY,
          approvalId: approval.approvalId,
          gmConfirmed: true,
          outcome: approval.outcome,
          chosenBranch: branch,
          roll: approval.roll,
          kind: branch.effect.kind,
          ...(branch.effect.damageTypes ? { damageTypes: branch.effect.damageTypes } : {}),
        }),
        finalAmount,
        adjustmentReason: '',
      },
      actors: [
        {
          ref: approval.source,
          expectedRevision: expectedSourceRevision,
          finalResources: expectedSource,
        },
        {
          ref: approval.target,
          expectedRevision: expectedTargetRevision,
          finalResources: { hp: { current: nextHp, temp: 0 } },
        },
      ],
    };
  }

  async function setupRoom() {
    const firebaseBatchWriter = new FirebaseBatchWriter(null);
    server = createProductionStackServer({ firebaseBatchWriter });
    await server.start();

    gmUid = server.nextUserId('gm');
    ownerUid = server.nextUserId('owner');
    observerUid = server.nextUserId('observer');

    server.registerAuthToken('tok-gm', gmUid);
    server.registerAuthToken('tok-owner', ownerUid);
    server.registerAuthToken('tok-observer', observerUid);
    server.setCharacterOwner(characterId, ownerUid);

    roomId = `gambler-room-${crypto.randomUUID().slice(0, 8)}`;

    const gamblerToken = {
      id: tokenId,
      name: 'Vesper',
      mapId,
      ownerUserId: ownerUid,
      characterId,
      position: { x: 100, y: 100 },
      state: {
        conditions: [],
      },
      character: {
        id: characterId,
        name: 'Vesper',
        class: 'Gambler',
        ownerUid,
        health: { current: 40, max: 40 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        stats: {
          maxHealth: 40,
          currentHealth: 40,
          maxMana: 20,
          mana: 20,
          maxActionPoints: 4,
          actionPoints: 4,
        },
        classResource: makeInitialGamblerClassResource(),
      },
    };

    const foeToken = {
      id: creatureTokenId,
      name: 'Gilded Gargoyle',
      creatureId: 'creature-gargoyle',
      mapId,
      position: { x: 200, y: 100 },
      state: {
        currentHp: 40,
        maxHp: 40,
        currentMana: 0,
        maxMana: 0,
        currentActionPoints: 2,
        maxAP: 2,
        maxActionPoints: 2,
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        conditions: [],
      },
    };

    gm = server.connect({ token: 'tok-gm' });
    owner = server.connect({ token: 'tok-owner' });
    observer = server.connect({ token: 'tok-observer' });

    await Promise.all([
      waitForEvent(gm, 'connect'),
      waitForEvent(owner, 'connect'),
      waitForEvent(observer, 'connect'),
    ]);

    const room = await server.seedRoom(gm.id, {
      persistentRoomId: roomId,
      gmName: 'GM',
      gmUserId: gmUid,
      members: [gmUid, ownerUid, observerUid],
      initialGameState: {
        defaultMapId: mapId,
        maps: {
          [mapId]: {
            id: mapId,
            characterTokens: { [tokenId]: gamblerToken },
            tokens: { [creatureTokenId]: foeToken },
            gridItems: {},
          },
        },
        characterTokens: { [tokenId]: gamblerToken },
        tokens: { [creatureTokenId]: foeToken },
        gridItems: {},
      },
    });
    roomId = room.id;

    const ownerJoin = waitForEvent(owner, 'room_joined');
    owner.emit('join_room', {
      roomId,
      playerName: 'Vesper',
      isGM: false,
      playerId: 'player-owner',
      character: { id: characterId, name: 'Vesper', class: 'Gambler' },
    });
    await ownerJoin;

    const observerJoin = waitForEvent(observer, 'room_joined');
    observer.emit('join_room', {
      roomId,
      playerName: 'Watcher',
      isGM: false,
      playerId: 'player-observer',
    });
    await observerJoin;

    const bindOwnerRes = await emitAck(owner, 'actor_bind', {
      roomId,
      ref: { kind: 'character', roomId, mapId, tokenId, characterId, ownerUid },
      snapshotHash: actors.hash(server.rooms.get(roomId).gameState.maps[mapId].characterTokens[tokenId]),
    }, 'bindOwner');
    assert.strictEqual(bindOwnerRes.success, true, `bindOwnerRes failed: ${JSON.stringify(bindOwnerRes)}`);

    const bindFoeRes = await emitAck(gm, 'actor_bind', {
      roomId,
      ref: { kind: 'creature', roomId, mapId, tokenId: creatureTokenId },
      snapshotHash: actors.hash(server.rooms.get(roomId).gameState.maps[mapId].tokens[creatureTokenId]),
    }, 'bindFoe');
    assert.strictEqual(bindFoeRes.success, true, `bindFoeRes failed: ${JSON.stringify(bindFoeRes)}`);

    gamblerRef = {
      kind: 'character',
      roomId,
      mapId,
      tokenId,
      characterId,
      ownerUid,
      instanceId: server.rooms.get(roomId).gameState.maps[mapId].characterTokens[tokenId].state.actorContract.instanceId,
    };
    foeRef = {
      kind: 'creature',
      roomId,
      mapId,
      tokenId: creatureTokenId,
      instanceId: server.rooms.get(roomId).gameState.maps[mapId].tokens[creatureTokenId].state.actorContract.instanceId,
    };

    return room;
  }

  async function admitGamblerSpell({ id, name, rollableTable, ap = 1, mana = 2, expectedRegistryRevision = 0 }) {
    const record = buildWizardOutcomeRecord({ id, name, rollableTable, ap, mana });
    const res = await emitAck(gm, 'actor_authored_admit', {
      roomId,
      requestId: crypto.randomUUID(),
      expectedRegistryRevision,
      record,
      definitionVersion: 1,
      classId: 'gambler',
    }, `admit:${name}`);
    assert.strictEqual(res.success, true, `Expected admit to succeed for ${id}: ${JSON.stringify(res)}`);
    const entry = res.entries.find((e) => e.definitionRef.definitionId === id);
    assert.ok(entry, `Admitted entry ${id} must be listed`);
    assert.strictEqual(entry.canonicalDefinition.binding.classId, 'gambler');
    assert.strictEqual(entry.descriptor.capabilityId, randomOutcome.CAPABILITY);
    return { res, entry };
  }

  afterEach(async () => {
    for (const s of [gm, owner, observer]) {
      if (s && s.connected) s.disconnect();
    }
    gm = null;
    owner = null;
    observer = null;
    if (server) {
      await server.stop();
      server = null;
    }
  });

  it('compiles and admits fair-coin (2 coins) and single-die (1d6) spells under classId gambler', async () => {
    await setupRoom();

    const coinAdmit = await admitGamblerSpell({
      id: coinSpellId,
      name: 'Two-Coin Wager',
      rollableTable: twoCoinTable(),
      ap: 1,
      mana: 2,
      expectedRegistryRevision: 0,
    });
    assert.strictEqual(coinAdmit.entry.canonicalDefinition.outcomeTable.mechanic, 'coin');
    assert.strictEqual(coinAdmit.entry.canonicalDefinition.outcomeTable.spec.count, 2);
    assert.strictEqual(coinAdmit.entry.canonicalDefinition.outcomeTable.spec.coinType, 'standard');

    const dieAdmit = await admitGamblerSpell({
      id: dieSpellId,
      name: 'House Die Cast',
      rollableTable: singleDieTable(),
      ap: 1,
      mana: 1,
      expectedRegistryRevision: coinAdmit.res.revision,
    });
    assert.strictEqual(dieAdmit.entry.canonicalDefinition.outcomeTable.mechanic, 'dice');
    assert.strictEqual(dieAdmit.entry.canonicalDefinition.outcomeTable.spec.sides, 6);
  });

  it('fails closed on CARDS, weighted coins, and unapproved gamblerHand / gamblerWager class payments', async () => {
    const room = await setupRoom();

    // 1. CARDS at compile time + admit time
    const cardRecord = buildWizardOutcomeRecord({
      id: cardsSpellId,
      name: 'Unsettled Card Draw',
      rollableTable: {
        enabled: true,
        name: 'Card Table',
        resolutionType: 'CARDS',
        resolutionConfig: { drawCount: 1 },
        entries: [
          { name: 'Spade Draw', cardPattern: 'Spades', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'wyrd' } },
          { name: 'Heart Draw', cardPattern: 'Hearts', effectType: 'healing', effectConfig: { healingFormula: '4' } },
        ],
      },
    });
    const cardTableCheck = randomOutcome.compileOutcomeTable(cardRecord.rollableTable);
    assert.strictEqual(cardTableCheck.ok, false);
    assert.strictEqual(cardTableCheck.code, 'card_rules_unsettled');

    const cardAdmitRes = await emitAck(gm, 'actor_authored_admit', {
      roomId,
      requestId: crypto.randomUUID(),
      expectedRegistryRevision: 0,
      record: cardRecord,
      definitionVersion: 1,
      classId: 'gambler',
    }, 'admit-cards');
    assert.strictEqual(cardAdmitRes.success, false);
    assert.match(String(cardAdmitRes.error || cardAdmitRes.message || cardAdmitRes.code), /card draw outcome|unsettled/i);

    // Also fail-closed if a card random-outcome envelope is supplied to validateSettledOutcome
    const cardEnvelope = randomOutcome.fromCardDraw({ cards: [{ suit: 'Spades', rank: 'A' }] }, 'physical', 'test');
    assert.throws(() => randomOutcome.validateSettledOutcome(cardEnvelope), (err) => err.code === 'card_rules_unsettled');

    // 2. Weighted coins at compile time + admit time
    const weightedRecord = buildWizardOutcomeRecord({
      id: weightedSpellId,
      name: 'Loaded Coin Flip',
      rollableTable: {
        enabled: true,
        name: 'Loaded Table',
        resolutionType: 'COINS',
        resolutionConfig: { coinCount: 2, coinType: 'weighted' },
        entries: [
          { name: 'Heads', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'wyrd' } },
          { name: 'Split', coinPattern: 'Tie', effectType: 'healing', effectConfig: { healingFormula: '2' } },
          { name: 'Tails', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '1d4', damageType: 'wyrd' } },
        ],
      },
    });
    const weightedCheck = randomOutcome.compileOutcomeTable(weightedRecord.rollableTable);
    assert.strictEqual(weightedCheck.ok, false);
    assert.strictEqual(weightedCheck.code, 'weighted_coin_unsupported');

    const weightedAdmitRes = await emitAck(gm, 'actor_authored_admit', {
      roomId,
      requestId: crypto.randomUUID(),
      expectedRegistryRevision: 0,
      record: weightedRecord,
      definitionVersion: 1,
      classId: 'gambler',
    }, 'admit-weighted');
    assert.strictEqual(weightedAdmitRes.success, false);
    assert.match(String(weightedAdmitRes.error || weightedAdmitRes.message || weightedAdmitRes.code), /weighted coins/i);

    // 3. Unapproved class-payment domains: gamblerHand (signed:false) & gamblerWager (not registered)
    assert.strictEqual(Boolean(classResourceRuntime.getCatalogEntryForClass('gambler')?.signed), false);
    assert.strictEqual(classResourceRuntime.getSignedAdapter('gamblerHand'), null);
    assert.throws(() => payments.validateValue('gamblerHand', { fortune: 2 }), (err) => err.code === 'unsupported_class_payment');
    assert.throws(() => payments.validateValue('gamblerWager', { escrow: 1 }), (err) => err.code === 'unsupported_class_payment');

    for (const domain of ['gamblerHand', 'gamblerWager']) {
      const syncRes = await emitAck(gm, 'actor_consequence', {
        version: 1,
        roomId,
        commandId: crypto.randomUUID(),
        actionEpoch: actors.epoch(room),
        baseCommitSequence: actors.ledger(room).commitSequence,
        actors: [
          {
            ref: gamblerRef,
            expectedRevision: 0,
            classPayment: {
              mode: 'sync',
              before: null,
              after: { domain, value: { fortune: 2 } },
            },
          },
        ],
      }, `sync-${domain}`);
      assert.strictEqual(syncRes.success, false);
      assert.strictEqual(syncRes.code, 'unsupported_class_payment');
    }
    assert.strictEqual(actors.ledger(room).commitSequence, 0);
  });

  it('refuses insufficient AP/Mana without spend or revision bump', async () => {
    const room = await setupRoom();
    const { entry } = await admitGamblerSpell({
      id: expensiveSpellId,
      name: 'High-Stakes Flip',
      rollableTable: twoCoinTable(),
      ap: 9,
      mana: 25,
      expectedRegistryRevision: 0,
    });

    const outcome = randomOutcome.fromCoinFlip(['heads', 'heads'], 'digital', 'server-test');
    const approvalPayload = buildOutcomeApproval({
      room,
      entry,
      outcome,
      branchIndex: 0,
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [3, 4] }], constant: 0, total: 7, reading: '2d6' },
      price: { ap: 9, mana: 25 },
    });
    const approvalRes = await emitAck(owner, 'actor_spell_approve', approvalPayload, 'insufficient');
    assert.strictEqual(approvalRes.success, false);
    assert.strictEqual(approvalRes.code, 'insufficient_resources');

    const gamblerToken = actors.locate(room, gamblerRef).token;
    assert.strictEqual(gamblerToken.character.actionPoints.current, 4);
    assert.strictEqual(gamblerToken.character.mana.current, 20);
    assert.strictEqual(gamblerToken.state.actorContract.revision, 0);
    assert.strictEqual(actors.ledger(room).commitSequence, 0);
  });

  it('runs a full fair-coin turn, commit delta, replay idempotency, and post-consume rejection', async () => {
    const room = await setupRoom();
    const { entry, res: admitRes } = await admitGamblerSpell({
      id: coinSpellId,
      name: 'Two-Coin Wager',
      rollableTable: twoCoinTable(),
      ap: 1,
      mana: 2,
      expectedRegistryRevision: 0,
    });

    const outcome = randomOutcome.fromCoinFlip(['heads', 'heads'], 'digital', 'server-test');
    const approvalPayload = buildOutcomeApproval({
      room,
      entry,
      outcome,
      branchIndex: 0,
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [5, 4] }], constant: 0, total: 9, reading: '2d6' },
      price: { ap: 1, mana: 2 },
    });

    const approveAck = await emitAck(owner, 'actor_spell_approve', approvalPayload, 'approve-coin');
    assert.strictEqual(approveAck.success, false, `approveAck: ${JSON.stringify(approveAck)}`);
    assert.strictEqual(approveAck.code, 'awaiting_gm');
    assert.strictEqual(approveAck.approvalId, approvalPayload.approvalId);

    // Zero pre-spend before GM commit
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.actionPoints.current, 4);
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.mana.current, 20);
    assert.strictEqual(actors.locate(room, foeRef).token.state.currentHp, 40);

    // GM commits the outcome branch consequence
    const commitPayload = buildOutcomeCommitCommand({
      room,
      approval: approvalPayload,
      approveAck,
      expectedSourceRevision: 0,
      expectedTargetRevision: 0,
      currentAp: 4,
      currentMana: 20,
      currentHp: 40,
    });

    const commitAck = await emitAck(gm, 'actor_consequence', commitPayload, 'commit-coin');
    assert.strictEqual(commitAck.success, true, `commitAck: ${JSON.stringify(commitAck)}`);
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.actionPoints.current, 3);
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.mana.current, 18);
    assert.strictEqual(actors.locate(room, foeRef).token.state.currentHp, 31);
    const seqAfterCoin = actors.ledger(room).commitSequence;
    assert.strictEqual(seqAfterCoin, 1);

    // Replay idempotency on both actor_spell_approve & actor_consequence
    const approveReplay = await emitAck(owner, 'actor_spell_approve', approvalPayload, 'approve-replay');
    assert.strictEqual(approveReplay.success, true);
    assert.strictEqual(approveReplay.receipt.commitSequence, seqAfterCoin);

    const commitReplay = await emitAck(gm, 'actor_consequence', commitPayload, 'commit-replay');
    assert.strictEqual(commitReplay.success, true);
    assert.strictEqual(commitReplay.receipt.commitSequence, seqAfterCoin);
    assert.strictEqual(actors.locate(room, foeRef).token.state.currentHp, 31);

    // Consumed approval rejects new commandId with approval_consumed
    const doubleCommit = await emitAck(gm, 'actor_consequence', {
      ...commitPayload,
      commandId: crypto.randomUUID(),
      baseCommitSequence: seqAfterCoin,
      actors: [
        { ref: gamblerRef, expectedRevision: 1, finalResources: { ap: { current: 2, temp: 0 }, mana: { current: 16, temp: 0 } } },
        { ref: foeRef, expectedRevision: 1, finalResources: { hp: { current: 22, temp: 0 } } },
      ],
    }, 'double-commit');
    assert.strictEqual(doubleCommit.success, false);
    assert.strictEqual(doubleCommit.code, 'approval_consumed');

    // Also run the single-die (1d6) healing branch through full commit
    const dieAdmit = await admitGamblerSpell({
      id: dieSpellId,
      name: 'House Die Cast',
      rollableTable: singleDieTable(),
      ap: 1,
      mana: 1,
      expectedRegistryRevision: admitRes.revision,
    });
    const dieOutcome = randomOutcome.fromDiceRoll({
      mode: 'digital',
      dice: [{ sides: 6, faces: [5] }],
      constant: 0,
    }, 'server-test');
    const dieApproval = buildOutcomeApproval({
      room,
      entry: dieAdmit.entry,
      outcome: dieOutcome,
      branchIndex: 1,
      roll: { mode: 'deterministic', dice: [], constant: 8, total: 8, reading: '8' },
      price: { ap: 1, mana: 1 },
    });
    const dieApproveAck = await emitAck(owner, 'actor_spell_approve', dieApproval, 'approve-die');
    assert.strictEqual(dieApproveAck.code, 'awaiting_gm');
    const dieCommitAck = await emitAck(gm, 'actor_consequence', buildOutcomeCommitCommand({
      room,
      approval: dieApproval,
      approveAck: dieApproveAck,
      expectedSourceRevision: 1,
      expectedTargetRevision: 1,
      currentAp: 3,
      currentMana: 18,
      currentHp: 31,
    }), 'commit-die');
    assert.strictEqual(dieCommitAck.success, true, `dieCommitAck: ${JSON.stringify(dieCommitAck)}`);
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.actionPoints.current, 2);
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.mana.current, 17);
    assert.strictEqual(actors.locate(room, foeRef).token.state.currentHp, 39);
  });

  it('supports owner withdraw and GM decline with zero spend and zero target delta', async () => {
    const room = await setupRoom();
    const { entry } = await admitGamblerSpell({
      id: coinSpellId,
      name: 'Two-Coin Wager',
      rollableTable: twoCoinTable(),
      ap: 1,
      mana: 2,
      expectedRegistryRevision: 0,
    });

    // 1. Owner withdraw
    const withdrawApproval = buildOutcomeApproval({
      room,
      entry,
      outcome: randomOutcome.fromCoinFlip(['heads', 'tails'], 'digital', 'server-test'),
      branchIndex: 1,
      roll: { mode: 'deterministic', dice: [], constant: 6, total: 6, reading: '6' },
      price: { ap: 1, mana: 2 },
    });
    const firstApprove = await emitAck(owner, 'actor_spell_approve', withdrawApproval, 'approve-withdraw');
    assert.strictEqual(firstApprove.code, 'awaiting_gm');

    const withdrawAck = await emitAck(owner, 'actor_spell_withdraw', {
      roomId,
      approvalId: withdrawApproval.approvalId,
    }, 'withdraw');
    assert.strictEqual(withdrawAck.success, true);
    assert.strictEqual(withdrawAck.code, 'withdrawn');

    const commitAfterWithdraw = await emitAck(gm, 'actor_consequence', buildOutcomeCommitCommand({
      room,
      approval: withdrawApproval,
      approveAck: firstApprove,
      expectedSourceRevision: 0,
      expectedTargetRevision: 0,
      currentAp: 4,
      currentMana: 20,
      currentHp: 40,
    }), 'commit-after-withdraw');
    assert.strictEqual(commitAfterWithdraw.success, false);
    assert.strictEqual(commitAfterWithdraw.code, 'approval_withdrawn');

    // 2. GM decline
    const declineApproval = buildOutcomeApproval({
      room,
      entry,
      outcome: randomOutcome.fromCoinFlip(['tails', 'tails'], 'digital', 'server-test'),
      branchIndex: 2,
      roll: { mode: 'digital', dice: [{ sides: 4, faces: [4] }], constant: 0, total: 4, reading: '1d4' },
      price: { ap: 1, mana: 2 },
    });
    const secondApprove = await emitAck(owner, 'actor_spell_approve', declineApproval, 'approve-decline');
    assert.strictEqual(secondApprove.code, 'awaiting_gm');

    const declineAck = await emitAck(gm, 'actor_spell_decline', {
      roomId,
      approvalId: declineApproval.approvalId,
    }, 'decline');
    assert.strictEqual(declineAck.success, true);
    assert.strictEqual(declineAck.code, 'declined');

    assert.strictEqual(actors.locate(room, gamblerRef).token.character.actionPoints.current, 4);
    assert.strictEqual(actors.locate(room, gamblerRef).token.character.mana.current, 20);
    assert.strictEqual(actors.locate(room, foeRef).token.state.currentHp, 40);
    assert.strictEqual(actors.ledger(room).commitSequence, 0);
  });

  it('survives roomCheckpoint round-trip, reconnect room_joined projection, and owner-only actor_recovery', async () => {
    const room = await setupRoom();
    const { entry } = await admitGamblerSpell({
      id: coinSpellId,
      name: 'Two-Coin Wager',
      rollableTable: twoCoinTable(),
      ap: 1,
      mana: 2,
      expectedRegistryRevision: 0,
    });

    const approval = buildOutcomeApproval({
      room,
      entry,
      outcome: randomOutcome.fromCoinFlip(['heads', 'heads'], 'digital', 'server-test'),
      branchIndex: 0,
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [6, 5] }], constant: 0, total: 11, reading: '2d6' },
      price: { ap: 1, mana: 2 },
    });
    const approveAck = await emitAck(owner, 'actor_spell_approve', approval, 'approve-checkpoint');
    assert.strictEqual(approveAck.code, 'awaiting_gm');

    const commitAck = await emitAck(gm, 'actor_consequence', buildOutcomeCommitCommand({
      room,
      approval,
      approveAck,
      expectedSourceRevision: 0,
      expectedTargetRevision: 0,
      currentAp: 4,
      currentMana: 20,
      currentHp: 40,
    }), 'commit-checkpoint');
    assert.strictEqual(commitAck.success, true);

    // 1. Canonical roomCheckpoint round-trip preserves registry, receipt, HP/AP/Mana, and raw gambler-hand state
    const built = checkpoint.buildCheckpointDocuments({ roomId, gameState: room.gameState, revision: 1 });
    assert.strictEqual(built.ok, true);
    const mapDocsById = {};
    for (const doc of built.maps) {
      mapDocsById[doc.mapId] = doc.data;
    }
    const decoded = checkpoint.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById,
    });
    assert.strictEqual(decoded.ok, true);
    const hydrated = checkpoint.hydrateSnapshotToGameState(decoded);
    assert.strictEqual(hydrated.actorConsequences.commitSequence, 1);
    assert.strictEqual(hydrated.maps[mapId].characterTokens[tokenId].character.mana.current, 18);
    assert.strictEqual(hydrated.maps[mapId].tokens[creatureTokenId].state.currentHp, 29);
    assert.deepStrictEqual(
      hydrated.maps[mapId].characterTokens[tokenId].character.classResource.state.cards.hand,
      GAMBLER_CARDS.slice(0, 5),
    );
    assert.strictEqual(installed.list({ id: roomId, gameState: hydrated }).entries.length, 1);

    // 2. Observer cannot recover private Gambler raw state; owner can
    const observerRecovery = await emitAck(observer, 'actor_recovery', { roomId, ref: gamblerRef }, 'observer-recovery');
    assert.strictEqual(observerRecovery.success, false);
    assert.strictEqual(observerRecovery.code, 'forbidden');

    const ownerRecovery = await emitAck(owner, 'actor_recovery', { roomId, ref: gamblerRef }, 'owner-recovery');
    assert.strictEqual(ownerRecovery.success, true);
    assert.deepStrictEqual(
      ownerRecovery.recovery.rawToken.character.classResource.state.cards.hand,
      GAMBLER_CARDS.slice(0, 5),
    );

    // 3. Disconnect & reconnect projects scrubbed public token state (without raw private card array) + updated HP/AP/Mana
    owner.disconnect();
    const reconnectedOwner = server.connect({ token: 'tok-owner' });
    await waitForEvent(reconnectedOwner, 'connect');
    const joinedPromise = waitForEvent(reconnectedOwner, 'room_joined');
    reconnectedOwner.emit('join_room', {
      roomId,
      playerName: 'Vesper',
      isGM: false,
      playerId: 'player-owner-reconnected',
      character: { id: characterId, name: 'Vesper', class: 'Gambler' },
    });
    const joinedPayload = await joinedPromise;
    reconnectedOwner.disconnect();

    const projectedGambler = joinedPayload.room.gameState.maps[mapId].characterTokens[tokenId];
    assert.strictEqual(projectedGambler.character.actionPoints.current, 3);
    assert.strictEqual(projectedGambler.character.mana.current, 18);
    assert.strictEqual(projectedGambler.character.classResource.state, undefined);
    assert.strictEqual(projectedGambler.character.classResource.type, 'gambler-hand');

    const observerProjected = roomAccess.projectGameStateForClient(room.gameState, { isGM: false, userId: observerUid });
    assert.strictEqual(observerProjected.maps[mapId].characterTokens[tokenId].character.classResource.state, undefined);
  });
});
