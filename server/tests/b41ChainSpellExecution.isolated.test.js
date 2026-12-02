/**
 * MYTHRILL B41 — First Playable Chain Spell End-to-End Isolated Verification
 *
 * Runs on the ACTUAL signed `PROP-CHAIN-1` policy shipped in `chainPropagationPolicy.js`. No test loader, no policy swap:
 * the suite refuses to run if the loader is active or the shipped policy is not the signed one.
 *
 * Proves one Wizard-authored Chain spell from sharing (B45 saved settings) through settlement:
 *   1. Reaches 3 legal enemies (`[foe1, foe2, foe3]`) for ONE roll and ONE upfront payment (temp AP/mana first).
 *   2. Applies falloff from the ORIGINAL roll, rounded down once (floor(roll x (1 - decay)^hop)), then settles each target's own
 *      defenses and temp HP first, atomically.
 *   3. Excludes a closer hidden enemy cleanly without leaking hidden identity/name/wording.
 *   4. A primary MISS stops the chain (nothing applied, price paid once); a hit that temporary HP fully absorbs still continues.
 *   5. Requests fresh approval (`owner_reapproval_required`) when target order changes before GM confirmation,
 *      with 0 AP/mana spent and 0 HP changed, then settles cleanly after owner re-approval with the same dice.
 *   6. Everything outside the signed scope (four jumps, farthest/lowest/highest HP, healing, ally/any) is refused at admission with
 *      zero state change, while the older draft still round-trips through export/import with its settings intact.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');

const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const pure = require('../shared/services/authoredAbility');
const chainPropagation = require('../shared/services/chainPropagation');
const chainPolicy = require('../shared/services/chainPropagationPolicy');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(`ACK timeout for ${e}`)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

/** Mirrors B45's canonical Wizard-saved Chain spell shape, exported & re-imported (shared). */
function buildAndShareWizardChainSpell({
  id = uuid(),
  name = 'Arcane Chain',
  formula = '2d6',
  damageTypes = ['storm'],
  rangeDistance = 30,
  behavior = 'nearest',
  count = 2,
  hopRange = 20,
  decay = 0,
  restriction = 'enemy',
  ap = 1,
  mana = 4
} = {}) {
  const propagation = {
    method: 'chain',
    behavior,
    parameters: {
      count,
      range: hopRange,
      decay,
      secondaryRadius: 10,
      spreadRate: 5,
      forkCount: 3
    }
  };
  const draft = {
    name,
    description: 'B45-saved Wizard Chain spell.',
    level: 2,
    spellType: 'ACTION',
    resolution: 'DICE',
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    typeConfig: { school: damageTypes[0], icon: 'Lightning/Lightning Bolt', castTimeType: 'IMMEDIATE', tags: [] },
    damageConfig: {
      damageType: 'direct',
      formula,
      elementType: damageTypes[0],
      damageTypes,
      resolution: 'DICE'
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance,
      targetRestrictions: [restriction],
      maxTargets: 1,
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      aoeShape: 'circle',
      aoeType: 'sphere',
      aoeParameters: {},
      movementBehavior: 'static'
    },
    propagation: actors.clone(propagation),
    resourceCost: { actionPoints: ap, mana, components: [] },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    durationConfig: { durationType: 'instant' }
  };

  const savedOnAccountA = {
    ...actors.clone(draft),
    authoredDefinitionId: id,
    authoredDraft: actors.clone(draft),
    serializedData: JSON.stringify(draft)
  };

  // Simulate JSON share export from Account A -> import into Account B
  const exportedJson = JSON.stringify({
    version: '1.0',
    spells: [savedOnAccountA],
    categories: []
  });
  const importedOnB = JSON.parse(exportedJson).spells[0];
  return importedOnB;
}

describe('MYTHRILL B41 — First Playable Chain Spell (PROP-CHAIN-1 Isolated Proof)', function () {
  this.timeout(30000);

  let server, room, gm, owner, observer, writer, gmUid, ownerUid;
  let pc, foe1, foe2, foe3, foeHidden, ally, foeOutOfHop;

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => token(ref).state.actorContract.revision;

  before(() => {
    assert.equal(process[Symbol.for('mythrill.chainPropagationTestLoader')], undefined, 'This proof must run on the shipped policy, without the test loader.');
    assert.equal(chainPolicy.approved(), true);
    assert.equal(chainPolicy.POLICY.creatorApproval.reference, 'PROP-CHAIN-1');
    assert.equal(chainPolicy.POLICY.creatorApproval.testOnly, undefined);
  });

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_relationship_set'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', server.nextUserId());

    gm = server.connect({ token: 'gm' }); await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });
    owner = server.connect({ token: 'owner' }); await once(owner, 'connect');
    const oj = once(owner, 'room_joined'); owner.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' }); await oj;
    observer = server.connect({ token: 'observer' }); await once(observer, 'connect');
    const ob = once(observer, 'room_joined'); observer.emit('join_room', { roomId: room.id, playerName: 'observer', password: '' }); await ob;

    server.setCharacterOwner('c1', ownerUid);
    server.players.get(owner.id).character = { id: 'c1', class: 'Arcanoneer' };

    const map = () => room.gameState.maps.default;
    map().gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };

    // Caster at (25, 25) -> 30 ft primary reach
    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      position: { x: 25, y: 25 },
      character: {
        id: 'c1',
        name: 'Lyra',
        class: 'Arcanoneer',
        stats: { intelligence: 16 },
        health: { current: 24, max: 24 },
        tempHealth: 0,
        mana: { current: 10, max: 12 },
        tempMana: 2,
        actionPoints: { current: 4, max: 4 },
        tempActionPoints: 1
      },
      state: { conditions: [] }
    };

    const mkToken = (id, name, x, y, hp, tempHealth = 0, hidden = false) => ({
      id,
      name,
      position: { x, y },
      ...(hidden ? { hiddenFromPlayers: true } : {}),
      stats: { maxHp: 40, maxMana: 0, maxAP: 4 },
      state: {
        currentHp: hp,
        tempHealth,
        currentMana: 0,
        currentActionPoints: 4,
        conditions: [],
        ...(hidden ? { hiddenFromPlayers: true } : {})
      }
    });

    // Positions (50 px = 5 ft):
    // foe1 at (125, 25): 10 ft from caster
    // foeHidden at (175, 25): 5 ft from foe1 (CLOSEST to foe1, but hidden!)
    // foe2 at (225, 25): 10 ft from foe1 (nearest visible from foe1)
    // foe3 at (375, 25): 15 ft from foe2 (25 ft from foe1, so foe2->foe3 is 15 ft <= 20 ft; foe1->foe3 is >20 ft)
    // foeOutOfHop at (700, 25): out of hop range
    // ally at (125, 75): 5 ft from foe1, allied (must be skipped)
    map().tokens.foe1 = mkToken('foe1', 'Storm Husk A', 125, 25, 25, 3);
    map().tokens.foeHidden = mkToken('foeHidden', 'Hidden Stalker', 175, 25, 20, 0, true);
    map().tokens.foe2 = mkToken('foe2', 'Storm Husk B', 225, 25, 25, 0);
    map().tokens.foe3 = mkToken('foe3', 'Storm Husk C', 375, 25, 25, 0);
    map().tokens.foeOutOfHop = mkToken('foeOutOfHop', 'Distant Husk', 700, 25, 25, 0);
    map().tokens.ally = mkToken('ally', 'Allied Warder', 125, 75, 25, 0);

    pc = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c1' }, snapshotHash: actors.hash(map().characterTokens.pc) })).ref;
    foe1 = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe1' }, snapshotHash: actors.hash(map().tokens.foe1) })).ref;
    foeHidden = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foeHidden' }, snapshotHash: actors.hash(map().tokens.foeHidden) })).ref;
    foe2 = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe2' }, snapshotHash: actors.hash(map().tokens.foe2) })).ref;
    foe3 = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe3' }, snapshotHash: actors.hash(map().tokens.foe3) })).ref;
    foeOutOfHop = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foeOutOfHop' }, snapshotHash: actors.hash(map().tokens.foeOutOfHop) })).ref;
    ally = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'ally' }, snapshotHash: actors.hash(map().tokens.ally) })).ref;

    const r1 = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [
        { a: pc, b: foe1 },
        { a: pc, b: foeHidden },
        { a: pc, b: foe2 },
        { a: pc, b: foe3 },
        { a: pc, b: foeOutOfHop }
      ],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(r1.success, true, JSON.stringify(r1));

    const r2 = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: ally }],
      value: 'ally',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(r2.success, true, JSON.stringify(r2));
  });

  afterEach(async () => {
    for (const s of [gm, owner, observer]) s.disconnect();
    await server.stop();
  });

  async function admitChain(record, version = 1) {
    const res = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: version,
      classId: 'arcanoneer'
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return installed.list(live()).entries.find(e => e.definitionRef.definitionId === record.authoredDefinitionId);
  }

  function makeChainApproval(entry, targets, faces = [5, 5]) {
    const d = entry.canonicalDefinition;
    const formulaInfo = pure.readScaledFormula(d.effect.formula, {});
    const total = faces.reduce((s, f) => s + f, formulaInfo.constant);
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      targets,
      chainTerms: {
        primaryRangeFeet: d.targeting.rangeFeet,
        restriction: d.targeting.restriction,
        ...d.propagation
      },
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.CHAIN_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: d.name,
        kind: d.effect.kind,
        damageTypes: d.effect.damageTypes || []
      },
      roll: {
        mode: 'digital',
        dice: [{ sides: formulaInfo.dice[0].sides, faces }],
        constant: formulaInfo.constant,
        reading: formulaInfo.reading,
        total
      },
      price: entry.descriptor.price,
      classPayment: null
    };
  }

  function makeChainCommand(approval, contentHash, perTargetOverrides = null, { primaryHit = true } = {}) {
    const pools = actors.resources(token(pc), 'character');
    const payment = {};
    for (const pool of ['ap', 'mana']) {
      if (approval.price[pool] > 0) payment[pool] = payments.tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);
    }
    if (!Object.keys(payment).length) payment.ap = payments.tempFirst(pools.ap.current, pools.ap.temp, 0);

    const actorOps = [{ ref: pc, expectedRevision: rev(pc), finalResources: payment }];
    const recordedTargets = [];
    let totalFinalAmount = 0;

    for (let i = 0; i < approval.targets.length; i += 1) {
      const tRef = approval.targets[i];
      const { reached, proposedAmount } = chainPropagation.hopExpectation(approval.roll.total, i, approval.chainTerms.decayPercent, primaryHit);
      const missed = !primaryHit && (i === 0 || !reached);
      const ov = perTargetOverrides && perTargetOverrides[i];
      const finalAmount = missed ? 0 : (ov && ov.finalAmount !== undefined ? ov.finalAmount : proposedAmount);
      const adjustmentReason = !missed && ov && ov.adjustmentReason ? ov.adjustmentReason : '';
      const thp = actors.resources(token(tRef), 'creature').hp;
      const hp = payments.tempFirst(thp.current, thp.temp, finalAmount);
      actorOps.push({ ref: tRef, expectedRevision: rev(tRef), finalResources: { hp } });
      recordedTargets.push({ ref: tRef, hopIndex: i, reached, proposedAmount, finalAmount, adjustmentReason });
      totalFinalAmount += finalAmount;
    }

    return {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      targets: approval.targets,
      actors: actorOps,
      approval: { approvalId: approval.approvalId, contentHash },
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: pure.CHAIN_CAPABILITY,
          approvalId: approval.approvalId,
          kind: approval.spell.kind,
          roll: approval.roll,
          damageTypes: approval.spell.damageTypes,
          spellName: approval.spell.name,
          sourceName: 'Lyra',
          chainTerms: approval.chainTerms,
          primaryHit,
          targets: recordedTargets,
          gmConfirmed: true
        }),
        finalAmount: totalFinalAmount,
        adjustmentReason: ''
      }
    };
  }

  it('Wizard-authored Chain spell shares cleanly via export/import normalization, admits, and reaches 3 legal enemies for one upfront payment', async () => {
    const sharedRecord = buildAndShareWizardChainSpell({ name: 'B41 Storm Chain', formula: '2d6', decay: 0 });
    const entry = await admitChain(sharedRecord);
    assert.equal(entry.descriptor.capabilityId, pure.CHAIN_CAPABILITY);
    assert.deepEqual(entry.canonicalDefinition.propagation, {
      method: 'chain',
      behavior: 'nearest',
      maxJumps: 2,
      hopRangeFeet: 20,
      decayPercent: 0
    });

    const approval = makeChainApproval(entry, [foe1, foe2, foe3], [5, 5]); // total 10
    const beforeState = actors.clone(live().gameState);
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));
    assert.deepEqual(live().gameState, beforeState);

    const cmd = makeChainCommand(approval, appRes.contentHash);
    const confirmRes = await ack(gm, 'actor_consequence', cmd);
    assert.equal(confirmRes.success, true, JSON.stringify(confirmRes));

    // Single upfront payment (temp AP/mana first): AP 4+1t - 1 -> 4+0t; mana 10+2t - 4 -> 8+0t
    const pcTok = token(pc);
    assert.equal(pcTok.character.actionPoints.current, 4);
    assert.equal(pcTok.character.tempActionPoints, 0);
    assert.equal(pcTok.character.mana.current, 8);
    assert.equal(pcTok.character.tempMana, 0);

    // Three legal enemies all settled atomically: foe1 (3 temp + 25 -> 0 temp + 18), foe2 (25 -> 15), foe3 (25 -> 15)
    assert.equal(token(foe1).state.tempHealth, 0);
    assert.equal(token(foe1).state.currentHp, 18);
    assert.equal(token(foe2).state.currentHp, 15);
    assert.equal(token(foe3).state.currentHp, 15);

    // Non-chain targets untouched
    assert.equal(token(foeHidden).state.currentHp, 20);
    assert.equal(token(ally).state.currentHp, 25);
    assert.equal(token(foeOutOfHop).state.currentHp, 25);

    // Replay with identical commandId is idempotent
    const replay = await ack(gm, 'actor_consequence', cmd);
    assert.equal(replay.success, true);
    assert.deepEqual(replay.receipt, confirmRes.receipt);
    assert.equal(token(foe1).state.currentHp, 18);
  });

  it('falloff comes from the ORIGINAL roll, rounded down once, then each target settles its own defenses', async () => {
    const entry = await admitChain(buildAndShareWizardChainSpell({ name: 'Decaying Arc', formula: '2d6', decay: 30 }));

    // Roll 7 at 30%: floor(7 x 0.7^hop) = 7, 4, 3. (Flooring at every step instead would give 7, 4, 2.)
    const approval = makeChainApproval(entry, [foe1, foe2, foe3], [3, 4]);
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');

    // The GM may adjust a target's amount for its own defenses, but only with a reason.
    const noReason = makeChainCommand(approval, appRes.contentHash, [null, { finalAmount: 2 }, null]);
    const before = actors.clone(live().gameState);
    const refused = await ack(gm, 'actor_consequence', noReason);
    assert.equal(refused.success, false);
    assert.equal(refused.code, 'adjustment_reason_required');
    assert.deepEqual(live().gameState, before);

    // Hop 1 resists (4 -> 2). Hop 2 still falls off from the original roll (3), not from hop 1's defended amount (which would be 1).
    const cmd = makeChainCommand(approval, appRes.contentHash, [null, { finalAmount: 2, adjustmentReason: 'Storm resistance halves it' }, null]);
    const chosen = JSON.parse(cmd.adjudication.chosenResult);
    assert.deepEqual(chosen.targets.map(t => t.proposedAmount), [7, 4, 3]);
    assert.deepEqual(chosen.targets.map(t => t.finalAmount), [7, 2, 3]);

    const res = await ack(gm, 'actor_consequence', cmd);
    assert.equal(res.success, true, JSON.stringify(res));
    // foe1: 3 temp + 25 - 7 -> 0 temp, 21; foe2: 25 - 2; foe3: 25 - 3
    assert.equal(token(foe1).state.tempHealth, 0);
    assert.equal(token(foe1).state.currentHp, 21);
    assert.equal(token(foe2).state.currentHp, 23);
    assert.equal(token(foe3).state.currentHp, 22);
  });

  it('a primary miss stops the chain: nothing is applied, the cast price is paid once, and a forged continuation is refused', async () => {
    const entry = await admitChain(buildAndShareWizardChainSpell({ name: 'Missed Arc', formula: '2d6', decay: 0 }));
    const approval = makeChainApproval(entry, [foe1, foe2, foe3], [5, 5]);
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');

    // Forged: damage to every hop, but relabelled as a miss. The binder recomputes who is reached and refuses it.
    const forged = makeChainCommand(approval, appRes.contentHash);
    const forgedChosen = JSON.parse(forged.adjudication.chosenResult);
    forgedChosen.primaryHit = false;
    forged.adjudication.chosenResult = JSON.stringify(forgedChosen);
    const before = actors.clone(live().gameState);
    const forgedRes = await ack(gm, 'actor_consequence', forged);
    assert.equal(forgedRes.success, false);
    assert.equal(forgedRes.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, before);

    // The primary Hit/Miss is required: a command that does not state it is refused.
    const silent = makeChainCommand(approval, appRes.contentHash);
    const silentChosen = JSON.parse(silent.adjudication.chosenResult);
    delete silentChosen.primaryHit;
    silent.adjudication.chosenResult = JSON.stringify(silentChosen);
    const silentRes = await ack(gm, 'actor_consequence', silent);
    assert.equal(silentRes.success, false);
    assert.equal(silentRes.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, before);

    // The honest miss: 0 everywhere, later targets never reached, one payment (temp AP/mana first).
    const miss = makeChainCommand(approval, appRes.contentHash, null, { primaryHit: false });
    const missChosen = JSON.parse(miss.adjudication.chosenResult);
    assert.equal(missChosen.primaryHit, false);
    assert.deepEqual(missChosen.targets.map(t => t.reached), [true, false, false]);
    assert.deepEqual(missChosen.targets.map(t => t.finalAmount), [0, 0, 0]);
    const res = await ack(gm, 'actor_consequence', miss);
    assert.equal(res.success, true, JSON.stringify(res));
    assert.equal(token(pc).character.actionPoints.current, 4);
    assert.equal(token(pc).character.tempActionPoints, 0);
    assert.equal(token(pc).character.mana.current, 8);
    assert.equal(token(pc).character.tempMana, 0);
    assert.equal(token(foe1).state.currentHp, 25);
    assert.equal(token(foe1).state.tempHealth, 3);
    assert.equal(token(foe2).state.currentHp, 25);
    assert.equal(token(foe3).state.currentHp, 25);
  });

  it('a hit that temporary HP fully absorbs is still a hit: the chain continues to the later targets', async () => {
    token(foe1).state.tempHealth = 20; // the whole 10-point hit lands on temporary HP; base HP is untouched
    const entry = await admitChain(buildAndShareWizardChainSpell({ name: 'Absorbed Arc', formula: '2d6', decay: 0 }));
    const approval = makeChainApproval(entry, [foe1, foe2, foe3], [5, 5]);
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');

    const cmd = makeChainCommand(approval, appRes.contentHash, null, { primaryHit: true });
    assert.deepEqual(JSON.parse(cmd.adjudication.chosenResult).targets.map(t => t.reached), [true, true, true]);
    const res = await ack(gm, 'actor_consequence', cmd);
    assert.equal(res.success, true, JSON.stringify(res));
    assert.equal(token(foe1).state.tempHealth, 10);
    assert.equal(token(foe1).state.currentHp, 25);
    assert.equal(token(foe2).state.currentHp, 15);
    assert.equal(token(foe3).state.currentHp, 15);
    assert.equal(token(pc).character.mana.current, 8);
  });

  it('a GM tie ruling recorded with the confirmation is kept on the receipt and never changes the approved order or the payment', async () => {
    const entry = await admitChain(buildAndShareWizardChainSpell({ name: 'Ruled Arc', formula: '2d6', decay: 0 }));
    const approval = makeChainApproval(entry, [foe1, foe2, foe3], [5, 5]);
    const appRes = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');

    // The panel records the GM's ruling for each exactly tied hop beside the per-target outcomes. It is the GM's own record: the
    // order that settles is still the owner-approved order, so a ruling can never reorder targets or add spend.
    const cmd = makeChainCommand(approval, appRes.contentHash);
    const chosen = JSON.parse(cmd.adjudication.chosenResult);
    chosen.tieRulings = [{ hopIndex: 1, ref: approval.targets[1] }];
    cmd.adjudication.chosenResult = JSON.stringify(chosen);
    const res = await ack(gm, 'actor_consequence', cmd);
    assert.equal(res.success, true, JSON.stringify(res));
    assert.deepEqual(JSON.parse(res.receipt.adjudication.chosenResult).tieRulings, [{ hopIndex: 1, ref: approval.targets[1] }]);
    assert.deepEqual(JSON.parse(res.receipt.adjudication.chosenResult).targets.map(t => t.ref), approval.targets);
    assert.equal(token(pc).character.actionPoints.current, 4);
    assert.equal(token(pc).character.mana.current, 8);
    assert.equal(token(foe2).state.currentHp, 15);
    assert.equal(token(foe3).state.currentHp, 15);
  });

  it('excludes a hidden enemy placed closer than the next visible enemy without leaking hidden identity', async () => {
    const sharedRecord = buildAndShareWizardChainSpell({ name: 'Truth Bolt', formula: '2d6', decay: 0 });
    const entry = await admitChain(sharedRecord);

    // Trying to target foeHidden directly in chain order fails with actor_not_found and leaks no hidden info
    const sneakApproval = makeChainApproval(entry, [foe1, foeHidden, foe2], [4, 4]);
    const sneakRes = await ack(owner, 'actor_spell_approve', sneakApproval);
    assert.equal(sneakRes.success, false);
    assert.equal(sneakRes.code, 'actor_not_found');
    assert.equal(/hidden|stalker|foeHidden/i.test(JSON.stringify(sneakRes)), false);

    // Legal chain skips foeHidden (at 5 ft) and resolves [foe1, foe2, foe3]
    const legalApproval = makeChainApproval(entry, [foe1, foe2, foe3], [4, 4]);
    const appRes = await ack(owner, 'actor_spell_approve', legalApproval);
    assert.equal(appRes.code, 'awaiting_gm');
    const confirmRes = await ack(gm, 'actor_consequence', makeChainCommand(legalApproval, appRes.contentHash));
    assert.equal(confirmRes.success, true);
    assert.equal(token(foeHidden).state.currentHp, 20);
    assert.equal(JSON.stringify(confirmRes.receipt).includes('foeHidden'), false);
  });

  it('requests fresh approval (owner_reapproval_required) when target order changes before confirmation, then settles the re-approved order', async () => {
    const sharedRecord = buildAndShareWizardChainSpell({ name: 'Shifting Chain', formula: '2d6', decay: 25 });
    const entry = await admitChain(sharedRecord);

    // Initially foe2 is at 225 (10 ft from foe1) and foe3 is at 375 (25 ft from foe1, 15 ft from foe2).
    // Approve order [foe1, foe2, foe3] with roll 12 -> proposed [12, 9, 6].
    const initialApproval = makeChainApproval(entry, [foe1, foe2, foe3], [6, 6]);
    const appRes = await ack(owner, 'actor_spell_approve', initialApproval);
    assert.equal(appRes.code, 'awaiting_gm');

    // Before GM confirms, foe3 moves to (175, 25) -> 5 ft from foe1 (closer than foe2 at 10 ft)!
    // Now deterministic nearest order from foe1 is [foe1, foe3, foe2].
    token(foe3).position = { x: 175, y: 25 };

    const closedPromise = once(owner, 'actor_spell_closed');
    const staleCmd = makeChainCommand(initialApproval, appRes.contentHash);
    const staleRes = await ack(gm, 'actor_consequence', staleCmd);
    assert.equal(staleRes.success, false);
    assert.equal(staleRes.code, 'owner_reapproval_required');

    const closedEvt = await closedPromise;
    assert.equal(closedEvt.approvalId, initialApproval.approvalId);
    assert.equal(closedEvt.code, 'owner_reapproval_required');

    // Zero AP/mana spent and zero HP changed
    assert.equal(token(pc).character.actionPoints.current, 4);
    assert.equal(token(pc).character.tempActionPoints, 1);
    assert.equal(token(pc).character.mana.current, 10);
    assert.equal(token(pc).character.tempMana, 2);
    assert.equal(token(foe1).state.currentHp, 25);
    assert.equal(token(foe2).state.currentHp, 25);
    assert.equal(token(foe3).state.currentHp, 25);

    // Owner submits fresh approval for updated order [foe1, foe3, foe2] retaining the same dice [6, 6]
    const reapproval = makeChainApproval(entry, [foe1, foe3, foe2], [6, 6]);
    assert.deepEqual(reapproval.roll, initialApproval.roll); // the retained roll, not a new one
    const reRes = await ack(owner, 'actor_spell_approve', reapproval);
    assert.equal(reRes.code, 'awaiting_gm');

    const okRes = await ack(gm, 'actor_consequence', makeChainCommand(reapproval, reRes.contentHash));
    assert.equal(okRes.success, true, JSON.stringify(okRes));
    // foe1 (hop 0: 12 dmg -> 3t + 9 base -> 16 HP), foe3 (hop 1: 9 dmg -> 16 HP), foe2 (hop 2: 6 dmg -> 19 HP)
    assert.equal(token(foe1).state.currentHp, 16);
    assert.equal(token(foe3).state.currentHp, 16);
    assert.equal(token(foe2).state.currentHp, 19);
    // Paid once
    assert.equal(token(pc).character.tempActionPoints, 0);
    assert.equal(token(pc).character.mana.current, 8);
    assert.equal(token(pc).character.tempMana, 0);
  });

  it('settings outside the signed scope are refused with zero state change, and the older four-jump draft still round-trips', async () => {
    const before = actors.clone(live().gameState);
    const ctx = { roomId: 'room-scope', definitionVersion: 1, classId: 'arcanoneer' };
    const outside = [
      ['four additional targets', { count: 4, hopRange: 25 }],
      ['seven additional targets', { count: 7 }],
      ['farthest', { behavior: 'farthest' }],
      ['lowest_health', { behavior: 'lowest_health' }],
      ['highest_health', { behavior: 'highest_health' }],
      ['ally restriction', { restriction: 'ally' }]
    ];
    for (const [label, change] of outside) {
      const record = buildAndShareWizardChainSpell(Object.assign({ name: 'Outside ' + label }, change));
      const compiled = pure.definitionFromWizard(record, ctx);
      assert.equal(compiled.ok, false, label);
      assert.match(compiled.reason, /^propagation/, label);
      const res = await ack(gm, 'actor_authored_admit', {
        roomId: room.id, requestId: uuid(), expectedRegistryRevision: installed.registry(live()).revision,
        record, definitionVersion: 1, classId: 'arcanoneer'
      });
      assert.equal(res.success, false, label);
    }
    assert.deepEqual(live().gameState, before);
    assert.equal(installed.list(live()).entries.length, 0);

    // The older four-jump draft keeps every setting exactly as authored through export/import; it is simply not run by Prism.
    const older = buildAndShareWizardChainSpell({ name: 'Older Four-Jump Chain', count: 4, hopRange: 25, decay: 0 });
    assert.deepEqual(older.propagation, { method: 'chain', behavior: 'nearest', parameters: { count: 4, range: 25, decay: 0, secondaryRadius: 10, spreadRate: 5, forkCount: 3 } });
    assert.deepEqual(older.authoredDraft.propagation, older.propagation);
    const olderCompiled = pure.definitionFromWizard(older, ctx);
    assert.equal(olderCompiled.ok, false);
    assert.match(olderCompiled.reason, /^propagation \(Chain runs up to 2 additional targets; this spell asks for 4, so it stays GM-managed/);

    // The same limits hold on the server definition and approval, not only in the Wizard: healing, ally and any are outside the signed scope too.
    const defn = (over, effect) => Object.assign({
      schemaVersion: 12, capability: 'authored-chain:v1', scope: { roomId: 'room-scope' }, definitionId: uuid(), definitionVersion: 1,
      name: 'Registry Chain', description: '', binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: 'arcanoneer' },
      spellType: 'ACTION', castTimeType: 'IMMEDIATE',
      targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' },
      propagation: { method: 'chain', behavior: 'nearest', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0 },
      resourceCost: { actionPoints: 1, mana: 4 },
      effect: effect || { kind: 'damage', formula: '2d6', damageTypes: ['storm'] }
    }, over);
    const registry = require('../services/installedDefinitionRegistry');
    assert.equal(registry.compileDefinition(defn({})).ok, true);
    assert.equal(registry.compileDefinition(defn({ propagation: { method: 'chain', behavior: 'nearest', maxJumps: 3, hopRangeFeet: 20, decayPercent: 0 } })).code, 'CHAIN_TARGET_CAPACITY_EXCEEDED');
    assert.equal(registry.compileDefinition(defn({ propagation: { method: 'chain', behavior: 'farthest', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0 } })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');
    assert.equal(registry.compileDefinition(defn({ targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'ally' } })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');
    assert.equal(registry.compileDefinition(defn({ targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'any' } })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');
    assert.equal(registry.compileDefinition(defn({}, { kind: 'healing', formula: '2d6' })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');
  });
});
