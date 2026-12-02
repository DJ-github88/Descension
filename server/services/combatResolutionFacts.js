/**
 * A04 — Hit Results and Defense Actions: committed resolution facts contract for B02 and B04.
 *
 * Owns committed hit, miss, critical, defense-ordering, and protection facts (Defend, Riposte,
 * piercing critical). Delegates equipment selection/wear to A03 (blockApprovals) and mitigation
 * arithmetic/ordering to A05 (damageSettlement / GM rulings).
 *
 * Pure, read-only, fail-closed: never mutates receipts or room state, never infers missing HP
 * deltas from finalAmount, and never discloses private GM attestation notes or proofs.
 */
const actors = require('./actorConsequences');
const ordinaryEvasion = require('./ordinaryEvasionAdapter');
const riposteExecution = require('./riposteExecution');

const CONTRACT_ID = 'combat-resolution-facts:v1';

const DEFENSE_SEQUENCE_ORDER = Object.freeze([
  'own_turn_defend',
  'evasion_and_natural_face',
  'parry_reaction',
  'equipment_block_a03',
  'mitigation_a05',
  'riposte_followup'
]);

const PIERCING_CRITICAL_PROTECTION = Object.freeze({
  damageType: 'stabbing',
  flatDrReduction: 2,
  flatDrOnly: true,
  shrinksEquipmentDrDie: false,
  automated: false,
  note: 'Piercing (stabbing) critical lowers flat DR by 2 only; it never shrinks an equipment DR die.'
});

const RIPOSTE_PROTECTION = Object.freeze({
  reactionId: 'universal_riposte',
  apCost: 1,
  ignoresFlatDr: true,
  ignoresDefendDoubling: true,
  equipmentDrDieStillApplies: true,
  parryNotRecharged: true,
  modifierRuleOpen: 'D13-5b'
});

function describePiercingCritical({ critical, damageType }) {
  const applicable = Boolean(critical && damageType === PIERCING_CRITICAL_PROTECTION.damageType);
  return {
    applicable,
    damageType: damageType || null,
    flatDrReduction: applicable ? PIERCING_CRITICAL_PROTECTION.flatDrReduction : 0,
    flatDrOnly: true,
    shrinksEquipmentDrDie: false,
    automated: false
  };
}

function describeRiposteProtections() {
  return {
    reactionId: RIPOSTE_PROTECTION.reactionId,
    apCost: RIPOSTE_PROTECTION.apCost,
    ignoresFlatDr: RIPOSTE_PROTECTION.ignoresFlatDr,
    ignoresDefendDoubling: RIPOSTE_PROTECTION.ignoresDefendDoubling,
    equipmentDrDieStillApplies: RIPOSTE_PROTECTION.equipmentDrDieStillApplies,
    parryNotRecharged: RIPOSTE_PROTECTION.parryNotRecharged,
    modifierRuleOpen: RIPOSTE_PROTECTION.modifierRuleOpen
  };
}

function findBeforeHp(receipt, targetEntry, before, room) {
  if (!targetEntry) {
    return { exactRevisionMatched: false, beforeHp: null };
  }
  if (before && before.hp && Number.isFinite(before.hp.current) && Number.isFinite(before.hp.temp)) {
    if (before.revision !== undefined && before.revision !== targetEntry.beforeRevision) {
      return { exactRevisionMatched: false, beforeHp: null };
    }
    return {
      exactRevisionMatched: true,
      beforeHp: { current: before.hp.current, temp: before.hp.temp }
    };
  }
  const receipts = room?.gameState?.actorConsequences?.receipts;
  if (Array.isArray(receipts) && Number.isSafeInteger(targetEntry.beforeRevision)) {
    const targetHash = actors.hash(targetEntry.ref);
    for (let i = receipts.length - 1; i >= 0; i -= 1) {
      const candidate = receipts[i];
      if (!candidate || candidate.commitSequence >= receipt.commitSequence) continue;
      const entry = (candidate.actors || []).find(a => a?.ref && actors.hash(a.ref) === targetHash);
      if (entry && entry.afterRevision === targetEntry.beforeRevision && entry.finalResources?.hp &&
          Number.isFinite(entry.finalResources.hp.current) && Number.isFinite(entry.finalResources.hp.temp)) {
        return {
          exactRevisionMatched: true,
          beforeHp: { current: entry.finalResources.hp.current, temp: entry.finalResources.hp.temp }
        };
      }
    }
  }
  return { exactRevisionMatched: false, beforeHp: null };
}

function computeHpLoss(receipt, targetRef, before, room, adjudicatedAmount) {
  const targetHash = targetRef ? actors.hash(targetRef) : null;
  const targetEntry = targetHash
    ? (receipt.actors || []).find(a => a?.ref && actors.hash(a.ref) === targetHash)
    : null;
  const afterHp = targetEntry?.finalResources?.hp || null;
  const { exactRevisionMatched, beforeHp } = findBeforeHp(receipt, targetEntry, before, room);
  if (!exactRevisionMatched || !afterHp || !Number.isFinite(afterHp.current) || !Number.isFinite(afterHp.temp)) {
    return {
      adjudicatedAmount,
      baseHpLost: null,
      tempHpAbsorbed: null,
      totalHpDepleted: null,
      targetBaseHpAfter: Number.isFinite(afterHp?.current) ? afterHp.current : null,
      targetTempHpAfter: Number.isFinite(afterHp?.temp) ? afterHp.temp : null,
      targetDowned: Number.isFinite(afterHp?.current) ? afterHp.current === 0 : null,
      exactRevisionMatched: false
    };
  }
  const baseHpLost = Math.max(0, beforeHp.current - afterHp.current);
  const tempHpAbsorbed = Math.max(0, beforeHp.temp - afterHp.temp);
  return {
    adjudicatedAmount,
    baseHpLost,
    tempHpAbsorbed,
    totalHpDepleted: baseHpLost + tempHpAbsorbed,
    targetBaseHpAfter: afterHp.current,
    targetTempHpAfter: afterHp.temp,
    targetDowned: afterHp.current === 0,
    exactRevisionMatched: true
  };
}

function parseChosen(receipt) {
  const raw = receipt?.adjudication?.chosenResult;
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function dedupe(list) {
  return [...new Set((list || []).filter(Boolean))];
}

function classifyCommittedRoute(receipt, chosen, evasionEvaluation) {
  const defHash = String(receipt?.adjudication?.definitionVersionOrHash || '');
  const openRules = Array.isArray(evasionEvaluation?.openRules) ? [...evasionEvaluation.openRules] : [];

  if (defHash === 'p12a-strike:v1/basic-weapon-strike') {
    const result = chosen?.rollOutcome || 'hit';
    const miss = result === 'miss';
    const hit = !miss;
    const critical = result === 'critical';
    const missReason = miss ? (chosen?.roll?.faces?.[0] === 1 ? 'natural-1' : 'evasion') : null;
    if (critical) openRules.push('P12A:critical-attribute-modifier');
    return {
      route: 'p12a-strike:v1',
      attackKind: 'ordinary',
      damageType: chosen?.weapon?.damageType || null,
      outcome: {
        result,
        hit,
        miss,
        missReason,
        critical,
        criticalRule: 'ordinary-top-face'
      },
      defenseOrdering: {
        evasionCheckedBeforeParry: Boolean(evasionEvaluation?.evasion?.applied || missReason === 'evasion'),
        parryWindowOpened: null,
        parryApSpentOnMiss: miss ? 0 : null,
        defendingActive: null,
        equipmentBlockApplied: false
      },
      critGate: null,
      riposteProtections: null,
      openRules: dedupe(openRules)
    };
  }

  if (defHash === 'p12b-block:v1/creature-attack-block') {
    const isWizard = Boolean(chosen?.attack?.authored);
    const parsedOrdinary = !isWizard ? ordinaryEvasion.parseOrdinarySingleDieNotation(chosen?.attack?.roll?.dice) : null;
    const attackKind = isWizard ? 'wizard' : (parsedOrdinary ? 'ordinary' : 'formula');
    const result = chosen?.attack?.outcome || 'hit';
    const critical = result === 'critical';
    if (isWizard || !parsedOrdinary) openRules.push('D-F2:evasion-vs-formula-or-wizard');
    return {
      route: 'p12b-block:v1',
      attackKind,
      damageType: chosen?.attack?.damageType || null,
      outcome: {
        result,
        hit: true,
        miss: false,
        missReason: null,
        critical,
        criticalRule: 'gm-declared'
      },
      defenseOrdering: {
        evasionCheckedBeforeParry: Boolean(!isWizard && parsedOrdinary && evasionEvaluation?.evasion?.applied),
        parryWindowOpened: null,
        parryApSpentOnMiss: null,
        defendingActive: chosen?.block ? Boolean(chosen.block.defending) : null,
        equipmentBlockApplied: Boolean(chosen?.block)
      },
      critGate: null,
      riposteProtections: null,
      openRules: dedupe(openRules)
    };
  }

  if (riposteExecution.isReceipt(receipt)) {
    const result = chosen?.rollOutcome || 'hit';
    const miss = result === 'miss';
    const hit = result === 'hit';
    openRules.push('D13-5b:riposte-attribute-modifier');
    return {
      route: 'p13b-riposte:v1',
      attackKind: 'riposte',
      damageType: chosen?.weapon?.damageType || null,
      outcome: {
        result,
        hit,
        miss,
        missReason: miss ? 'gm-miss' : null,
        critical: null,
        criticalRule: 'open-unresolved'
      },
      defenseOrdering: {
        evasionCheckedBeforeParry: false,
        parryWindowOpened: null,
        parryApSpentOnMiss: null,
        defendingActive: null,
        equipmentBlockApplied: false
      },
      critGate: null,
      riposteProtections: describeRiposteProtections(),
      openRules: dedupe(openRules)
    };
  }

  if (defHash.startsWith('authored-effect:v1/')) {
    const hasCritGate = Boolean(chosen?.critGate);
    const isDamage = chosen?.direct?.kind === 'damage';
    const critical = hasCritGate ? chosen?.critTriggered === true : null;
    openRules.push('D-F2:evasion-vs-formula-or-wizard');
    return {
      route: 'authored-effect:v1',
      attackKind: 'wizard',
      damageType: chosen?.direct?.damageTypes?.[0] || null,
      outcome: {
        result: critical ? 'critical' : 'hit',
        hit: isDamage,
        miss: false,
        missReason: null,
        critical,
        criticalRule: hasCritGate ? 'wizard-single-die-max-face' : 'open-unresolved'
      },
      defenseOrdering: {
        evasionCheckedBeforeParry: false,
        parryWindowOpened: null,
        parryApSpentOnMiss: null,
        defendingActive: null,
        equipmentBlockApplied: false
      },
      critGate: hasCritGate ? {
        triggered: Boolean(chosen.critTriggered),
        conditionApplied: Boolean(chosen.conditionApplied)
      } : null,
      riposteProtections: null,
      openRules: dedupe(openRules)
    };
  }

  if (/^(authored-immediate:v[1234]|p9-spell:v1)\//.test(defHash)) {
    const isDamage = chosen?.kind === 'damage';
    openRules.push('D-F2:evasion-vs-formula-or-wizard');
    return {
      route: defHash.split('/')[0],
      attackKind: 'wizard',
      damageType: chosen?.damageTypes?.[0] || null,
      outcome: {
        result: 'hit',
        hit: isDamage,
        miss: false,
        missReason: null,
        critical: null,
        criticalRule: 'open-unresolved'
      },
      defenseOrdering: {
        evasionCheckedBeforeParry: false,
        parryWindowOpened: null,
        parryApSpentOnMiss: null,
        defendingActive: null,
        equipmentBlockApplied: false
      },
      critGate: null,
      riposteProtections: null,
      openRules: dedupe(openRules)
    };
  }

  return null;
}

/**
 * Extract A04 committed resolution facts from an accepted P7 receipt for B02 and B04.
 * Returns null for non-attack/unsupported receipts or fail-closed missing target facts.
 */
function extractCommittedFacts({ receipt, before = null, room = null, evasionEvaluation = null } = {}) {
  if (!receipt || receipt.version !== 1 || !receipt.adjudication) return null;
  const chosen = parseChosen(receipt);
  const classified = classifyCommittedRoute(receipt, chosen, evasionEvaluation);
  if (!classified) return null;

  const adjudicatedAmount = Number.isSafeInteger(receipt.adjudication.finalAmount)
    ? receipt.adjudication.finalAmount
    : 0;
  const hpLoss = computeHpLoss(receipt, receipt.target, before, room, adjudicatedAmount);
  const piercingCritical = describePiercingCritical({
    critical: classified.outcome.critical === true,
    damageType: classified.damageType
  });

  const hitWithZeroBaseHpLoss = Boolean(
    classified.outcome.hit &&
    hpLoss.exactRevisionMatched &&
    hpLoss.tempHpAbsorbed > 0 &&
    hpLoss.baseHpLost === 0
  );

  return {
    contractId: CONTRACT_ID,
    roomId: receipt.roomId,
    commandId: receipt.commandId,
    commitSequence: receipt.commitSequence ?? null,
    route: classified.route,
    attack: {
      kind: classified.attackKind,
      source: receipt.source || null,
      target: receipt.target || null,
      damageType: classified.damageType
    },
    outcome: classified.outcome,
    hpLoss,
    defenseOrdering: classified.defenseOrdering,
    legalOrder: DEFENSE_SEQUENCE_ORDER,
    protections: {
      criticalBypassesArmor: classified.outcome.critical === true,
      piercingCritical,
      riposteProtections: classified.riposteProtections
    },
    boundaries: {
      equipmentSelectionAndWearOwner: 'A03',
      mitigationOwner: 'A05'
    },
    consumerAvailability: {
      b02: {
        contract: 'committed-triggers-b02:v1',
        hit: classified.outcome.hit,
        miss: classified.outcome.miss,
        missReason: classified.outcome.missReason,
        hitWithZeroBaseHpLoss,
        critical: classified.outcome.critical,
        attackKind: classified.attackKind,
        adjudicatedAmount: hpLoss.adjudicatedAmount,
        baseHpLost: hpLoss.baseHpLost,
        tempHpAbsorbed: hpLoss.tempHpAbsorbed,
        exactRevisionMatched: hpLoss.exactRevisionMatched,
        targetDowned: hpLoss.targetDowned,
        eligibleForAfterDamageFollowup: Boolean(classified.attackKind !== 'riposte' && classified.outcome.hit && hpLoss.exactRevisionMatched && hpLoss.baseHpLost >= 1),
        eligibleForChanceOnHit: Boolean(classified.attackKind !== 'riposte' && classified.outcome.hit && hpLoss.exactRevisionMatched),
        damageTakenFollowupOpen: 'D4/DT1-DT6',
        supportedCurrentProducers: ['spellPayments:immediate-damage', 'spellPayments:component-watch']
      },
      b04: {
        contract: 'conditional-crit-b04:v1',
        hit: classified.outcome.hit,
        hitWithZeroBaseHpLoss,
        critical: classified.outcome.critical,
        criticalRule: classified.outcome.criticalRule,
        critTriggered: classified.critGate ? classified.critGate.triggered : null,
        adjudicatedAmount: hpLoss.adjudicatedAmount,
        baseHpLost: hpLoss.baseHpLost,
        tempHpAbsorbed: hpLoss.tempHpAbsorbed,
        exactRevisionMatched: hpLoss.exactRevisionMatched,
        targetDowned: hpLoss.targetDowned,
        openRules: classified.openRules
      }
    },
    openRules: classified.openRules
  };
}

/**
 * Extract A04 resolution facts for a confirmed ordinary single-die miss refused at `actor_block_offer`
 * (Parry never opens, 0 Parry AP spent, no damage P7 receipt created for the defender).
 */
function extractMissedOfferFacts({ roomId = null, commandId = null, attack, evaluation }) {
  if (!attack || !evaluation || evaluation.status !== 'resolved' || evaluation.attackLanded !== false) {
    return null;
  }
  const openRules = Array.isArray(evaluation.openRules) ? [...evaluation.openRules] : [];
  return {
    contractId: CONTRACT_ID,
    roomId,
    commandId,
    commitSequence: null,
    route: 'p12b-offer-evasion-miss:v1',
    attack: {
      kind: evaluation.attackKind || 'ordinary',
      source: attack.source || null,
      target: attack.target || null,
      damageType: attack.damageType || null
    },
    outcome: {
      result: 'miss',
      hit: false,
      miss: true,
      missReason: evaluation.missReason,
      critical: false,
      criticalRule: 'ordinary-top-face'
    },
    hpLoss: {
      adjudicatedAmount: 0,
      baseHpLost: 0,
      tempHpAbsorbed: 0,
      totalHpDepleted: 0,
      targetBaseHpAfter: null,
      targetTempHpAfter: null,
      targetDowned: false,
      exactRevisionMatched: true
    },
    defenseOrdering: {
      evasionCheckedBeforeParry: Boolean(evaluation.evasion?.applied || evaluation.missReason === 'evasion'),
      naturalFaceCheckedBeforeParry: true,
      parryWindowOpened: false,
      parryApSpentOnMiss: 0,
      defendingActive: null,
      equipmentBlockApplied: false
    },
    legalOrder: DEFENSE_SEQUENCE_ORDER,
    protections: {
      criticalBypassesArmor: false,
      piercingCritical: describePiercingCritical({ critical: false, damageType: attack.damageType || null }),
      riposteProtections: null
    },
    boundaries: {
      equipmentSelectionAndWearOwner: 'A03',
      mitigationOwner: 'A05'
    },
    consumerAvailability: {
      b02: {
        contract: 'committed-triggers-b02:v1',
        hit: false,
        miss: true,
        missReason: evaluation.missReason,
        hitWithZeroBaseHpLoss: false,
        critical: false,
        attackKind: evaluation.attackKind || 'ordinary',
        adjudicatedAmount: 0,
        baseHpLost: 0,
        tempHpAbsorbed: 0,
        exactRevisionMatched: true,
        targetDowned: false,
        eligibleForAfterDamageFollowup: false,
        eligibleForChanceOnHit: false,
        damageTakenFollowupOpen: 'D4/DT1-DT6',
        supportedCurrentProducers: ['spellPayments:immediate-damage', 'spellPayments:component-watch']
      },
      b04: {
        contract: 'conditional-crit-b04:v1',
        hit: false,
        hitWithZeroBaseHpLoss: false,
        critical: false,
        criticalRule: 'ordinary-top-face',
        critTriggered: null,
        adjudicatedAmount: 0,
        baseHpLost: 0,
        tempHpAbsorbed: 0,
        exactRevisionMatched: true,
        targetDowned: false,
        openRules
      }
    },
    openRules
  };
}

module.exports = {
  CONTRACT_ID,
  DEFENSE_SEQUENCE_ORDER,
  PIERCING_CRITICAL_PROTECTION,
  RIPOSTE_PROTECTION,
  describePiercingCritical,
  describeRiposteProtections,
  extractCommittedFacts,
  extractMissedOfferFacts
};
