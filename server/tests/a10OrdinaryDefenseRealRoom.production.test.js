/**
 * MYTHRILL A10 — Ordinary Defense & Open D-EV-SRC Proof Suite (Production Stack)
 *
 * Proves on the real registered production socket stack:
 *  1. D-EV-SRC stays fail-closed on real rooms (zero unapproved evasion fields).
 *  2. Reproducible Defect 1 fixed: natural-1 miss BEFORE Parry on real rooms
 *     with zero test seam (both with blocking armor and with mode: 'none'),
 *     and P12A natural-1 miss skips Parry and refuses non-zero damage.
 *  3. Ordinary Evasion-before-Parry & open-rule guardrails (N7/N7B/A04 preserved:
 *     Evasion miss, landed hit + Parry open/declare, Wizard spell D-F2, multi-die
 *     2d6+1, stacking, half-die cap).
 *  4. B02 confirmed hit facts across all 5 outcomes + reconnect & roomCheckpoint
 *     integrity.
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const strikes = require('../services/strikeApprovals');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const pure = require('../shared/services/authoredAbility');
const evasionBeforeParry = require('../shared/services/evasionBeforeParry');
const ordinaryEvasion = require('../services/ordinaryEvasionAdapter');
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
  ...RW_EVENTS
];

describe('A10 Ordinary Defense & Open D-EV-SRC (registered production stack)', function () {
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

  function ordinaryOfferAttack(faces, { dice = '1d6+1', damageType = 'slicing', outcome = null, proposedDamage = null } = {}) {
    const firstFace = faces[0];
    const resolvedOutcome = outcome || (firstFace === 6 ? 'critical' : 'hit');
    const resolvedDamage = proposedDamage ?? (faces.reduce((a, b) => a + b, 0) + (resolvedOutcome === 'critical' ? 0 : 1));
    return {
      capability: 'p12b-attack:v1',
      source: foeRef,
      target: pcRef,
      sourceRevision: rev(foeRef),
      ability: { id: 'goblin-weapon', name: 'Goblin Shortsword' },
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
    const proficiency = overrides.proficiency || { kind: 'none', reason: 'Evasion or A10 proof outcome' };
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

  async function admitWizardSlicingBoltOnFoe() {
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
    return { grant, creatureEntry };
  }

  function buildAuthoredWizardOffer({ grant, creatureEntry, faces, total, proposedDamage }) {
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
      roll: { mode: 'physical', dice: [{ sides: 6, faces }], constant: 1, reading: '1d6+1', total },
      price: creatureEntry.descriptor.price,
      classPayment: null
    };
    return {
      commandId: wizCmdId,
      attack: {
        capability: 'p12b-attack:v1',
        source: foeRef,
        target: pcRef,
        sourceRevision: rev(foeRef),
        ability: { id: attempt.spell.definitionId, name: 'Wizard Slicing Bolt' },
        roll: { mode: 'physical', dice: '1d6+1', faces },
        outcome: 'hit',
        damageType: 'arcane',
        proposedDamage,
        apCost: 1,
        authored: { attempt, targetRevision: rev(pcRef), blockApplicable: false, ruling: 'GM rules hit (D-F2 open)', targeting: creatureEntry.canonicalDefinition.targeting }
      }
    };
  }

  it('1. D-EV-SRC stays fail-closed on real rooms (zero unapproved fields)', async () => {
    const unconfigured = ordinaryEvasion.resolveApprovedEvasion(live(), pcRef);
    assert.equal(unconfigured.available, false);
    assert.equal(unconfigured.blocker, 'approved_evasion_source_unavailable');

    const offerId = uuid();
    const offerRes = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: offerId,
      attack: ordinaryOfferAttack([2])
    });
    assert.equal(offerRes.success, true, JSON.stringify(offerRes));
    const evalDiag = ordinaryEvasion.getAttackEvaluation(live(), offerId);
    assert.equal(evalDiag.blocker, 'approved_evasion_source_unavailable');

    const approved = buildStrikeApproval([2]);
    const reg = await ack(owner, 'actor_strike_approve', approved);
    assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));
    const derived = strikes.deriveForRoom(live(), approved);
    assert.equal(derived.rollOutcome, 'hit');
    assert.equal(derived.proposed, 3);
    assert.equal(derived.blocker, 'approved_evasion_source_unavailable');

    assert.equal(roomCheckpoint.canonicalize(live().gameState, 'gameState').error, undefined);
    const pc = token(pcRef), foe = token(foeRef);
    assert.equal(pc.evasion, undefined);
    assert.equal(pc.character.evasion, undefined);
    assert.equal(pc.state.evasion, undefined);
    assert.equal(foe.evasion, undefined);
    assert.equal(foe.stats.evasion, undefined);
    assert.equal(foe.state.evasion, undefined);
  });

  it('2. Reproducible Defect 1 Fixed — Real-room Natural-1 Miss BEFORE Parry (zero seam, D-EV-SRC open)', async () => {
    let offeredEvents = 0;
    const onOffered = () => { offeredEvents += 1; };
    owner.on('actor_block_offered', onOffered);

    const pcBeforeChar = actors.clone(token(pcRef).character);
    const pcBeforeBlocking = actors.clone(token(pcRef).state.equipmentBlocking);

    // Creature -> PC 1d6+1 rolling natural 1 (zero seam)
    const offerCmdId = uuid();
    const offerRes = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: offerCmdId,
      attack: ordinaryOfferAttack([1])
    });
    assert.equal(offerRes.success, false);
    assert.equal(offerRes.code, 'attack_missed_natural_1');

    await new Promise(r => setTimeout(r, 25));
    assert.equal(offeredEvents, 0);

    const listed = await ack(gm, 'actor_block_list', { roomId: room.id });
    assert.equal(listed.success, true);
    assert.equal(listed.offered.length, 0);

    const parryOpen = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: offerCmdId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foeRef,
      invited: [pcRef],
      gmCommit: { refs: [foeRef], note: 'Parry after natural-1 miss' }
    });
    assert.equal(parryOpen.success, false);
    assert.equal(parryOpen.code, 'attack_missed_natural_1');
    assert.deepEqual(token(pcRef).character, pcBeforeChar);
    assert.deepEqual(token(pcRef).state.equipmentBlocking, pcBeforeBlocking);

    // PC declares mode: 'none' (no blocking piece): natural-1 STILL refuses with attack_missed_natural_1 (NOT no_blocking_piece)
    const noneDecl = await ack(owner, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      actors: [{ ref: pcRef, expectedRevision: rev(pcRef), blockingDeclaration: { beforeRevision: 1, mode: 'none', pieces: [] } }]
    });
    assert.equal(noneDecl.success, true, JSON.stringify(noneDecl));

    const offerCmdId2 = uuid();
    const offerRes2 = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: offerCmdId2,
      attack: ordinaryOfferAttack([1])
    });
    assert.equal(offerRes2.success, false);
    assert.equal(offerRes2.code, 'attack_missed_natural_1');

    const parryOpen2 = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: offerCmdId2, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foeRef,
      invited: [pcRef],
      gmCommit: { refs: [foeRef], note: 'Parry after natural-1 miss (no piece)' }
    });
    assert.equal(parryOpen2.success, false);
    assert.equal(parryOpen2.code, 'attack_missed_natural_1');

    owner.off('actor_block_offered', onOffered);

    // PC -> Creature 1d6+1 rolling natural 1 (zero seam)
    const foeBeforeHp = { current: token(foeRef).state.currentHp, temp: token(foeRef).state.tempHealth };
    const foeBeforeAp = token(foeRef).state.currentActionPoints;
    const approved = buildStrikeApproval([1]);
    const reg = await ack(owner, 'actor_strike_approve', approved);
    assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));

    const derived = strikes.deriveForRoom(live(), approved);
    assert.equal(derived.rollOutcome, 'miss');
    assert.equal(derived.missReason, 'natural-1');
    assert.equal(derived.evasionEvaluation.evasion.applied, false);
    assert.equal(derived.evasionEvaluation.parry.stage, 'skipped');
    assert.equal(derived.evasionEvaluation.parry.apCost, 0);

    const strikeParryOpen = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: approved.approvalId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: pcRef,
      invited: [foeRef],
      gmCommit: { refs: [pcRef], note: 'Parry after PC natural-1 miss' }
    });
    assert.equal(strikeParryOpen.success, false);
    assert.equal(strikeParryOpen.code, 'attack_missed_natural_1');

    const nonzeroRefused = await ack(gm, 'actor_consequence', buildStrikeCommand(approved, reg.contentHash, { finalAmount: 3, reason: 'Force dmg' }));
    assert.equal(nonzeroRefused.success, false);
    assert.equal(nonzeroRefused.code, 'miss_requires_zero');

    const committedMiss = await ack(gm, 'actor_consequence', buildStrikeCommand(approved, reg.contentHash, { finalAmount: 0 }));
    assert.equal(committedMiss.success, true, JSON.stringify(committedMiss));
    assert.equal(token(pcRef).character.actionPoints.current, 2);
    assert.equal(token(foeRef).state.currentHp, foeBeforeHp.current);
    assert.equal(token(foeRef).state.tempHealth, foeBeforeHp.temp);
    assert.equal(token(foeRef).state.currentActionPoints, foeBeforeAp);
  });

  it('3. Ordinary Evasion-before-Parry & Open-Rule Guardrails (preserving N7/N7B/A04)', async () => {
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1, parry: { available: true, actionPoints: 4, hasWeapon: true, stunned: false } });
    ordinaryEvasion.setApprovedEvasion(live(), foeRef, { evasion: 1 });

    // Evasion miss (1d6+1, face [2] vs Evasion +1)
    const pcBeforeAp = token(pcRef).character.actionPoints.current;
    const pcBeforeHp = token(pcRef).character.health.current;
    const missOfferId = uuid();
    const missOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: missOfferId, attack: ordinaryOfferAttack([2]) });
    assert.equal(missOffer.success, false);
    assert.equal(missOffer.code, 'attack_missed_evasion');

    const missParry = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: missOfferId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foeRef,
      invited: [pcRef],
      gmCommit: { refs: [foeRef], note: 'Parry after Evasion miss' }
    });
    assert.equal(missParry.success, false);
    assert.equal(missParry.code, 'attack_missed_evasion');
    assert.equal(token(pcRef).character.actionPoints.current, pcBeforeAp);
    assert.equal(token(pcRef).character.health.current, pcBeforeHp);

    // P12A actor_strike_approve face [2] vs Evasion +1 also blocks reaction_window_open
    const strikeMiss = buildStrikeApproval([2]);
    const strikeMissReg = await ack(owner, 'actor_strike_approve', strikeMiss);
    assert.equal(strikeMissReg.code, 'awaiting_gm', JSON.stringify(strikeMissReg));
    const strikeMissParry = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: strikeMiss.approvalId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: pcRef,
      invited: [foeRef],
      gmCommit: { refs: [pcRef], note: 'Parry after P12A Evasion miss' }
    });
    assert.equal(strikeMissParry.success, false);
    assert.equal(strikeMissParry.code, 'attack_missed_evasion');

    // Landed hit (1d6+1, face [5]): P12B offer succeeds, reaction_window_open succeeds, universal_parry declares at 0 AP
    const hitOfferId = uuid();
    const hitOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: hitOfferId, attack: ordinaryOfferAttack([5]) });
    assert.equal(hitOffer.success, true, JSON.stringify(hitOffer));
    const openParry = await ack(gm, 'reaction_window_open', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      trigger: { causeId: hitOfferId, moment: 'on_hit', occurrence: '1', basis: 'gm-manual' },
      source: foeRef,
      invited: [pcRef],
      gmCommit: { refs: [], note: '' }
    });
    assert.equal(openParry.success, true, JSON.stringify(openParry));
    const declareParry = await ack(owner, 'reaction_window_change', {
      roomId: room.id,
      requestId: uuid(),
      epoch: rwEpoch,
      windowId: openParry.windows[0].windowId,
      reactor: pcRef,
      cardKey: 'universal_parry',
      label: 'Parry',
      note: 'Parry declared after hit cleared Evasion',
      expectedRevision: 0,
      withdrawn: false
    });
    assert.equal(declareParry.success, true, JSON.stringify(declareParry));
    assert.equal(token(pcRef).character.actionPoints.current, pcBeforeAp);

    // Authored Wizard spell rolling 1d6+1 face [1] does NOT auto-miss (both without seam AND with seam)
    const { grant, creatureEntry } = await admitWizardSlicingBoltOnFoe();
    ordinaryEvasion.clearApprovedEvasion(live(), pcRef);
    const wizNoSeam = buildAuthoredWizardOffer({ grant, creatureEntry, faces: [1], total: 2, proposedDamage: 2 });
    const wizNoSeamOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, ...wizNoSeam });
    assert.equal(wizNoSeamOffer.success, true, JSON.stringify(wizNoSeamOffer));
    const wizNoSeamDiag = ordinaryEvasion.getAttackEvaluation(live(), wizNoSeam.commandId);
    assert.equal(wizNoSeamDiag.blocker, 'approved_evasion_source_unavailable');

    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1, parry: { available: true, actionPoints: 4, hasWeapon: true, stunned: false } });
    const wizWithSeam = buildAuthoredWizardOffer({ grant, creatureEntry, faces: [1], total: 2, proposedDamage: 2 });
    const wizWithSeamOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, ...wizWithSeam });
    assert.equal(wizWithSeamOffer.success, true, JSON.stringify(wizWithSeamOffer));
    const wizWithSeamDiag = ordinaryEvasion.getAttackEvaluation(live(), wizWithSeam.commandId);
    assert.equal(wizWithSeamDiag.status, 'open-gm-ruling');
    assert.ok(wizWithSeamDiag.evaluation.openRules.includes(evasionBeforeParry.OPEN_RULES.FORMULA_AND_WIZARD_EVASION));

    // Multi-die 2d6+1 ([1, 2]), stacking, and half-die cap stay open-gm-ruling / validated_single_die_face_unavailable
    const multiId = uuid();
    const multiOffer = await ack(gm, 'actor_block_offer', {
      roomId: room.id,
      commandId: multiId,
      attack: ordinaryOfferAttack([1, 2], { dice: '2d6+1', proposedDamage: 4 })
    });
    assert.equal(multiOffer.success, true, JSON.stringify(multiOffer));
    assert.equal(ordinaryEvasion.getAttackEvaluation(live(), multiId).blocker, 'validated_single_die_face_unavailable');

    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasionSources: [{ source: 'a', value: 1 }, { source: 'b', value: 1 }] });
    const stackId = uuid();
    const stackOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: stackId, attack: ordinaryOfferAttack([2]) });
    assert.equal(stackOffer.success, true, JSON.stringify(stackOffer));
    const stackDiag = ordinaryEvasion.getAttackEvaluation(live(), stackId);
    assert.equal(stackDiag.status, 'open-gm-ruling');
    assert.ok(stackDiag.evaluation.openRules.includes(evasionBeforeParry.OPEN_RULES.EVASION_STACKING));

    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 3 });
    const capId = uuid();
    const capOffer = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: capId, attack: ordinaryOfferAttack([4]) });
    assert.equal(capOffer.success, true, JSON.stringify(capOffer));
    const capDiag = ordinaryEvasion.getAttackEvaluation(live(), capId);
    assert.equal(capDiag.status, 'open-gm-ruling');
    assert.ok(capDiag.evaluation.openRules.includes(evasionBeforeParry.OPEN_RULES.EVASION_CAP));
  });

  it('4. B02 Confirmed Hit Facts & Reconnect/Checkpoint Integrity', async () => {
    // Give PC extra AP so multiple P12A strikes can execute cleanly in one test
    token(pcRef).character.actionPoints = { current: 12, max: 12 };

    // (a) Natural-1 miss via extractMissedOfferFacts (zero seam)
    const nat1CmdId = uuid();
    const nat1Res = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: nat1CmdId, attack: ordinaryOfferAttack([1]) });
    assert.equal(nat1Res.code, 'attack_missed_natural_1');
    const nat1Facts = facts.extractMissedOfferFacts({
      roomId: room.id,
      commandId: nat1CmdId,
      attack: ordinaryOfferAttack([1]),
      evaluation: nat1Res.details.evasionEvaluation
    });
    assert.equal(nat1Facts.consumerAvailability.b02.hit, false);
    assert.equal(nat1Facts.consumerAvailability.b02.miss, true);
    assert.equal(nat1Facts.consumerAvailability.b02.missReason, 'natural-1');
    assert.equal(nat1Facts.consumerAvailability.b02.eligibleForAfterDamageFollowup, false);
    assert.equal(nat1Facts.consumerAvailability.b02.eligibleForChanceOnHit, false);

    // (b) Evasion miss via extractMissedOfferFacts (with seam)
    ordinaryEvasion.setApprovedEvasion(live(), pcRef, { evasion: 1 });
    const evMissCmdId = uuid();
    const evMissRes = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId: evMissCmdId, attack: ordinaryOfferAttack([2]) });
    assert.equal(evMissRes.code, 'attack_missed_evasion');
    const evMissFacts = facts.extractMissedOfferFacts({
      roomId: room.id,
      commandId: evMissCmdId,
      attack: ordinaryOfferAttack([2]),
      evaluation: evMissRes.details.evasionEvaluation
    });
    assert.equal(evMissFacts.consumerAvailability.b02.hit, false);
    assert.equal(evMissFacts.consumerAvailability.b02.miss, true);
    assert.equal(evMissFacts.consumerAvailability.b02.missReason, 'evasion');
    assert.equal(evMissFacts.consumerAvailability.b02.eligibleForAfterDamageFollowup, false);
    assert.equal(evMissFacts.consumerAvailability.b02.eligibleForChanceOnHit, false);

    // Helper to execute a P12A strike and extract B02 committed facts
    const runStrikeAndGetFacts = async faces => {
      const foeBeforeHp = { current: token(foeRef).state.currentHp, temp: token(foeRef).state.tempHealth };
      const foeBeforeRev = rev(foeRef);
      const approved = buildStrikeApproval(faces);
      const reg = await ack(owner, 'actor_strike_approve', approved);
      assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));
      const derived = strikes.deriveForRoom(live(), approved);
      const committed = await ack(gm, 'actor_consequence', buildStrikeCommand(approved, reg.contentHash));
      assert.equal(committed.success, true, JSON.stringify(committed));
      return {
        receipt: committed.receipt,
        extracted: facts.extractCommittedFacts({
          receipt: committed.receipt,
          before: { revision: foeBeforeRev, hp: foeBeforeHp },
          room: live(),
          evasionEvaluation: derived.evasionEvaluation
        })
      };
    };

    // (c) Temp-HP-absorbed hit (foe starts with 5 tempHP; 1d6+1 face [3] = 4 dmg -> 4 tempHP absorbed, 0 baseHP lost)
    const tempAbsorbed = await runStrikeAndGetFacts([3]);
    assert.equal(tempAbsorbed.extracted.consumerAvailability.b02.hit, true);
    assert.equal(tempAbsorbed.extracted.consumerAvailability.b02.hitWithZeroBaseHpLoss, true);
    assert.equal(tempAbsorbed.extracted.consumerAvailability.b02.baseHpLost, 0);
    assert.ok(tempAbsorbed.extracted.consumerAvailability.b02.tempHpAbsorbed > 0);
    assert.equal(tempAbsorbed.extracted.consumerAvailability.b02.eligibleForAfterDamageFollowup, false);
    assert.equal(tempAbsorbed.extracted.consumerAvailability.b02.eligibleForChanceOnHit, true);

    // (d) Base-HP-damaging hit (foe has 1 tempHP left; 1d6+1 face [4] = 5 dmg -> 1 tempHP, 4 baseHP lost)
    const baseDmg = await runStrikeAndGetFacts([4]);
    assert.equal(baseDmg.extracted.consumerAvailability.b02.hit, true);
    assert.equal(baseDmg.extracted.consumerAvailability.b02.hitWithZeroBaseHpLoss, false);
    assert.ok(baseDmg.extracted.consumerAvailability.b02.baseHpLost >= 1);
    assert.equal(baseDmg.extracted.consumerAvailability.b02.eligibleForAfterDamageFollowup, true);
    assert.equal(baseDmg.extracted.consumerAvailability.b02.eligibleForChanceOnHit, true);

    // (e) Ordinary critical (1d6+1 faces [6, 2] = 8 dmg -> 8 baseHP lost)
    const crit = await runStrikeAndGetFacts([6, 2]);
    assert.equal(crit.extracted.consumerAvailability.b02.hit, true);
    assert.equal(crit.extracted.consumerAvailability.b02.critical, true);
    assert.equal(crit.extracted.consumerAvailability.b02.exactRevisionMatched, true);
    assert.equal(crit.extracted.consumerAvailability.b02.eligibleForAfterDamageFollowup, true);
    assert.equal(crit.extracted.consumerAvailability.b02.eligibleForChanceOnHit, true);

    // Disconnect and reconnect owner socket, verify actor_snapshot & checkpoint integrity
    owner.disconnect();
    const reconnected = server.connect({ token: 'owner' });
    clients.push(reconnected);
    await once(reconnected, 'connect');
    const rejoined = once(reconnected, 'room_joined');
    reconnected.emit('join_room', { roomId: room.id, playerName: 'Owner', password: '' });
    await rejoined;

    const snap = await ack(reconnected, 'actor_snapshot', { roomId: room.id });
    assert.equal(snap.success, true, JSON.stringify(snap));
    assert.equal(snap.commitSequence, actors.ledger(live()).commitSequence);

    assert.equal(roomCheckpoint.canonicalize(live().gameState, 'gameState').error, undefined);
    const built = roomCheckpoint.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 1 });
    assert.equal(built.ok, true, JSON.stringify(built));
    const mapDocsById = Object.fromEntries(built.maps.map(m => [m.mapId, m.data]));
    const decoded = roomCheckpoint.decodeCanonicalCheckpoint({ checkpoint: built.manifest, globalDoc: built.global.data, mapDocsById });
    assert.equal(decoded.ok, true, JSON.stringify(decoded));
    const hydrated = roomCheckpoint.hydrateSnapshotToGameState(decoded);
    const hydratedReceipts = hydrated.actorConsequences?.receipts || [];
    assert.ok(hydratedReceipts.some(r => r.commandId === crit.receipt.commandId));
    assert.ok(hydratedReceipts.some(r => r.commandId === baseDmg.receipt.commandId));
  });
});
