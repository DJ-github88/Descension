/**
 * A04 — Hit Results and Defense Actions: Production-Stack Proof Suite
 *
 * Proves on the real registered production stack:
 *  1. Fail-closed defaults & unresolved open rules (D-EV-SRC, D-F1 stacking/cap, D-F2 multi-die).
 *  2. Ordinary Evasion miss spending 0 Parry AP (both Creature -> PC and PC -> Creature).
 *  3. Legal defense choice & ordering: own-turn Defend (1 AP, 2x equipment DR, no wear) +
 *     landed-hit Parry window (0 AP to open/declare) + A03 block & temp-HP absorption.
 *  4. Riposte (E1a, 1 AP) with approved protections (ignores flat DR & Defend doubling,
 *     equipment DR die still applies, Parry not recharged).
 *  5. Piercing (stabbing) critical with approved protections (flat DR only, never shrinks
 *     equipment DR die; critical bypasses armor).
 *  6. Matching Wizard interaction strictly in approved scope (D-F2 fail-closed on ordinary
 *     Evasion comparison; approved single-die critGate non-crit vs max-face crit; multi-die
 *     critGate refused).
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const blocks = require('../services/blockApprovals');
const strikes = require('../services/strikeApprovals');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const conditionProfile = require('../shared/services/sharedConditionProfile');
const evasionBeforeParry = require('../shared/services/evasionBeforeParry');
const ordinaryEvasion = require('../services/ordinaryEvasionAdapter');
const rp = require('../services/riposteExecution');
const facts = require('../services/combatResolutionFacts');
const { EVENTS: RW_EVENTS } = require('../services/reactionWindows');
const roomCheckpoint = require('../services/roomCheckpoint');

const uuid = () => crypto.randomUUID();
const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 12000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

const ARMOR = { slot: 'chest', itemId: 'weathered-hide', name: 'Weathered Hide', kind: 'armor', currentDie: 'd8' };
const EVENTS = [
  'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_recovery',
  'actor_blocking_view', 'actor_block_offer', 'actor_block_approve', 'actor_block_withdraw', 'actor_block_decline', 'actor_block_list',
  'actor_strike_approve', 'actor_strike_withdraw', 'actor_strike_decline', 'actor_strike_list',
  'actor_authored_admit', 'actor_authored_list', 'actor_spell_approve', 'actor_spell_list',
  'actor_relationship_set', 'actor_turn_boundary', 'combat_started', 'combat_ended',
  'actor_riposte_parent', 'actor_riposte_offer', 'actor_riposte_list', 'actor_riposte_cancel', 'actor_riposte_revalidate',
  ...RW_EVENTS
];

describe('A04 Hit Results and Defense Actions (registered production stack)', function () {
  this.timeout(45000);
  let server, writer, gm, owner, observer, gmUid, ownerUid, room, pcRef, foeRef, clients, epoch, rwEpoch;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const event of EVENTS) {
      server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
    }
    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    const observerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', observerUid);

    gm = server.connect({ token: 'gm' }); clients.push(gm); await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });
    for (const [tokenName, name] of [['owner', 'Owner'], ['observer', 'Observer']]) {
      const client = server.connect({ token: tokenName }); clients.push(client); await once(client, 'connect');
      const joined = once(client, 'room_joined');
      client.emit('join_room', { roomId: room.id, playerName: name, password: '' });
      await joined;
      if (tokenName === 'owner') owner = client; else observer = client;
    }

    server.players.get(owner.id).character = { id: 'ilsa', class: 'Spellguard' };
    server.setCharacterOwner('ilsa', ownerUid);

    const map = room.gameState.maps.default;
    map.gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };

    const pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      position: { x: 100, y: 100 },
      character: {
        id: 'ilsa',
        name: 'Ilsa',
        class: 'Spellguard',
        health: { current: 30, max: 40 },
        mana: { current: 20, max: 30 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 2,
        tempMana: 1,
        tempActionPoints: 0,
        equipment: {
          chest: { id: ARMOR.itemId, name: ARMOR.name, type: 'armor', subtype: 'LEATHER' },
          mainHand: { id: 'iron-shortsword', name: 'Iron Shortsword', type: 'weapon', subtype: 'SWORD' }
        }
      },
      state: { conditions: [] }
    };
    const foe = {
      id: 'foe',
      name: 'Goblin Skirmisher',
      creatureId: 'goblin-skirmisher',
      position: { x: 150, y: 100 },
      stats: { maxHp: 40, maxMana: 20, maxAP: 20 },
      state: {
        currentHp: 30,
        tempHealth: 5,
        currentMana: 10,
        tempMana: 0,
        currentActionPoints: 20,
        tempActionPoints: 1,
        conditions: []
      }
    };
    map.characterTokens.pc = pc;
    map.tokens.foe = foe;

    pcRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'ilsa' },
      snapshotHash: actors.hash(pc)
    })).ref;
    foeRef = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(foe)
    })).ref;
    assert.ok(pcRef && foeRef);

    assert.equal((await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pcRef, b: foeRef }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    })).success, true);

    const decl = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      actors: [{ ref: pcRef, expectedRevision: rev(pcRef), blockingDeclaration: { beforeRevision: 0, mode: 'block', pieces: [ARMOR] } }]
    });
    assert.equal(decl.success, true, JSON.stringify(decl));

    epoch = (await ack(owner, 'actor_snapshot', { roomId: room.id })).actionEpoch;
    rwEpoch = (await ack(gm, 'reaction_window_list', { roomId: room.id })).epoch;
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    if (typeof writer.stop === 'function') writer.stop();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => actors.locate(live(), ref).contract.revision;
  const base = () => ({ version: 1, roomId: room.id, commandId: uuid(), actionEpoch: epoch, baseCommitSequence: actors.ledger(live()).commitSequence });

  async function startCombatAndAdoptClock(order = [pcRef, foeRef]) {
    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: order.map(ref => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(started.success, true, JSON.stringify(started));
    const combat = live().gameState.combat;
    const adopted = await ack(gm, 'actor_turn_boundary', {
      ...base(),
      mode: 'adopt',
      combatHash: actors.hash(combat),
      expectedClock: null
    });
    assert.equal(adopted.success, true, JSON.stringify(adopted));
  }

  async function advanceTurn() {
    const combat = live().gameState.combat;
    const current = combat.effectLifecycle;
    const res = await ack(gm, 'actor_turn_boundary', {
      ...base(),
      mode: 'advance',
      combatHash: actors.hash(combat),
      expectedClock: { id: current.id, sequence: current.sequence }
    });
    assert.equal(res.success, true, JSON.stringify(res));
    return res;
  }

  function ordinaryOfferAttack(faces, { dice = '1d6+1', damageType = 'slicing', outcome = null, proposedDamage = null } = {}) {
    const firstFace = faces[0];
    const resolvedOutcome = outcome || (firstFace === 6 ? 'critical' : 'hit');
    const resolvedDamage = proposedDamage ?? (faces.reduce((a, b) => a + b, 0) + (resolvedOutcome === 'critical' ? 0 : 1));
    return {
      capability: 'p12b-attack:v1',
      source: foeRef,
      target: pcRef,
      sourceRevision: rev(foeRef),
      ability: { id: 'goblin-weapon', name: damageType === 'stabbing' ? 'Goblin Dagger' : 'Goblin Shortsword' },
      roll: { mode: 'physical', dice, faces },
      outcome: resolvedOutcome,
      damageType,
      proposedDamage: resolvedDamage,
      apCost: 2
    };
  }

  function buildStrikeApproval(faces, { weapon = {} } = {}) {
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pcRef,
      target: foeRef,
      weapon: {
        slot: 'mainHand',
        itemId: 'iron-shortsword',
        name: 'Iron Shortsword',
        weaponType: 'sword',
        typeSource: 'item',
        die: 6,
        damageType: 'slicing',
        attribute: 'strength',
        score: 12,
        modifier: 1,
        ...weapon
      },
      roll: { mode: 'physical', faces },
      proficiency: { weaponType: weapon.weaponType || 'sword', rank: 'NOVICE', rankSource: 'stored', die: 6, table: weapon.weaponType || 'sword', roll: { mode: 'physical', faces: [3] } },
      price: { ap: 2 }
    };
  }

  function buildStrikeCommand(approved, contentHash, overrides = {}) {
    const derived = strikes.deriveForRoom(live(), approved);
    const proficiency = overrides.proficiency || { kind: 'none', reason: 'Evasion or A04 proof outcome' };
    const defense = overrides.defense || { damageType: approved.weapon.damageType, automated: null, afterDefense: derived.proposed, manual: [], ruling: null };
    const finalAmount = overrides.finalAmount ?? defense.afterDefense;
    const notApplied = [];
    if (proficiency.kind === 'face') notApplied.push({ source: 'proficiency-face', text: `Face ${proficiency.face} (${approved.proficiency.table})` });
    if (proficiency.kind === 'deferred') notApplied.push({ source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] });
    if (derived.rollOutcome === 'critical') notApplied.push({ source: 'weapon-critical', text: strikes.FIXED_TEXT['weapon-critical'] });
    if (derived.rollOutcome === 'miss' && derived.missReason === 'natural-1') notApplied.push({ source: 'weapon-fumble', text: strikes.FIXED_TEXT['weapon-fumble'] });
    const chosen = {
      capability: 'p12a-strike:v1',
      approvalId: approved.approvalId,
      gmConfirmed: true,
      names: { source: 'Ilsa', target: 'Goblin Skirmisher' },
      weapon: approved.weapon,
      roll: approved.roll,
      proficiencyRecord: approved.proficiency,
      rollOutcome: derived.rollOutcome,
      proposed: derived.proposed,
      proficiency,
      defense,
      notApplied: overrides.notApplied || notApplied
    };
    const pc = token(pcRef), foe = token(foeRef);
    const pcAp = payments.tempFirst(pc.character.actionPoints.current, pc.character.tempActionPoints, 2);
    const fromTemp = Math.min(foe.state.tempHealth, finalAmount);
    return {
      ...base(),
      actors: [
        { ref: pcRef, expectedRevision: rev(pcRef), finalResources: { ap: pcAp } },
        { ref: foeRef, expectedRevision: rev(foeRef), finalResources: { hp: { current: Math.max(0, foe.state.currentHp - (finalAmount - fromTemp)), temp: foe.state.tempHealth - fromTemp } } }
      ],
      source: pcRef,
      target: foeRef,
      approval: { approvalId: approved.approvalId, contentHash },
      adjudication: {
        definitionId: 'basic-weapon-strike',
        definitionVersionOrHash: 'p12a-strike:v1/basic-weapon-strike',
        chosenResult: JSON.stringify(chosen),
        finalAmount,
        adjustmentReason: overrides.reason || ''
      }
    };
  }

  function buildDefendCommand() {
    const id = uuid();
    const pc = token(pcRef);
    const ap = payments.tempFirst(pc.character.actionPoints.current, pc.character.tempActionPoints || 0, 1);
    const record = conditionProfile.makeDefendingRecord(pcRef, id, 'defend-action');
    return {
      ...base(),
      source: pcRef,
      target: pcRef,
      actors: [{
        ref: pcRef,
        expectedRevision: rev(pcRef),
        finalResources: { ap },
        conditions: [{ op: 'add', recordId: id, record }]
      }],
      adjudication: {
        definitionId: conditionProfile.DEFEND_ACTION.definitionId,
        definitionVersionOrHash: conditionProfile.DEFEND_ACTION.version,
        chosenResult: JSON.stringify({ conditionKey: 'defending', action: 'defend', apCost: 1, recordId: id }),
        finalAmount: 1,
        adjustmentReason: 'PC Defend action (1 AP)'
      }
    };
  }

  it('1. fail-closed defaults & unresolved D-F1/D-F2 boundaries remain GM-adjudicated', async () => {
    const unconfigured = ordinaryEvasion.resolveApprovedEvasion(live(), pcRef);
    assert.equal(unconfigured.available, false);
    assert.equal(unconfigured.blocker, ordinaryEvasion.BLOCKERS.APPROVED_EVASION_UNAVAILABLE);

    // Multi-source Evasion stacking (D-F1) stays open-gm-ruling
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, {
      evasionSources: [{ source: 'cloak', value: 1 }, { source: 'stance', value: 1 }],
      parry: { available: true, actionPoints: 4, hasWeapon: true, stunned: false }
    });
    const stackingId = uuid();
    const stackingOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: stackingId, attack: ordinaryOfferAttack([2]) });
    assert.equal(stackingOffer.success, true);
    const stackingDiag = ordinaryEvasion.getAttackEvaluation(live(), stackingId);
    assert.equal(stackingDiag.status, 'open-gm-ruling');
    assert.ok(stackingDiag.evaluation.openRules.includes(evasionBeforeParry.OPEN_RULES.EVASION_STACKING));

    // Half-die cap zone (d6 face 4 vs Evasion +3 -> D-F1 cap) stays open-gm-ruling
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 3 });
    const capId = uuid();
    const capOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: capId, attack: ordinaryOfferAttack([4]) });
    assert.equal(capOffer.success, true);
    const capDiag = ordinaryEvasion.getAttackEvaluation(live(), capId);
    assert.equal(capDiag.status, 'open-gm-ruling');
    assert.ok(capDiag.evaluation.openRules.includes(evasionBeforeParry.OPEN_RULES.EVASION_CAP));

    // Multi-die non-authored formula (2d6+1) stays GM-ruled with blocker
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1 });
    const formulaId = uuid();
    const formulaOffer = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: formulaId,
      attack: ordinaryOfferAttack([1, 2], { dice: '2d6+1', proposedDamage: 4 })
    });
    assert.equal(formulaOffer.success, true);
    assert.equal(ordinaryEvasion.getAttackEvaluation(live(), formulaId).blocker, ordinaryEvasion.BLOCKERS.VALIDATED_DIE_FACE_UNAVAILABLE);

    assert.equal(roomCheckpoint.canonicalize(live().gameState, 'gameState').error, undefined);
  });

  it('2. Evasion miss (d6 face 2 vs Evasion +1) spends 0 Parry AP and publishes miss facts', async () => {
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1, parry: { available: true, actionPoints: 4, hasWeapon: true, stunned: false } });
    ordinaryEvasion.setApprovedEvasion(live(), foeRef, { evasion: 1 });

    // Creature -> PC miss at actor_block_offer
    let offeredToOwner = null;
    owner.once('actor_block_offered', payload => { offeredToOwner = payload; });
    const offerCmdId = uuid();
    const pcBefore = actors.clone(token(pcRef).character);
    const armorBefore = actors.clone(token(pcRef).state.equipmentBlocking);

    const offerRes = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: offerCmdId,
      attack: ordinaryOfferAttack([2])
    });
    assert.equal(offerRes.success, false);
    assert.equal(offerRes.code, 'attack_missed_evasion');

    await new Promise(r => setTimeout(r, 25));
    assert.equal(offeredToOwner, null);

    // Parry window cannot open for the missed attack
    const parryOpen = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: offerCmdId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foeRef,
      invited: [pcRef],
      gmCommit: { refs: [foeRef], note: 'Parry after Evasion miss' }
    });
    assert.equal(parryOpen.success, false);
    assert.equal(parryOpen.code, 'attack_missed_evasion');
    assert.deepEqual(token(pcRef).character, pcBefore);
    assert.deepEqual(token(pcRef).state.equipmentBlocking, armorBefore);

    const missFacts = facts.extractMissedOfferFacts({
      roomId: room.id,
      commandId: offerCmdId,
      attack: ordinaryOfferAttack([2]),
      evaluation: offerRes.details.evasionEvaluation
    });
    assert.equal(missFacts.outcome.hit, false);
    assert.equal(missFacts.outcome.miss, true);
    assert.equal(missFacts.outcome.missReason, 'evasion');
    assert.equal(missFacts.defenseOrdering.evasionCheckedBeforeParry, true);
    assert.equal(missFacts.defenseOrdering.parryWindowOpened, false);
    assert.equal(missFacts.defenseOrdering.parryApSpentOnMiss, 0);
    assert.equal(missFacts.hpLoss.baseHpLost, 0);
    assert.equal(missFacts.consumerAvailability.b02.hit, false);
    assert.equal(missFacts.consumerAvailability.b04.hit, false);

    // PC -> Creature (P12A) miss at face 2 vs Evasion +1
    const foeBeforeHp = { current: token(foeRef).state.currentHp, temp: token(foeRef).state.tempHealth };
    const foeBeforeRev = rev(foeRef);
    const approved = buildStrikeApproval([2]);
    const reg = await ack(owner, 'actor_strike_approve', approved);
    assert.equal(reg.code, 'awaiting_gm');
    assert.equal((await ack(gm, 'actor_consequence', buildStrikeCommand(approved, reg.contentHash, { finalAmount: 3, reason: 'Force dmg' }))).code, 'miss_requires_zero');
    const committedMiss = await ack(gm, 'actor_consequence', buildStrikeCommand(approved, reg.contentHash));
    assert.equal(committedMiss.success, true, JSON.stringify(committedMiss));
    assert.equal(token(pcRef).character.actionPoints.current, 2);

    const strikeMissFacts = facts.extractCommittedFacts({
      receipt: committedMiss.receipt,
      before: { revision: foeBeforeRev, hp: foeBeforeHp },
      room: live(),
      evasionEvaluation: strikes.deriveForRoom(live(), approved).evasionEvaluation
    });
    assert.equal(strikeMissFacts.outcome.result, 'miss');
    assert.equal(strikeMissFacts.outcome.hit, false);
    assert.equal(strikeMissFacts.outcome.missReason, 'evasion');
    assert.equal(strikeMissFacts.defenseOrdering.evasionCheckedBeforeParry, true);
    assert.equal(strikeMissFacts.defenseOrdering.parryApSpentOnMiss, 0);
    assert.equal(strikeMissFacts.hpLoss.baseHpLost, 0);
  });

  it('3. Legal defense choice & ordering: own-turn Defend (1 AP) + landed-hit Parry choice + block & HP-loss facts', async () => {
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1, parry: { available: true, actionPoints: 3, hasWeapon: true, stunned: false } });

    // Out of combat Defend refused (not_your_turn, 0 AP spent)
    assert.equal((await ack(owner, 'actor_consequence', buildDefendCommand())).code, 'not_your_turn');
    assert.equal(token(pcRef).character.actionPoints.current, 4);

    // Start combat with PC first and adopt C4 clock; PC takes Defend (1 AP)
    await startCombatAndAdoptClock([pcRef, foeRef]);
    const defendCommit = await ack(owner, 'actor_consequence', buildDefendCommand());
    assert.equal(defendCommit.success, true, JSON.stringify(defendCommit));
    assert.equal(token(pcRef).character.actionPoints.current, 3);
    assert.equal(blocks.holdsDefending(token(pcRef)), true);

    // Advance to Goblin's turn (seq 1); off-turn Defend refused
    await advanceTurn();
    assert.equal((await ack(owner, 'actor_consequence', buildDefendCommand())).code, 'not_your_turn');

    // Goblin swings 1d6+1 rolling face [5] (clears Evasion +1 -> proposed 6 slicing)
    const offerCmdId = uuid();
    const attack = ordinaryOfferAttack([5]);
    const offerRes = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: offerCmdId, attack });
    assert.equal(offerRes.success, true, JSON.stringify(offerRes));
    assert.equal(ordinaryEvasion.getAttackEvaluation(live(), offerCmdId).evaluation.parry.momentOpens, true);

    // Parry window legally opens after Evasion clears, and PC privately declares universal_parry (0 AP charged by collector)
    const openParry = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: offerCmdId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foeRef,
      invited: [pcRef],
      gmCommit: { refs: [], note: '' }
    });
    assert.equal(openParry.success, true, JSON.stringify(openParry));
    const windowId = openParry.windows[0].windowId;
    const gsBeforeParryDeclare = actors.hash(live().gameState);
    const declareParry = await ack(owner, 'reaction_window_change', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      windowId,
      reactor: pcRef,
      cardKey: 'universal_parry',
      label: 'Parry',
      note: 'Legal Parry declaration after Evasion',
      expectedRevision: 0,
      withdrawn: false
    });
    assert.equal(declareParry.success, true, JSON.stringify(declareParry));
    assert.equal(actors.hash(live().gameState), gsBeforeParryDeclare);
    assert.equal(token(pcRef).character.actionPoints.current, 3);

    // Attack proceeds to A03 block while Defending is active (d8 face 2 -> 4 DR, no wear; 2 temp HP absorbs remaining 2 dmg)
    const { declaration, piece } = blocks.firstAvailable(token(pcRef));
    const blockApproval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: foeRef,
      target: pcRef,
      attack: { commandId: offerCmdId, attackHash: offerRes.attackHash },
      blocking: { revision: declaration.revision, slot: piece.slot, itemId: piece.itemId, die: piece.currentDie },
      roll: { mode: 'physical', faces: [2] }
    };
    const regBlock = await ack(owner, 'actor_block_approve', blockApproval);
    assert.equal(regBlock.code, 'awaiting_gm', JSON.stringify(regBlock));

    const pcBefore = token(pcRef), foeBefore = token(foeRef);
    const pcBeforeHp = { current: pcBefore.character.health.current, temp: pcBefore.character.tempHealth };
    const pcBeforeRev = rev(pcRef);
    const reduction = conditionProfile.blockingReduction(2, true); // 4
    const afterBlock = Math.max(0, attack.proposedDamage - reduction); // 2
    const wear = blocks.expectedWear(pcBefore, blockApproval).entry;
    assert.equal(wear.afterDie, 'd8');
    const chosen = {
      capability: 'p12b-block:v1',
      approvalId: blockApproval.approvalId,
      gmConfirmed: true,
      names: { source: 'Goblin Skirmisher', target: 'Ilsa' },
      attack,
      block: { slot: piece.slot, name: piece.name, kind: piece.kind, die: piece.currentDie, face: 2, defending: true, reduction },
      afterBlock,
      manual: []
    };
    const blockCmd = {
      ...base(),
      commandId: offerCmdId,
      source: foeRef,
      target: pcRef,
      approval: { approvalId: blockApproval.approvalId, contentHash: regBlock.contentHash },
      actors: [
        { ref: foeRef, expectedRevision: rev(foeRef), finalResources: { ap: payments.tempFirst(foeBefore.state.currentActionPoints, foeBefore.state.tempActionPoints, attack.apCost) } },
        { ref: pcRef, expectedRevision: rev(pcRef), finalResources: { hp: { current: 30, temp: 0 } }, equipmentWear: wear }
      ],
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        chosenResult: JSON.stringify(chosen),
        finalAmount: afterBlock,
        adjustmentReason: ''
      }
    };
    // While the 8-second on_hit Parry window is open, consequence commit is held back.
    const heldCommit = await ack(gm, 'actor_consequence', blockCmd);
    assert.equal(heldCommit.success, false, JSON.stringify(heldCommit));
    assert.equal(heldCommit.code, 'reaction_window_hold_active');

    // Wait past the 8-second window cutoff so the player's Parry declaration settles, then commit block.
    await new Promise(r => setTimeout(r, 8050));
    const blockCommit = await ack(gm, 'actor_consequence', { ...blockCmd, baseCommitSequence: actors.ledger(live()).commitSequence });
    assert.equal(blockCommit.success, true, JSON.stringify(blockCommit));
    assert.equal(token(pcRef).state.equipmentBlocking.pieces[0].currentDie, 'd8');

    const blockFacts = facts.extractCommittedFacts({
      receipt: blockCommit.receipt,
      before: { revision: pcBeforeRev, hp: pcBeforeHp },
      room: live(),
      evasionEvaluation: ordinaryEvasion.getAttackEvaluation(live(), offerCmdId).evaluation
    });
    assert.equal(blockFacts.outcome.hit, true);
    assert.equal(blockFacts.outcome.critical, false);
    assert.equal(blockFacts.defenseOrdering.evasionCheckedBeforeParry, true);
    assert.equal(blockFacts.defenseOrdering.defendingActive, true);
    assert.equal(blockFacts.defenseOrdering.equipmentBlockApplied, true);
    assert.equal(blockFacts.hpLoss.adjudicatedAmount, 2);
    assert.equal(blockFacts.hpLoss.tempHpAbsorbed, 2);
    assert.equal(blockFacts.hpLoss.baseHpLost, 0);
    assert.equal(blockFacts.consumerAvailability.b04.hitWithZeroBaseHpLoss, true);
    assert.equal(blockFacts.consumerAvailability.b02.baseHpLost, 0);
    assert.equal(blockFacts.consumerAvailability.b02.tempHpAbsorbed, 2);
  });

  it('4. Riposte (E1a, 1 AP) commits after GM-attested Parry with approved protections published', async () => {
    const parentReq = await ack(gm, 'actor_riposte_parent', {
      roomId: room.id,
      requestId: uuid(),
      actionEpoch: actors.epoch(live()),
      windowEpoch: rwEpoch,
      existingWindowId: null,
      source: pcRef,
      target: foeRef,
      attackReference: 'goblin-swing-1',
      parryReference: 'ilsa-parry-1'
    });
    assert.equal(parentReq.success, true, JSON.stringify(parentReq));
    const parent = parentReq.parent;
    const offerData = {
      roomId: room.id,
      requestId: uuid(),
      actionEpoch: actors.epoch(live()),
      windowEpoch: rwEpoch,
      parentId: parent.id,
      parentEpoch: parent.originEpoch,
      parentProof: parent.proof,
      windowId: null,
      attack: { id: parent.attackId, attacker: foeRef, defender: pcRef },
      parry: { id: parent.parryId, success: true, paid: true, timingConfirmed: true, note: 'GM attested Parry paid 1 AP' },
      source: pcRef,
      target: foeRef,
      receiptRef: null
    };
    const offered = await ack(gm, 'actor_riposte_offer', offerData);
    assert.equal(offered.success, true, JSON.stringify(offered));
    const p = offered.opportunity;

    const declared = await ack(owner, 'reaction_window_change', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      windowId: p.windowId,
      reactor: pcRef,
      cardKey: 'universal_riposte',
      label: 'Riposte',
      note: 'Counter-attack within 5 ft',
      expectedRevision: 0,
      withdrawn: false
    });
    assert.equal(declared.success, true, JSON.stringify(declared));
    await new Promise(r => setTimeout(r, 8050));

    const riposteApproval = {
      version: 1,
      capability: rp.CAPABILITY,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pcRef,
      target: foeRef,
      opportunityId: p.id,
      proof: p.proof,
      weapon: {
        slot: 'mainHand',
        itemId: 'iron-shortsword',
        name: 'Iron Shortsword',
        weaponType: 'sword',
        typeSource: 'item',
        die: 6,
        damageType: 'slicing',
        attribute: 'strength',
        score: 12,
        modifier: 1
      },
      roll: { mode: 'physical', faces: [4] },
      price: { ap: 1 }
    };
    const reg = await ack(owner, 'actor_strike_approve', riposteApproval);
    assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));

    const listed = (await ack(gm, 'actor_riposte_list', { roomId: room.id })).opportunities.find(o => o.id === p.id);
    const pc = token(pcRef), foe = token(foeRef);
    const foeBeforeHp = { current: foe.state.currentHp, temp: foe.state.tempHealth };
    const foeBeforeRev = rev(foeRef);
    const amount = 4; // Weapon die face 4; flat DR & Defend doubling ignored, equipment DR die still applies if worn
    const fromTemp = Math.min(foe.state.tempHealth, amount);
    const chosen = {
      capability: rp.CAPABILITY,
      approvalId: riposteApproval.approvalId,
      opportunityId: p.id,
      gmConfirmed: true,
      names: { source: 'Ilsa', target: 'Goblin Skirmisher' },
      weapon: riposteApproval.weapon,
      roll: riposteApproval.roll,
      rollOutcome: 'hit',
      positions: [pc.position, foe.position],
      parentKeys: listed.parentKeys,
      offerHash: listed.offerHash,
      notApplied: rp.UNAPPLIED
    };
    const cmd = {
      ...base(),
      source: pcRef,
      target: foeRef,
      approval: { approvalId: riposteApproval.approvalId, contentHash: reg.contentHash },
      actors: [
        { ref: pcRef, expectedRevision: rev(pcRef), finalResources: { ap: payments.tempFirst(pc.character.actionPoints.current, pc.character.tempActionPoints, 1) } },
        { ref: foeRef, expectedRevision: rev(foeRef), finalResources: { hp: { current: foe.state.currentHp - (amount - fromTemp), temp: foe.state.tempHealth - fromTemp } } }
      ],
      adjudication: {
        definitionId: rp.DEFINITION_ID,
        definitionVersionOrHash: rp.DEFINITION_HASH,
        chosenResult: JSON.stringify(chosen),
        finalAmount: amount,
        adjustmentReason: rp.RULING
      }
    };
    const committed = await ack(gm, 'actor_consequence', cmd);
    assert.equal(committed.success, true, JSON.stringify(committed));
    assert.equal(token(pcRef).character.actionPoints.current, 3); // 1 AP Riposte only; Parry not recharged
    assert.equal(token(foeRef).state.tempHealth, 1);

    // Exact replay returns original receipt
    const replay = await ack(gm, 'actor_consequence', cmd);
    assert.equal(replay.receipt.commandId, committed.receipt.commandId);
    assert.equal(token(pcRef).character.actionPoints.current, 3);

    const riposteFacts = facts.extractCommittedFacts({
      receipt: committed.receipt,
      before: { revision: foeBeforeRev, hp: foeBeforeHp },
      room: live()
    });
    assert.equal(riposteFacts.attack.kind, 'riposte');
    assert.equal(riposteFacts.outcome.hit, true);
    assert.deepEqual(riposteFacts.protections.riposteProtections, {
      reactionId: 'universal_riposte',
      apCost: 1,
      ignoresFlatDr: true,
      ignoresDefendDoubling: true,
      equipmentDrDieStillApplies: true,
      parryNotRecharged: true,
      modifierRuleOpen: 'D13-5b'
    });
    assert.equal(riposteFacts.hpLoss.adjudicatedAmount, 4);
    assert.equal(riposteFacts.hpLoss.tempHpAbsorbed, 4);
    assert.equal(riposteFacts.hpLoss.baseHpLost, 0);
  });

  it('5. Piercing (stabbing) critical lowers flat DR only, never shrinks equipment DR die, and bypasses armor', async () => {
    // Give Goblin a +3 flat DR condition so critical flat-DR handling is exercised
    const drId = uuid();
    const drCond = {
      version: 1,
      id: drId,
      recordId: drId,
      conditionKey: 'iron-bark',
      originalName: 'Iron Bark',
      name: 'Iron Bark',
      type: 'buff',
      kind: 'effect',
      target: foeRef,
      targetId: foeRef.tokenId,
      targetType: foeRef.kind,
      source: 'manual',
      isMagical: false,
      stackable: false,
      hasOverTimeEffect: false,
      sharedTiming: 'manual',
      durationType: 'manual',
      effects: { damageReduction: 3 }
    };
    const addDr = await ack(gm, 'actor_consequence', {
      ...base(),
      target: foeRef,
      actors: [{ ref: foeRef, expectedRevision: rev(foeRef), conditions: [{ op: 'add', recordId: drId, record: drCond }] }]
    });
    assert.equal(addDr.success, true, JSON.stringify(addDr));

    // PC -> Creature stabbing critical [6, 4] = 10
    const approved = buildStrikeApproval([6, 4], {
      weapon: { itemId: 'steel-dagger', name: 'Steel Dagger', weaponType: 'dagger', die: 6, damageType: 'stabbing', attribute: 'agility', modifier: 1 }
    });
    const reg = await ack(owner, 'actor_strike_approve', approved);
    assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));

    const foeBeforeHp = { current: token(foeRef).state.currentHp, temp: token(foeRef).state.tempHealth };
    const foeBeforeRev = rev(foeRef);
    const strikeCmd = buildStrikeCommand(approved, reg.contentHash, {
      defense: {
        damageType: 'stabbing',
        automated: null, // Criticals never auto-subtract flat DR in P12A
        afterDefense: 10,
        manual: ['condition'],
        ruling: { verdict: 'applied-in-final', note: 'Piercing critical lowers flat DR 3 -> 1; final 9' }
      },
      finalAmount: 9,
      reason: 'Piercing critical reduces flat DR by 2 (3 -> 1), never shrinking equipment DR die'
    });
    const critCommit = await ack(gm, 'actor_consequence', strikeCmd);
    assert.equal(critCommit.success, true, JSON.stringify(critCommit));

    const critFacts = facts.extractCommittedFacts({
      receipt: critCommit.receipt,
      before: { revision: foeBeforeRev, hp: foeBeforeHp },
      room: live()
    });
    assert.equal(critFacts.outcome.result, 'critical');
    assert.equal(critFacts.outcome.hit, true);
    assert.equal(critFacts.outcome.critical, true);
    assert.equal(critFacts.outcome.criticalRule, 'ordinary-top-face');
    assert.equal(critFacts.protections.criticalBypassesArmor, true);
    assert.deepEqual(critFacts.protections.piercingCritical, {
      applicable: true,
      damageType: 'stabbing',
      flatDrReduction: 2,
      flatDrOnly: true,
      shrinksEquipmentDrDie: false,
      automated: false
    });
    assert.equal(critFacts.hpLoss.adjudicatedAmount, 9);
    assert.equal(critFacts.hpLoss.tempHpAbsorbed, 5);
    assert.equal(critFacts.hpLoss.baseHpLost, 4);
    assert.equal(critFacts.consumerAvailability.b02.critical, true);
    assert.equal(critFacts.consumerAvailability.b04.critical, true);

    // Creature -> PC stabbing critical [6, 3]: armor bypassed, d8 equipment DR die never shrunk
    const critOffer = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: uuid(),
      attack: ordinaryOfferAttack([6, 3], { dice: '1d6+1', damageType: 'stabbing', outcome: 'critical', proposedDamage: 9 })
    });
    assert.equal(critOffer.success, false);
    assert.equal(critOffer.code, 'critical_bypasses_armor');
    assert.equal(token(pcRef).state.equipmentBlocking.pieces[0].currentDie, 'd8');
  });

  it('6. Matching Wizard interactions stay strictly inside approved D-F2 and single-die critGate scope', async () => {
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1, parry: { available: true, actionPoints: 4, hasWeapon: true, stunned: false } });
    ordinaryEvasion.setApprovedEvasion(live(), foeRef, { evasion: 1 });

    // 6A: Same 1d6+1 face [2] as Wizard Slicing Bolt stays D-F2 open-gm-ruling (does NOT auto-evade)
    const wizCreatureDraft = {
      name: 'Wizard Slicing Bolt',
      description: 'Single-target Wizard formula damage spell.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
      effectTypes: ['damage'],
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
      resourceCost: { actionPoints: 1, mana: 3 },
      damageConfig: { damageType: 'direct', elementType: 'arcane', formula: '1d6+1', resolution: 'DICE' }
    };
    token(foeRef).authoredAbility = { schemaVersion: 1, record: { ...actors.clone(wizCreatureDraft), authoredDraft: wizCreatureDraft, authoredDefinitionId: uuid() }, librarySpellId: null };
    const admitCreature = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      source: foeRef,
      expectedSourceRevision: rev(foeRef),
      definitionVersion: 1
    });
    assert.equal(admitCreature.success, true, JSON.stringify(admitCreature));
    const grant = token(foeRef).state.actorContract.authoredAdmission;
    const creatureEntry = installed.lookup(live(), { definitionId: pure.actionId(grant.definitionRef) });
    const wizCmdId = uuid();
    const attempt = {
      version: 1,
      roomId: room.id,
      approvalId: wizCmdId,
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: foeRef,
      target: pcRef,
      sourceAuthority: { admissionId: grant.requestId, associationHash: grant.associationHash, gmUid: grant.gmUid },
      spell: { definitionId: pure.actionId(creatureEntry.definitionRef), definitionHash: `${pure.CAPABILITY}/${creatureEntry.definitionRef.definitionHash}`, name: 'Wizard Slicing Bolt', kind: 'damage', damageTypes: creatureEntry.descriptor.effect.damageTypes },
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [2] }], constant: 1, reading: '1d6+1', total: 3 },
      price: creatureEntry.descriptor.price,
      classPayment: null
    };
    const wizOffer = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: wizCmdId,
      attack: {
        capability: 'p12b-attack:v1',
        source: foeRef,
        target: pcRef,
        sourceRevision: rev(foeRef),
        ability: { id: attempt.spell.definitionId, name: 'Wizard Slicing Bolt' },
        roll: { mode: 'physical', dice: '1d6+1', faces: [2] },
        outcome: 'hit',
        damageType: 'arcane',
        proposedDamage: 3,
        apCost: 1,
        authored: { attempt, targetRevision: rev(pcRef), blockApplicable: false, ruling: 'GM rules hit (D-F2 open)', targeting: creatureEntry.canonicalDefinition.targeting }
      }
    });
    assert.equal(wizOffer.success, true, JSON.stringify(wizOffer));
    const wizDiag = ordinaryEvasion.getAttackEvaluation(live(), wizCmdId);
    assert.equal(wizDiag.status, 'open-gm-ruling');
    assert.ok(wizDiag.evaluation.openRules.includes(evasionBeforeParry.OPEN_RULES.FORMULA_AND_WIZARD_EVASION));

    // 6B: Approved single-die PC Wizard critGate (1d8 Arcane + ON CRIT Stunned)
    const makeCritBolt = (formula = '1d8') => {
      const d = {
        name: formula === '1d8' ? 'Crippling Bolt' : 'Multi-Die Crippling Bolt',
        description: 'Single-die Wizard critGate test spell.',
        spellType: 'ACTION',
        typeConfig: { castTimeType: 'IMMEDIATE' },
        effectTypes: ['damage', 'control'],
        damageConfig: { damageType: 'direct', elementType: 'arcane', formula, resolution: 'DICE' },
        controlConfig: {
          authoredCondition: {
            profile: pure.EFFECT_CAPABILITY,
            effect: 'stunned',
            expiryPolicy: 'gm-manual',
            durationText: 'Until dispelled',
            gmNote: 'GM adjudicates spell resolution.'
          }
        },
        targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['enemy'] },
        resourceCost: { actionPoints: 1, mana: 3 },
        triggerConfig: {
          global: { logicType: 'AND', compoundTriggers: [] },
          effectTriggers: {
            control: {
              logicType: 'AND',
              compoundTriggers: [{ id: 'critical_hit', category: 'combat', name: 'Critical Hit', parameters: { perspective: 'self' } }],
              targetingOverride: null
            }
          },
          conditionalEffects: {},
          buffDebuffTriggers: {},
          requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
          triggerRole: { mode: 'CONDITIONAL' }
        }
      };
      return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
    };

    // Multi-die 2d6 critGate refuses admission (multi-die crit rules stay open)
    const badMultiCrit = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record: makeCritBolt('2d6'),
      definitionVersion: 1,
      classId: 'spellguard'
    });
    assert.equal(badMultiCrit.success, false);

    // Admit single-die 1d8 critGate spell
    const goodCrit = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record: makeCritBolt('1d8'),
      definitionVersion: 1,
      classId: 'spellguard'
    });
    assert.equal(goodCrit.success, true, JSON.stringify(goodCrit));
    const entry = installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(goodCrit.definitionRef));

    const submitCritCast = async face => {
      const d = entry.canonicalDefinition;
      const approval = {
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: epoch,
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: pcRef,
        target: foeRef,
        spell: { definitionId: pure.actionId(entry.definitionRef), definitionHash: `${pure.EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}`, name: d.name, kind: 'effect', damageTypes: d.effects.direct.damageTypes },
        roll: { mode: 'physical', dice: [{ sides: 8, faces: [face] }], constant: 0, reading: '1d8', total: face },
        price: entry.descriptor.price,
        classPayment: null,
        effectTerms: effect.termsFor(d)
      };
      const evalSpell = ordinaryEvasion.evaluateSpellApproval(live(), approval);
      assert.equal(evalSpell.status, 'open-gm-ruling');

      const reg = await ack(owner, 'actor_spell_approve', approval);
      assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));

      const foeBeforeHp = { current: token(foeRef).state.currentHp, temp: token(foeRef).state.tempHealth };
      const foeBeforeRev = rev(foeRef);
      const pcPools = actors.resources(token(pcRef), 'character');
      const pay = { ap: payments.tempFirst(pcPools.ap.current, pcPools.ap.temp, approval.price.ap), mana: payments.tempFirst(pcPools.mana.current, pcPools.mana.temp, approval.price.mana) };
      const applies = effect.conditionApplies(approval.effectTerms, undefined, approval.roll);
      const plan = applies ? effect.conditionPlan(approval, token(foeRef).state.conditions || []) : { ops: null, combination: null };
      const fromTemp = Math.min(foeBeforeHp.temp, face);
      const targetEntry = {
        ref: foeRef,
        expectedRevision: foeBeforeRev,
        finalResources: { hp: { current: Math.max(0, foeBeforeHp.current - (face - fromTemp)), temp: foeBeforeHp.temp - fromTemp } },
        ...(applies ? { conditions: plan.ops } : {})
      };
      const cmd = {
        ...base(),
        source: pcRef,
        target: foeRef,
        approval: { approvalId: approval.approvalId, contentHash: reg.contentHash },
        actors: [{ ref: pcRef, expectedRevision: rev(pcRef), finalResources: pay }, targetEntry],
        adjudication: {
          definitionId: approval.spell.definitionId,
          definitionVersionOrHash: approval.spell.definitionHash,
          finalAmount: face,
          adjustmentReason: '',
          chosenResult: JSON.stringify(effect.resultFor(approval, { gmConfirmed: true, timing: d.timing, timingNote: 'GM resolved', evidence: 'table' }, applies ? (plan.combination || null) : null))
        }
      };
      const committed = await ack(gm, 'actor_consequence', cmd);
      assert.equal(committed.success, true, JSON.stringify(committed));
      return { committed, foeBeforeHp, foeBeforeRev };
    };

    // Non-crit face [4]: absorbed completely by Goblin's 5 temp HP; Stunned NOT applied
    const nonCrit = await submitCritCast(4);
    assert.equal(conditionProfile.holdsStunned(token(foeRef)), false);
    const nonCritFacts = facts.extractCommittedFacts({
      receipt: nonCrit.committed.receipt,
      before: { revision: nonCrit.foeBeforeRev, hp: nonCrit.foeBeforeHp },
      room: live()
    });
    assert.equal(nonCritFacts.attack.kind, 'wizard');
    assert.equal(nonCritFacts.outcome.result, 'hit');
    assert.equal(nonCritFacts.outcome.hit, true);
    assert.equal(nonCritFacts.outcome.critical, false);
    assert.equal(nonCritFacts.outcome.criticalRule, 'wizard-single-die-max-face');
    assert.equal(nonCritFacts.hpLoss.tempHpAbsorbed, 4);
    assert.equal(nonCritFacts.hpLoss.baseHpLost, 0);
    assert.equal(nonCritFacts.consumerAvailability.b04.critTriggered, false);
    assert.equal(nonCritFacts.consumerAvailability.b04.hitWithZeroBaseHpLoss, true);

    // Max-face crit [8]: remaining 1 temp HP + 7 base HP lost; Stunned applied atomically
    const crit = await submitCritCast(8);
    assert.equal(conditionProfile.holdsStunned(token(foeRef)), true);
    const critFacts = facts.extractCommittedFacts({
      receipt: crit.committed.receipt,
      before: { revision: crit.foeBeforeRev, hp: crit.foeBeforeHp },
      room: live()
    });
    assert.equal(critFacts.attack.kind, 'wizard');
    assert.equal(critFacts.outcome.result, 'critical');
    assert.equal(critFacts.outcome.hit, true);
    assert.equal(critFacts.outcome.critical, true);
    assert.equal(critFacts.outcome.criticalRule, 'wizard-single-die-max-face');
    assert.equal(critFacts.hpLoss.tempHpAbsorbed, 1);
    assert.equal(critFacts.hpLoss.baseHpLost, 7);
    assert.equal(critFacts.consumerAvailability.b04.critTriggered, true);
    assert.equal(critFacts.consumerAvailability.b02.critical, true);
    assert.equal(critFacts.consumerAvailability.b02.baseHpLost, 7);
  });
});
