/**
 * MYTHRILL A02 | @interrupt-proof — Reaction Windows and Interruptions (production stack)
 * Exercises real Socket.IO + authority stack across:
 * 1) Ordinary combat action (P12B creature weapon strike -> block -> on_hit 8s hold -> competing responses ->
 *    duplicate response -> decline/withdrawal -> 8s expiry -> original action commits once + idempotent replay).
 * 2) Pending action void/cancellation interrupts open hold window and notifies audience.
 * 3) Wizard action (P14 Ember Bolt -> targeting 8s hold -> competing responses -> duplicate -> withdrawal ->
 *    manual interrupt -> original action commits once + reconciled post-commit T1-T6 after_damage window + controls).
 * 4) Post-commit collector fault isolation preserves admitted P7 receipt.
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const blocks = require('../services/blockApprovals');
const payments = require('../services/spellPayments');
const installed = require('../services/installedAuthoredAbilities');
const relationships = require('../services/actorRelationships');
const pure = require('../../vtt-react/src/services/authoredAbility');

const uuid = () => crypto.randomUUID();
const ack = (socket, event, data) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ACK timeout ${event}`)), 12000);
  socket.emit(event, data, reply => {
    clearTimeout(timer);
    resolve(reply);
  });
});
const once = (socket, event) => new Promise(resolve => socket.once(event, resolve));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const ARMOR = { slot: 'chest', itemId: 'weathered-hide', name: 'Weathered Hide', kind: 'armor', currentDie: 'd8' };

function emberBoltRecord(name = 'Ember Bolt') {
  const draft = {
    name,
    description: 'Normal single-target immediate damage spell.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'ember' },
    effectTypes: ['damage'],
    targetingMode: 'unified',
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['enemy'] },
    resourceCost: { actionPoints: 1, resourceTypes: ['mana'], resourceValues: { mana: 2 } },
    damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d6', resolution: 'DICE' }
  };
  return { ...actors.clone(draft), authoredDefinitionId: uuid(), authoredDraft: actors.clone(draft) };
}

function arcaneSparkRecord(name = 'Arcane Spark') {
  const draft = {
    name,
    description: 'Whole-spell follow-up after my damage.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
    effectTypes: ['damage'],
    targetingMode: 'unified',
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['enemy'] },
    resourceCost: { actionPoints: 1, resourceTypes: ['mana'], resourceValues: { mana: 1 } },
    damageConfig: { damageType: 'direct', elementType: 'arcane', formula: '1d4', resolution: 'DICE' },
    triggerConfig: {
      global: {
        logicType: 'AND',
        compoundTriggers: [{
          id: 'follow_up_after_damage',
          category: 'combat',
          name: 'Follow-up After My Damage',
          parameters: {}
        }]
      },
      effectTriggers: {},
      conditionalEffects: {},
      buffDebuffTriggers: {},
      requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
      triggerRole: { mode: 'CONDITIONAL' }
    }
  };
  return { ...actors.clone(draft), authoredDefinitionId: uuid(), authoredDraft: actors.clone(draft) };
}

describe('A02 Reaction windows, holds, competing responses, and return to original action (production stack)', function() {
  this.timeout(35000);

  let server, writer, room, gm, ownerA, ownerB, observer;
  let gmUid, uidA, uidB, uidObs, lyra, kael, bram, foe, epoch, emberDef, sparkDef, events;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer, characterOwners: {} });
    await server.start();

    for (const ev of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_spell_approve', 'actor_spell_withdraw',
      'actor_block_offer', 'actor_block_approve', 'actor_block_decline', 'actor_blocking_view',
      'actor_authored_admit', 'actor_trigger_list', 'actor_trigger_register', 'actor_trigger_revoke',
      'actor_relationship_set', 'combat_started', 'actor_turn_boundary',
      'reaction_window_list', 'reaction_window_open', 'reaction_window_change', 'reaction_window_interrupt'
    ]) {
      server.setEventLimits(ev, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId('gm');
    uidA = server.nextUserId('ownerA');
    uidB = server.nextUserId('ownerB');
    uidObs = server.nextUserId('observer');
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('ownerA', uidA);
    server.registerAuthToken('ownerB', uidB);
    server.registerAuthToken('observer', uidObs);
    server.setCharacterOwner('char-lyra', uidA);
    server.setCharacterOwner('char-kael', uidB);
    server.setCharacterOwner('char-bram', uidObs);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

    const sockets = {};
    for (const [token, charId] of [['ownerA', 'char-lyra'], ['ownerB', 'char-kael'], ['observer', 'char-bram']]) {
      const sock = server.connect({ token });
      await once(sock, 'connect');
      const joined = once(sock, 'room_joined');
      sock.emit('join_room', { roomId: room.id, playerName: token, password: '', character: { id: charId } });
      await joined;
      sockets[token] = sock;
    }
    ownerA = sockets.ownerA;
    ownerB = sockets.ownerB;
    observer = sockets.observer;

    events = { gm: [], ownerA: [], ownerB: [], observer: [] };
    gm.on('reaction_window_changed', payload => events.gm.push(payload));
    ownerA.on('reaction_window_changed', payload => events.ownerA.push(payload));
    ownerB.on('reaction_window_changed', payload => events.ownerB.push(payload));
    observer.on('reaction_window_changed', payload => events.observer.push(payload));

    const map = room.gameState.maps.default;
    map.gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };
    map.tokens.foe = {
      id: 'foe',
      name: 'Rust Raider',
      mapId: 'default',
      position: { x: 225, y: 125 },
      stats: { maxHp: 40, maxMana: 10, maxAP: 10, speed: 30 },
      state: { currentHp: 40, currentMana: 10, currentActionPoints: 10, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
    };
    map.characterTokens.lyra = {
      id: 'lyra',
      mapId: 'default',
      ownerUserId: uidA,
      position: { x: 125, y: 125 },
      character: {
        id: 'char-lyra',
        name: 'Lyra',
        class: 'Arcanoneer',
        health: { current: 30, max: 30 },
        mana: { current: 30, max: 30 },
        actionPoints: { current: 6, max: 6 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        equipment: { chest: { id: ARMOR.itemId, name: ARMOR.name, type: 'armor', subtype: 'LEATHER' } }
      },
      state: { conditions: [] }
    };
    map.characterTokens.kael = {
      id: 'kael',
      mapId: 'default',
      ownerUserId: uidB,
      position: { x: 125, y: 175 },
      character: {
        id: 'char-kael',
        name: 'Kael',
        class: 'Vanguard',
        health: { current: 30, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 6, max: 6 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    map.characterTokens.bram = {
      id: 'bram',
      mapId: 'default',
      ownerUserId: uidObs,
      position: { x: 175, y: 175 },
      character: {
        id: 'char-bram',
        name: 'Bram',
        class: 'Arcanoneer',
        health: { current: 30, max: 30 },
        mana: { current: 30, max: 30 },
        actionPoints: { current: 6, max: 6 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };

    foe = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map.tokens.foe)
    })).ref;
    lyra = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'lyra', ownerUid: uidA, characterId: 'char-lyra' },
      snapshotHash: actors.hash(map.characterTokens.lyra)
    })).ref;
    kael = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'kael', ownerUid: uidB, characterId: 'char-kael' },
      snapshotHash: actors.hash(map.characterTokens.kael)
    })).ref;
    bram = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'bram', ownerUid: uidObs, characterId: 'char-bram' },
      snapshotHash: actors.hash(map.characterTokens.bram)
    })).ref;
    assert.ok(foe && lyra && kael && bram);
    epoch = (await ack(gm, 'actor_snapshot', { roomId: room.id })).actionEpoch;
  });

  afterEach(async() => {
    gm?.disconnect();
    ownerA?.disconnect();
    ownerB?.disconnect();
    observer?.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => actors.locate(live(), ref).contract.revision;
  const base = () => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: epoch,
    baseCommitSequence: actors.ledger(live()).commitSequence
  });

  async function declareLyraArmor() {
    const res = await ack(ownerA, 'actor_consequence', {
      ...base(),
      actors: [{
        ref: lyra,
        expectedRevision: rev(lyra),
        blockingDeclaration: { beforeRevision: token(lyra).state.equipmentBlocking?.revision || 0, mode: 'block', pieces: [ARMOR] }
      }]
    });
    assert.equal(res.success, true, JSON.stringify(res));
  }

  async function offerStrike(commandId = uuid()) {
    const attack = {
      capability: 'p12b-attack:v1',
      source: foe,
      target: lyra,
      sourceRevision: rev(foe),
      ability: { id: null, name: 'Rusted Cleaver' },
      roll: { mode: 'physical', dice: '1d10', faces: [7] },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 7,
      apCost: 2
    };
    const res = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId, attack });
    assert.equal(res.success, true, JSON.stringify(res));
    return { commandId, attack, attackHash: res.attackHash };
  }

  async function approveBlock(offered, face = 2) {
    const current = token(lyra).state.equipmentBlocking;
    const { piece } = blocks.firstAvailable(token(lyra));
    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: foe,
      target: lyra,
      attack: { commandId: offered.commandId, attackHash: offered.attackHash },
      blocking: { revision: current.revision, slot: piece.slot, itemId: piece.itemId, die: piece.currentDie },
      roll: { mode: 'physical', faces: [face] }
    };
    const res = await ack(ownerA, 'actor_block_approve', approval);
    assert.equal(res.code, 'awaiting_gm', JSON.stringify(res));
    return { approval, contentHash: res.contentHash };
  }

  function strikeCommitCommand(offered, registered) {
    const lyraTok = token(lyra);
    const foeTok = token(foe);
    const { piece } = blocks.firstAvailable(lyraTok);
    const face = registered.approval.roll.faces[0];
    const final = Math.max(0, offered.attack.proposedDamage - face);
    const chosen = {
      capability: 'p12b-block:v1',
      approvalId: registered.approval.approvalId,
      gmConfirmed: true,
      names: { source: 'Rust Raider', target: 'Lyra' },
      attack: offered.attack,
      block: { slot: piece.slot, name: piece.name, kind: piece.kind, die: piece.currentDie, face, defending: false, reduction: face },
      afterBlock: final,
      manual: []
    };
    const wear = blocks.expectedWear(lyraTok, registered.approval).entry;
    return {
      version: 1,
      roomId: room.id,
      commandId: offered.commandId,
      actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      actors: [
        { ref: foe, expectedRevision: rev(foe), finalResources: { ap: { current: foeTok.state.currentActionPoints - 2, temp: 0 } } },
        { ref: lyra, expectedRevision: rev(lyra), finalResources: { hp: { current: lyraTok.character.health.current - final, temp: 0 } }, equipmentWear: wear }
      ],
      source: foe,
      target: lyra,
      approval: { approvalId: registered.approval.approvalId, contentHash: registered.contentHash },
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        chosenResult: JSON.stringify(chosen),
        finalAmount: final,
        adjustmentReason: ''
      }
    };
  }

  async function admit(rec, definitionVersion = 1) {
    const reply = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record: rec,
      definitionVersion,
      classId: 'arcanoneer'
    });
    assert.equal(reply.success, true, JSON.stringify(reply));
    return { record: rec, ref: reply.definitionRef };
  }

  function makeSpellApproval(sourceRef, def, face = 4, extra = {}) {
    const entry = installed.list(live()).entries.find(item => pure.actionId(item.definitionRef) === pure.actionId(def.ref));
    const roll = pure.readFormula(entry.canonicalDefinition.effect.formula);
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: sourceRef,
      target: foe,
      spell: {
        definitionId: pure.actionId(def.ref),
        definitionHash: `${pure.CAPABILITY}/${def.ref.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: entry.descriptor.effect.kind,
        damageTypes: entry.descriptor.effect.damageTypes
      },
      roll: {
        mode: 'physical',
        dice: [{ sides: roll.dice[0].sides, faces: [face] }],
        constant: roll.constant,
        total: face + roll.constant,
        reading: roll.reading
      },
      price: entry.descriptor.price,
      classPayment: null,
      ...extra
    };
  }

  function makeSpellCommand(approval, contentHash, amount = approval.roll.total) {
    const srcPools = actors.resources(token(approval.source), 'character');
    const tgtPools = actors.resources(token(approval.target), 'creature');
    const pay = {};
    for (const pool of ['ap', 'mana']) {
      if (approval.price[pool]) {
        const usedTemp = Math.min(srcPools[pool].temp, approval.price[pool]);
        pay[pool] = { current: srcPools[pool].current - approval.price[pool] + usedTemp, temp: srcPools[pool].temp - usedTemp };
      }
    }
    const hp = {
      current: Math.max(0, tgtPools.hp.current - Math.max(0, amount - tgtPools.hp.temp)),
      temp: Math.max(0, tgtPools.hp.temp - amount)
    };
    return {
      ...base(),
      source: approval.source,
      target: approval.target,
      approval: { approvalId: approval.approvalId, contentHash },
      actors: [
        { ref: approval.source, expectedRevision: rev(approval.source), finalResources: pay },
        { ref: approval.target, expectedRevision: rev(approval.target), finalResources: { hp } }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: pure.CAPABILITY,
          approvalId: approval.approvalId,
          kind: approval.spell.kind,
          roll: approval.roll,
          gmConfirmed: true
        }),
        finalAmount: amount,
        adjustmentReason: amount === approval.roll.total ? '' : 'GM mitigation'
      }
    };
  }

  async function castSpell(ownerSocket, sourceRef, def, { amount = 4, face = 4, triggerOfferId } = {}) {
    const extra = triggerOfferId !== undefined ? { triggerOfferId } : {};
    const approval = makeSpellApproval(sourceRef, def, face, extra);
    const approved = await ack(ownerSocket, 'actor_spell_approve', approval);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));
    const command = makeSpellCommand(approval, approved.contentHash, amount);
    const committed = await ack(gm, 'actor_consequence', command);
    assert.equal(committed.success, true, JSON.stringify(committed));
    return { approval, command, committed };
  }

  it('1) ordinary combat strike: holds during 8s on_hit window, collects competing responses/duplicate/withdrawal, closes on expiry, and commits original strike exactly once', async() => {
    await declareLyraArmor();
    const offered = await offerStrike();
    const registered = await approveBlock(offered, 2);
    const rwEpoch = (await ack(gm, 'reaction_window_list', { roomId: room.id })).epoch;

    const opened = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: offered.commandId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foe,
      invited: [lyra, kael],
      gmCommit: { refs: [foe], note: 'GM_SEALED_ON_HIT' }
    });
    assert.equal(opened.success, true, JSON.stringify(opened));
    const wId = opened.windows[0].windowId;

    // Premature commit of original strike refuses with reaction_window_hold_active and preserves offer/approval/HP.
    const hpBefore = token(lyra).character.health.current;
    const seqBefore = actors.ledger(live()).commitSequence;
    const premature = await ack(gm, 'actor_consequence', strikeCommitCommand(offered, registered));
    assert.equal(premature.success, false);
    assert.equal(premature.code, 'reaction_window_hold_active');
    assert.equal(premature.details.windowId, wId);
    assert.equal(token(lyra).character.health.current, hpBefore);
    assert.equal(actors.ledger(live()).commitSequence, seqBefore);
    assert.ok(blocks.get(live(), registered.approval.approvalId), 'block approval remains intact during hold');

    // Ineligible observer sees 0 windows and cannot submit.
    assert.deepEqual((await ack(observer, 'reaction_window_list', { roomId: room.id })).windows, []);
    const forged = await ack(observer, 'reaction_window_change', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: wId, reactor: bram,
      cardKey: 'manual:parry', expectedRevision: 0, withdrawn: false, label: 'Parry', note: 'forged'
    });
    assert.equal(forged.success, false);
    assert.equal(forged.code, 'window_unavailable');

    // Competing eligible declarations: Lyra + Kael.
    const lyraReqId = uuid();
    const lyraPayload = {
      roomId: room.id, requestId: lyraReqId, epoch: rwEpoch, windowId: wId, reactor: lyra,
      cardKey: 'manual:parry', expectedRevision: 0, withdrawn: false, label: 'Parry', note: 'LYRA_SECRET_PARRY'
    };
    const lyraRes = await ack(ownerA, 'reaction_window_change', lyraPayload);
    assert.equal(lyraRes.success, true);
    assert.equal(lyraRes.windows[0].intents[0].revision, 1);

    // Duplicate response proof: exact retry is idempotent; changed bytes refuse conflict; stale rev refuses conflict.
    const retry = await ack(ownerA, 'reaction_window_change', lyraPayload);
    assert.equal(retry.success, true);
    assert.equal(retry.windows[0].intents[0].revision, 1);
    assert.equal(retry.windows[0].intents[0].history.length, 1);

    const conflictBytes = await ack(ownerA, 'reaction_window_change', { ...lyraPayload, note: 'TAMPERED' });
    assert.equal(conflictBytes.success, false);
    assert.equal(conflictBytes.code, 'window_request_conflict');

    const staleRev = await ack(ownerA, 'reaction_window_change', { ...lyraPayload, requestId: uuid(), note: 'STALE' });
    assert.equal(staleRev.success, false);
    assert.equal(staleRev.code, 'intent_revision_conflict');

    // Competing response from Kael, then decline/withdrawal by Kael.
    const kaelDeclare = await ack(ownerB, 'reaction_window_change', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: wId, reactor: kael,
      cardKey: 'manual:intervene', expectedRevision: 0, withdrawn: false, label: 'Intervene', note: 'KAEL_INTERVENE'
    });
    assert.equal(kaelDeclare.success, true);

    // GM remains blind to both players' intents while open.
    const gmOpen = await ack(gm, 'reaction_window_list', { roomId: room.id });
    assert.equal(gmOpen.windows[0].review, undefined);
    assert.equal(JSON.stringify(gmOpen).includes('LYRA_SECRET_PARRY'), false);
    assert.equal(JSON.stringify(gmOpen).includes('KAEL_INTERVENE'), false);

    // Kael declines/withdraws before cutoff.
    const kaelWithdraw = await ack(ownerB, 'reaction_window_change', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: wId, reactor: kael,
      cardKey: 'manual:intervene', expectedRevision: 1, withdrawn: true, label: 'Intervene', note: 'step back'
    });
    assert.equal(kaelWithdraw.success, true);
    assert.equal(kaelWithdraw.windows[0].intents[0].withdrawn, true);
    assert.equal(kaelWithdraw.windows[0].intents[0].revision, 2);

    // Expiry proof: wait past 8000ms cutoff, late response fails window_closed_manual.
    await sleep(8150);
    const late = await ack(ownerA, 'reaction_window_change', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: wId, reactor: lyra,
      cardKey: 'manual:parry', expectedRevision: 1, withdrawn: false, label: 'Parry', note: 'LATE'
    });
    assert.equal(late.success, false);
    assert.equal(late.code, 'window_closed_manual');

    const gmClosed = await ack(gm, 'reaction_window_list', { roomId: room.id });
    assert.equal(gmClosed.windows[0].status, 'closed');
    assert.equal(gmClosed.windows[0].orderingMode, 'gm-manual');
    assert.equal(gmClosed.windows[0].competingCount, 1);
    assert.equal(gmClosed.windows[0].review.length, 2);

    // Original combat action continues and commits EXACTLY ONCE.
    const commitCmd = strikeCommitCommand(offered, registered);
    const committed = await ack(gm, 'actor_consequence', commitCmd);
    assert.equal(committed.success, true, JSON.stringify(committed));
    assert.equal(token(lyra).character.health.current, 25); // 30 - (7 - 2)
    assert.equal(token(lyra).state.equipmentBlocking.pieces[0].currentDie, 'd6');
    assert.equal(actors.ledger(live()).commitSequence, seqBefore + 1);

    // Exact replay returns identical receipt with zero second application.
    const replayed = await ack(gm, 'actor_consequence', commitCmd);
    assert.deepEqual(replayed.receipt, committed.receipt);
    assert.equal(token(lyra).character.health.current, 25);

    // Reuse with a new commandId is refused because approval/offer is consumed.
    const reused = await ack(gm, 'actor_consequence', { ...commitCmd, commandId: uuid(), baseCommitSequence: actors.ledger(live()).commitSequence });
    assert.equal(reused.success, false);
  });

  it('2) voiding a held ordinary strike interrupts its open reaction window and notifies invited audience', async() => {
    await declareLyraArmor();
    const offered = await offerStrike();
    const registered = await approveBlock(offered, 3);
    const rwEpoch = (await ack(gm, 'reaction_window_list', { roomId: room.id })).epoch;

    const opened = await ack(gm, 'reaction_window_open', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch,
      trigger: { causeId: offered.commandId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foe, invited: [lyra], gmCommit: { refs: [], note: '' }
    });
    assert.equal(opened.success, true);
    await sleep(30);
    events.gm.length = 0; events.ownerA.length = 0; events.observer.length = 0;

    const declined = await ack(gm, 'actor_block_decline', { roomId: room.id, approvalId: registered.approval.approvalId });
    assert.equal(declined.success, true);
    await sleep(30);

    assert.equal((await ack(gm, 'reaction_window_list', { roomId: room.id })).windows[0].status, 'interrupted');
    assert.equal(events.gm.length, 1);
    assert.equal(events.ownerA.length, 1);
    assert.equal(events.observer.length, 0);
  });

  it('3) Wizard action: holds during pre-commit targeting window, handles competing/duplicate/withdrawal/interrupt, commits once, and opens post-damage T1-T6 window', async() => {
    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1, roomId: room.id, commandId: uuid(), actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      expectedRelationshipRevision: relationships.revision(live()),
      pairs: [{ a: lyra, b: foe }, { a: bram, b: foe }], value: 'enemy'
    });
    assert.equal(rel.success, true);

    emberDef = await admit(emberBoltRecord());
    sparkDef = await admit(arcaneSparkRecord());
    const reg = await ack(gm, 'actor_trigger_register', {
      roomId: room.id, requestId: uuid(), expectedRevision: live().gameState.triggerLedger?.revision || 0,
      source: lyra, definitionRef: sparkDef.ref,
      on: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' }, mode: 'follow-up'
    });
    assert.equal(reg.success, true);

    const started = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [lyra, kael, bram, foe].map(ref => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0, round: 1
    });
    assert.equal(started.success, true);
    const adopted = await ack(gm, 'actor_turn_boundary', {
      ...base(), mode: 'adopt', combatHash: actors.hash(live().gameState.combat), expectedClock: null
    });
    assert.equal(adopted.success, true);

    // Owner submits P14 Ember Bolt approval.
    const approval = makeSpellApproval(lyra, emberDef, 4);
    const approved = await ack(ownerA, 'actor_spell_approve', approval);
    assert.equal(approved.code, 'awaiting_gm');
    const spellCmd = makeSpellCommand(approval, approved.contentHash, 4);

    // Pre-commit targeting reaction window bound to Wizard approvalId holds the spell.
    const rwEpoch = (await ack(gm, 'reaction_window_list', { roomId: room.id })).epoch;
    const holdWin = await ack(gm, 'reaction_window_open', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch,
      trigger: { causeId: approval.approvalId, moment: 'targeting', occurrence: '1', basis: 'gm-manual' },
      source: lyra, invited: [lyra, kael], gmCommit: { refs: [], note: '' }
    });
    assert.equal(holdWin.success, true);
    const holdId = holdWin.windows[0].windowId;

    const apBefore = token(lyra).character.actionPoints.current;
    const manaBefore = token(lyra).character.mana.current;
    const foeHpBefore = token(foe).state.currentHp;

    const heldAttempt = await ack(gm, 'actor_consequence', spellCmd);
    assert.equal(heldAttempt.success, false);
    assert.equal(heldAttempt.code, 'reaction_window_hold_active');
    assert.equal(heldAttempt.details.causeId, approval.approvalId);
    assert.equal(token(lyra).character.actionPoints.current, apBefore);
    assert.equal(token(lyra).character.mana.current, manaBefore);
    assert.equal(token(foe).state.currentHp, foeHpBefore);
    assert.ok(payments.get(live(), approval.approvalId), 'spell approval remains intact while held');

    // Competing declarations + duplicate exact retry + stale rev refusal + withdrawal + GM interrupt.
    const kaelReq = {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: holdId, reactor: kael,
      cardKey: 'manual:intervene', expectedRevision: 0, withdrawn: false, label: 'Intervene', note: 'cover cast'
    };
    assert.equal((await ack(ownerB, 'reaction_window_change', kaelReq)).success, true);
    assert.equal((await ack(ownerB, 'reaction_window_change', kaelReq)).windows[0].intents[0].revision, 1);
    assert.equal((await ack(ownerB, 'reaction_window_change', { ...kaelReq, requestId: uuid() })).code, 'intent_revision_conflict');
    assert.equal((await ack(ownerB, 'reaction_window_change', { ...kaelReq, requestId: uuid(), expectedRevision: 1, withdrawn: true })).windows[0].intents[0].withdrawn, true);

    assert.equal((await ack(ownerA, 'reaction_window_change', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: holdId, reactor: lyra,
      cardKey: 'manual:ward', expectedRevision: 0, withdrawn: false, label: 'Ward', note: 'ready'
    })).success, true);

    const interrupted = await ack(gm, 'reaction_window_interrupt', { roomId: room.id, requestId: uuid(), windowId: holdId, epoch: rwEpoch });
    assert.equal(interrupted.success, true);
    assert.equal((await ack(ownerA, 'reaction_window_change', {
      roomId: room.id, requestId: uuid(), epoch: rwEpoch, windowId: holdId, reactor: lyra,
      cardKey: 'manual:ward', expectedRevision: 1, withdrawn: false, label: 'Ward', note: 'late'
    })).code, 'window_interrupted_manual');

    events.gm.length = 0; events.ownerA.length = 0; events.ownerB.length = 0; events.observer.length = 0;

    // Return to original Wizard action -> commits EXACTLY ONCE and opens ONE post-commit T1-T6 after_damage window.
    const committed = await ack(gm, 'actor_consequence', spellCmd);
    assert.equal(committed.success, true, JSON.stringify(committed));
    assert.equal(token(lyra).character.actionPoints.current, apBefore - 1);
    assert.equal(token(lyra).character.mana.current, manaBefore - 2);
    assert.equal(token(foe).state.currentHp, foeHpBefore - 4);
    await sleep(30);

    assert.equal(events.gm.length, 1);
    assert.equal(events.ownerA.length, 1);
    assert.equal(events.ownerB.length, 0);
    assert.equal(events.observer.length, 0);

    const afterList = await ack(ownerA, 'reaction_window_list', { roomId: room.id });
    const postWindow = afterList.windows.find(w => w.moment === 'after_damage');
    assert.ok(postWindow, 'post-commit T1-T6 after_damage window opened');
    assert.equal(postWindow.status, 'open');

    // Exact replay returns original receipt, spends nothing extra, and opens no duplicate window.
    const replay = await ack(gm, 'actor_consequence', spellCmd);
    assert.deepEqual(replay.receipt, committed.receipt);
    assert.equal(token(foe).state.currentHp, foeHpBefore - 4);
    assert.equal((await ack(ownerA, 'reaction_window_list', { roomId: room.id })).windows.filter(w => w.moment === 'after_damage').length, 1);

    // Control: ineligible caster (Bram) opens no additional after_damage window.
    await castSpell(observer, bram, emberDef, { amount: 2, face: 2 });
    await sleep(30);
    assert.equal((await ack(gm, 'reaction_window_list', { roomId: room.id })).windows.filter(w => w.moment === 'after_damage').length, 1);

    // Control: T5 follow-up cast consuming the offer opens no chained window.
    const offerIds = Object.keys(live().gameState.triggerLedger.obligations);
    assert.equal(offerIds.length, 1);
    await castSpell(ownerA, lyra, sparkDef, { amount: 2, face: 2, triggerOfferId: offerIds[0] });
    await sleep(30);
    assert.equal((await ack(gm, 'reaction_window_list', { roomId: room.id })).windows.filter(w => w.moment === 'after_damage').length, 1);
  });

  it('4) unexpected collector failure after Wizard spell admission still publishes the single accepted receipt and opens zero windows', async() => {
    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1, roomId: room.id, commandId: uuid(), actionEpoch: epoch,
      baseCommitSequence: actors.ledger(live()).commitSequence,
      expectedRelationshipRevision: relationships.revision(live()),
      pairs: [{ a: lyra, b: foe }], value: 'enemy'
    });
    assert.equal(rel.success, true);
    emberDef = await admit(emberBoltRecord());
    sparkDef = await admit(arcaneSparkRecord());
    await ack(gm, 'actor_trigger_register', {
      roomId: room.id, requestId: uuid(), expectedRevision: live().gameState.triggerLedger?.revision || 0,
      source: lyra, definitionRef: sparkDef.ref,
      on: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' }, mode: 'follow-up'
    });
    await ack(gm, 'combat_started', { roomId: room.id, turnOrder: [lyra, foe].map(ref => ({ tokenId: ref.tokenId, actorRef: ref })), currentTurnIndex: 0, round: 1 });
    await ack(gm, 'actor_turn_boundary', { ...base(), mode: 'adopt', combatHash: actors.hash(live().gameState.combat), expectedClock: null });

    const { collector } = require('../services/reactionWindows');
    const original = collector.open;
    const warn = console.warn;
    const warnings = [];
    collector.open = () => { throw new Error('simulated collector fault'); };
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const { committed } = await castSpell(ownerA, lyra, emberDef, { amount: 4, face: 4 });
      assert.ok(committed.receipt);
    } finally {
      collector.open = original;
      console.warn = warn;
    }
    await sleep(30);
    assert.equal(token(foe).state.currentHp, 36);
    assert.deepEqual((await ack(gm, 'reaction_window_list', { roomId: room.id })).windows, []);
    assert.ok(warnings.some(line => line.includes('[cast-reaction-window]')));
  });
});
