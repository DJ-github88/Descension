/**
 * MYTHRILL A03 | Blocking Equipment and Durability — Production Socket Verification
 *
 * Tests real catalog equipment setups (Threadbare Sorrow d4, Oaken Bulwark d8, Weathered Hide d8)
 * across favored/backup selection, owner-turn declaration window, Defend (1 AP Action + C4
 * next-turn-start expiry + double DR + no wear), wear/breakage, unavailable piece after roll,
 * replay idempotence, and B03 spell-imposed flat DR coexistence.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const blocks = require('../services/blockApprovals');
const installed = require('../services/installedAuthoredAbilities');
const registry = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const profile = require('../shared/services/sharedConditionProfile');
const timing = require('../shared/services/sharedEffectTiming');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

const EVENTS = [
  'actor_bind', 'actor_consequence', 'actor_snapshot', 'actor_blocking_view',
  'actor_block_offer', 'actor_block_approve', 'actor_block_withdraw', 'actor_block_decline',
  'actor_block_list', 'actor_turn_boundary', 'actor_authored_admit',
  'actor_spell_approve', 'actor_spell_target_respond', 'combat_started'
];

const THREADBARE_SORROW = {
  id: 'threadbare-sorrow',
  name: 'Threadbare Sorrow',
  type: 'armor',
  subtype: 'CLOTH',
  slots: ['chest'],
  durability: 'd4',
  maxDurability: 'd4'
};
const WEATHERED_HIDE = {
  id: 'weathered-hide',
  name: 'Weathered Hide',
  type: 'armor',
  subtype: 'LEATHER',
  slots: ['chest'],
  durability: 'd8',
  maxDurability: 'd8'
};
const OAKEN_BULWARK = {
  id: 'oaken-bulwark',
  name: 'Oaken Bulwark',
  type: 'armor',
  subtype: 'SHIELD',
  slots: ['offHand'],
  durability: 'd8',
  maxDurability: 'd8'
};

function aegisWardRecord({ amount = 3, label = 'Aegis Ward' } = {}) {
  const condition = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'damageReduction',
    drAmount: amount,
    label,
    expiryPolicy: 'gm-manual',
    durationText: 'Until the ward fades',
    gmNote: 'GM confirms eligibility, range and line of effect.'
  };
  const draft = {
    name: `Aegis Ward (+${amount} Flat DR)`,
    description: 'B03 spell-imposed flat DR test',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition: condition },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
    resourceCost: { actionPoints: 1, mana: 2 }
  };
  return { ...actors.clone(draft), authoredDraft: draft, authoredDefinitionId: uuid() };
}

describe('MYTHRILL A03 | Production Blocking Equipment, Defend, Wear & B03 Coexistence', function() {
  this.timeout(25000);
  let server, writer, room, gm, owner, ally, gmUid, ownerUid, allyUid, pc, allyRef, foe, clients;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const event of EVENTS) server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });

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

    for (const [tok, name] of [['owner', 'Defender'], ['ally', 'Wardcaster']]) {
      const client = server.connect({ token: tok });
      clients.push(client);
      await once(client, 'connect');
      const joined = once(client, 'room_joined');
      client.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await joined;
      if (tok === 'owner') owner = client; else ally = client;
    }

    server.setCharacterOwner('char-def', ownerUid);
    server.setCharacterOwner('char-ally', allyUid);
    server.players.get(owner.id).character = { id: 'char-def', class: 'Warden' };
    server.players.get(ally.id).character = { id: 'char-ally', class: 'Spellguard' };

    const map = room.gameState.maps.default;
    map.tokens.foe = {
      id: 'foe',
      name: 'Ashclaw Marauder',
      stats: { maxHp: 60, maxMana: 0, maxAP: 6 },
      state: { currentHp: 60, currentMana: 0, currentActionPoints: 6, tempActionPoints: 0, conditions: [] }
    };
    map.characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'char-def',
        class: 'Warden',
        health: { current: 50, max: 50 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempActionPoints: 0,
        damageReduction: 0,
        equipment: {
          chest: actors.clone(THREADBARE_SORROW),
          offHand: actors.clone(OAKEN_BULWARK)
        }
      },
      state: { conditions: [] }
    };
    map.characterTokens.ally = {
      id: 'ally',
      ownerUserId: allyUid,
      character: {
        id: 'char-ally',
        class: 'Spellguard',
        health: { current: 30, max: 30 },
        mana: { current: 12, max: 12 },
        actionPoints: { current: 4, max: 4 },
        tempMana: 0,
        tempActionPoints: 0,
        equipment: { chest: actors.clone(WEATHERED_HIDE) }
      },
      state: { conditions: [] }
    };

    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'char-def' },
      snapshotHash: actors.hash(map.characterTokens.pc)
    })).ref;
    allyRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'ally', ownerUid: allyUid, characterId: 'char-ally' },
      snapshotHash: actors.hash(map.characterTokens.ally)
    })).ref;
    foe = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map.tokens.foe)
    })).ref;
    assert.ok(pc && allyRef && foe);
  });

  afterEach(async() => {
    for (const client of clients) client.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => token(ref).state.actorContract.revision;
  const base = id => ({
    version: 1,
    roomId: room.id,
    commandId: id || uuid(),
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });

  const declarePieces = async(beforeRevision, pieces) => {
    const res = await ack(owner, 'actor_consequence', {
      ...base(),
      actors: [{
        ref: pc,
        expectedRevision: rev(pc),
        blockingDeclaration: { beforeRevision, mode: 'block', pieces }
      }]
    });
    return res;
  };

  const boundary = (mode = 'advance') => ({
    ...base(),
    mode,
    combatHash: actors.hash(live().gameState.combat),
    expectedClock: mode === 'advance'
      ? { id: live().gameState.combat.effectLifecycle.id, sequence: live().gameState.combat.effectLifecycle.sequence }
      : null
  });

  const resolveBlockAttack = async({ abilityName = 'Iron Cleaver', dice = '2d6+4', faces = [5, 5], damageType = 'slicing', proposedDamage = 14, blocking, rollFace, rollMode = 'digital', defending = false, reduction, beforeDie, afterDie, broken = false, manual = [], finalAmount = null, reason = '' }) => {
    const commandId = uuid();
    const attack = {
      capability: 'p12b-attack:v1',
      source: foe,
      target: pc,
      sourceRevision: rev(foe),
      ability: { id: null, name: abilityName },
      roll: { mode: 'digital', dice, faces },
      outcome: 'hit',
      damageType,
      proposedDamage,
      apCost: 1
    };
    const offer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId, attack });
    assert.equal(offer.success, true, JSON.stringify(offer));

    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: foe,
      target: pc,
      attack: { commandId: offer.commandId, attackHash: offer.attackHash },
      blocking: { revision: blocking.revision, slot: blocking.slot, itemId: blocking.itemId, die: blocking.die },
      roll: { mode: rollMode, faces: [rollFace] }
    };
    const approved = await ack(owner, 'actor_block_approve', approval);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));

    const afterBlock = Math.max(0, proposedDamage - reduction);
    const committedFinal = finalAmount === null ? afterBlock : finalAmount;
    const foeState = token(foe).state;
    const pcHp = token(pc).character.health;
    const cmd = {
      ...base(commandId),
      source: foe,
      target: pc,
      approval: { approvalId: approval.approvalId, contentHash: approved.contentHash },
      actors: [
        { ref: foe, expectedRevision: rev(foe), finalResources: { ap: { current: foeState.currentActionPoints - 1, temp: 0 } } },
        {
          ref: pc,
          expectedRevision: rev(pc),
          finalResources: { hp: { current: Math.max(0, pcHp.current - committedFinal), temp: 0 } },
          equipmentWear: { slot: blocking.slot, itemId: blocking.itemId, blockingRevision: blocking.revision, beforeDie, afterDie, broken }
        }
      ],
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        finalAmount: committedFinal,
        adjustmentReason: reason,
        chosenResult: JSON.stringify({
          capability: 'p12b-block:v1',
          approvalId: approval.approvalId,
          gmConfirmed: true,
          names: { source: 'Ashclaw Marauder', target: 'Defender' },
          attack,
          block: {
            slot: blocking.slot,
            name: blocking.name,
            kind: blocking.kind,
            die: beforeDie,
            face: rollFace,
            defending,
            reduction
          },
          afterBlock,
          manual
        })
      }
    };
    const res = await ack(gm, 'actor_consequence', cmd);
    return { cmd, res, approval, offer };
  };

  it('owner turn declaration window, Defend 1 AP Action at approved duration (double DR + no wear until next turn start), favored breakage -> backup piece, unavailable piece & replay', async() => {
    // 1. Out of combat declaration: Oaken Bulwark favored, Threadbare Sorrow backup.
    const decl1 = await declarePieces(0, [
      { slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', currentDie: 'd8' },
      { slot: 'chest', itemId: 'threadbare-sorrow', name: 'Threadbare Sorrow', kind: 'armor', currentDie: 'd4' }
    ]);
    assert.equal(decl1.success, true, JSON.stringify(decl1));

    // Start combat with [pc, foe] at index 0 (pc's turn) and adopt lifecycle clock.
    assert.equal((await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [pc, foe].map(r => ({ tokenId: r.tokenId, actorRef: r })),
      currentTurnIndex: 0,
      round: 1
    })).success, true);
    assert.equal((await ack(gm, 'actor_turn_boundary', boundary('adopt'))).success, true);

    // 2. On owner's turn: swap favored piece to Threadbare Sorrow (d4) and backup to Oaken Bulwark (d8).
    const decl2 = await declarePieces(1, [
      { slot: 'chest', itemId: 'threadbare-sorrow', name: 'Threadbare Sorrow', kind: 'armor', currentDie: 'd4' },
      { slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', currentDie: 'd8' }
    ]);
    assert.equal(decl2.success, true, JSON.stringify(decl2));

    // 3. PC spends 1 AP via Defend Action (universal-defend:v1) on own turn.
    const defId = uuid();
    const defRec = profile.makeDefendingRecord(pc, defId, 'defend-action');
    const apBeforeDefend = token(pc).character.actionPoints.current;
    const defRes = await ack(owner, 'actor_consequence', {
      ...base(),
      source: pc,
      target: pc,
      actors: [{
        ref: pc,
        expectedRevision: rev(pc),
        finalResources: { ap: { current: apBeforeDefend - 1, temp: 0 } },
        conditions: [{ op: 'add', recordId: defId, record: defRec }]
      }],
      adjudication: {
        definitionId: profile.DEFEND_ACTION.definitionId,
        definitionVersionOrHash: profile.DEFEND_ACTION.version,
        chosenResult: JSON.stringify({ conditionKey: profile.DEFENDING.conditionKey, action: 'defend', apCost: 1, recordId: defId }),
        finalAmount: 1,
        adjustmentReason: 'PC Defend action (1 AP): double equipment DR and no wear until next turn.'
      }
    });
    assert.equal(defRes.success, true, JSON.stringify(defRes));
    assert.equal(token(pc).character.actionPoints.current, apBeforeDefend - 1);
    assert.equal(profile.holdsDefending(token(pc)), true);
    assert.equal(timing.scheduleFor(defRec, live().gameState.combat).dueSequence, 2);

    // Advance from PC turn (index 0) -> Foe turn (index 1, seq 1): Defending MUST still hold and NOT expire early.
    const foeBoundary = await ack(gm, 'actor_turn_boundary', boundary('advance'));
    assert.equal(foeBoundary.success, true);
    assert.equal(profile.holdsDefending(token(pc)), true);

    // On Foe's turn, changing favored piece is refused ('not_your_turn').
    const offTurnChange = await declarePieces(2, [
      { slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', currentDie: 'd8' }
    ]);
    assert.equal(offTurnChange.code, 'not_your_turn');

    // Foe hits PC while Defending holds; favored Threadbare Sorrow rolls face 2 -> doubled DR = 4, NO wear (d4 -> d4).
    const hp0 = token(pc).character.health.current;
    const defendHit = await resolveBlockAttack({
      proposedDamage: 14,
      blocking: { revision: 2, slot: 'chest', itemId: 'threadbare-sorrow', name: 'Threadbare Sorrow', kind: 'armor', die: 'd4' },
      rollFace: 2,
      defending: true,
      reduction: 4,
      beforeDie: 'd4',
      afterDie: 'd4',
      broken: false
    });
    assert.equal(defendHit.res.success, true, JSON.stringify(defendHit.res));
    assert.equal(hp0 - token(pc).character.health.current, 10);
    assert.equal(defendHit.res.receipt.actors[1].equipmentWear.afterDie, 'd4');

    // Replay the exact same commandId returns the original receipt idempotently with zero double HP loss or wear.
    const replayRes = await ack(gm, 'actor_consequence', defendHit.cmd);
    assert.equal(replayRes.success, true);
    assert.deepEqual(replayRes.receipt, defendHit.res.receipt);
    assert.equal(hp0 - token(pc).character.health.current, 10);

    // Advance Foe turn -> PC strictly next turn start (index 0, seq 2): Defending expires automatically!
    const pcNextStart = await ack(gm, 'actor_turn_boundary', boundary('advance'));
    assert.equal(pcNextStart.success, true);
    assert.equal(profile.holdsDefending(token(pc)), false);

    // 4. Now without Defending, Threadbare Sorrow rolls face 2 -> 2 DR, wears d4 -> broken!
    const hp1 = token(pc).character.health.current;
    const revBeforeBreak = token(pc).state.equipmentBlocking.revision;
    const breakHit = await resolveBlockAttack({
      proposedDamage: 10,
      blocking: { revision: revBeforeBreak, slot: 'chest', itemId: 'threadbare-sorrow', name: 'Threadbare Sorrow', kind: 'armor', die: 'd4' },
      rollFace: 2,
      defending: false,
      reduction: 2,
      beforeDie: 'd4',
      afterDie: 'broken',
      broken: true
    });
    assert.equal(breakHit.res.success, true, JSON.stringify(breakHit.res));
    assert.equal(hp1 - token(pc).character.health.current, 8);
    assert.deepEqual(breakHit.res.receipt.actors[1].equipmentWear, {
      slot: 'chest',
      name: 'Threadbare Sorrow',
      kind: 'armor',
      blockingRevision: revBeforeBreak,
      beforeDie: 'd4',
      afterDie: 'broken',
      naturalFace: 2,
      broken: true,
      defending: false
    });

    // 5. Next hit automatically uses first available backup: Oaken Bulwark (d8 shield).
    // Rolls natural 1 -> 1 DR, shield wears d8 -> d6.
    const hp2 = token(pc).character.health.current;
    const backupHit = await resolveBlockAttack({
      proposedDamage: 9,
      blocking: { revision: token(pc).state.equipmentBlocking.revision, slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', die: 'd8' },
      rollFace: 1,
      defending: false,
      reduction: 1,
      beforeDie: 'd8',
      afterDie: 'd6',
      broken: false
    });
    assert.equal(backupHit.res.success, true, JSON.stringify(backupHit.res));
    assert.equal(hp2 - token(pc).character.health.current, 8);
    assert.equal(token(pc).state.equipmentBlocking.pieces[1].currentDie, 'd6');

    // Reusing a consumed approval with a fresh commandId is refused.
    const reuseCmd = { ...actors.clone(backupHit.cmd), commandId: uuid() };
    const reuseRes = await ack(gm, 'actor_consequence', reuseCmd);
    assert.equal(reuseRes.code, 'approval_consumed');

    // 6. Unavailable piece mid-offer keeps pending face for GM void instead of silently substituting (S1 open).
    const unavailHit = await resolveBlockAttack({
      proposedDamage: 7,
      blocking: { revision: token(pc).state.equipmentBlocking.revision, slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', die: 'd6' },
      rollFace: 4,
      defending: false,
      reduction: 4,
      beforeDie: 'd6',
      afterDie: 'd6',
      broken: false
    });
    assert.equal(unavailHit.res.success, true);

    const lateRev = token(pc).state.equipmentBlocking.revision;
    const lateOfferId = uuid();
    const lateAttack = {
      capability: 'p12b-attack:v1', source: foe, target: pc, sourceRevision: rev(foe),
      ability: { id: null, name: 'Follow-up Strike' }, roll: { mode: 'digital', dice: '1d8+2', faces: [6] },
      outcome: 'hit', damageType: 'smashing', proposedDamage: 8, apCost: 1
    };
    const lateOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: lateOfferId, attack: lateAttack });
    const lateApproval = {
      version: 1, roomId: room.id, approvalId: uuid(), actionEpoch: actors.epoch(live()), baseCommitSequence: actors.ledger(live()).commitSequence,
      source: foe, target: pc, attack: { commandId: lateOffer.commandId, attackHash: lateOffer.attackHash },
      blocking: { revision: lateRev, slot: 'offHand', itemId: 'oaken-bulwark', die: 'd6' }, roll: { mode: 'digital', faces: [5] }
    };
    const lateApproved = await ack(owner, 'actor_block_approve', lateApproval);
    assert.equal(lateApproved.code, 'awaiting_gm');
    // Simulate shield unequipped/lost before GM commits: blockApprovals refuses and preserves pending offer for GM void.
    token(pc).character.equipment.offHand = null;
    const lostRes = await ack(gm, 'actor_block_list', { roomId: room.id });
    assert.equal(lostRes.success, true);
    const pendingAttempt = await ack(gm, 'actor_consequence', {
      ...base(lateOfferId),
      source: foe,
      target: pc,
      approval: { approvalId: lateApproval.approvalId, contentHash: lateApproved.contentHash },
      actors: [
        { ref: foe, expectedRevision: rev(foe), finalResources: { ap: { current: token(foe).state.currentActionPoints - 1, temp: 0 } } },
        { ref: pc, expectedRevision: rev(pc), finalResources: { hp: { current: token(pc).character.health.current - 3, temp: 0 } },
          equipmentWear: { slot: 'offHand', itemId: 'oaken-bulwark', blockingRevision: lateRev, beforeDie: 'd6', afterDie: 'd6', broken: false } }
      ],
      adjudication: {
        definitionId: 'creature-attack-block', definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        finalAmount: 3, adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: 'p12b-block:v1', approvalId: lateApproval.approvalId, gmConfirmed: true,
          names: { source: 'Ashclaw Marauder', target: 'Defender' }, attack: lateAttack,
          block: { slot: 'offHand', name: 'Oaken Bulwark', kind: 'shield', die: 'd6', face: 5, defending: false, reduction: 5 },
          afterBlock: 3, manual: []
        })
      }
    });
    assert.equal(pendingAttempt.code, 'block_piece_unavailable');
  });

  it('pairs with B03 supported spell-imposed flat DR (+3 Aegis Ward) and Defending + Oaken Bulwark without double subtraction or flat-DR doubling', async() => {
    // 1. Admit, approve, consent, and install B03 structured Aegis Ward (+3 flat DR) on PC.
    const wardDefDraft = aegisWardRecord({ amount: 3, label: 'Aegis Ward' });
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record: wardDefDraft,
      definitionVersion: 1,
      classId: 'spellguard'
    });
    assert.equal(admitted.success, true, JSON.stringify(admitted));
    const def = installed.list(live()).entries.find(e => e.definitionRef.definitionId === wardDefDraft.authoredDefinitionId);
    assert.ok(def);
    const attempt = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: allyRef,
      target: pc,
      spell: {
        definitionId: pure.actionId(def.definitionRef),
        definitionHash: `${pure.EFFECT_CAPABILITY}/${def.definitionRef.definitionHash}`,
        name: def.canonicalDefinition.name,
        kind: 'effect',
        damageTypes: def.canonicalDefinition.effects.direct?.damageTypes || []
      },
      roll: null,
      price: def.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(def.canonicalDefinition)
    };
    const spellApprove = await ack(ally, 'actor_spell_approve', attempt);
    assert.equal(spellApprove.code, 'awaiting_gm', JSON.stringify(spellApprove));
    const proposal = payments.targetProposal(payments.get(live(), attempt.approvalId));
    const consent = await ack(owner, 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: proposal.approvalId,
      proposalId: proposal.proposalId,
      termsHash: proposal.termsHash,
      target: proposal.target,
      accept: true
    });
    assert.equal(consent.success, true, JSON.stringify(consent));

    const plan = effect.conditionPlan(attempt, token(pc).state.conditions || []);
    const res = { gmConfirmed: true, timing: attempt.effectTerms.timing, timingNote: 'GM ruling: target and range resolved at the table', evidence: 'GM resolution' };
    const allyPools = actors.resources(token(allyRef), 'character');
    const wardCommand = {
      ...base(),
      source: allyRef,
      target: pc,
      approval: { approvalId: attempt.approvalId, contentHash: spellApprove.contentHash },
      actors: [
        { ref: allyRef, expectedRevision: rev(allyRef), finalResources: { ap: payments.tempFirst(allyPools.ap.current, allyPools.ap.temp, attempt.price.ap), mana: payments.tempFirst(allyPools.mana.current, allyPools.mana.temp, attempt.price.mana) } },
        { ref: pc, expectedRevision: rev(pc), conditions: plan.ops || [{ op: 'add', recordId: attempt.approvalId, record: effect.recordFor(attempt) }] }
      ],
      adjudication: {
        definitionId: attempt.spell.definitionId,
        definitionVersionOrHash: attempt.spell.definitionHash,
        chosenResult: JSON.stringify(effect.resultFor(attempt, res, plan.combination || null)),
        finalAmount: 0,
        adjustmentReason: ''
      }
    };
    const wardAccepted = await ack(gm, 'actor_consequence', wardCommand);
    assert.equal(wardAccepted.success, true, JSON.stringify(wardAccepted));

    // 2. Declare Oaken Bulwark (d8) and activate Defend (1 AP Action).
    assert.equal((await declarePieces(0, [
      { slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', currentDie: 'd8' }
    ])).success, true);

    assert.equal((await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [pc, foe].map(r => ({ tokenId: r.tokenId, actorRef: r })),
      currentTurnIndex: 0,
      round: 1
    })).success, true);

    const defId = uuid();
    const defRec = profile.makeDefendingRecord(pc, defId, 'defend-action');
    assert.equal((await ack(owner, 'actor_consequence', {
      ...base(),
      source: pc,
      target: pc,
      actors: [{
        ref: pc,
        expectedRevision: rev(pc),
        finalResources: { ap: { current: 3, temp: 0 } },
        conditions: [{ op: 'add', recordId: defId, record: defRec }]
      }],
      adjudication: {
        definitionId: profile.DEFEND_ACTION.definitionId,
        definitionVersionOrHash: profile.DEFEND_ACTION.version,
        chosenResult: JSON.stringify({ conditionKey: 'defending', action: 'defend', apCost: 1, recordId: defId }),
        finalAmount: 1,
        adjustmentReason: 'Defend (1 AP)'
      }
    })).success, true);

    // 3. Foe deals 14 smashing damage; Oaken Bulwark rolls face 2 -> Defending doubles equipment DR to 4 (NO wear).
    // Flat DR (+3) stays separate (NOT doubled to 6, NOT subtracted inside afterBlock): afterBlock = 10; GM 'flat-dr' ruling -> finalAmount = 7.
    const attackId = uuid();
    const attack = {
      capability: 'p12b-attack:v1',
      source: foe,
      target: pc,
      sourceRevision: rev(foe),
      ability: { id: null, name: 'Spiked Club' },
      roll: { mode: 'physical', dice: '2d6+4', faces: [5, 5] },
      outcome: 'hit',
      damageType: 'smashing',
      proposedDamage: 14,
      apCost: 1
    };
    const offer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: attackId, attack });
    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: foe,
      target: pc,
      attack: { commandId: offer.commandId, attackHash: offer.attackHash },
      blocking: { revision: 1, slot: 'offHand', itemId: 'oaken-bulwark', die: 'd8' },
      roll: { mode: 'physical', faces: [2] }
    };
    const appRes = await ack(owner, 'actor_block_approve', approval);
    assert.equal(appRes.code, 'awaiting_gm');

    const tryDoubleSubtract = await ack(gm, 'actor_consequence', {
      ...base(attackId),
      source: foe,
      target: pc,
      approval: { approvalId: approval.approvalId, contentHash: appRes.contentHash },
      actors: [
        { ref: foe, expectedRevision: rev(foe), finalResources: { ap: { current: 5, temp: 0 } } },
        { ref: pc, expectedRevision: rev(pc), finalResources: { hp: { current: 43, temp: 0 } },
          equipmentWear: { slot: 'offHand', itemId: 'oaken-bulwark', blockingRevision: 1, beforeDie: 'd8', afterDie: 'd8', broken: false } }
      ],
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        finalAmount: 7,
        adjustmentReason: 'Bad afterBlock',
        chosenResult: JSON.stringify({
          capability: 'p12b-block:v1',
          approvalId: approval.approvalId,
          gmConfirmed: true,
          names: { source: 'Ashclaw Marauder', target: 'Defender' },
          attack,
          block: { slot: 'offHand', name: 'Oaken Bulwark', kind: 'shield', die: 'd8', face: 2, defending: true, reduction: 4 },
          afterBlock: 7,
          manual: [{ category: 'flat-dr', note: 'Attempted bake-in' }]
        })
      }
    });
    assert.equal(tryDoubleSubtract.code, 'approval_mismatch');

    const hpBefore = token(pc).character.health.current;
    const eqBefore = actors.clone(token(pc).character.equipment);
    const committed = await ack(gm, 'actor_consequence', {
      ...base(attackId),
      source: foe,
      target: pc,
      approval: { approvalId: approval.approvalId, contentHash: appRes.contentHash },
      actors: [
        { ref: foe, expectedRevision: rev(foe), finalResources: { ap: { current: 5, temp: 0 } } },
        { ref: pc, expectedRevision: rev(pc), finalResources: { hp: { current: hpBefore - 7, temp: 0 } },
          equipmentWear: { slot: 'offHand', itemId: 'oaken-bulwark', blockingRevision: 1, beforeDie: 'd8', afterDie: 'd8', broken: false } }
      ],
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        finalAmount: 7,
        adjustmentReason: 'B03 Aegis Ward +3 flat DR subtracted once after block (14 - 4 - 3 = 7)',
        chosenResult: JSON.stringify({
          capability: 'p12b-block:v1',
          approvalId: approval.approvalId,
          gmConfirmed: true,
          names: { source: 'Ashclaw Marauder', target: 'Defender' },
          attack,
          block: { slot: 'offHand', name: 'Oaken Bulwark', kind: 'shield', die: 'd8', face: 2, defending: true, reduction: 4 },
          afterBlock: 10,
          manual: [{ category: 'flat-dr', note: 'Aegis Ward +3 flat DR subtracted once after block' }]
        })
      }
    });
    assert.equal(committed.success, true, JSON.stringify(committed));
    assert.equal(hpBefore - token(pc).character.health.current, 7);
    assert.equal(committed.receipt.actors[1].equipmentWear.afterDie, 'd8');
    assert.deepEqual(token(pc).character.equipment, eqBefore);
    assert.equal(profile.damageReductionBreakdown(0, profile.damageReductionRecordsFor(token(pc))).result, 3);
  });
});
