/** B18 Wizard Save Preview Matches the Damage — Same-Roll 3-Target Production Server Proof.
 * Verifies Wizard compilation, B03 Aegis Ward installation, and exact same-roll (15 ember, Agility DC 15 saved)
 * preview vs server receipt parity across:
 *   1. Unwarded target (15 -> saved 7 -> 3 temp absorbed, 4 base lost, 20 -> 16 HP)
 *   2. Ward alone (+3 flat DR -> 12 -> saved 6 -> 3 temp absorbed, 3 base lost, 20 -> 17 HP)
 *   3. Ward + Guarded (-25% ember resistance) coexistence (fail-closed refusals + explicit GM ruling 8 -> saved 4 -> 3 temp absorbed, 1 base lost, 20 -> 19 HP) */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const relationships = require('../services/actorRelationships');
const payments = require('../services/spellPayments');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const directSave = require('../shared/services/directSave');
const damageSettlement = require('../shared/services/damageSettlement');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function directDamageSpell({ name = 'Ember Half Lance', formula = '2d6+3', damageTypes = ['ember'], ap = 1, mana = 3, save = null } = {}) {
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
    description: 'B18 same-roll direct-save proof spell',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    typeConfig: { school: damageTypes[0], icon: 'Fire/Bolt', castTimeType: 'IMMEDIATE', tags: ['attack'] },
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
    description: 'B03 flat DR ward',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition: c },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
    resourceCost: { actionPoints: 1, mana: 1 }
  };
  return { ...actors.clone(d), authoredDraft: d, authoredDefinitionId: uuid() };
}

describe('B18 Wizard Save Preview Same-Roll 3-Target Parity — production server stack', function() {
  this.timeout(30000);
  let server, room, gm, owner, observer, writer, pc, foeUnwarded, foeWard, foeCoexist, ownerUid;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_relationship_set'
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
    server.players.get(owner.id).character = { id: 'c1', class: 'Pyrofiend' };
    const map = () => room.gameState.maps.default;
    map().tokens['foe-unwarded'] = {
      id: 'foe-unwarded',
      name: 'Foe Unwarded',
      stats: { maxHp: 20, maxMana: 0, maxAP: 4, resistances: {} },
      state: { currentHp: 20, tempHealth: 3, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    map().tokens['foe-ward'] = {
      id: 'foe-ward',
      name: 'Foe Ward',
      stats: { maxHp: 20, maxMana: 0, maxAP: 4, resistances: {} },
      state: { currentHp: 20, tempHealth: 3, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    map().tokens['foe-coexist'] = {
      id: 'foe-coexist',
      name: 'Foe Coexist',
      stats: { maxHp: 20, maxMana: 0, maxAP: 4, resistances: { ember: 25 } },
      state: { currentHp: 20, tempHealth: 3, currentMana: 0, currentActionPoints: 4, conditions: [] }
    };
    foeUnwarded = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe-unwarded' }, snapshotHash: actors.hash(map().tokens['foe-unwarded']) })).ref;
    foeWard = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe-ward' }, snapshotHash: actors.hash(map().tokens['foe-ward']) })).ref;
    foeCoexist = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe-coexist' }, snapshotHash: actors.hash(map().tokens['foe-coexist']) })).ref;

    map().characterTokens.pc = {
      id: 'pc',
      ownerUserId: ownerUid,
      character: {
        id: 'c1',
        class: 'Pyrofiend',
        stats: { strength: 10, agility: 14, intelligence: 16 },
        health: { current: 30, max: 30 },
        tempHealth: 0,
        mana: { current: 30, max: 30 },
        tempMana: 0,
        actionPoints: { current: 10, max: 10 },
        tempActionPoints: 0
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
      pairs: [{ a: pc, b: foeUnwarded }, { a: pc, b: foeWard }, { a: pc, b: foeCoexist }],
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

  async function admit(record, version = 1) {
    const r = await ack(gm, 'actor_authored_admit', {
      roomId: room.id,
      requestId: uuid(),
      expectedRegistryRevision: installed.registry(live()).revision,
      record,
      definitionVersion: version,
      classId: 'pyrofiend'
    });
    assert.equal(r.success, true, JSON.stringify(r));
    return installed.list(live()).entries.find(e => e.definitionRef.definitionId === record.authoredDefinitionId);
  }

  function spellApproval(entry, { faces = [6, 6], target } = {}) {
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

  async function installAegisWard(wardEntry, target) {
    const wa = spellApproval(wardEntry, { target });
    const wHash = await approveSpell(wa);
    const wPools = actors.resources(token(pc), 'character');
    const wPlan = effect.conditionPlan(wa, token(target).state.conditions || []);
    const wCmd = {
      ...base(),
      source: pc,
      target,
      approval: { approvalId: wa.approvalId, contentHash: wHash },
      actors: [
        { ref: pc, expectedRevision: rev(pc), finalResources: { ap: payments.tempFirst(wPools.ap.current, wPools.ap.temp, 1), mana: payments.tempFirst(wPools.mana.current, wPools.mana.temp, 1) } },
        { ref: target, expectedRevision: rev(target), conditions: wPlan.ops || [{ op: 'add', recordId: wa.approvalId, record: effect.recordFor(wa) }] }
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
    return wa.approvalId;
  }

  it('produces identical preview, server receipt, and live HP settlement across Unwarded, Aegis Ward +3, and Ward + Guarded (-25%) targets for the exact same roll (15 ember, Agility DC 15 saved)', async() => {
    const wardEntry = await admit(drWardRecord(3));
    const lanceRecord = directDamageSpell({
      name: 'Ember Half Lance',
      formula: '2d6+3',
      damageTypes: ['ember'],
      ap: 1,
      mana: 3,
      save: { ability: 'agility', dc: 15, partial: true }
    });
    const compiled = pure.definitionFromWizard(lanceRecord, { roomId: room.id, definitionVersion: 1, classId: 'pyrofiend' });
    assert.equal(compiled.ok, true, compiled.reason);
    assert.deepEqual(compiled.definition.save, { scope: 'direct', ability: 'agility', dc: 15, outcome: 'halves' });

    const lance = await admit(lanceRecord);
    assert.deepEqual(lance.canonicalDefinition.save, { scope: 'direct', ability: 'agility', dc: 15, outcome: 'halves' });

    const wardId = await installAegisWard(wardEntry, foeWard);
    const wardCoexistId = await installAegisWard(wardEntry, foeCoexist);

    // 1. Unwarded target: roll 15 -> saved halves -> 7 applied -> 3 temp absorbed, 4 base HP lost (20 -> 16 HP, 3 -> 0 temp)
    const aUnwarded = spellApproval(lance, { faces: [6, 6], target: foeUnwarded });
    assert.equal(aUnwarded.roll.total, 15);
    const hUnwarded = await approveSpell(aUnwarded);
    const defUnwarded = { damageType: 'ember', automated: null, afterDefense: 15, manual: [], ruling: null };
    const bUnwarded = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['ember'],
      proposed: 15,
      defense: defUnwarded,
      gmFinalAmount: 15,
      save: lance.canonicalDefinition.save,
      saveBranch: 'saved',
      beforeHp: { current: 20, temp: 3 }
    });
    assert.equal(bUnwarded.appliedAmount, 7);
    assert.equal(bUnwarded.tempHpAbsorbed, 3);
    assert.equal(bUnwarded.baseHpLost, 4);
    assert.deepEqual(bUnwarded.finalHp, { current: 16, temp: 0 });

    const rUnwarded = await ack(gm, 'actor_consequence', spellCommand(aUnwarded, hUnwarded, {
      finalAmount: 15,
      defense: defUnwarded,
      settlement: bUnwarded.settlement,
      branch: 'saved'
    }));
    assert.equal(rUnwarded.success, true, JSON.stringify(rUnwarded));
    assert.equal(token(foeUnwarded).state.currentHp, 16);
    assert.equal(token(foeUnwarded).state.tempHealth, 0);
    const recUnwarded = damageSettlement.breakdownFromReceipt(rUnwarded);
    assert.equal(recUnwarded.appliedAmount, 7);
    assert.equal(recUnwarded.tempHpAbsorbed, 3);
    assert.equal(recUnwarded.baseHpLost, 4);
    assert.deepEqual(recUnwarded.finalHp, { current: 16, temp: 0 });
    assert.deepEqual(recUnwarded.settlement, bUnwarded.settlement);

    // 2. Ward alone (+3 flat DR): roll 15 -> Flat DR 3 -> 12 afterDefense -> saved halves -> 6 applied -> 3 temp absorbed, 3 base HP lost (20 -> 17 HP, 3 -> 0 temp)
    const aWard = spellApproval(lance, { faces: [6, 6], target: foeWard });
    assert.equal(aWard.roll.total, 15);
    const hWard = await approveSpell(aWard);
    const defWard = { damageType: 'ember', automated: { kind: 'flatDr', amount: 3, recordId: wardId }, afterDefense: 12, manual: [], ruling: null };
    const bWard = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['ember'],
      proposed: 15,
      defense: defWard,
      gmFinalAmount: 12,
      save: lance.canonicalDefinition.save,
      saveBranch: 'saved',
      beforeHp: { current: 20, temp: 3 }
    });
    assert.equal(bWard.appliedAmount, 6);
    assert.equal(bWard.tempHpAbsorbed, 3);
    assert.equal(bWard.baseHpLost, 3);
    assert.deepEqual(bWard.finalHp, { current: 17, temp: 0 });

    const rWard = await ack(gm, 'actor_consequence', spellCommand(aWard, hWard, {
      finalAmount: 12,
      defense: defWard,
      settlement: bWard.settlement,
      branch: 'saved'
    }));
    assert.equal(rWard.success, true, JSON.stringify(rWard));
    assert.equal(token(foeWard).state.currentHp, 17);
    assert.equal(token(foeWard).state.tempHealth, 0);
    const recWard = damageSettlement.breakdownFromReceipt(rWard);
    assert.deepEqual(recWard.automated, { kind: 'flatDr', amount: 3, recordId: wardId });
    assert.equal(recWard.afterDefense, 12);
    assert.equal(recWard.appliedAmount, 6);
    assert.equal(recWard.tempHpAbsorbed, 3);
    assert.equal(recWard.baseHpLost, 3);
    assert.deepEqual(recWard.finalHp, { current: 17, temp: 0 });
    assert.deepEqual(recWard.settlement, bWard.settlement);

    // 3. Ward + Guarded (-25% ember resistance) coexistence: fail-closed refusals first, then explicit GM ruling
    const aCoexist = spellApproval(lance, { faces: [6, 6], target: foeCoexist });
    assert.equal(aCoexist.roll.total, 15);
    const hCoexist = await approveSpell(aCoexist);

    // 3a. Refusal: automated flatDr alongside ember resistance -> approval_mismatch, zero mutation
    const badFlatDr = { damageType: 'ember', automated: { kind: 'flatDr', amount: 3, recordId: wardCoexistId }, afterDefense: 12, manual: [], ruling: null };
    const beforeBadFlat = actors.clone(live().gameState);
    const resBadFlat = await ack(gm, 'actor_consequence', spellCommand(aCoexist, hCoexist, {
      finalAmount: 12,
      defense: badFlatDr,
      branch: 'saved'
    }));
    assert.equal(resBadFlat.success, false);
    assert.equal(resBadFlat.code, 'approval_mismatch');
    assert.deepEqual(live().gameState, beforeBadFlat);

    // 3b. Refusal: manual: ['condition'] with ruling: null -> defense_ruling_required, zero mutation
    const missingRuling = { damageType: 'ember', automated: { kind: 'resistance', percent: 25 }, afterDefense: 11, manual: ['condition'], ruling: null };
    const bMissingRuling = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['ember'],
      proposed: 15,
      defense: missingRuling,
      gmFinalAmount: 11,
      save: lance.canonicalDefinition.save,
      saveBranch: 'saved',
      beforeHp: { current: 20, temp: 3 }
    });
    const beforeMissingRuling = actors.clone(live().gameState);
    const resMissingRuling = await ack(gm, 'actor_consequence', spellCommand(aCoexist, hCoexist, {
      finalAmount: 11,
      defense: missingRuling,
      settlement: bMissingRuling.settlement,
      branch: 'saved'
    }));
    assert.equal(resMissingRuling.success, false);
    assert.equal(resMissingRuling.code, 'defense_ruling_required');
    assert.deepEqual(live().gameState, beforeMissingRuling);

    // 3c. Commit with GM's explicit ruling: 11 - 3 = 8 -> saved halves -> 4 applied -> 3 temp absorbed, 1 base lost (20 -> 19 HP, 3 -> 0 temp)
    const rulingNote = 'GM subtracts Aegis Ward +3 after Guarded (-25%): 11 - 3 = 8';
    const adjustmentReason = 'Aegis Ward +3 applied after Guarded (-25%)';
    const defCoexist = {
      damageType: 'ember',
      automated: { kind: 'resistance', percent: 25 },
      afterDefense: 11,
      manual: ['condition'],
      ruling: { verdict: 'applied-in-final', note: rulingNote }
    };
    const bCoexist = damageSettlement.calculateDamageBreakdown({
      route: 'wizard-spell',
      damageTypes: ['ember'],
      proposed: 15,
      defense: defCoexist,
      gmFinalAmount: 8,
      adjustmentReason,
      save: lance.canonicalDefinition.save,
      saveBranch: 'saved',
      beforeHp: { current: 20, temp: 3 }
    });
    assert.equal(bCoexist.appliedAmount, 4);
    assert.equal(bCoexist.tempHpAbsorbed, 3);
    assert.equal(bCoexist.baseHpLost, 1);
    assert.deepEqual(bCoexist.finalHp, { current: 19, temp: 0 });

    const rCoexist = await ack(gm, 'actor_consequence', spellCommand(aCoexist, hCoexist, {
      finalAmount: 8,
      reason: adjustmentReason,
      defense: defCoexist,
      settlement: bCoexist.settlement,
      branch: 'saved'
    }));
    assert.equal(rCoexist.success, true, JSON.stringify(rCoexist));
    assert.equal(token(foeCoexist).state.currentHp, 19);
    assert.equal(token(foeCoexist).state.tempHealth, 0);

    const recCoexist = damageSettlement.breakdownFromReceipt(rCoexist);
    assert.equal(recCoexist.appliedAmount, 4);
    assert.equal(recCoexist.tempHpAbsorbed, 3);
    assert.equal(recCoexist.baseHpLost, 1);
    assert.deepEqual(recCoexist.finalHp, { current: 19, temp: 0 });
    assert.deepEqual(recCoexist.settlement, bCoexist.settlement);
    assert.deepEqual(JSON.parse(rCoexist.receipt.adjudication.chosenResult).defense.ruling, {
      verdict: 'applied-in-final',
      note: rulingNote
    });
    assert.equal(rCoexist.receipt.adjudication.adjustmentReason, adjustmentReason);
  });
});
