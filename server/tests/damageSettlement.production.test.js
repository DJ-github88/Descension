/** A05 Shared Damage Settlement — registered production server suite.
 * Covers Wizard spell + published tier/flatDR + direct-save ordering,
 * ordinary weapon strike settlement receipt parity & tamper refusal,
 * absorbed-hit vs baseHpLost trigger gating, and mixed-damage fail-closed refusal. */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const relationships = require('../services/actorRelationships');
const payments = require('../services/spellPayments');
const strikes = require('../services/strikeApprovals');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const directSave = require('../shared/services/directSave');
const damageSettlement = require('../shared/services/damageSettlement');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function directDamageSpell({ name = 'Arcane Lance', formula = '1d12+3', damageTypes = ['arcane'], ap = 1, mana = 2, save = null } = {}) {
  const damageConfig = { damageType: 'direct', formula, elementType: damageTypes[0], damageTypes, resolution: 'DICE' };
  if (save) {
    const cfg = {
      enabled: true,
      savingThrowType: save.ability,
      difficultyClass: save.dc,
      partialEffect: save.partial,
      partialEffectFormula: 'damage/2',
      directDamageFormula: 'damage/2',
      dotDamageFormula: 'dot_damage/2',
      damageFormula: formula,
      dotFormula: '',
      damageType: 'direct',
      hasDotEffect: false
    };
    Object.assign(damageConfig, {
      savingThrowConfig: cfg,
      savingThrow: save.ability,
      difficultyClass: save.dc,
      partialEffect: save.partial,
      partialEffectFormula: 'damage/2'
    });
  }
  const d = {
    name,
    description: 'A05 disposable damage spell',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    typeConfig: { school: damageTypes[0], icon: 'Arcane/Bolt', castTimeType: 'IMMEDIATE', tags: ['attack'] },
    damageConfig,
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1, selectionMethod: 'manual' },
    resourceCost: { actionPoints: ap, mana, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

function drWardRecord(amount = 3) {
  const c = {
    profile: pure.EFFECT_CAPABILITY,
    effect: 'damageReduction',
    drAmount: amount,
    label: 'Aegis Ward',
    expiryPolicy: 'gm-manual',
    durationText: 'Until dispelled',
    gmNote: 'GM confirms eligibility and range.'
  };
  const d = {
    name: 'Aegis Ward',
    description: 'Disposable flat DR test',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition: c },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
    resourceCost: { actionPoints: 1, mana: 1 }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

function followUpSpell() {
  const d = {
    name: 'Echo Ember',
    description: 'Follow-up after base HP loss',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    typeConfig: { school: 'arcane', icon: 'Arcane/Bolt', castTimeType: 'IMMEDIATE', tags: ['attack'] },
    damageConfig: { damageType: 'direct', formula: '1d4', elementType: 'arcane', damageTypes: ['arcane'], resolution: 'DICE' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1, selectionMethod: 'manual' },
    resourceCost: { actionPoints: 1, mana: 1, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    triggerConfig: {
      global: { logicType: 'AND', compoundTriggers: [{ id: pure.FOLLOWUP_TRIGGER_ID, category: 'combat', name: 'Follow-up After My Damage', parameters: {} }] },
      effectTriggers: {},
      conditionalEffects: {},
      buffDebuffTriggers: {},
      requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
      triggerRole: { mode: 'CONDITIONAL' }
    }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

describe('A05 Shared Damage Settlement — production server stack', function() {
  this.timeout(30000);
  let server, room, gm, owner, observer, writer, pc, foe, ownerUid;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_strike_approve', 'actor_strike_list',
      'actor_trigger_list', 'actor_trigger_register', 'actor_trigger_revoke', 'actor_trigger_dismiss',
      'actor_relationship_set'
    ]) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    const gmUid = server.nextUserId();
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
    server.players.get(owner.id).character = { id: 'c1', class: 'Spellguard' };
    const map = () => room.gameState.maps.default;
    map().tokens.foe = {
      id: 'foe',
      name: 'Arcane Sentinel',
      stats: { maxHp: 40, maxMana: 0, maxAP: 4, resistances: { arcane: 25 } },
      state: { currentHp: 30, tempHealth: 5, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    foe = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' }, snapshotHash: actors.hash(map().tokens.foe) })).ref;
    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c1',
        class: 'Spellguard',
        stats: { strength: 16, agility: 12 },
        health: { current: 25, max: 30 },
        tempHealth: 0,
        mana: { current: 20, max: 20 },
        tempMana: 0,
        actionPoints: { current: 8, max: 8 },
        tempActionPoints: 0,
        equipment: { mainHand: { id: 'sword-1', name: 'Iron Longsword', type: 'weapon', subtype: 'sword', weaponStats: { baseDamage: { diceCount: 1, diceType: 'd8', damageType: 'smashing' } } } }
      },
      state: { conditions: [] }
    };
    pc = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c1' }, snapshotHash: actors.hash(map().characterTokens.pc) })).ref;
    const rel = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      pairs: [{ a: pc, b: foe }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(rel.success, true, JSON.stringify(rel));
  });

  afterEach(async() => {
    for (const s of [gm, owner, observer]) s.disconnect();
    await server.stop();
  });

  const live = () => server.rooms.get(room.id);
  const token = ref => actors.locate(live(), ref).token;
  const rev = ref => token(ref).state.actorContract.revision;
  const base = () => ({ version: 1, roomId: room.id, commandId: uuid(), actionEpoch: actors.epoch(live()), baseCommitSequence: actors.ledger(live()).commitSequence });
  const obligations = () => Object.values(live().gameState.triggerLedger?.obligations || {});

  async function admit(record, version = 1) {
    const r = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: version,
      classId: 'spellguard'
    });
    assert.equal(r.success, true, JSON.stringify(r));
    return installed.list(live()).entries.find(e => e.definitionRef.definitionId === record.authoredDefinitionId);
  }

  function spellApproval(entry, { faces = [12], target = foe } = {}) {
    const d = entry.canonicalDefinition;
    const isBundle = entry.descriptor.capabilityId === pure.EFFECT_CAPABILITY;
    const formulaInfo = !isBundle && d.effect?.formula ? pure.readFormula(d.effect.formula) : null;
    const roll = formulaInfo
      ? {
          mode: 'digital',
          dice: [{ sides: formulaInfo.dice[0].sides, faces }],
          constant: formulaInfo.constant,
          reading: formulaInfo.reading,
          total: faces.reduce((s, f) => s + f, formulaInfo.constant)
        }
      : null;
    return {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target,
      spell: {
        definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${entry.descriptor.capabilityId}/${entry.definitionRef.definitionHash}`,
        name: d.name,
        kind: isBundle ? 'effect' : d.effect.kind,
        damageTypes: isBundle ? (d.effects.direct?.damageTypes || []) : (d.effect.damageTypes || [])
      },
      roll,
      price: entry.descriptor.price,
      classPayment: null,
      ...(isBundle ? { effectTerms: effect.termsFor(d) } : {}),
      ...(!isBundle && d.save ? { saveTerms: d.save } : {})
    };
  }

  async function approveSpell(approval) {
    const before = actors.clone(live().gameState);
    const r = await ack(owner, 'actor_spell_approve', approval);
    assert.equal(r.code, 'awaiting_gm', JSON.stringify(r));
    assert.deepEqual(live().gameState, before);
    return r.contentHash;
  }

  function spellCommand(approval, contentHash, { finalAmount, reason = '', defense = null, settlement = null, branch = null } = {}) {
    const pools = actors.resources(token(pc), 'character');
    const pay = {};
    for (const p of ['ap', 'mana']) if (approval.price[p]) pay[p] = payments.tempFirst(pools[p].current, pools[p].temp, approval.price[p]);
    const thp = actors.resources(token(approval.target), approval.target.kind).hp;
    const hp = settlement ? settlement.finalHp : payments.tempFirst(thp.current, thp.temp, finalAmount);
    const appliedAmount = approval.saveTerms ? directSave.appliedAmount(approval.saveTerms, branch, finalAmount) : undefined;
    const chosen = {
      capability: approval.spell.definitionHash.split('/')[0],
      approvalId: approval.approvalId,
      kind: approval.spell.kind,
      damageTypes: approval.spell.damageTypes,
      roll: approval.roll,
      gmConfirmed: true,
      ...(approval.saveTerms ? { save: approval.saveTerms, branch, appliedAmount } : {}),
      ...(defense ? { defense } : {}),
      ...(settlement ? { settlement } : {})
    };
    return {
      ...base(),
      source: pc,
      target: approval.target,
      approval: { approvalId: approval.approvalId, contentHash },
      actors: [
        { ref: pc, expectedRevision: rev(pc), finalResources: pay },
        { ref: approval.target, expectedRevision: rev(approval.target), finalResources: { hp } }
      ],
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify(chosen),
        finalAmount,
        adjustmentReason: reason
      }
    };
  }

  it('Wizard spell with published Guarded (-25%) tier & temp HP produces one verified receipt and refuses settlement tampering', async() => {
    const lance = await admit(directDamageSpell({ name: 'Arcane Lance', formula: '1d12+3', damageTypes: ['arcane'], ap: 1, mana: 2 }));
    const a = spellApproval(lance, { faces: [12], constant: 3 }); // roll = 15 arcane
    const hash = await approveSpell(a);

    // 15 arcane -> Guarded (-25%) floor -> 11 afterDefense -> 5 temp absorbed, 6 base lost (30 -> 24 HP, 5 -> 0 temp)
    const defRecord = { damageType: 'arcane', automated: { kind: 'resistance', percent: 25 }, afterDefense: 11, manual: [], ruling: null };
    const breakdown = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['arcane'],
      proposed: 15,
      defense: defRecord,
      gmFinalAmount: 11,
      beforeHp: { current: 30, temp: 5 }
    });

    // Tampered tempHpAbsorbed refuses with approval_mismatch
    const tamperedSettlement = { ...breakdown.settlement, tempHpAbsorbed: 2, baseHpLost: 9 };
    const beforeTamper = actors.clone(live().gameState);
    const badRes = await ack(gm, 'actor_consequence', spellCommand(a, hash, { finalAmount: 11, defense: defRecord, settlement: tamperedSettlement }));
    assert.equal(badRes.success, false);
    assert.equal(badRes.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, beforeTamper);

    // Valid command commits in 1 receipt
    const res = await ack(gm, 'actor_consequence', spellCommand(a, hash, { finalAmount: 11, defense: defRecord, settlement: breakdown.settlement }));
    assert.equal(res.success, true, JSON.stringify(res));
    assert.equal(token(foe).state.currentHp, 24);
    assert.equal(token(foe).state.tempHealth, 0);

    const reconstructed = damageSettlement.breakdownFromReceipt(res);
    assert.deepEqual(reconstructed.settlement, breakdown.settlement);
    assert.equal(reconstructed.qualifiesDamageTrigger, true);
  });

  it('Absorbed hit vs overflowing hit: flat DR -> saved halves -> temp HP sets baseHpLost === 0 and suppresses baseHpLost trigger offers until HP is actually lost', async() => {
    const wardEntry = await admit(drWardRecord(3));
    const boltEntry = await admit(directDamageSpell({
      name: 'Ember Bolt',
      formula: '1d10+1',
      damageTypes: ['ember'],
      ap: 1,
      mana: 1,
      save: { ability: 'agility', dc: 14, partial: true }
    }));
    const followEntry = await admit(followUpSpell());

    // Register both diagnostic listeners and verify initial clean ledger
    const regLost = await ack(gm, 'actor_trigger_register', {
      roomId: room.id, requestId: uuid(), expectedRevision: 0, source: pc,
      definitionRef: followEntry.definitionRef, on: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' }
    });
    assert.equal(regLost.success, true, JSON.stringify(regLost));
    const regAbs = await ack(gm, 'actor_trigger_register', {
      roomId: room.id, requestId: uuid(), expectedRevision: live().gameState.triggerLedger.revision, source: pc,
      definitionRef: followEntry.definitionRef, on: { occurrence: 'immediate-damage', role: 'source', evidence: 'tempHpAbsorbed' }
    });
    assert.equal(regAbs.success, true, JSON.stringify(regAbs));

    // Apply Aegis Ward (+3 flat DR) to foe
    const wa = spellApproval(wardEntry);
    const wHash = await approveSpell(wa);
    const wPools = actors.resources(token(pc), 'character');
    const wPlan = effect.conditionPlan(wa, token(foe).state.conditions || []);
    const wCmd = {
      ...base(),
      source: pc,
      target: foe,
      approval: { approvalId: wa.approvalId, contentHash: wHash },
      actors: [
        { ref: pc, expectedRevision: rev(pc), finalResources: { ap: payments.tempFirst(wPools.ap.current, wPools.ap.temp, 1), mana: payments.tempFirst(wPools.mana.current, wPools.mana.temp, 1) } },
        { ref: foe, expectedRevision: rev(foe), conditions: wPlan.ops || [{ op: 'add', recordId: wa.approvalId, record: effect.recordFor(wa) }] }
      ],
      adjudication: {
        definitionId: wa.spell.definitionId,
        definitionVersionOrHash: wa.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(wa, { gmConfirmed: true, timing: wa.effectTerms.timing, timingNote: 'Ward installed', evidence: '' }, wPlan.combination || null))
      }
    };
    const wRes = await ack(gm, 'actor_consequence', wCmd);
    assert.equal(wRes.success, true, JSON.stringify(wRes));

    // Hit 1 (absorbed hit): 9 rolled -> Flat DR 3 -> 6 afterDefense -> saved halves -> 3 applied -> 3 temp absorbed, 0 base HP lost (temp 5 -> 2, base 30 -> 30)
    const a1 = spellApproval(boltEntry, { faces: [8] });
    const h1 = await approveSpell(a1);
    const d1 = { damageType: 'ember', automated: { kind: 'flatDr', amount: 3, recordId: wa.approvalId }, afterDefense: 6, manual: [], ruling: null };
    const b1 = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['ember'],
      proposed: 9,
      defense: d1,
      gmFinalAmount: 6,
      save: boltEntry.canonicalDefinition.save,
      saveBranch: 'saved',
      beforeHp: { current: 30, temp: 5 }
    });
    assert.equal(b1.tempHpAbsorbed, 3);
    assert.equal(b1.baseHpLost, 0);
    assert.equal(b1.absorbedOnly, true);

    const r1 = await ack(gm, 'actor_consequence', spellCommand(a1, h1, { finalAmount: 6, defense: d1, settlement: b1.settlement, branch: 'saved' }));
    assert.equal(r1.success, true, JSON.stringify(r1));
    assert.equal(token(foe).state.currentHp, 30);
    assert.equal(token(foe).state.tempHealth, 2);
    assert.equal(obligations().filter(o => o.listener.listenerId === regAbs.listener.listenerId).length, 1);
    assert.equal(obligations().filter(o => o.listener.listenerId === regLost.listener.listenerId).length, 0, 'absorbed hit must NOT fire baseHpLost');

    // Hit 2 (overflowing hit): 11 rolled -> Flat DR 3 -> 8 afterDefense -> failed save -> 8 applied -> 2 temp absorbed, 6 base HP lost
    const a2 = spellApproval(boltEntry, { faces: [10] });
    const h2 = await approveSpell(a2);
    const d2 = { damageType: 'ember', automated: { kind: 'flatDr', amount: 3, recordId: wa.approvalId }, afterDefense: 8, manual: [], ruling: null };
    const b2 = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['ember'],
      proposed: 11,
      defense: d2,
      gmFinalAmount: 8,
      save: boltEntry.canonicalDefinition.save,
      saveBranch: 'failed',
      beforeHp: { current: 30, temp: 2 }
    });
    const r2 = await ack(gm, 'actor_consequence', spellCommand(a2, h2, { finalAmount: 8, defense: d2, settlement: b2.settlement, branch: 'failed' }));
    assert.equal(r2.success, true, JSON.stringify(r2));
    assert.equal(token(foe).state.currentHp, 24);
    assert.equal(token(foe).state.tempHealth, 0);
    const lostOffers = obligations().filter(o => o.listener.listenerId === regLost.listener.listenerId);
    assert.equal(lostOffers.length, 1);
    assert.equal(lostOffers[0].occurrence.evidence.baseHpLost, 6);
  });

  it('Ordinary weapon strike validates settlement record and refuses tampered pool math', async() => {
    const a = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: foe,
      weapon: { slot: 'mainHand', itemId: 'sword-1', name: 'Iron Longsword', weaponType: 'sword', typeSource: 'item', die: 8, damageType: 'smashing', attribute: 'strength', score: 16, modifier: 3 },
      roll: { mode: 'digital', faces: [6] }, // 6 + 3 = 9
      proficiency: { weaponType: 'sword', rank: 'UNTRAINED', rankSource: 'default', die: 4, table: 'sword', roll: { mode: 'digital', faces: [2] } },
      price: { ap: 2 }
    };
    const appRes = await ack(owner, 'actor_strike_approve', a);
    assert.equal(appRes.code, 'awaiting_gm', JSON.stringify(appRes));

    const ap = actors.resources(token(pc), 'character').ap;
    const def = { damageType: 'smashing', automated: null, afterDefense: 9, manual: [], ruling: null };
    const settlement = { proposed: 9, afterDefense: 9, appliedAmount: 9, tempHpAbsorbed: 5, baseHpLost: 4, beforeHp: { current: 30, temp: 5 }, finalHp: { current: 26, temp: 0 } };
    const makeCmd = st => ({
      ...base(),
      source: pc,
      target: foe,
      approval: { approvalId: a.approvalId, contentHash: appRes.contentHash },
      actors: [
        { ref: pc, expectedRevision: rev(pc), finalResources: { ap: payments.tempFirst(ap.current, ap.temp, 2) } },
        { ref: foe, expectedRevision: rev(foe), finalResources: { hp: st.finalHp } }
      ],
      adjudication: {
        definitionId: 'basic-weapon-strike',
        definitionVersionOrHash: 'p12a-strike:v1/basic-weapon-strike',
        finalAmount: 9,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: 'p12a-strike:v1',
          approvalId: a.approvalId,
          gmConfirmed: true,
          names: { source: 'Kaelen', target: 'Arcane Sentinel' },
          weapon: a.weapon,
          roll: a.roll,
          proficiencyRecord: a.proficiency,
          rollOutcome: 'hit',
          proposed: 9,
          proficiency: { kind: 'deferred' },
          defense: def,
          settlement,
          notApplied: [{ source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] }]
        })
      }
    });

    const bad = makeCmd(settlement);
    const parsedBad = JSON.parse(bad.adjudication.chosenResult);
    parsedBad.settlement.baseHpLost = 99;
    bad.adjudication.chosenResult = JSON.stringify(parsedBad);
    const badReply = await ack(gm, 'actor_consequence', bad);
    assert.equal(badReply.success, false);
    assert.equal(badReply.code, 'approval_mismatch');

    const ok = await ack(gm, 'actor_consequence', makeCmd(settlement));
    assert.equal(ok.success, true, JSON.stringify(ok));
    assert.deepEqual(damageSettlement.breakdownFromReceipt(ok).settlement, settlement);
  });

  it('Mixed-damage fails closed: Wizard admission refuses multi-type record and server defense validator refuses automated split', async() => {
    const chord = directDamageSpell({
      name: 'Harmonic Strike',
      formula: '1d10+2',
      damageTypes: ['smashing', 'stabbing', 'slicing'],
      ap: 1,
      mana: 2
    });
    const revBefore = installed.registry(live()).revision;
    const admitRes = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: revBefore,
      record: chord,
      definitionVersion: 1,
      classId: 'spellguard'
    });
    assert.equal(admitRes.success, false);
    assert.equal(admitRes.code, 'unsupported_wizard_record');
    assert.equal(installed.registry(live()).revision, revBefore);

    // Server defense validator also refuses any automated step on mixed types
    const badDef = damageSettlement.validateDefenseRecord(
      { damageType: 'smashing', automated: { kind: 'resistance', percent: 50 }, afterDefense: 5, manual: ['mixed-damage'], ruling: { verdict: 'applied-in-final', note: 'Attempted split' } },
      { damageTypes: ['smashing', 'stabbing', 'slicing'], proposed: 10, targetToken: token(foe) }
    );
    assert.deepEqual(badDef, { ok: false, code: 'approval_mismatch' });

    const validDef = damageSettlement.validateDefenseRecord(
      { damageType: 'smashing', automated: null, afterDefense: 10, manual: ['mixed-damage'], ruling: { verdict: 'applied-in-final', note: 'GM split: 10 applied' } },
      { damageTypes: ['smashing', 'stabbing', 'slicing'], proposed: 10, targetToken: token(foe) }
    );
    assert.deepEqual(validDef, { ok: true, afterDefense: 10 });
  });

  it('Signed defense order on server: automates flatDR -> published tier, automates flatDR before off-tier library resistance, refuses reversed/tampered order, and proves 10 -> 3 armor -> 3 ward -> 50% resist = 2 on both Weapon Strike and Wizard Hit', async() => {
    const wardEntry = await admit(drWardRecord(3));
    const lance = await admit(directDamageSpell({ name: 'Arcane Lance', formula: '1d12+3', damageTypes: ['arcane'], ap: 1, mana: 2 }));
    const smashSpell = await admit(directDamageSpell({ name: 'Earth Maul', formula: '1d10+3', damageTypes: ['smashing'], ap: 1, mana: 2 }));

    // Install B03 Aegis Ward (+3 flat DR) on foe (which already has stats.resistances.arcane = 25)
    const wa = spellApproval(wardEntry);
    const wHash = await approveSpell(wa);
    const wPools = actors.resources(token(pc), 'character');
    const wPlan = effect.conditionPlan(wa, token(foe).state.conditions || []);
    const wCmd = {
      ...base(),
      source: pc,
      target: foe,
      approval: { approvalId: wa.approvalId, contentHash: wHash },
      actors: [
        { ref: pc, expectedRevision: rev(pc), finalResources: { ap: payments.tempFirst(wPools.ap.current, wPools.ap.temp, 1), mana: payments.tempFirst(wPools.mana.current, wPools.mana.temp, 1) } },
        { ref: foe, expectedRevision: rev(foe), conditions: wPlan.ops || [{ op: 'add', recordId: wa.approvalId, record: effect.recordFor(wa) }] }
      ],
      adjudication: {
        definitionId: wa.spell.definitionId,
        definitionVersionOrHash: wa.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(wa, { gmConfirmed: true, timing: wa.effectTerms.timing, timingNote: 'Ward installed', evidence: '' }, wPlan.combination || null))
      }
    };
    assert.equal((await ack(gm, 'actor_consequence', wCmd)).success, true);

    // 1. Wizard spell (15 arcane) vs foe (arcane: 25 resistance + Aegis Ward +3):
    // Reversed order [resistance(25), flatDr(3)] or omitting relevant resistance must fail closed with approval_mismatch.
    const sp = spellApproval(lance, { faces: [12] }); // 12 + 3 = 15 arcane
    const spHash = await approveSpell(sp);
    const reversedOrderDef = {
      damageType: 'arcane',
      automated: { kind: 'signedOrder', steps: [{ kind: 'resistance', percent: 25 }, { kind: 'flatDr', amount: 3, recordId: wa.approvalId }] },
      afterDefense: 8,
      manual: [],
      ruling: null
    };
    const beforeSpellRefusal = actors.clone(live().gameState);
    const badOrderRes = await ack(gm, 'actor_consequence', spellCommand(sp, spHash, { finalAmount: 8, defense: reversedOrderDef }));
    assert.equal(badOrderRes.success, false);
    assert.equal(badOrderRes.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, beforeSpellRefusal);

    const omittedResistanceDef = { damageType: 'arcane', automated: { kind: 'flatDr', amount: 3, recordId: wa.approvalId }, afterDefense: 12, manual: [], ruling: null };
    const badOmitRes = await ack(gm, 'actor_consequence', spellCommand(sp, spHash, { finalAmount: 12, defense: omittedResistanceDef }));
    assert.equal(badOmitRes.success, false);
    assert.equal(badOmitRes.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, beforeSpellRefusal);

    // Valid signed order: 15 -> Flat DR 3 -> 12 -> Guarded (-25%) -> 9 (5 temp absorbed, 4 base lost: 30 -> 26 HP, 5 -> 0 temp)
    const signedSpellDef = {
      damageType: 'arcane',
      automated: {
        kind: 'signedOrder',
        steps: [
          { kind: 'flatDr', amount: 3, recordId: wa.approvalId },
          { kind: 'resistance', percent: 25 }
        ]
      },
      afterDefense: 9,
      manual: [],
      ruling: null
    };
    const signedSpellBreakdown = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['arcane'],
      proposed: 15,
      defense: signedSpellDef,
      gmFinalAmount: 9,
      beforeHp: { current: 30, temp: 5 }
    });
    const okSpell = await ack(gm, 'actor_consequence', spellCommand(sp, spHash, {
      finalAmount: 9,
      defense: signedSpellDef,
      settlement: signedSpellBreakdown.settlement
    }));
    assert.equal(okSpell.success, true, JSON.stringify(okSpell));
    assert.equal(token(foe).state.currentHp, 26);
    assert.equal(token(foe).state.tempHealth, 0);

    // 2. Non-physical equipment DR tampering (ember) and critical armor tampering both refuse with approval_mismatch.
    assert.deepEqual(
      damageSettlement.validateDefenseRecord(
        { damageType: 'ember', automated: { kind: 'equipmentDr', amount: 3, pieceKind: 'shield' }, afterDefense: 7, manual: [], ruling: null },
        { damageTypes: ['ember'], proposed: 10, targetToken: token(foe) }
      ),
      { ok: false, code: 'approval_mismatch' }
    );
    assert.deepEqual(
      damageSettlement.validateDefenseRecord(
        { damageType: 'smashing', automated: { kind: 'equipmentDr', amount: 3, pieceKind: 'armor' }, afterDefense: 7, manual: [], ruling: null },
        { damageTypes: ['smashing'], proposed: 10, rollOutcome: 'critical', targetToken: token(foe) }
      ),
      { ok: false, code: 'approval_mismatch' }
    );
    // Eligible shield on critical IS valid in signed order: 10 - 3 shield -> 7 -> 50% resist = 3
    assert.deepEqual(
      damageSettlement.validateDefenseRecord(
        {
          damageType: 'smashing',
          automated: {
            kind: 'signedOrder',
            steps: [
              { kind: 'equipmentDr', amount: 3, pieceKind: 'shield' },
              { kind: 'resistance', percent: 50 }
            ]
          },
          afterDefense: 3,
          manual: [],
          ruling: null
        },
        { damageTypes: ['smashing'], proposed: 10, rollOutcome: 'critical', targetToken: token(foe) }
      ),
      { ok: true, afterDefense: 3 }
    );

    // 3. Headline A43 proof on production stack: 10 smashing with 3 armor DR, 3 ward DR, and 50% resistance leaves 2 damage on BOTH Weapon Strike and Wizard Hit!
    token(foe).stats.resistances.smashing = 50;
    const foeLib50 = { id: 'foe', resistances: { smashing: 50 }, vulnerabilities: {} };
    const armorBlock = { kind: 'armor', name: 'Weathered Hide', amount: 3, die: 'd8', face: 3, defending: false };

    // 3a. Wizard Hit: 1d10+3 rolling [7] = 10 smashing -> 10 -> 7 -> 4 -> 2 (26 -> 24 HP)
    const wzApp = spellApproval(smashSpell, { faces: [7] });
    const wzHash = await approveSpell(wzApp);
    const wzDef = damageSettlement.classifyTypedDefenses({
      proposed: 10,
      damageTypes: ['smashing'],
      rollOutcome: 'hit',
      target: token(foe),
      loaded: foeLib50,
      bundled: foeLib50,
      equipmentBlock: armorBlock,
      bundledDataLoaded: true
    });
    assert.equal(wzDef.afterDefense, 2);
    const wzDefRecord = { damageType: 'smashing', automated: wzDef.automated, afterDefense: wzDef.afterDefense, manual: [], ruling: null };
    const wzPreview = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['smashing'],
      proposed: 10,
      defense: wzDefRecord,
      gmFinalAmount: 2,
      beforeHp: { current: token(foe).state.currentHp, temp: token(foe).state.tempHealth }
    });
    const wzRes = await ack(gm, 'actor_consequence', spellCommand(wzApp, wzHash, {
      finalAmount: 2,
      defense: wzDefRecord,
      settlement: wzPreview.settlement
    }));
    assert.equal(wzRes.success, true, JSON.stringify(wzRes));
    assert.equal(token(foe).state.currentHp, 24);
    assert.deepEqual(damageSettlement.breakdownFromReceipt(wzRes).settlement, wzPreview.settlement);

    // 3b. Weapon Strike: 1d8+3 rolling [7] = 10 smashing -> 10 -> 7 -> 4 -> 2 (24 -> 22 HP)
    const st10 = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: foe,
      weapon: { slot: 'mainHand', itemId: 'sword-1', name: 'Iron Longsword', weaponType: 'sword', typeSource: 'item', die: 8, damageType: 'smashing', attribute: 'strength', score: 16, modifier: 3 },
      roll: { mode: 'digital', faces: [7] }, // 7 + 3 = 10 smashing
      proficiency: { weaponType: 'sword', rank: 'UNTRAINED', rankSource: 'default', die: 4, table: 'sword', roll: { mode: 'digital', faces: [2] } },
      price: { ap: 2 }
    };
    const st10Hash = (await ack(owner, 'actor_strike_approve', st10)).contentHash;
    const st10Def = damageSettlement.classifyTypedDefenses({
      proposed: 10,
      damageTypes: ['smashing'],
      rollOutcome: 'hit',
      target: token(foe),
      loaded: foeLib50,
      bundled: foeLib50,
      equipmentBlock: armorBlock,
      bundledDataLoaded: true
    });
    assert.equal(st10Def.afterDefense, 2);
    const st10DefRecord = { damageType: 'smashing', automated: st10Def.automated, afterDefense: st10Def.afterDefense, manual: [], ruling: null };
    const st10Preview = damageSettlement.calculateDamageBreakdown({
      route: 'weapon-strike',
      damageTypes: ['smashing'],
      proposed: 10,
      defense: st10DefRecord,
      gmFinalAmount: 2,
      beforeHp: { current: token(foe).state.currentHp, temp: token(foe).state.tempHealth }
    });
    const pcApForSt10 = actors.resources(token(pc), 'character').ap;
    const st10Res = await ack(gm, 'actor_consequence', {
      ...base(),
      source: pc,
      target: foe,
      approval: { approvalId: st10.approvalId, contentHash: st10Hash },
      actors: [
        { ref: pc, expectedRevision: rev(pc), finalResources: { ap: payments.tempFirst(pcApForSt10.current, pcApForSt10.temp, 2) } },
        { ref: foe, expectedRevision: rev(foe), finalResources: { hp: st10Preview.finalHp } }
      ],
      adjudication: {
        definitionId: 'basic-weapon-strike',
        definitionVersionOrHash: 'p12a-strike:v1/basic-weapon-strike',
        finalAmount: 2,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: 'p12a-strike:v1',
          approvalId: st10.approvalId,
          gmConfirmed: true,
          names: { source: 'Kaelen', target: 'Arcane Sentinel' },
          weapon: st10.weapon,
          roll: st10.roll,
          proficiencyRecord: st10.proficiency,
          rollOutcome: 'hit',
          proposed: 10,
          proficiency: { kind: 'deferred' },
          defense: st10DefRecord,
          settlement: st10Preview.settlement,
          notApplied: [{ source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] }]
        })
      }
    });
    assert.equal(st10Res.success, true, JSON.stringify(st10Res));
    assert.equal(token(foe).state.currentHp, 22);
    assert.deepEqual(damageSettlement.breakdownFromReceipt(st10Res).settlement, st10Preview.settlement);

    // 4. Off-tier resistance (smashing: 75) + Aegis Ward (+3): flat DR automates first (9 -> 6), off-tier library resistance stays GM-ruled
    token(foe).stats.resistances.smashing = 75;
    const st = {
      version: 1,
      roomId: room.id,
      approvalId: uuid(),
      actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence,
      source: pc,
      target: foe,
      weapon: { slot: 'mainHand', itemId: 'sword-1', name: 'Iron Longsword', weaponType: 'sword', typeSource: 'item', die: 8, damageType: 'smashing', attribute: 'strength', score: 16, modifier: 3 },
      roll: { mode: 'digital', faces: [6] }, // 6 + 3 = 9 smashing
      proficiency: { weaponType: 'sword', rank: 'UNTRAINED', rankSource: 'default', die: 4, table: 'sword', roll: { mode: 'digital', faces: [2] } },
      price: { ap: 2 }
    };
    const stHash = (await ack(owner, 'actor_strike_approve', st)).contentHash;
    const makeStrikeCmd = (def, finalAmount, reason = '') => {
      const ap = actors.resources(token(pc), 'character').ap;
      const bd = damageSettlement.calculateDamageBreakdown({
        route: 'weapon-strike',
        damageTypes: ['smashing'],
        proposed: 9,
        defense: def,
        gmFinalAmount: finalAmount,
        adjustmentReason: reason,
        beforeHp: { current: token(foe).state.currentHp, temp: token(foe).state.tempHealth }
      });
      return {
        ...base(),
        source: pc,
        target: foe,
        approval: { approvalId: st.approvalId, contentHash: stHash },
        actors: [
          { ref: pc, expectedRevision: rev(pc), finalResources: { ap: payments.tempFirst(ap.current, ap.temp, 2) } },
          { ref: foe, expectedRevision: rev(foe), finalResources: { hp: bd.finalHp } }
        ],
        adjudication: {
          definitionId: 'basic-weapon-strike',
          definitionVersionOrHash: 'p12a-strike:v1/basic-weapon-strike',
          finalAmount,
          adjustmentReason: reason,
          chosenResult: JSON.stringify({
            capability: 'p12a-strike:v1',
            approvalId: st.approvalId,
            gmConfirmed: true,
            names: { source: 'Kaelen', target: 'Arcane Sentinel' },
            weapon: st.weapon,
            roll: st.roll,
            proficiencyRecord: st.proficiency,
            rollOutcome: 'hit',
            proposed: 9,
            proficiency: { kind: 'deferred' },
            defense: def,
            settlement: bd.settlement,
            notApplied: [{ source: 'proficiency-deferred', text: strikes.FIXED_TEXT['proficiency-deferred'] }]
          })
        }
      };
    };

    const illegalStrikeDef = { damageType: 'smashing', automated: { kind: 'flatDr', amount: 3, recordId: wa.approvalId }, afterDefense: 6, manual: [], ruling: null };
    const beforeStrikeRefusal = actors.clone(live().gameState);
    const badStrikeRes = await ack(gm, 'actor_consequence', makeStrikeCmd(illegalStrikeDef, 6));
    assert.equal(badStrikeRes.success, false);
    assert.equal(badStrikeRes.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, beforeStrikeRefusal);

    const validStrikeDef = {
      damageType: 'smashing',
      automated: { kind: 'flatDr', amount: 3, recordId: wa.approvalId },
      afterDefense: 6,
      manual: ['library'],
      ruling: { verdict: 'applied-in-final', note: 'GM applies 75% off-tier resistance after Aegis Ward +3: floor(6 * 0.25) = 1' }
    };
    const pcApBefore = actors.resources(token(pc), 'character').ap.current;
    const okStrikeRes = await ack(gm, 'actor_consequence', makeStrikeCmd(validStrikeDef, 1, 'Off-tier 75% resistance after flat DR'));
    assert.equal(okStrikeRes.success, true, JSON.stringify(okStrikeRes));
    assert.equal(token(foe).state.currentHp, 21); // 22 -> 21
    assert.equal(actors.resources(token(pc), 'character').ap.current, pcApBefore - 2);
    assert.deepEqual(damageSettlement.breakdownFromReceipt(okStrikeRes).settlement, {
      proposed: 9,
      afterDefense: 6,
      appliedAmount: 1,
      tempHpAbsorbed: 0,
      baseHpLost: 1,
      beforeHp: { current: 22, temp: 0 },
      finalHp: { current: 21, temp: 0 }
    });
  });
});
