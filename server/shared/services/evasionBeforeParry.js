/**
 * Standalone Prism Evasion-before-Parry evaluation module (pure CommonJS).
 *
 * Confirmed Prism rules modeled:
 *  - Ordinary single-die attacks miss on natural 1, and each +1 Evasion adds one
 *    missed face beyond natural 1 (Laws / First Table / Attacks & Damage).
 *  - Evasion resolves whether an incoming ordinary attack lands BEFORE Parry
 *    (1 AP reaction) and before blocking/equipment DR. When an ordinary attack
 *    misses via natural 1 or Evasion, Parry does not open and spends 0 AP.
 *
 * Open rules preserved fail-closed as GM rulings (never silently guessed):
 *  - D-F1: Evasion stacking across multiple sources, half-die cap, top-face
 *    always hits, and whether extra Evasion-missed faces count as fumbles.
 *  - D-F2: Evasion vs multi-die formula attacks and Wizard attacks.
 *  - D13-5: Parry declaration timing, face-vs-total comparison, and ties.
 *  - P12A / D-B / D-C / D-D: critical modifier, mitigation order/conversion,
 *    non-physical equipment DR, and criticals vs shields.
 *
 * Pure data/arithmetic with zero object/array spread so both Node and CRA
 * CommonJS consumers can require() it directly without combat wiring.
 */

const RULE_ID = 'prism-evasion-before-parry:v1';
const ATTACK_KINDS = Object.freeze(['ordinary', 'wizard', 'formula']);
const PARRY_REACTION_ID = 'universal_parry';
const PARRY_AP_COST = 1;

const OPEN_RULES = Object.freeze({
  EVASION_STACKING: 'D-F1:evasion-stacking',
  EVASION_CAP: 'D-F1:evasion-cap',
  EVASION_TOP_FACE: 'D-F1:evasion-top-face',
  EVASION_EXTRA_FUMBLE: 'D-F1:evasion-extra-fumble',
  FORMULA_AND_WIZARD_EVASION: 'D-F2:evasion-vs-formula-or-wizard',
  PARRY_COMPARISON: 'D13-5:parry-comparison-and-ties',
  CRITICAL_MODIFIER: 'P12A:critical-attribute-modifier',
  MITIGATION_ORDER: 'D-B:mitigation-order',
  EQUIPMENT_DR_NON_PHYSICAL: 'D-C:equipment-dr-non-physical',
  CRITICAL_VS_SHIELD: 'D-D:critical-vs-shield'
});

const MITIGATION_OPEN_RULES = Object.freeze([
  OPEN_RULES.MITIGATION_ORDER,
  OPEN_RULES.EQUIPMENT_DR_NON_PHYSICAL,
  OPEN_RULES.CRITICAL_VS_SHIELD
]);

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const sumInts = list => list.reduce((total, value) => total + value, 0);

function faceRange(start, end) {
  const result = [];
  for (let face = start; face <= end; face += 1) {
    result.push(face);
  }
  return result;
}

function formatNotation(attack) {
  const base = attack.dice.count === 0 ? 'deterministic' : `${attack.dice.count}d${attack.dice.sides}`;
  const mod = attack.modifier > 0 ? ` + ${attack.modifier}` : attack.modifier < 0 ? ` - ${Math.abs(attack.modifier)}` : '';
  const type = attack.damageType ? ` ${attack.damageType}` : '';
  const expr = `${base}${mod}${type}`;
  return attack.label ? `${attack.label} (${expr})` : expr;
}

function validateOrdinarySingleDieFaces(faces, sides) {
  if (faces.length < 1 || faces.length > 20) {
    throw Error('Ordinary single-die attack faces must contain 1 to 20 values.');
  }
  if (faces.some(face => !Number.isSafeInteger(face) || face < 1 || face > sides)) {
    throw Error(`Every ordinary die face must be a whole number from 1 to ${sides}.`);
  }
  if (faces.length > 1) {
    if (faces[0] !== sides || faces.slice(0, -1).some(face => face !== sides)) {
      throw Error('Only top-face critical chains may record multiple faces on an ordinary attack.');
    }
    if (faces[faces.length - 1] === sides && faces.length < 20) {
      throw Error('An exploding critical chain must end below the top face (unless capped at 20 faces).');
    }
  }
}

/** Validate and normalize an attack payload (ordinary, wizard, or formula). */
function validateAttack(attack) {
  if (!isPlainObject(attack)) throw Error('Attack must be a plain object.');
  if (!ATTACK_KINDS.includes(attack.kind)) {
    throw Error(`Attack kind must be one of: ${ATTACK_KINDS.join(', ')}.`);
  }
  if (!isPlainObject(attack.dice)) throw Error('Attack dice must be a plain object { count, sides }.');
  const count = attack.dice.count;
  if (!Number.isSafeInteger(count) || count < 0 || count > 50) {
    throw Error('Attack dice count must be a whole number from 0 to 50.');
  }
  let sides = 0;
  if (count > 0) {
    sides = attack.dice.sides;
    if (!Number.isSafeInteger(sides) || sides < 2 || sides > 100) {
      throw Error('Attack die sides must be a whole number from 2 to 100 when count > 0.');
    }
  } else if (attack.dice.sides !== null && attack.dice.sides !== undefined && attack.dice.sides !== 0) {
    throw Error('Zero-dice deterministic attacks may only specify sides as null, undefined, or 0.');
  }

  if (!Array.isArray(attack.faces)) throw Error('Attack faces must be an array.');
  if (attack.kind === 'ordinary' && count === 1) {
    validateOrdinarySingleDieFaces(attack.faces, sides);
  } else {
    if (attack.faces.length !== count) {
      throw Error(`Attack faces length (${attack.faces.length}) must match dice count (${count}).`);
    }
    if (count > 0 && attack.faces.some(face => !Number.isSafeInteger(face) || face < 1 || face > sides)) {
      throw Error(`Every die face must be a whole number from 1 to ${sides}.`);
    }
  }

  const modifier = attack.modifier === undefined ? 0 : attack.modifier;
  if (!Number.isSafeInteger(modifier) || modifier < -10000 || modifier > 10000) {
    throw Error('Attack modifier must be a whole number from -10000 to 10000.');
  }

  let damageType = null;
  if (attack.damageType !== undefined && attack.damageType !== null) {
    if (typeof attack.damageType !== 'string' || !attack.damageType.trim()) {
      throw Error('Attack damageType must be a non-empty string when provided.');
    }
    damageType = attack.damageType.trim();
  }

  let label = '';
  if (attack.label !== undefined && attack.label !== null) {
    if (typeof attack.label !== 'string') throw Error('Attack label must be a string when provided.');
    label = attack.label.trim();
  }

  return {
    kind: attack.kind,
    dice: { count, sides: count === 0 ? null : sides },
    faces: attack.faces.slice(),
    modifier,
    damageType,
    label
  };
}

function normalizeEvasionSources(defense) {
  const hasScalar = defense.evasion !== undefined;
  const hasSources = defense.evasionSources !== undefined;
  if (hasScalar && hasSources) {
    throw Error('Provide either defense.evasion or defense.evasionSources, not both.');
  }

  let sources = [];
  if (hasSources) {
    if (!Array.isArray(defense.evasionSources)) {
      throw Error('defense.evasionSources must be an array.');
    }
    sources = defense.evasionSources.map((entry, index) => {
      if (Number.isSafeInteger(entry) && entry >= 0) {
        return { source: `source-${index + 1}`, value: entry };
      }
      if (!isPlainObject(entry) || typeof entry.source !== 'string' || !entry.source.trim() ||
          !Number.isSafeInteger(entry.value) || entry.value < 0) {
        throw Error('Each evasion source must be a non-negative integer or { source, value >= 0 }.');
      }
      return { source: entry.source.trim(), value: entry.value };
    });
  } else {
    const scalar = hasScalar ? defense.evasion : 0;
    if (!Number.isSafeInteger(scalar) || scalar < 0) {
      throw Error('defense.evasion must be a non-negative whole number.');
    }
    if (scalar > 0) sources.push({ source: 'evasion', value: scalar });
  }

  const positive = sources.filter(entry => entry.value > 0);
  if (positive.length >= 2) {
    return { evasion: null, stackingOpen: true, sources };
  }
  return {
    evasion: positive.length === 1 ? positive[0].value : 0,
    stackingOpen: false,
    sources
  };
}

function validateParryReadiness(parry) {
  if (parry === undefined || parry === null) return null;
  if (!isPlainObject(parry)) throw Error('defense.parry must be a plain object when provided.');
  for (const flag of ['available', 'hasWeapon', 'stunned']) {
    if (parry[flag] !== undefined && typeof parry[flag] !== 'boolean') {
      throw Error(`defense.parry.${flag} must be a boolean.`);
    }
  }
  if (parry.actionPoints !== undefined && (!Number.isSafeInteger(parry.actionPoints) || parry.actionPoints < 0)) {
    throw Error('defense.parry.actionPoints must be a non-negative whole number.');
  }
  return Object.assign({}, parry);
}

/** Validate and normalize defender Evasion and optional Parry readiness. */
function validateDefense(defense) {
  const input = defense === undefined || defense === null ? {} : defense;
  if (!isPlainObject(input)) throw Error('Defense must be a plain object.');
  const evasionState = normalizeEvasionSources(input);
  return {
    evasion: evasionState.evasion,
    stackingOpen: evasionState.stackingOpen,
    sources: evasionState.sources,
    parry: validateParryReadiness(input.parry)
  };
}

function assessParryReadiness(parryInput) {
  if (parryInput === null) return { defenderEligible: null, defenderIneligibleReasons: [] };
  const reasons = [];
  if (parryInput.available === false) reasons.push('Parry reaction is unavailable or not held.');
  if (parryInput.stunned === true) reasons.push('Defender is Stunned and cannot take reactions.');
  if (parryInput.hasWeapon === false) reasons.push('Parry requires an equipped weapon.');
  if (parryInput.actionPoints !== undefined && parryInput.actionPoints < PARRY_AP_COST) {
    reasons.push(`Insufficient AP for Parry (requires ${PARRY_AP_COST} AP).`);
  }
  return { defenderEligible: reasons.length === 0, defenderIneligibleReasons: reasons };
}

function ordinaryDamagePreview(attack) {
  const openingFace = attack.faces[0];
  const isCritical = openingFace === attack.dice.sides;
  if (isCritical) {
    return {
      unmitigatedProposed: attack.faces.length > 1 ? sumInts(attack.faces) : null,
      needsExplosionRoll: attack.faces.length === 1
    };
  }
  return {
    unmitigatedProposed: Math.max(0, openingFace + attack.modifier),
    needsExplosionRoll: false
  };
}

function formatEvasionSummary(defense) {
  if (!defense.stackingOpen) return `Evasion +${defense.evasion}`;
  const list = defense.sources.filter(s => s.value > 0).map(s => `${s.source} +${s.value}`).join(', ');
  return `multiple Evasion sources (${list})`;
}

function buildGmHoldResult(attack, defense, options) {
  return {
    ruleId: RULE_ID,
    status: 'open-gm-ruling',
    attackKind: attack.kind,
    attackLanded: null,
    outcome: 'gm-ruling-required',
    missReason: null,
    evasion: {
      applied: false,
      value: defense.stackingOpen ? null : defense.evasion,
      sources: defense.sources,
      missedFaces: null,
      confirmedThreshold: null,
      uncappedThreshold: null,
      halfDieCap: options.halfDieCap,
      fumbleStatus: options.fumbleStatus,
      reason: options.evasionReason
    },
    parry: {
      stage: 'awaiting-gm-hit-ruling',
      momentOpens: null,
      defenderEligible: null,
      defenderIneligibleReasons: [],
      apCost: PARRY_AP_COST,
      reactionId: PARRY_REACTION_ID,
      reason: options.parryReason
    },
    damage: {
      unmitigatedProposed: options.unmitigatedProposed,
      needsExplosionRoll: options.needsExplosionRoll,
      mitigationApplied: false,
      mitigationNote: 'Unmitigated total only; mitigation rules (D-B order/conversion, D-C non-physical equipment DR, D-D criticals vs shields) remain open and unapplied.'
    },
    openRules: options.openRules,
    gmPrompt: options.gmPrompt
  };
}

function evaluateNonSingleOrdinary(attack, defense) {
  const formulaTotal = sumInts(attack.faces) + attack.modifier;
  const openRules = [OPEN_RULES.FORMULA_AND_WIZARD_EVASION]
    .concat(defense.stackingOpen ? [OPEN_RULES.EVASION_STACKING] : [])
    .concat([OPEN_RULES.PARRY_COMPARISON])
    .concat(MITIGATION_OPEN_RULES);
  const facesText = attack.faces.length ? `[${attack.faces.join(', ')}]` : 'no dice (deterministic)';
  const evasionLabel = formatEvasionSummary(defense);

  return buildGmHoldResult(attack, defense, {
    halfDieCap: null,
    fumbleStatus: 'not-applicable',
    evasionReason: `D-F2 is open: Evasion against ${attack.kind} / non-single-die attacks is GM-adjudicated (no silent immunity or natural-1 auto-miss).`,
    parryReason: 'Hit/miss is GM-adjudicated under D-F2; Parry cannot be automatically opened or skipped before the GM rules (and Parry applicability/comparison remains GM-adjudicated under D13-5).',
    unmitigatedProposed: formulaTotal,
    needsExplosionRoll: false,
    openRules,
    gmPrompt: `Defender has ${evasionLabel} against ${formatNotation(attack)} (${facesText}, unmitigated total ${formulaTotal}). GM rules whether Evasion applies or the attack hits (D-F2 open).`
  });
}

function evaluateNaturalOneMiss(attack, defense, halfDie) {
  const confirmedThreshold = defense.stackingOpen ? null : Math.min(1 + defense.evasion, halfDie);
  return {
    ruleId: RULE_ID,
    status: 'resolved',
    attackKind: attack.kind,
    attackLanded: false,
    outcome: 'miss',
    missReason: 'natural-1',
    evasion: {
      applied: !defense.stackingOpen,
      value: defense.stackingOpen ? null : defense.evasion,
      sources: defense.sources,
      missedFaces: defense.stackingOpen ? null : faceRange(1, confirmedThreshold),
      confirmedThreshold,
      uncappedThreshold: defense.stackingOpen ? null : 1 + defense.evasion,
      halfDieCap: halfDie,
      fumbleStatus: 'confirmed-natural-1',
      reason: 'Natural 1 always misses on an ordinary single-die attack before Parry.'
    },
    parry: {
      stage: 'skipped',
      momentOpens: false,
      defenderEligible: false,
      defenderIneligibleReasons: [],
      apCost: 0,
      reactionId: PARRY_REACTION_ID,
      reason: 'Attack missed on natural 1 before Parry; Parry reaction does not open and 0 AP is spent.'
    },
    damage: {
      unmitigatedProposed: 0,
      needsExplosionRoll: false,
      mitigationApplied: false,
      mitigationNote: 'Attack missed; no damage, blocking, or DR step occurs.'
    },
    openRules: [],
    gmPrompt: null
  };
}

function evaluateOrdinarySingleDie(attack, defense) {
  const openingFace = attack.faces[0];
  const sides = attack.dice.sides;
  const halfDie = Math.floor(sides / 2);

  if (openingFace === 1) {
    return evaluateNaturalOneMiss(attack, defense, halfDie);
  }

  const preview = ordinaryDamagePreview(attack);
  const isCritical = openingFace === sides;

  if (defense.stackingOpen) {
    const openRules = [OPEN_RULES.EVASION_STACKING, OPEN_RULES.EVASION_CAP]
      .concat(isCritical ? [OPEN_RULES.EVASION_TOP_FACE, OPEN_RULES.CRITICAL_MODIFIER] : [])
      .concat([OPEN_RULES.PARRY_COMPARISON])
      .concat(MITIGATION_OPEN_RULES);
    return buildGmHoldResult(attack, defense, {
      halfDieCap: halfDie,
      fumbleStatus: 'open-gm-ruling',
      evasionReason: 'D-F1 stacking is open for multiple positive Evasion sources; GM declares whether the attack hits or misses.',
      parryReason: 'Hit/miss awaits GM Evasion stacking ruling (D-F1); Parry cannot be automatically opened or skipped beforehand.',
      unmitigatedProposed: preview.unmitigatedProposed,
      needsExplosionRoll: preview.needsExplosionRoll,
      openRules,
      gmPrompt: `Defender has ${formatEvasionSummary(defense)} against ${formatNotation(attack)} rolling ${openingFace} on d${sides}. GM rules how Evasion sources combine and whether the attack lands (D-F1 open).`
    });
  }

  const evasion = defense.evasion;
  const uncappedThreshold = 1 + evasion;
  const confirmedThreshold = Math.min(uncappedThreshold, halfDie);
  const missedFaces = faceRange(1, confirmedThreshold);

  if (openingFace <= confirmedThreshold) {
    return {
      ruleId: RULE_ID,
      status: 'resolved',
      attackKind: attack.kind,
      attackLanded: false,
      outcome: 'miss',
      missReason: 'evasion',
      evasion: {
        applied: true,
        value: evasion,
        sources: defense.sources,
        missedFaces,
        confirmedThreshold,
        uncappedThreshold,
        halfDieCap: halfDie,
        fumbleStatus: 'open-gm-ruling',
        reason: `Face ${openingFace} on d${sides} falls within confirmed missed faces 1–${confirmedThreshold} (natural 1 + Evasion +${evasion}). Attack misses before Parry.`
      },
      parry: {
        stage: 'skipped',
        momentOpens: false,
        defenderEligible: false,
        defenderIneligibleReasons: [],
        apCost: 0,
        reactionId: PARRY_REACTION_ID,
        reason: 'Attack missed via Evasion before Parry; Parry reaction does not open and 0 AP is spent.'
      },
      damage: {
        unmitigatedProposed: 0,
        needsExplosionRoll: false,
        mitigationApplied: false,
        mitigationNote: 'Attack missed; no damage, blocking, or DR step occurs.'
      },
      openRules: [OPEN_RULES.EVASION_EXTRA_FUMBLE],
      gmPrompt: `Attack missed via Evasion (+${evasion}) before Parry (0 AP spent on Parry). GM rules only whether this extra missed face counts as a fumble (D-F1 open).`
    };
  }

  if (openingFace <= uncappedThreshold) {
    const openRules = [OPEN_RULES.EVASION_CAP]
      .concat(isCritical ? [OPEN_RULES.EVASION_TOP_FACE, OPEN_RULES.CRITICAL_MODIFIER] : [])
      .concat([OPEN_RULES.PARRY_COMPARISON])
      .concat(MITIGATION_OPEN_RULES);
    return buildGmHoldResult(attack, defense, {
      halfDieCap: halfDie,
      fumbleStatus: 'open-gm-ruling',
      evasionReason: `Face ${openingFace} on d${sides} lies above the half-die cap (1–${halfDie}) and within the uncapped Evasion +${evasion} miss range (1–${uncappedThreshold}). D-F1 cap${isCritical ? ' and top-face' : ''} rule is open.`,
      parryReason: 'Hit/miss lies in the unresolved D-F1 Evasion cap zone; GM rules whether the attack lands before Parry opens.',
      unmitigatedProposed: preview.unmitigatedProposed,
      needsExplosionRoll: preview.needsExplosionRoll,
      openRules,
      gmPrompt: `Face ${openingFace} on d${sides} vs Evasion +${evasion} falls between the half-die cap (1–${halfDie}) and uncapped threshold (1–${uncappedThreshold}). GM rules whether the attack hits or misses before Parry (D-F1 open).`
    });
  }

  const readiness = assessParryReadiness(defense.parry);
  const openRules = [OPEN_RULES.PARRY_COMPARISON]
    .concat(isCritical ? [OPEN_RULES.CRITICAL_MODIFIER] : [])
    .concat(MITIGATION_OPEN_RULES);

  return {
    ruleId: RULE_ID,
    status: 'resolved',
    attackKind: attack.kind,
    attackLanded: true,
    outcome: isCritical ? 'critical' : 'hit',
    missReason: null,
    evasion: {
      applied: true,
      value: evasion,
      sources: defense.sources,
      missedFaces,
      confirmedThreshold,
      uncappedThreshold,
      halfDieCap: halfDie,
      fumbleStatus: 'none',
      reason: `Face ${openingFace} on d${sides} clears missed faces 1–${uncappedThreshold} (Evasion +${evasion}). Attack lands; proceed to Parry.`
    },
    parry: {
      stage: 'open-opportunity',
      momentOpens: true,
      defenderEligible: readiness.defenderEligible,
      defenderIneligibleReasons: readiness.defenderIneligibleReasons,
      apCost: PARRY_AP_COST,
      reactionId: PARRY_REACTION_ID,
      reason: 'Attack cleared Evasion and landed; Parry (1 AP) may be declared before blocking/DR. Parry comparison (face vs total, ties, declaration timing) remains GM-adjudicated (D13-5).'
    },
    damage: {
      unmitigatedProposed: preview.unmitigatedProposed,
      needsExplosionRoll: preview.needsExplosionRoll,
      mitigationApplied: false,
      mitigationNote: 'Unmitigated attack proposal only; mitigation rules (D-B order/conversion, D-C non-physical equipment DR, D-D criticals vs shields) remain open and unapplied.'
    },
    openRules,
    gmPrompt: null
  };
}

/**
 * Evaluate Evasion before Parry for an attack against a defender.
 * Pure, deterministic, no RNG, no side effects.
 */
function evaluateEvasionBeforeParry(input) {
  if (!isPlainObject(input)) throw Error('Evaluation input must be a plain object { attack, defense }.');
  const attack = validateAttack(input.attack);
  const defense = validateDefense(input.defense);

  if (attack.kind !== 'ordinary' || attack.dice.count !== 1) {
    return evaluateNonSingleOrdinary(attack, defense);
  }
  return evaluateOrdinarySingleDie(attack, defense);
}

/**
 * Run the exact same dice, faces, modifier, damageType, and defense inputs
 * as an ordinary attack and as a Wizard attack for side-by-side comparison.
 */
function compareOrdinaryAndWizard(sharedInput) {
  if (!isPlainObject(sharedInput)) throw Error('Shared input must be a plain object.');
  const ordinaryLabel = sharedInput.ordinaryLabel !== undefined ? sharedInput.ordinaryLabel : sharedInput.label;
  const wizardLabel = sharedInput.wizardLabel !== undefined ? sharedInput.wizardLabel : sharedInput.label;

  const ordinaryAttack = validateAttack({
    kind: 'ordinary',
    dice: sharedInput.dice,
    faces: sharedInput.faces,
    modifier: sharedInput.modifier,
    damageType: sharedInput.damageType,
    label: ordinaryLabel
  });
  const wizardAttack = validateAttack({
    kind: 'wizard',
    dice: sharedInput.dice,
    faces: sharedInput.faces,
    modifier: sharedInput.modifier,
    damageType: sharedInput.damageType,
    label: wizardLabel
  });
  const defense = validateDefense(sharedInput.defense);

  return {
    sharedInputs: {
      dice: ordinaryAttack.dice,
      faces: ordinaryAttack.faces,
      modifier: ordinaryAttack.modifier,
      damageType: ordinaryAttack.damageType,
      defense
    },
    ordinary: evaluateEvasionBeforeParry({ attack: ordinaryAttack, defense: sharedInput.defense }),
    wizard: evaluateEvasionBeforeParry({ attack: wizardAttack, defense: sharedInput.defense })
  };
}

module.exports = {
  RULE_ID,
  ATTACK_KINDS,
  PARRY_REACTION_ID,
  PARRY_AP_COST,
  OPEN_RULES,
  validateAttack,
  validateDefense,
  evaluateEvasionBeforeParry,
  compareOrdinaryAndWizard
};
