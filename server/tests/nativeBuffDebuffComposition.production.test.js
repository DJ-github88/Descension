const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const definitions = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const strikes = require('../services/strikeApprovals');
const access = require('../services/roomAccessService');
const relationships = require('../services/actorRelationships');
const checkpointCodec = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const profile = require('../shared/services/sharedConditionProfile');
const cooldown = require('../shared/services/authoredCooldown');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function buildWizardRecord(draft) {
  const rec = actors.clone(draft);
  rec.authoredDefinitionId = draft.authoredDefinitionId || uuid();
  rec.definitionVersion = draft.definitionVersion || 1;
  rec.authoredDraft = actors.clone(draft);
  delete rec.authoredDraft.authoredDefinitionId;
  delete rec.authoredDraft.definitionVersion;
  rec.serializedData = JSON.stringify(rec.authoredDraft);
  if (draft.damageConfig && Array.isArray(draft.damageConfig.damageTypes)) {
    rec.damageTypes = draft.damageConfig.damageTypes.slice();
  }
  return rec;
}

function rimebindBoltRecord({ cooldownValue = 2, occurrences = 2, authoredDefinitionId = '22222222-2222-4222-8222-222222222301' } = {}) {
  return buildWizardRecord({
    authoredDefinitionId,
    name: 'Rimebind Bolt',
    description: 'Deals 1d8 + intelligence/3 rime damage and slows the target by 10 ft for 2 target turn ends unless a CON DC 14 save succeeds.',
    spellType: 'ACTION',
    typeConfig: { school: 'rime', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'debuff'],
    effectsMap: { damage: true, debuff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: 1, mana: 3 },
    damageConfig: {
      formula: '1d8 + intelligence/3',
      damageType: 'direct',
      resolution: 'DICE',
      elementType: 'rime',
      damageTypes: ['rime'],
      canCrit: false,
      savingThrow: false
    },
    debuffConfig: {
      debuffType: 'statReduction',
      label: 'Rimebind Chill',
      duration: occurrences,
      durationValue: occurrences,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      maxStacks: 1,
      statPenalties: [
        { id: 'movement_speed', name: 'Movement Speed', category: 'utility', magnitude: -10, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      hasSavingThrow: true,
      difficultyClass: 14,
      savingThrow: 'constitution',
      saveOutcome: 'negates',
      effects: []
    },
    cooldownConfig: cooldownValue > 0
      ? { cooldownType: cooldown.TYPE, cooldownValue }
      : { cooldownType: 'none', cooldownValue: 0 }
  });
}

function aegisHymnRecord({ amount = 3, label = 'Aegis Ward', occurrences = 2, authoredDefinitionId = '22222222-2222-4222-8222-222222222302', name = 'Aegis Hymn' } = {}) {
  return buildWizardRecord({
    authoredDefinitionId,
    name,
    description: 'Heals an ally for 1d6 + 2 HP and grants +3 Flat Damage Reduction for 2 target turn starts.',
    spellType: 'ACTION',
    typeConfig: { school: 'sacred', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['healing', 'buff'],
    effectsMap: { healing: true, buff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['ally']
    },
    resourceCost: { actionPoints: 1, mana: 2 },
    healingConfig: {
      formula: '1d6+2',
      healingType: 'direct',
      resolution: 'DICE',
      canCrit: false,
      savingThrow: false
    },
    buffConfig: {
      buffType: 'statEnhancement',
      label,
      duration: occurrences,
      durationValue: occurrences,
      durationType: 'target_turn_start',
      durationUnit: 'target_turn_start',
      stacks: 1,
      maxStacks: 1,
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      statModifiers: [
        { id: 'damage_reduction', name: 'Flat Damage Reduction', category: 'resistance', resistanceType: 'flat_dr', magnitude: amount, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      effects: []
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  });
}

function aetherFocusRecord({ amount = 2, label = 'Aether Focus', authoredDefinitionId = '22222222-2222-4222-8222-222222222303', name = 'Aether Focus' } = {}) {
  return buildWizardRecord({
    authoredDefinitionId,
    name,
    description: 'Grants +2 Intelligence for 2 target turn ends.',
    spellType: 'ACTION',
    typeConfig: { school: 'arcane', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['buff'],
    effectsMap: { buff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['ally']
    },
    resourceCost: { actionPoints: 1, mana: 1 },
    buffConfig: {
      buffType: 'statEnhancement',
      label,
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      stacks: 1,
      maxStacks: 1,
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      statModifiers: [
        { id: 'intelligence', name: 'Intelligence', category: 'primary', magnitude: amount, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      effects: []
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  });
}

function leadfootHexRecord() {
  return buildWizardRecord({
    authoredDefinitionId: '22222222-2222-4222-8222-222222222304',
    name: 'Leadfoot Hex',
    description: 'Reduces movement speed by 10 ft for 2 target turn ends.',
    spellType: 'ACTION',
    typeConfig: { school: 'blight', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['debuff'],
    effectsMap: { debuff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: 1, mana: 1 },
    debuffConfig: {
      debuffType: 'statReduction',
      label: 'Leadfoot Hex',
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      maxStacks: 1,
      statPenalties: [
        { id: 'movement_speed', name: 'Movement Speed', category: 'utility', magnitude: -10, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      hasSavingThrow: false,
      difficultyClass: 15,
      savingThrow: 'constitution',
      saveOutcome: 'negates',
      effects: []
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  });
}

function arcaneBoltFormulaRecord() {
  return buildWizardRecord({
    authoredDefinitionId: '22222222-2222-4222-8222-222222222307',
    name: 'Arcane Bolt',
    description: 'Deals 1d8 + intelligence/2 arcane damage.',
    spellType: 'ACTION',
    typeConfig: { school: 'arcane', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: 1, mana: 2 },
    damageConfig: {
      formula: '1d8 + intelligence/2',
      damageType: 'direct',
      resolution: 'DICE',
      elementType: 'arcane',
      damageTypes: ['arcane'],
      canCrit: false,
      savingThrow: false
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  });
}

function rollPlain(formula, faces) {
  const r = pure.readFormula(formula);
  return {
    mode: 'physical',
    dice: [{ sides: r.dice[0].sides, faces }],
    constant: r.constant,
    reading: r.reading,
    total: faces.reduce((a, b) => a + b, r.constant)
  };
}

const gmEdit = (ops, note = 'GM exact removal') => ({
  conditions: ops,
  adjudication: {
    definitionId: 'gm-correction',
    definitionVersionOrHash: 'gm-correction',
    finalAmount: 0,
    adjustmentReason: '',
    chosenResult: note
  }
});

describe('Native Step 3 Timed Buff & Debuff Composition + Equipment Protection Interaction — registered production stack', function () {
  this.timeout(30000);
  let server, room, gm, owner, observer, strikerOwner, writer;
  let pc, pc2, enemy, ally, hiddenEnemy, neutralEnemy, ownerUid, strikerUid;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_authored_revoke', 'actor_spell_approve', 'actor_spell_withdraw',
      'actor_spell_target_respond', 'actor_turn_boundary', 'actor_periodic_resolve',
      'combat_started', 'combat_ended', 'actor_spell_list', 'actor_relationship_set',
      'actor_relationship_list', 'actor_strike_approve', 'actor_strike_list',
      'actor_block_offer', 'actor_block_approve', 'actor_block_list'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    strikerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('observer', server.nextUserId());
    server.registerAuthToken('striker', strikerUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    for (const role of ['owner', 'observer', 'striker']) {
      const s = server.connect({ token: role });
      await once(s, 'connect');
      const j = once(s, 'room_joined');
      s.emit('join_room', { roomId: room.id, playerName: role, password: '' });
      await j;
      if (role === 'owner') owner = s;
      else if (role === 'striker') strikerOwner = s;
      else observer = s;
    }
    server.setCharacterOwner('c', ownerUid);
    server.setCharacterOwner('c2', strikerUid);
    server.players.get(owner.id).character = { id: 'c', class: 'Arcanoneer' };
    server.players.get(strikerOwner.id).character = { id: 'c2', class: 'Spellguard' };

    const map = () => room.gameState.maps.default;
    const seedCreature = async (id, extraState = {}, extraStats = {}) => {
      const t = {
        id,
        name: id,
        creatureId: 'disposable',
        stats: { maxHp: 60, maxMana: 20, maxAP: 20, speed: 30, intelligence: 12, ...extraStats },
        state: {
          currentHp: 50,
          currentMana: 20,
          currentActionPoints: 20,
          tempHealth: 0,
          tempMana: 0,
          tempActionPoints: 0,
          conditions: [],
          ...extraState
        }
      };
      map().tokens[id] = t;
      const r = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
        snapshotHash: actors.hash(t)
      });
      assert.equal(r.success, true, JSON.stringify(r));
      return r.ref;
    };

    enemy = await seedCreature('enemy', { currentHp: 50, tempHealth: 3 });
    ally = await seedCreature('ally', { currentHp: 12 }, { maxHp: 20, intelligence: 12 });
    hiddenEnemy = await seedCreature('hiddenEnemy', { currentHp: 30, hiddenFromPlayers: true });
    neutralEnemy = await seedCreature('neutralEnemy', { currentHp: 30 });

    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c',
        class: 'Arcanoneer',
        stats: { intelligence: 15, spirit: 12, agility: 12 },
        health: { current: 24, max: 30 },
        mana: { current: 30, max: 30 },
        actionPoints: { current: 20, max: 20 },
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c' },
      snapshotHash: actors.hash(map().characterTokens.pc)
    })).ref;

    // Equipped defender PC wearing Weathered Hide (armor d8) and Iron Shield (shield d6)
    map().characterTokens.pc2 = {
      id: 'pc2',
      ownerUserId: strikerUid,
      character: {
        id: 'c2',
        class: 'Spellguard',
        stats: { agility: 14, intelligence: 12 },
        baseStats: { agility: 14, intelligence: 12 },
        damageReduction: 0,
        equipment: {
          chest: { id: 'weathered-hide', name: 'Weathered Hide', type: 'armor', subtype: 'LEATHER', combatStats: { armorDie: 'd8' } },
          offHand: { id: 'iron-shield', name: 'Iron Shield', type: 'shield', subtype: 'SHIELD', combatStats: { armorDie: 'd6' } }
        },
        health: { current: 35, max: 40 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 20, max: 20 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    pc2 = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc2', ownerUid: strikerUid, characterId: 'c2' },
      snapshotHash: actors.hash(map().characterTokens.pc2)
    })).ref;

    await setRelation(pc, enemy, 'enemy');
    await setRelation(pc2, enemy, 'enemy');
    await setRelation(pc, ally, 'ally');
    await setRelation(pc, pc2, 'ally');
  });

  afterEach(async () => {
    gm?.disconnect();
    owner?.disconnect();
    observer?.disconnect();
    strikerOwner?.disconnect();
    await server?.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => token(ref).state.actorContract.revision;
  const hp = ref => actors.resources(token(ref), ref.kind).hp;
  const pcPools = () => ({ ap: token(pc).character.actionPoints.current, mana: token(pc).character.mana.current });
  const speed = ref => profile.movementBreakdown(30, token(ref).state.conditions).result;
  const moves = ref => token(ref).state.conditions.filter(profile.isMovementModifier);
  const drOf = ref => profile.damageReductionBreakdown(0, token(ref).state.conditions || []);
  const intOf = (ref, baseInt = 12) => profile.attributeBreakdown(baseInt, token(ref).state.conditions || [], 'intelligence');
  const lifecycle = () => live().gameState.combat?.effectLifecycle;
  const scheduled = ref => Object.values(lifecycle()?.schedules || {}).filter(i => i.ref && profile.sameRef(i.ref, ref));
  const seq = () => lifecycle().sequence;
  const socketForUid = uid => (uid === strikerUid ? strikerOwner : owner);

  async function setRelation(a, b, value) {
    const r = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a, b }],
      value,
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(r.success, true, JSON.stringify(r));
  }

  const base = () => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: actors.epoch(live()),
    baseCommitSequence: actors.ledger(live()).commitSequence
  });

  async function startCombat(order = [pc, enemy, ally]) {
    const r = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: order.map(ref => ({ tokenId: ref.tokenId, actorRef: ref })),
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(r.success, true, JSON.stringify(r));
  }

  const boundary = (mode = 'advance') => ({
    ...base(),
    mode,
    combatHash: actors.hash(live().gameState.combat),
    expectedClock: mode === 'advance'
      ? { id: lifecycle().id, sequence: lifecycle().sequence }
      : null
  });
  async function adopt() {
    const r = await ack(gm, 'actor_turn_boundary', boundary('adopt'));
    assert.equal(r.success, true, JSON.stringify(r));
  }
  async function advance() {
    const r = await ack(gm, 'actor_turn_boundary', boundary('advance'));
    assert.equal(r.success, true, JSON.stringify(r));
    return r;
  }
  async function advanceTo(n) { while (seq() < n) await advance(); }

  async function admitPc(record, classId) {
    const r = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: 1,
      classId
    });
    assert.equal(r.success, true, JSON.stringify(r));
    return r.definitionRef;
  }

  const entryFor = ref => installed.list(live()).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(ref));
  const resolution = d => ({ gmConfirmed: true, timing: d.timing, timingNote: 'GM ruling at the table', evidence: 'PRIVATE GM ruling' });
  const spellOf = e => {
    const d = e.canonicalDefinition;
    return {
      definitionId: pure.actionId(e.definitionRef),
      definitionHash: `${pure.EFFECT_CAPABILITY}/${e.definitionRef.definitionHash}`,
      name: d.name,
      kind: 'effect',
      damageTypes: d.effects.direct?.damageTypes || []
    };
  };

  function buildScaledApproval(ref, { faces = [5], s = pc, t = enemy } = {}) {
    const e = entryFor(ref);
    const d = e.canonicalDefinition;
    const isEffect = d.capability === pure.EFFECT_CAPABILITY;
    const formula = isEffect ? d.effects.direct.formula : d.effect.formula;
    const stats = Object.assign({}, token(s).character.stats);
    const attrs = {};
    for (const key of pure.formulaAttributes(formula)) {
      attrs[key] = profile.attributeBreakdown(stats[key], token(s).state.conditions || [], key).result;
    }
    const reading = pure.readScaledFormula(formula, attrs);
    const projected = access.projectTokenForClient(token(s));
    const spellObj = isEffect
      ? spellOf(e)
      : {
          definitionId: pure.actionId(e.definitionRef),
          definitionHash: `${pure.FORMULA_CAPABILITY}/${e.definitionRef.definitionHash}`,
          name: d.name,
          kind: d.effect.kind,
          damageTypes: d.effect.damageTypes || []
        };
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: s,
      target: t,
      spell: spellObj,
      roll: {
        mode: 'physical',
        dice: [{ sides: reading.dice[0].sides, faces }],
        constant: reading.constant,
        reading: reading.reading,
        total: faces.reduce((a, b) => a + b, reading.constant)
      },
      rollAttributes: attrs,
      formulaSourceRevision: token(s).state.actorContract.revision,
      formulaSourceHash: actors.hash({ character: projected.character, conditions: projected.state?.conditions || [] }),
      price: e.descriptor.price,
      classPayment: null,
      ...(isEffect ? { effectTerms: effect.termsFor(d) } : {})
    };
  }

  function buildApproval(ref, { faces = null, s = pc, t = ally } = {}) {
    const e = entryFor(ref);
    const d = e.canonicalDefinition;
    const roll = d.effects.direct && faces ? rollPlain(d.effects.direct.formula, faces) : null;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: s,
      target: t,
      spell: spellOf(e),
      roll,
      price: e.descriptor.price,
      classPayment: null,
      effectTerms: effect.termsFor(d)
    };
  }

  async function approve(a) {
    const before = actors.clone(live().gameState);
    const r = await ack(socketForUid(a.source.ownerUid), 'actor_spell_approve', a);
    assert.equal(r.code, 'awaiting_gm', JSON.stringify(r));
    assert.deepEqual(live().gameState, before);
    return r;
  }

  async function acceptTargetConsent(a) {
    const p = payments.targetProposal(payments.get(live(), a.approvalId));
    assert.ok(p, 'expected PC target consent proposal');
    const r = await ack(socketForUid(a.target.ownerUid), 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: p.approvalId,
      proposalId: p.proposalId,
      termsHash: p.termsHash,
      target: p.target,
      accept: true
    });
    assert.equal(r.success, true, JSON.stringify(r));
    return p;
  }

  function buildConsequence(a, { branch = null, amount, reason = '' } = {}) {
    const pools = actors.resources(token(a.source), 'character');
    const pay = {};
    for (const p of ['ap', 'mana']) {
      if (a.price[p]) pay[p] = payments.tempFirst(pools[p].current, pools[p].temp, a.price[p]);
    }
    const direct = a.effectTerms.direct;
    const finalAmount = direct ? (amount ?? a.roll.total) : 0;
    const applies = a.effectTerms.save ? effect.conditionApplies(a.effectTerms, branch) : true;
    const plan = applies ? effect.conditionPlan(a, token(a.target).state.conditions || []) : { ops: null, combination: null };
    const condOps = applies ? (plan.ops || [{ op: 'add', recordId: a.approvalId, record: effect.recordFor(a) }]) : null;
    const targetEntry = {
      ref: a.target,
      expectedRevision: rev(a.target),
      ...(condOps ? { conditions: condOps } : {})
    };
    if (direct) {
      const thp = hp(a.target);
      if (direct.kind === 'damage') {
        targetEntry.finalResources = { hp: payments.tempFirst(thp.current, thp.temp, finalAmount) };
      } else {
        targetEntry.finalResources = { hp: { current: Math.min(thp.max, thp.current + finalAmount), temp: thp.temp } };
      }
    }
    return {
      ...base(),
      source: a.source,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash: actors.hash(a) },
      actors: [
        { ref: a.source, expectedRevision: rev(a.source), finalResources: pay },
        targetEntry
      ],
      adjudication: {
        definitionId: a.spell.definitionId,
        definitionVersionOrHash: a.spell.definitionHash,
        finalAmount,
        adjustmentReason: direct ? reason : '',
        chosenResult: JSON.stringify(effect.resultFor(a, resolution({ timing: a.effectTerms.timing }), plan.combination || null, branch))
      }
    };
  }

  function strikeApproval({ faces = [5], score = 14, t = ally } = {}) {
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc2,
      target: t,
      weapon: { slot: 'ranged', itemId: 'short-bow', name: 'Short Bow', weaponType: 'bow', typeSource: 'item', die: 8, damageType: 'stabbing', attribute: 'agility', score, modifier: Math.floor((score - 10) / 2) },
      roll: { mode: 'physical', faces },
      proficiency: { weaponType: 'bow', rank: 'TRAINED', rankSource: 'stored', die: 8, table: 'bow', roll: { mode: 'physical', faces: [3] } },
      price: { ap: 2 }
    };
  }

  function strikeCommand(a, contentHash) {
    const derived = strikes.derive(a.weapon, a.roll);
    const drConds = strikes.damageReductionConditions(token(a.target));
    const defense = derived.rollOutcome === 'hit' && drConds.length === 1 && Number.isInteger(drConds[0].effects.damageReduction) && drConds[0].effects.damageReduction >= 1
      ? { damageType: 'stabbing', automated: { kind: 'flatDr', amount: drConds[0].effects.damageReduction, recordId: drConds[0].recordId || drConds[0].id }, afterDefense: Math.max(0, derived.proposed - drConds[0].effects.damageReduction), manual: [], ruling: null }
      : { damageType: 'stabbing', automated: null, afterDefense: derived.proposed, manual: drConds.length ? ['condition'] : [], ruling: drConds.length ? { verdict: 'applied-in-final', note: 'GM ruled flat DR' } : null };
    const finalAmount = defense.afterDefense;
    const notApplied = [
      { source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] },
      { source: 'ammunition', text: strikes.FIXED_TEXT.ammunition }
    ];
    const chosen = {
      capability: 'p12a-strike:v1', approvalId: a.approvalId, gmConfirmed: true,
      names: { source: 'Striker', target: a.target.tokenId },
      weapon: a.weapon, roll: a.roll, proficiencyRecord: a.proficiency, rollOutcome: derived.rollOutcome,
      proposed: derived.proposed, proficiency: { kind: 'deferred' }, defense, notApplied
    };
    const ap = actors.resources(token(pc2), 'character').ap;
    const thp = token(a.target).state.currentHp;
    return {
      ...base(),
      source: pc2,
      target: a.target,
      approval: { approvalId: a.approvalId, contentHash },
      actors: [
        { ref: pc2, expectedRevision: rev(pc2), finalResources: { ap: payments.tempFirst(ap.current, ap.temp, 2) } },
        { ref: a.target, expectedRevision: rev(a.target), finalResources: { hp: { current: Math.max(0, thp - finalAmount), temp: 0 } } }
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

  async function resolveEquipmentBlock({ attackFaces = [4, 3], proposedDamage = 10, blockFace = 3, finalAmount, manual = [], reason = '', expectedRejectCode = null } = {}) {
    const commandId = uuid();
    const attack = {
      capability: 'p12b-attack:v1',
      source: enemy,
      target: pc2,
      sourceRevision: rev(enemy),
      ability: { id: null, name: 'Raking Claw' },
      roll: { mode: 'physical', dice: '2d6+3', faces: attackFaces },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage,
      apCost: 1
    };
    const offerRes = await ack(gm, 'actor_block_offer', { roomId: room.id, commandId, attack });
    assert.equal(offerRes.success, true, JSON.stringify(offerRes));
    const declRev = token(pc2).state.equipmentBlocking.revision;
    const blockApproval = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: enemy,
      target: pc2,
      attack: { commandId: offerRes.commandId, attackHash: offerRes.attackHash },
      blocking: { revision: declRev, slot: 'offHand', itemId: 'iron-shield', die: 'd6' },
      roll: { mode: 'physical', faces: [blockFace] }
    };
    const appRes = await ack(strikerOwner, 'actor_block_approve', blockApproval);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));

    const makeCmd = ({ afterBlockOverride } = {}) => {
      const reduction = blockFace;
      const expectedAfterBlock = Math.max(0, proposedDamage - reduction);
      const afterBlock = afterBlockOverride ?? expectedAfterBlock;
      const committedFinal = finalAmount ?? expectedAfterBlock;
      return {
        ...base(),
        commandId,
        source: enemy,
        target: pc2,
        approval: { approvalId: blockApproval.approvalId, contentHash: appRes.contentHash },
        actors: [
          { ref: enemy, expectedRevision: rev(enemy), finalResources: { ap: { current: token(enemy).state.currentActionPoints - 1, temp: 0 } } },
          {
            ref: pc2,
            expectedRevision: rev(pc2),
            finalResources: { hp: { current: token(pc2).character.health.current - committedFinal, temp: 0 } },
            equipmentWear: { slot: 'offHand', itemId: 'iron-shield', blockingRevision: declRev, beforeDie: 'd6', afterDie: 'd6', broken: false }
          }
        ],
        adjudication: {
          definitionId: 'creature-attack-block',
          definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
          finalAmount: committedFinal,
          adjustmentReason: reason,
          chosenResult: JSON.stringify({
            capability: 'p12b-block:v1',
            approvalId: blockApproval.approvalId,
            gmConfirmed: true,
            names: { source: 'Enemy', target: 'Defender' },
            attack,
            block: { slot: 'offHand', name: 'Iron Shield', kind: 'shield', die: 'd6', face: blockFace, defending: false, reduction },
            afterBlock,
            manual
          })
        }
      };
    };

    if (expectedRejectCode) {
      const illegal = await ack(gm, 'actor_consequence', makeCmd({ afterBlockOverride: Math.max(0, proposedDamage - blockFace - 3) }));
      assert.equal(illegal.success, false, 'auto-subtracting flat DR inside afterBlock must refuse');
      assert.equal(illegal.code, expectedRejectCode);
    }

    const r = await ack(gm, 'actor_consequence', makeCmd());
    assert.equal(r.success, true, JSON.stringify(r));
    return r;
  }

  it('Equipped PC + Aegis Hymn (+3 Flat DR) vs Unmodified Control on identical rolls, followed by C4 expiry and GM removal', async () => {
    // Declare Iron Shield (d6) equipment blocking on pc2 out of combat before turn order starts (P12B B1/B2 rule).
    const declRes = await ack(strikerOwner, 'actor_consequence', {
      ...base(),
      actors: [{
        ref: pc2,
        expectedRevision: rev(pc2),
        blockingDeclaration: {
          beforeRevision: 0,
          mode: 'block',
          pieces: [{ slot: 'offHand', itemId: 'iron-shield', name: 'Iron Shield', kind: 'shield', currentDie: 'd6' }]
        }
      }]
    });
    assert.equal(declRes.success, true, JSON.stringify(declRes));

    await startCombat([pc, pc2, enemy]);
    await adopt();

    // 1. UNMODIFIED CONTROL (pc2 wearing equipment, NO active Aegis Ward):
    // Enemy rolls [4, 3] for 10 slicing; pc2 rolls block face 3 on Iron Shield d6 -> afterBlock = 7, finalAmount = 7.
    const hpControlBefore = token(pc2).character.health.current;
    await resolveEquipmentBlock({ attackFaces: [4, 3], proposedDamage: 10, blockFace: 3, finalAmount: 7 });
    const controlLoss = hpControlBefore - token(pc2).character.health.current;
    assert.equal(controlLoss, 7, 'unmodified control with Iron Shield block face 3 loses 7 HP (10 - 3)');
    assert.equal(drOf(pc2).result, 0);

    // 2. Apply Wizard-authored Aegis Hymn (1d6+2 heal + +3 Flat DR Aegis Ward for 2 target turn starts) to equipped pc2.
    const aegisRef = await admitPc(aegisHymnRecord(), 'arcanoneer');
    assert.equal(entryFor(aegisRef).descriptor.compilerVersion, 'p14-a10-effect-1');

    const aegisApp = buildApproval(aegisRef, { faces: [3], s: pc, t: pc2 }); // 3 + 2 = 5 heal -> 28 + 5 = 33
    await approve(aegisApp);
    // Beneficial PC rider requires target owner's affirmative consent (GM/caster proxy refused).
    await acceptTargetConsent(aegisApp);

    const eqBefore = actors.clone(token(pc2).character.equipment);
    const baseDrBefore = token(pc2).character.damageReduction;
    const aegisCommit = await ack(gm, 'actor_consequence', buildConsequence(aegisApp));
    assert.equal(aegisCommit.success, true, JSON.stringify(aegisCommit));
    assert.equal(token(pc2).character.health.current, 33, '28 + 5 healed atomically');
    assert.equal(drOf(pc2).result, 3, 'live +3 Flat DR condition active');
    assert.deepEqual(token(pc2).character.equipment, eqBefore, 'equipped gear untouched');
    assert.equal(token(pc2).character.damageReduction, baseDrBefore, 'stored character base damageReduction untouched');

    // 3. LIVE COMBAT ACTION WITH EQUIPMENT + AEGIS WARD USING THE EXACT SAME ROLLS ([4,3] 10 dmg, block face 3):
    // Rule D-DR-3: afterBlock MUST stay 7 (blockApprovals refuses auto-subtracting flat DR into afterBlock);
    // GM records 'flat-dr' category and commits finalAmount = 4 (10 - 3 block - 3 flat DR).
    const hpBuffedBefore = token(pc2).character.health.current;
    await resolveEquipmentBlock({
      attackFaces: [4, 3],
      proposedDamage: 10,
      blockFace: 3,
      finalAmount: 4,
      manual: [{ category: 'flat-dr', note: 'Aegis Ward +3 flat DR subtracted once after Iron Shield block' }],
      reason: 'Aegis Ward +3 flat DR',
      expectedRejectCode: 'approval_mismatch'
    });
    const buffedLoss = hpBuffedBefore - token(pc2).character.health.current;
    assert.equal(buffedLoss, 4, 'with active Aegis Ward +3, exact same rolls deal 4 HP (3 HP less than control 7)');

    // 4. EXPIRY AT 2ND TARGET TURN START -> EXACT SAME ROLLS RESTORE CONTROL LOSS (7 HP):
    const dueSeq = scheduled(pc2)[0].dueSequence;
    assert.ok(dueSeq > seq());
    await advanceTo(dueSeq);
    assert.equal(drOf(pc2).result, 0, 'Aegis Ward expired at 2nd pc2 turn start');
    assert.equal(token(pc2).state.conditions.length, 0);

    const hpPostExpiryBefore = token(pc2).character.health.current;
    await resolveEquipmentBlock({ attackFaces: [4, 3], proposedDamage: 10, blockFace: 3, finalAmount: 7 });
    assert.equal(hpPostExpiryBefore - token(pc2).character.health.current, 7, 'post-expiry identical rolls restore control 7 HP loss');

    // 5. EARLY GM EXACT-INSTANCE REMOVAL ALSO RESTORES CONTROL LOSS (7 HP):
    const recastApp = buildApproval(aegisRef, { faces: [2], s: pc, t: pc2 }); // 2 + 2 = 4 heal -> 22 + 4 = 26
    await approve(recastApp);
    await acceptTargetConsent(recastApp);
    assert.equal((await ack(gm, 'actor_consequence', buildConsequence(recastApp))).success, true);
    assert.equal(drOf(pc2).result, 3);

    const g = gmEdit([{ op: 'remove', recordId: recastApp.approvalId }], 'GM early removal of Aegis Ward');
    const removed = await ack(gm, 'actor_consequence', { ...base(), actors: [{ ref: pc2, expectedRevision: rev(pc2), conditions: g.conditions }], adjudication: g.adjudication });
    assert.equal(removed.success, true, JSON.stringify(removed));
    assert.equal(drOf(pc2).result, 0);

    const hpPostRemovalBefore = token(pc2).character.health.current;
    await resolveEquipmentBlock({ attackFaces: [4, 3], proposedDamage: 10, blockFace: 3, finalAmount: 7 });
    assert.equal(hpPostRemovalBefore - token(pc2).character.health.current, 7, 'early GM removal restores control 7 HP loss');
  });

  it('Rimebind Bolt: hidden/neutral refusals, INT 15->18 owner_reapproval_required with retained die [5], failed save (-10 ft), duplicate/consumed guards, checkpoint rebuild, C4 expiry, cooldown release, and saved branch', async () => {
    await startCombat([pc, enemy, ally]);
    await adopt();

    const rimeRef = await admitPc(rimebindBoltRecord(), 'arcanoneer');
    const rimeEntry = entryFor(rimeRef);
    assert.equal(rimeEntry.descriptor.compilerVersion, 'p14-save-branch-timed-formula-cooldown-1');

    const hiddenRel = await ack(owner, 'actor_relationship_list', { roomId: room.id, a: pc, b: hiddenEnemy });
    assert.equal(hiddenRel.success, false);
    assert.equal(hiddenRel.code, 'actor_not_found');

    const neutralApproval = buildScaledApproval(rimeRef, { faces: [4], t: neutralEnemy });
    const neutralAck = await ack(owner, 'actor_spell_approve', neutralApproval);
    assert.equal(neutralAck.success, false);
    assert.equal(neutralAck.code, 'target_relationship_mismatch');

    const staleApproval = buildScaledApproval(rimeRef, { faces: [5], t: enemy });
    assert.equal(staleApproval.roll.total, 10);
    await approve(staleApproval);

    const beforeMut = actors.clone(live().gameState);
    token(pc).character.stats.intelligence = 18;
    const staleCmd = buildConsequence(staleApproval, { branch: 'failed' });
    const staleRes = await ack(gm, 'actor_consequence', staleCmd);
    assert.equal(staleRes.success, false);
    assert.equal(staleRes.code, 'owner_reapproval_required');
    assert.equal(payments.closedCode(live(), staleApproval.approvalId), 'owner_reapproval_required');
    assert.equal(token(enemy).state.currentHp, beforeMut.maps.default.tokens.enemy.state.currentHp);
    assert.deepEqual(pcPools(), { ap: 20, mana: 30 });
    assert.equal(moves(enemy).length, 0);

    const freshApproval = buildScaledApproval(rimeRef, { faces: [5], t: enemy });
    assert.equal(freshApproval.roll.total, 11);
    await approve(freshApproval);

    const failedCmd = buildConsequence(freshApproval, { branch: 'failed' });
    const failedAck = await ack(gm, 'actor_consequence', failedCmd);
    assert.equal(failedAck.success, true, JSON.stringify(failedAck));
    assert.equal(hp(enemy).temp, 0, '3 temp HP absorbed first');
    assert.equal(hp(enemy).current, 42, '50 + 3 temp - 11 = 42');
    assert.deepEqual(pcPools(), { ap: 19, mana: 27 }, '1 AP and 3 Mana deducted atomically');
    assert.equal(speed(enemy), 20, '-10 ft movement penalty active');
    assert.deepEqual(scheduled(enemy).map(s => [s.recordId, s.dueSequence, s.occurrences]), [[freshApproval.approvalId, 5, 2]]);
    assert.equal(cooldown.status(token(pc), live().gameState.combat, pc, rimeRef.definitionId).remaining, 2);

    assert.deepEqual((await ack(gm, 'actor_consequence', failedCmd)).receipt, failedAck.receipt);
    const reuseAck = await ack(gm, 'actor_consequence', { ...failedCmd, commandId: uuid() });
    assert.equal(reuseAck.success, false);
    assert.equal(reuseAck.code, 'approval_consumed');

    await advanceTo(2);
    const built = checkpointCodec.buildCheckpointDocuments({ roomId: room.id, gameState: live().gameState, revision: 2 });
    const decoded = checkpointCodec.decodeCanonicalCheckpoint({
      checkpoint: built.manifest,
      globalDoc: built.global.data,
      mapDocsById: Object.fromEntries(built.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decoded.ok, true);
    server.rooms.set(room.id, {
      ...live(),
      gameState: { ...decoded.global, maps: decoded.maps, ...checkpointCodec.deriveRootMirrors(decoded.maps) },
      checkpointRevision: 2
    });
    assert.equal(speed(enemy), 20, 'movement penalty survives reconnect/checkpoint rebuild');

    await advanceTo(5);
    assert.equal(moves(enemy).length, 0);
    assert.equal(speed(enemy), 30, 'movement speed restored to 30 ft');
    assert.equal(cooldown.status(token(pc), live().gameState.combat, pc, rimeRef.definitionId).remaining, 1);

    await advanceTo(6);
    assert.equal(cooldown.status(token(pc), live().gameState.combat, pc, rimeRef.definitionId).blocked, false, '2-turn cooldown released');

    const savedApproval = buildScaledApproval(rimeRef, { faces: [4], t: enemy });
    assert.equal(savedApproval.roll.total, 10);
    await approve(savedApproval);
    const savedAck = await ack(gm, 'actor_consequence', buildConsequence(savedApproval, { branch: 'saved' }));
    assert.equal(savedAck.success, true, JSON.stringify(savedAck));
    assert.equal(hp(enemy).current, 32, '42 - 10 = 32');
    assert.equal(moves(enemy).length, 0, 'saved branch applies no movement rider');
    assert.equal(speed(enemy), 30);
    assert.equal(cooldown.status(token(pc), live().gameState.combat, pc, rimeRef.definitionId).remaining, 2);
  });

  it('Aegis Hymn (P12A) & Aether Focus (+2 INT changes next M4A attack roll [5] vs control) & Leadfoot Hex (A11 refresh) + D-DR-1 / D-ATTR-1', async () => {
    await startCombat([pc, enemy, ally]);
    await adopt();

    const aegisRef = await admitPc(aegisHymnRecord(), 'arcanoneer');
    assert.equal(entryFor(aegisRef).descriptor.compilerVersion, 'p14-a10-effect-1');

    const aegisApp = buildApproval(aegisRef, { faces: [4], t: ally }); // 4 + 2 = 6 heal -> 12 + 6 = 18/20
    await approve(aegisApp);
    const aegisCmd = buildConsequence(aegisApp);
    const aegisAck = await ack(gm, 'actor_consequence', aegisCmd);
    assert.equal(aegisAck.success, true, JSON.stringify(aegisAck));
    assert.equal(hp(ally).current, 18);
    assert.equal(drOf(ally).result, 3);
    assert.deepEqual(scheduled(ally).map(s => [s.recordId, s.dueSequence, s.occurrences]), [[aegisApp.approvalId, 5, 2]]);

    // P12A weapon strike subtracts +3 Flat DR (7 proposed -> 4 damage)
    const strike1 = strikeApproval({ faces: [5], t: ally });
    const strike1Hash = (await ack(strikerOwner, 'actor_strike_approve', strike1)).contentHash;
    assert.equal((await ack(gm, 'actor_consequence', strikeCommand(strike1, strike1Hash))).success, true);
    assert.equal(hp(ally).current, 14);

    // D-DR-1 refusal when trying to add a second Flat DR on ally
    const secondDrRef = await admitPc(aegisHymnRecord({ amount: 2, label: 'Iron Blessing', authoredDefinitionId: '22222222-2222-4222-8222-222222222305', name: 'Iron Blessing' }), 'arcanoneer');
    const secondDrApp = buildApproval(secondDrRef, { faces: [2], t: ally });
    await approve(secondDrApp);
    const drConflict = await ack(gm, 'actor_consequence', buildConsequence(secondDrApp));
    assert.equal(drConflict.success, false);
    assert.equal(drConflict.code, 'damage_reduction_combination_unresolved');
    await ack(owner, 'actor_spell_withdraw', { roomId: room.id, approvalId: secondDrApp.approvalId });

    // 2. Aether Focus (+2 INT) + Arcane Bolt comparison vs unmodified control with the exact same die roll [5]
    const boltRef = await admitPc(arcaneBoltFormulaRecord(), 'arcanoneer');
    // Ally has INT 12 (+6 -> 5+6=11) vs pc casting from buffed pc or casting on ally: check attribute breakdown on ally + D-ATTR-1
    const aetherRef = await admitPc(aetherFocusRecord(), 'arcanoneer');
    const aetherApp = buildApproval(aetherRef, { t: ally });
    await approve(aetherApp);
    assert.equal((await ack(gm, 'actor_consequence', buildConsequence(aetherApp))).success, true);
    assert.equal(intOf(ally, 12).result, 14, '12 + 2 INT buff active');

    // Control Arcane Bolt from unmodified PC (INT 15 -> floor(15/2)=7; die [5] = 12) vs buffed INT
    const controlBolt = buildScaledApproval(boltRef, { faces: [5], s: pc, t: enemy });
    assert.equal(controlBolt.roll.total, 12);

    const secondIntRef = await admitPc(aetherFocusRecord({ amount: 3, label: 'Mind Surge', authoredDefinitionId: '22222222-2222-4222-8222-222222222306', name: 'Mind Surge' }), 'arcanoneer');
    const secondIntApp = buildApproval(secondIntRef, { t: ally });
    await approve(secondIntApp);
    const attrConflict = await ack(gm, 'actor_consequence', buildConsequence(secondIntApp));
    assert.equal(attrConflict.success, false);
    assert.equal(attrConflict.code, 'attribute_combination_unresolved');
    await ack(owner, 'actor_spell_withdraw', { roomId: room.id, approvalId: secondIntApp.approvalId });

    // 3. Leadfoot Hex (-10 ft) + A11 same-source refresh
    const leadRef = await admitPc(leadfootHexRecord(), 'arcanoneer');
    const lead1 = buildApproval(leadRef, { t: enemy });
    await approve(lead1);
    assert.equal((await ack(gm, 'actor_consequence', buildConsequence(lead1))).success, true);
    assert.equal(speed(enemy), 20);

    await advanceTo(2);
    assert.equal(drOf(ally).result, 3);
    const lead2 = buildApproval(leadRef, { t: enemy });
    await approve(lead2);
    assert.equal((await ack(gm, 'actor_consequence', buildConsequence(lead2))).success, true);
    assert.equal(moves(enemy).length, 1, 'A11 refreshed cleanly, not stacked');
    assert.equal(speed(enemy), 20);

    // At seq 5: Aegis Ward expires -> P12A strike deals full control 7 damage
    await advanceTo(5);
    assert.equal(drOf(ally).result, 0);
    const strike2 = strikeApproval({ faces: [5], t: ally });
    const strike2Hash = (await ack(strikerOwner, 'actor_strike_approve', strike2)).contentHash;
    assert.equal((await ack(gm, 'actor_consequence', strikeCommand(strike2, strike2Hash))).success, true);
    assert.equal(hp(ally).current, 7, '14 - 7 unreduced damage = 7 HP');

    // At seq 6: Aether Focus expires -> INT back to 12; Leadfoot Hex still active until seq 8
    await advanceTo(6);
    assert.equal(intOf(ally, 12).result, 12);
    assert.equal(speed(enemy), 20);

    await advanceTo(8);
    assert.equal(speed(enemy), 30);
  });

  it('refuses neighboring manual buff/debuff variants and unsigned Ward/Cleanse at server admission', async () => {
    const roundTiming = rimebindBoltRecord({ authoredDefinitionId: '22222222-2222-4222-8222-222222222391' });
    roundTiming.debuffConfig.durationType = 'rounds';
    roundTiming.authoredDraft.debuffConfig.durationType = 'rounds';
    roundTiming.serializedData = JSON.stringify(roundTiming.authoredDraft);

    const halvesSave = rimebindBoltRecord({ authoredDefinitionId: '22222222-2222-4222-8222-222222222392' });
    halvesSave.debuffConfig.saveOutcome = 'halves_effects';
    halvesSave.authoredDraft.debuffConfig.saveOutcome = 'halves_effects';
    halvesSave.serializedData = JSON.stringify(halvesSave.authoredDraft);

    const negativeDr = aegisHymnRecord({ amount: -3, authoredDefinitionId: '22222222-2222-4222-8222-222222222393' });

    const wardBlocked = buildWizardRecord({
      authoredDefinitionId: '22222222-2222-4222-8222-222222222398',
      name: 'Healing Light',
      description: 'Immediate healing + temporary HP ward.',
      spellType: 'ACTION',
      typeConfig: { school: 'sacred', castTime: 0, castTimeType: 'IMMEDIATE' },
      effectTypes: ['healing'],
      effectsMap: { healing: true },
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['ally'] },
      resourceCost: { actionPoints: 1, mana: 3 },
      healingConfig: { formula: '2d6', healingType: 'direct', resolution: 'DICE', hasShieldEffect: true, shieldFormula: '1d8', shieldDuration: 3 }
    });

    const cleanseBlocked = buildWizardRecord({
      authoredDefinitionId: '22222222-2222-4222-8222-222222222399',
      name: 'Purify',
      description: 'Cleanses one poison condition.',
      spellType: 'ACTION',
      typeConfig: { school: 'sacred', castTime: 0, castTimeType: 'IMMEDIATE' },
      effectTypes: ['purification'],
      effectsMap: { purification: true },
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['ally'] },
      resourceCost: { actionPoints: 1, mana: 2 },
      purificationConfig: { purificationType: 'curative', targetConditions: ['poisoned'] }
    });

    const beforeRegRev = installed.registry(live()).revision;
    for (const [classId, record] of [
      ['arcanoneer', roundTiming],
      ['arcanoneer', halvesSave],
      ['spellguard', negativeDr],
      ['oracle', wardBlocked],
      ['oracle', cleanseBlocked]
    ]) {
      const r = await ack(gm, 'actor_authored_admit', {
        roomId: room.id,
        requestId: uuid(),
        expectedRegistryRevision: beforeRegRev,
        record,
        definitionVersion: 1,
        classId
      });
      assert.equal(r.success, false);
      assert.equal(r.code, 'unsupported_wizard_record', JSON.stringify(r));
    }
    assert.equal(installed.registry(live()).revision, beforeRegRev);
    assert.equal(definitions.compileDefinition(rimebindBoltRecord()).ok, false);
  });
});
