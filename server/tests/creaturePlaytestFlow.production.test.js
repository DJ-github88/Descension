'use strict';

const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const pure = require('../shared/services/authoredAbility');
const damageSettlement = require('../shared/services/damageSettlement');
const recipe = require('../../tools/x04-playtest/creature-recipe.cjs');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const EVENTS = [
  'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
  'actor_authored_revoke', 'actor_authored_list', 'actor_spell_prepare_creature',
  'actor_spell_withdraw', 'actor_block_offer', 'actor_block_approve',
  'actor_block_decline', 'actor_block_list', 'actor_blocking_view',
  'token_created', 'token_moved'
];

const OAKEN_BULWARK = {
  id: 'oaken-bulwark',
  name: 'Oaken Bulwark',
  type: 'armor',
  subtype: 'SHIELD',
  slots: ['offHand'],
  durability: 'd8',
  maxDurability: 'd8'
};

describe('X04 | Ashfang Stalker Creature Playtest Flow (production stack)', function() {
  this.timeout(25000);
  let server, writer, room, gm, bramOwner, gmUid, bramUid, copy1, copy2, bram, clients;
  let cinderLanceDefId;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    clients = [];
    for (const event of EVENTS) server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });

    gmUid = server.nextUserId();
    bramUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('bram', bramUid);

    gm = server.connect({ token: 'gm' });
    clients.push(gm);
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

    // Authoritative gridded map (50px/tile, 5ft/tile)
    const initialMap = room.gameState.maps.default;
    initialMap.gridSize = 50;
    initialMap.feetPerTile = 5;
    initialMap.gridSettings = { gridSize: 50, feetPerTile: 5 };
    room.gameState.gridSize = 50;
    room.gameState.feetPerTile = 5;

    bramOwner = server.connect({ token: 'bram' });
    clients.push(bramOwner);
    await once(bramOwner, 'connect');
    const joined = once(bramOwner, 'room_joined');
    bramOwner.emit('join_room', { roomId: room.id, playerName: 'Bram', password: '' });
    await joined;

    server.setCharacterOwner('char-bram', bramUid);
    server.players.get(bramOwner.id).character = { id: 'char-bram', class: 'Warden' };

    cinderLanceDefId = uuid();
    const stalkerTemplate = recipe.buildCreatureTemplate({ authoredDefinitionId: cinderLanceDefId });

    for (const [tokenId, pos] of [['stalker-1', { x: 0, y: 0 }], ['stalker-2', { x: 100, y: 0 }]]) {
      const created = await ack(gm, 'token_created', {
        roomId: room.id,
        mapId: 'default',
        token: {
          id: tokenId,
          creatureId: stalkerTemplate.id,
          state: {
            currentHp: recipe.CREATURE_RECIPE.stats.currentHp,
            currentMana: recipe.CREATURE_RECIPE.stats.currentMana,
            currentActionPoints: recipe.CREATURE_RECIPE.stats.currentActionPoints,
            tempHealth: 0,
            tempMana: 0,
            tempActionPoints: 0,
            conditions: []
          }
        },
        creature: stalkerTemplate,
        position: pos
      });
      assert.equal(created.success, true, JSON.stringify(created));

      const bound = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId },
        snapshotHash: actors.hash(live().gameState.maps.default.tokens[tokenId])
      });
      assert.equal(bound.success, true, JSON.stringify(bound));
      if (tokenId === 'stalker-1') copy1 = bound.ref; else copy2 = bound.ref;
    }

    const currentMap = live().gameState.maps.default;
    currentMap.characterTokens['bram-pc'] = {
      id: 'bram-pc',
      ownerUserId: bramUid,
      position: { x: 50, y: 0 },
      character: {
        id: 'char-bram',
        class: 'Warden',
        health: { current: 40, max: 40 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        damageReduction: 0,
        equipment: {
          offHand: actors.clone(OAKEN_BULWARK)
        }
      },
      state: { conditions: [] }
    };
    const bramBound = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'bram-pc', ownerUid: bramUid, characterId: 'char-bram' },
      snapshotHash: actors.hash(live().gameState.maps.default.characterTokens['bram-pc'])
    });
    assert.equal(bramBound.success, true, JSON.stringify(bramBound));
    bram = bramBound.ref;

    const decl = await ack(bramOwner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      actors: [{
        ref: bram,
        expectedRevision: rev(bram),
        blockingDeclaration: {
          beforeRevision: 0,
          mode: 'block',
          pieces: [{ slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', currentDie: 'd8' }]
        }
      }]
    });
    assert.equal(decl.success, true, JSON.stringify(decl));

    await admitCreatureAbility(copy1);
  });

  afterEach(async() => {
    for (const client of clients) client.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => token(ref).state.actorContract.revision;
  const base = (id = uuid()) => ({
    version: 1,
    roomId: room.id,
    commandId: id,
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });

  async function admitCreatureAbility(ref = copy1, version = 1) {
    const request = {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      source: ref,
      expectedSourceRevision: rev(ref),
      definitionVersion: version
    };
    const res = await ack(gm, 'actor_authored_admit', request);
    assert.equal(res.success, true, JSON.stringify(res));
    return res;
  }

  function buildCinderLanceAttempt(sourceRef = copy1, targetRef = copy2, face = 5) {
    const grant = token(sourceRef).state.actorContract.authoredAdmission;
    const entry = installed.lookup(live(), { definitionId: pure.actionId(grant.definitionRef) });
    const reading = pure.readFormula(entry.canonicalDefinition.effect.formula);
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: sourceRef,
      target: targetRef,
      sourceAuthority: {
        admissionId: grant.requestId,
        associationHash: grant.associationHash,
        gmUid: grant.gmUid
      },
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name,
        kind: entry.descriptor.effect.kind,
        damageTypes: entry.descriptor.effect.damageTypes
      },
      price: entry.descriptor.price,
      classPayment: null,
      roll: {
        mode: 'physical',
        dice: [{ sides: reading.dice[0].sides, faces: [face] }],
        constant: reading.constant,
        total: face + reading.constant,
        reading: reading.reading
      }
    };
  }

  function buildCinderLanceCommand(attempt, contentHash, { commandId = uuid(), withSettlement = false } = {}) {
    const srcPools = actors.resources(token(attempt.source), 'creature');
    const tgtHp = actors.resources(token(attempt.target), 'creature').hp;
    const damageType = attempt.spell.damageTypes[0];
    const defense = withSettlement
      ? { damageType, automated: null, afterDefense: attempt.roll.total, manual: [], ruling: null }
      : null;
    const breakdown = withSettlement
      ? damageSettlement.calculateDamageBreakdown({
          route: 'damage',
          damageTypes: [damageType],
          rollOutcome: 'hit',
          proposed: attempt.roll.total,
          defense,
          beforeHp: { current: tgtHp.current, temp: tgtHp.temp }
        })
      : null;
    const finalAmount = breakdown ? breakdown.appliedAmount : attempt.roll.total;
    const finalHp = breakdown
      ? breakdown.settlement.finalHp
      : {
          current: Math.max(0, tgtHp.current - Math.max(0, finalAmount - tgtHp.temp)),
          temp: Math.max(0, tgtHp.temp - finalAmount)
        };
    return {
      ...base(commandId),
      source: attempt.source,
      target: attempt.target,
      approval: { approvalId: attempt.approvalId, contentHash },
      actors: [
        {
          ref: attempt.source,
          expectedRevision: rev(attempt.source),
          finalResources: {
            ap: { current: srcPools.ap.current - attempt.price.ap, temp: srcPools.ap.temp },
            mana: { current: srcPools.mana.current - attempt.price.mana, temp: srcPools.mana.temp }
          }
        },
        {
          ref: attempt.target,
          expectedRevision: rev(attempt.target),
          finalResources: { hp: finalHp }
        }
      ],
      adjudication: {
        definitionId: attempt.spell.definitionId,
        definitionVersionOrHash: attempt.spell.definitionHash,
        finalAmount,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: pure.CAPABILITY,
          approvalId: attempt.approvalId,
          kind: attempt.spell.kind,
          roll: attempt.roll,
          gmConfirmed: true,
          ...(defense ? { defense } : {}),
          ...(breakdown ? { settlement: breakdown.settlement } : {})
        })
      }
    };
  }

  async function moveToken(tokenId, position) {
    gm.emit('token_moved', {
      roomId: room.id,
      mapId: 'default',
      tokenId,
      position,
      velocity: { x: 0, y: 0 },
      actionId: uuid()
    });
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const map = live().gameState.maps.default;
      const cur = map.tokens[tokenId]?.position || map.characterTokens[tokenId]?.position;
      if (cur && cur.x === position.x && cur.y === position.y) return;
      await sleep(20);
    }
    assert.fail(`token_moved did not update ${tokenId} to (${position.x}, ${position.y})`);
  }

  async function refused(socket, event, payload, expectedCode) {
    const before = actors.clone(live().gameState);
    const res = await ack(socket, event, payload);
    assert.equal(res.success, false, JSON.stringify(res));
    if (expectedCode) assert.equal(res.code, expectedCode, JSON.stringify(res));
    assert.deepEqual(actors.clone(live().gameState), before);
    return res;
  }

  it('1. Authoring & Dual Copy Independence: 45/12/4 binding, independent HP/AP/Mana, zero cooldown leaks, and P14-A4 refuses cooldown on creature source', async() => {
    const s1 = token(copy1), s2 = token(copy2);
    assert.deepEqual(actors.resources(s1, 'creature'), {
      hp: { current: 45, temp: 0, max: 45 },
      mana: { current: 12, temp: 0, max: 12 },
      ap: { current: 4, temp: 0, max: 4 }
    });
    assert.deepEqual(actors.resources(s2, 'creature'), {
      hp: { current: 45, temp: 0, max: 45 },
      mana: { current: 12, temp: 0, max: 12 },
      ap: { current: 4, temp: 0, max: 4 }
    });
    assert.equal(s1.state.actorContract.authoredAdmission.source.tokenId, 'stalker-1');
    assert.equal(s2.state.actorContract.authoredAdmission, undefined);

    // Copy 2 cannot act using Copy 1's admission before its own explicit admission
    const forgedFromCopy2 = buildCinderLanceAttempt(copy1, copy1);
    forgedFromCopy2.source = copy2;
    await refused(gm, 'actor_spell_prepare_creature', forgedFromCopy2, 'creature_admission_changed');

    // Copy 1 casts Cinder Lance (2 AP, 3 Mana) on Copy 2 -> Copy 1 pays only its own pools; Copy 2 keeps 4 AP / 12 Mana
    const attempt1 = buildCinderLanceAttempt(copy1, copy2, 5); // 5 + 2 = 7
    const prep1 = await ack(gm, 'actor_spell_prepare_creature', attempt1);
    assert.equal(prep1.code, 'awaiting_gm', JSON.stringify(prep1));
    const settled1 = await ack(gm, 'actor_consequence', buildCinderLanceCommand(attempt1, prep1.contentHash));
    assert.equal(settled1.success, true, JSON.stringify(settled1));

    assert.equal(token(copy1).state.currentHp, 45);
    assert.equal(token(copy1).state.currentActionPoints, 2);
    assert.equal(token(copy1).state.currentMana, 9);
    assert.equal(token(copy2).state.currentHp, 38);
    assert.equal(token(copy2).state.currentActionPoints, 4);
    assert.equal(token(copy2).state.currentMana, 12);
    assert.equal(token(copy1).state.authoredCooldowns, undefined);
    assert.equal(token(copy2).state.authoredCooldowns, undefined);

    // P14-A4 still refuses cooldown on creature source
    const cooldownAssociation = recipe.buildAuthoredAbilityAssociation(uuid());
    cooldownAssociation.record.cooldownConfig = { cooldownType: 'authenticated_caster_start', cooldownValue: 2 };
    cooldownAssociation.record.authoredDraft.cooldownConfig = { cooldownType: 'authenticated_caster_start', cooldownValue: 2 };
    const cooldownTemplate = {
      ...recipe.buildCreatureTemplate({ id: 'ashfang-cd-witness', authoredDefinitionId: cooldownAssociation.record.authoredDefinitionId }),
      authoredAbility: cooldownAssociation
    };
    const createdCd = await ack(gm, 'token_created', {
      roomId: room.id,
      mapId: 'default',
      token: {
        id: 'stalker-cd',
        creatureId: cooldownTemplate.id,
        state: { currentHp: 45, currentMana: 12, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
      },
      creature: cooldownTemplate,
      position: { x: 0, y: 50 }
    });
    assert.equal(createdCd.success, true);
    const boundCd = await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'stalker-cd' },
      snapshotHash: actors.hash(live().gameState.maps.default.tokens['stalker-cd'])
    });
    assert.equal(boundCd.success, true);

    await refused(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      source: boundCd.ref,
      expectedSourceRevision: rev(boundCd.ref),
      definitionVersion: 1
    }, 'unsupported_source_route');
    assert.equal(token(boundCd.ref).state.authoredCooldowns, undefined);
  });

  it('2. Printed Attack Combat: Raking Claw (10 ft, 1 AP, slicing) vs Bram (Oaken Bulwark d8 shield) and vs Copy 2 via creature-printed-attack:v1', async() => {
    // Part A: Copy 1 Raking Claw vs Bram (5 ft away <= 10 ft) via actor_block_offer -> Bram approves Oaken Bulwark -> GM settles
    const offerCmdId = uuid();
    const attack = {
      capability: 'p12b-attack:v1',
      source: copy1,
      target: bram,
      sourceRevision: rev(copy1),
      ability: { id: null, name: recipe.CREATURE_RECIPE.printedAttack.name },
      roll: { mode: 'physical', dice: recipe.CREATURE_RECIPE.printedAttack.formula, faces: [7] },
      outcome: 'hit',
      damageType: recipe.CREATURE_RECIPE.printedAttack.elementType,
      proposedDamage: 9,
      apCost: recipe.CREATURE_RECIPE.printedAttack.actionPoints,
      rangeFeet: recipe.CREATURE_RECIPE.printedAttack.rangeDistance
    };

    const offeredToBram = once(bramOwner, 'actor_block_offered');
    const offerRes = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: offerCmdId, attack });
    assert.equal(offerRes.success, true, JSON.stringify(offerRes));
    assert.equal((await offeredToBram).commandId, offerCmdId);

    const blockRevision = token(bram).state.equipmentBlocking.revision;
    const approval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: copy1,
      target: bram,
      attack: { commandId: offerRes.commandId, attackHash: offerRes.attackHash },
      blocking: { revision: blockRevision, slot: 'offHand', itemId: 'oaken-bulwark', die: 'd8' },
      roll: { mode: 'physical', faces: [1] }
    };
    const approved = await ack(bramOwner, 'actor_block_approve', approval);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));

    // Shield face 1 gives 1 DR (9 -> 8 HP) and steps shield wear d8 -> d6
    const blockCmd = {
      ...base(offerCmdId),
      source: copy1,
      target: bram,
      approval: { approvalId: approval.approvalId, contentHash: approved.contentHash },
      actors: [
        { ref: copy1, expectedRevision: rev(copy1), finalResources: { ap: { current: 3, temp: 0 } } },
        {
          ref: bram,
          expectedRevision: rev(bram),
          finalResources: { hp: { current: 32, temp: 0 } },
          equipmentWear: { slot: 'offHand', itemId: 'oaken-bulwark', blockingRevision: blockRevision, beforeDie: 'd8', afterDie: 'd6', broken: false }
        }
      ],
      adjudication: {
        definitionId: 'creature-attack-block',
        definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
        finalAmount: 8,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: 'p12b-block:v1',
          approvalId: approval.approvalId,
          gmConfirmed: true,
          names: { source: 'Ashfang Stalker', target: 'Bram' },
          attack,
          block: { slot: 'offHand', name: 'Oaken Bulwark', kind: 'shield', die: 'd8', face: 1, defending: false, reduction: 1 },
          afterBlock: 8,
          manual: []
        })
      }
    };

    const blockSettled = await ack(gm, 'actor_consequence', blockCmd);
    assert.equal(blockSettled.success, true, JSON.stringify(blockSettled));
    assert.deepEqual((await ack(gm, 'actor_consequence', blockCmd)).receipt, blockSettled.receipt); // idempotent replay, single spend
    assert.equal(token(copy1).state.currentActionPoints, 3);
    assert.equal(token(copy1).state.currentMana, 12);
    assert.equal(token(bram).character.health.current, 32);
    assert.equal(token(bram).character.equipment.offHand.durability, 'd6');
    assert.equal(token(bram).state.equipmentBlocking.pieces[0].currentDie, 'd6');

    // Part B: Copy 1 Raking Claw via creature-printed-attack:v1 vs Copy 2 (with flat DR +2 and slicing resistance 25%)
    token(copy2).stats.resistances = { slicing: 25 };
    token(copy2).state.conditions = [{
      id: 'ash-hide-dr',
      recordId: 'ash-hide-dr',
      name: 'Ash Hide',
      effects: { damageReduction: 2 }
    }];

    const defense = damageSettlement.classifyTypedDefenses({
      proposed: 10,
      damageTypes: ['slicing'],
      rollOutcome: 'hit',
      target: token(copy2),
      loaded: { resistances: { slicing: 25 }, vulnerabilities: {} },
      bundled: { resistances: { slicing: 25 }, vulnerabilities: {} },
      bundledDataLoaded: true
    });
    const defenseRecord = {
      damageType: 'slicing',
      automated: defense.automated,
      afterDefense: defense.afterDefense, // Math.floor((10 - 2) * 0.75) = 6
      manual: defense.manual,
      ruling: null
    };
    assert.equal(defenseRecord.afterDefense, 6);
    const breakdown = damageSettlement.calculateDamageBreakdown({
      route: 'damage',
      damageTypes: ['slicing'],
      rollOutcome: 'hit',
      proposed: 10,
      defense: defenseRecord,
      beforeHp: { current: 45, temp: 0 }
    });

    const printedCmd = {
      ...base(),
      source: copy1,
      target: copy2,
      actors: [
        { ref: copy1, expectedRevision: rev(copy1), finalResources: { ap: { current: 2, temp: 0 } } },
        { ref: copy2, expectedRevision: rev(copy2), finalResources: { hp: breakdown.settlement.finalHp } }
      ],
      adjudication: {
        definitionId: recipe.CREATURE_RECIPE.printedAttack.id,
        definitionVersionOrHash: 'creature-printed-attack:v1',
        finalAmount: breakdown.appliedAmount,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: 'creature-printed-attack:v1',
          sourceRevision: rev(copy1),
          ability: { id: recipe.CREATURE_RECIPE.printedAttack.id, name: recipe.CREATURE_RECIPE.printedAttack.name },
          damageTypes: ['slicing'],
          apCost: recipe.CREATURE_RECIPE.printedAttack.actionPoints,
          manaCost: 0,
          rangeFeet: recipe.CREATURE_RECIPE.printedAttack.rangeDistance,
          proposed: 10,
          defense: defenseRecord,
          settlement: breakdown.settlement
        })
      }
    };

    const printedRes = await ack(gm, 'actor_consequence', printedCmd);
    assert.equal(printedRes.success, true, JSON.stringify(printedRes));
    assert.deepEqual((await ack(gm, 'actor_consequence', printedCmd)).receipt, printedRes.receipt);
    assert.equal(token(copy1).state.currentActionPoints, 2);
    assert.equal(token(copy1).state.currentHp, 45);
    assert.equal(token(copy2).state.currentHp, 39);
    assert.equal(token(copy2).state.currentActionPoints, 4);
  });

  it('3. Authored Ability Combat: Cinder Lance (30 ft, 2 AP, 3 Mana, ember, defense + settlement) vs Copy 2', async() => {
    const attempt = buildCinderLanceAttempt(copy1, copy2, 5); // 1d6+2 -> 5+2 = 7 ember
    const prep = await ack(gm, 'actor_spell_prepare_creature', attempt);
    assert.equal(prep.code, 'awaiting_gm', JSON.stringify(prep));

    const cmd = buildCinderLanceCommand(attempt, prep.contentHash, { withSettlement: true });
    const res = await ack(gm, 'actor_consequence', cmd);
    assert.equal(res.success, true, JSON.stringify(res));
    assert.deepEqual((await ack(gm, 'actor_consequence', cmd)).receipt, res.receipt); // single spend replay

    assert.equal(token(copy1).state.currentActionPoints, 2);
    assert.equal(token(copy1).state.currentMana, 9);
    assert.equal(token(copy1).state.currentHp, 45);
    assert.equal(token(copy2).state.currentHp, 38);
    assert.equal(token(copy2).state.currentActionPoints, 4);
    assert.equal(token(copy2).state.currentMana, 12);
    const chosen = JSON.parse(res.receipt.adjudication.chosenResult);
    assert.equal(chosen.defense.damageType, 'ember');
    assert.equal(chosen.settlement.appliedAmount, 7);
    assert.equal(chosen.settlement.baseHpLost, 7);
  });

  it('4. Pending Recovery & Out-of-Range Enforcement: target_out_of_range refuses Cinder Lance & Raking Claw with zero spend/effect, withdraw + move back + fresh prepare settles once', async() => {
    // Prepare Cinder Lance while target (copy2 at 100,0 -> 10 ft) is within 30 ft
    const staleAttempt = buildCinderLanceAttempt(copy1, copy2, 4); // 4+2 = 6
    const prep = await ack(gm, 'actor_spell_prepare_creature', staleAttempt);
    assert.equal(prep.code, 'awaiting_gm', JSON.stringify(prep));

    // Move target out of range to (500,0) = 50 ft > 30 ft
    await moveToken('stalker-2', { x: 500, y: 0 });
    const staleCmd = buildCinderLanceCommand(staleAttempt, prep.contentHash, { withSettlement: true });
    await refused(gm, 'actor_consequence', staleCmd, 'target_out_of_range');

    // Verify ZERO AP/Mana/HP change on any actor
    assert.equal(token(copy1).state.currentActionPoints, 4);
    assert.equal(token(copy1).state.currentMana, 12);
    assert.equal(token(copy2).state.currentHp, 45);
    assert.equal(token(bram).character.health.current, 40);

    // Move Bram to (500,0) = 50 ft > 10 ft -> actor_block_offer with rangeFeet: 10 refuses target_out_of_range
    await moveToken('bram-pc', { x: 500, y: 0 });
    await refused(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: uuid(),
      attack: {
        capability: 'p12b-attack:v1',
        source: copy1,
        target: bram,
        sourceRevision: rev(copy1),
        ability: { id: null, name: recipe.CREATURE_RECIPE.printedAttack.name },
        roll: { mode: 'physical', dice: recipe.CREATURE_RECIPE.printedAttack.formula, faces: [6] },
        outcome: 'hit',
        damageType: recipe.CREATURE_RECIPE.printedAttack.elementType,
        proposedDamage: 8,
        apCost: 1,
        rangeFeet: 10
      }
    }, 'target_out_of_range');

    // Withdraw stale Cinder Lance attempt, move Copy 2 back within 30 ft (250,0 = 25 ft), submit fresh prepare + settle ONCE
    const withdrawn = await ack(gm, 'actor_spell_withdraw', {
      roomId: room.id,
      approvalId: staleAttempt.approvalId,
      approval: staleAttempt
    });
    assert.equal(withdrawn.success, true);
    assert.equal(withdrawn.code, 'withdrawn');
    assert.equal(payments.get(live(), staleAttempt.approvalId), null);

    await moveToken('stalker-2', { x: 250, y: 0 }); // 25 ft <= 30 ft

    const freshAttempt = buildCinderLanceAttempt(copy1, copy2, 4); // retained face 4 -> 6
    const freshPrep = await ack(gm, 'actor_spell_prepare_creature', freshAttempt);
    assert.equal(freshPrep.code, 'awaiting_gm', JSON.stringify(freshPrep));

    const freshCmd = buildCinderLanceCommand(freshAttempt, freshPrep.contentHash, { withSettlement: true });
    const settled = await ack(gm, 'actor_consequence', freshCmd);
    assert.equal(settled.success, true, JSON.stringify(settled));
    assert.deepEqual((await ack(gm, 'actor_consequence', freshCmd)).receipt, settled.receipt); // single spend

    assert.equal(token(copy1).state.currentActionPoints, 2);
    assert.equal(token(copy1).state.currentMana, 9);
    assert.equal(token(copy2).state.currentHp, 39);
  });
});
