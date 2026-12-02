/** A05 Shared Damage Settlement — pure CommonJS (client + server/shared).
 *
 * Owns the shared calculation from typed damage to final HP:
 *  - published Laws resistance/vulnerability tiers (25/50/100%, floor/ceil)
 *  - lone non-critical positive flat Damage Reduction (+1..+1000)
 *  - optional A03 equipment protection handoff (fail-closed on open D-B/D-C/D-D)
 *  - optional direct-damage saving throw ordering (D-SV1 final-round-down / D-SV3 negates)
 *  - temporary HP absorption first, then base HP lost, and baseHpLost >= 1 trigger qualification
 *  - fail-closed isolation of open rule gaps (never silently guessed)
 *  - receipt breakdown reconstruction for Weapon Strike and Wizard Spell UIs
 *
 * No RNG, no stores, no network, and zero object/array spread syntax (CRA CommonJS safety).
 */
const { canonical } = require('./canonicalHash');
const directSave = require('./directSave');

const CONTRACT = 'damage-settlement:v1';
const DAMAGE_TYPES = Object.freeze([
  'smashing', 'slicing', 'stabbing',
  'ember', 'rime', 'storm', 'blight', 'sacred', 'wyrd', 'arcane', 'primal'
]);
const PHYSICAL_DAMAGE_TYPES = Object.freeze(['smashing', 'slicing', 'stabbing']);
const PUBLISHED_TIERS = Object.freeze([25, 50, 100]);
const MANUAL_SOURCES = Object.freeze(['library', 'ability', 'condition', 'custom', 'mixed-damage', 'equipment']);
const SIGNED_DEFENSE_ORDER = Object.freeze(['equipmentDr', 'flatDr', 'tier', 'tempHp', 'baseHp']);
const EQUIPMENT_LADDER = Object.freeze(['broken', 'd4', 'd6', 'd8', 'd10', 'd12', 'd20']);

const TIER_LABELS = Object.freeze({
  resistance: Object.freeze({
    25: 'Guarded (−25%)',
    50: 'Resistant (−50%)',
    100: 'Immune (−100%)'
  }),
  vulnerability: Object.freeze({
    25: 'Susceptible (+25%)',
    50: 'Exposed (+50%)',
    100: 'Vulnerable (+100%)'
  })
});

const OPEN_RULE_GAPS = Object.freeze({
  'D-A': 'Off-tier library resistance/vulnerability values (e.g. 75%, 30%, 40%, 20%, 10%) stay GM-ruled.',
  'D-B': 'Damage conversion stays GM-ruled (mitigation order is signed: eligible equipment DR -> flat DR -> resistance/vulnerability -> temp HP -> base HP).',
  'D-C': 'Equipment DR protects against physical damage by default; non-physical equipment exceptions stay GM-ruled.',
  'D-D': 'Armor is bypassed on criticals and eligible shields apply their usual DR and wear rules; flat DR interaction with criticals stays GM-ruled.',
  'D-DR-1': 'Stacking or refreshing multiple flat DR sources on the same actor stays GM-ruled / refused.',
  'D-DR-2': 'Negative or non-positive flat DR values stay GM-ruled.',
  'D-DR-3': 'Signed coexistence applies eligible equipment DR, then lone flat DR, then published tiers; unverified/stacking edge cases stay GM-ruled.',
  'D-I': 'Edited, custom, or wizard-authored creature resistance encodings (% taken vs % reduced) stay GM-ruled.',
  'D-J': 'Defensive ability prose vs structured resistances stays GM-ruled.',
  MIXED_DAMAGE: 'Multiple or unspecified damage types have no approved per-type split or precedence rule; GM rules the final amount.'
});

const DEFENSIVE_PROSE_PATTERN = /(resist|immune|immunity|reduced|reduces? (all )?damage|vulnerab|damage reduction|\bDR\b|absorb|evasion|evade|miss chance|pass through|deflect)/i;
const SETTLEMENT_KEYS = Object.freeze(['proposed', 'afterDefense', 'appliedAmount', 'tempHpAbsorbed', 'baseHpLost', 'beforeHp', 'finalHp']);
const POOL_KEYS = Object.freeze(['current', 'temp']);
const DEFENSE_KEYS = Object.freeze(['damageType', 'automated', 'afterDefense', 'manual', 'ruling']);

function isPlain(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value, allowed) {
  if (!isPlain(value)) return false;
  const keys = Object.keys(value);
  return keys.length === allowed.length && allowed.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

function isWhole(value, min, max) {
  const lo = min === undefined ? 0 : min;
  const hi = max === undefined ? Number.MAX_SAFE_INTEGER : max;
  return Number.isSafeInteger(value) && value >= lo && value <= hi;
}

/** Laws › Damage Modifiers: resistance rounds down, vulnerability rounds up. */
function afterTier(amount, kind, percent) {
  if (!Number.isFinite(amount) || amount < 0) throw Error('Damage amount must be a nonnegative number.');
  if (kind === 'resistance') return Math.floor(amount * (100 - percent) / 100);
  if (kind === 'vulnerability') return Math.ceil(amount * (100 + percent) / 100);
  throw Error('Unsupported defense tier kind.');
}

/** Equipment DR subtracts once and floors at 0. */
function applyEquipmentDr(amount, dr) {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(dr) || dr < 0) throw Error('Equipment DR inputs must be nonnegative.');
  return Math.max(0, amount - dr);
}

/** Flat DR subtracts once and floors at 0. */
function applyFlatDr(amount, dr) {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(dr) || dr < 0) throw Error('Flat DR inputs must be nonnegative.');
  return Math.max(0, amount - dr);
}

/** Usual equipment wear rule: armor wears on 1–2, shield wears on 1, never while Defending. */
function deriveEquipmentWear(pieceKind, beforeDie, face, defending) {
  if (pieceKind !== 'armor' && pieceKind !== 'shield') {
    throw Error('Equipment piece kind must be armor or shield.');
  }
  const index = EQUIPMENT_LADDER.indexOf(beforeDie);
  if (index <= 0) {
    throw Error('Equipment die must be an unbroken ladder die.');
  }
  if (!Number.isInteger(face) || face < 1) {
    throw Error('Recorded equipment block face must be a positive whole number.');
  }
  const prevented = Boolean(defending);
  const wears = !prevented && (pieceKind === 'armor' ? face <= 2 : face === 1);
  const afterDie = wears ? EQUIPMENT_LADDER[index - 1] : beforeDie;
  return {
    beforeDie,
    afterDie,
    worn: afterDie !== beforeDie,
    broken: afterDie === 'broken',
    preventedByDefending: prevented
  };
}

/** Resolves an optional equipment block / A03 handoff for typed incoming damage.
 * Physical-by-default: non-physical damage does not apply equipment DR or wear.
 * Critical hits bypass armor (0 DR, no wear), while eligible shields apply usual DR and wear. */
function resolveEquipmentBlock(equipmentBlock, damageType, rollOutcome) {
  if (!equipmentBlock || typeof equipmentBlock !== 'object') return null;
  const selection = isPlain(equipmentBlock.selection) ? equipmentBlock.selection : null;
  const selectedPiece = selection && isPlain(selection.selectedPiece) ? selection.selectedPiece : null;
  const rollInfo = isPlain(equipmentBlock.roll) ? equipmentBlock.roll : null;
  const pieceKind = equipmentBlock.pieceKind || equipmentBlock.kind || (selectedPiece && selectedPiece.kind) || null;
  const name = equipmentBlock.name || (selectedPiece && selectedPiece.name) || (pieceKind === 'shield' ? 'Shield' : pieceKind === 'armor' ? 'Armor' : 'Equipment block');

  if (selection && !selectedPiece && !equipmentBlock.pieceKind && !equipmentBlock.kind) {
    return {
      eligible: false,
      reason: selection.unavailableReason || 'no-piece',
      pieceKind: null,
      name,
      amount: 0,
      wear: null,
      needsManual: false,
      note: null
    };
  }
  if (pieceKind !== 'armor' && pieceKind !== 'shield') {
    return {
      eligible: false,
      reason: 'invalid-piece',
      pieceKind,
      name,
      amount: 0,
      wear: null,
      needsManual: true,
      note: 'Equipment piece kind is unspecified; GM rules final amount.'
    };
  }

  const isPhysical = PHYSICAL_DAMAGE_TYPES.includes(damageType);
  if (!isPhysical) {
    return {
      eligible: false,
      reason: 'non-physical-default',
      pieceKind,
      name,
      amount: 0,
      wear: null,
      needsManual: false,
      note: 'Equipment protects against physical damage by default.'
    };
  }

  if (rollOutcome === 'critical' && pieceKind === 'armor') {
    return {
      eligible: false,
      reason: 'critical-bypasses-armor',
      pieceKind: 'armor',
      name,
      amount: 0,
      wear: null,
      needsManual: false,
      note: 'Critical hits bypass armor (no DR roll, no wear).'
    };
  }

  let rawAmount;
  if (equipmentBlock.amount !== undefined && equipmentBlock.amount !== null) {
    rawAmount = equipmentBlock.amount;
  } else if (equipmentBlock.reduction !== undefined && equipmentBlock.reduction !== null) {
    rawAmount = equipmentBlock.reduction;
  } else if (equipmentBlock.equipmentDr !== undefined && equipmentBlock.equipmentDr !== null) {
    rawAmount = equipmentBlock.equipmentDr;
  } else if (rollInfo && rollInfo.equipmentDr !== undefined && rollInfo.equipmentDr !== null) {
    rawAmount = rollInfo.equipmentDr;
  }

  if (rawAmount === undefined || rawAmount === null) {
    return {
      eligible: true,
      reason: 'unrolled',
      pieceKind,
      name,
      amount: 0,
      wear: null,
      needsManual: true,
      note: 'Eligible equipment piece has no recorded DR roll; GM rules final amount.'
    };
  }
  if (!isWhole(rawAmount, 0, 1000)) {
    return {
      eligible: true,
      reason: 'invalid-amount',
      pieceKind,
      name,
      amount: 0,
      wear: null,
      needsManual: true,
      note: 'Equipment DR value is outside supported bounds; GM rules final amount.'
    };
  }

  const die = equipmentBlock.die || (rollInfo && rollInfo.die) || (selectedPiece && selectedPiece.currentDie) || null;
  const face = equipmentBlock.face !== undefined ? equipmentBlock.face : (rollInfo ? rollInfo.naturalFace : undefined);
  const defending = equipmentBlock.defending !== undefined ? Boolean(equipmentBlock.defending) : Boolean(rollInfo && rollInfo.defending);
  const wear = die && face !== undefined && face !== null
    ? deriveEquipmentWear(pieceKind, die, face, defending)
    : null;

  return {
    eligible: true,
    reason: rollOutcome === 'critical' ? 'critical-shield' : 'physical-default',
    pieceKind,
    name,
    amount: rawAmount,
    wear,
    needsManual: false,
    note: null
  };
}

function stepRank(step) {
  if (!step || typeof step !== 'object') return 0;
  if (step.kind === 'equipmentDr') return 1;
  if (step.kind === 'flatDr') return 2;
  if (step.kind === 'resistance' || step.kind === 'vulnerability') return 3;
  return 0;
}

function automatedStepsOf(automated) {
  if (!automated) return [];
  if (automated.kind === 'signedOrder') {
    return Array.isArray(automated.steps) ? automated.steps.slice() : [];
  }
  return [automated];
}

function composeAutomated(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  if (steps.length === 1) return steps[0];
  return { kind: 'signedOrder', steps: steps.slice() };
}

function applyDefenseStep(amount, step) {
  if (!step) return amount;
  if (step.kind === 'equipmentDr') return applyEquipmentDr(amount, step.amount);
  if (step.kind === 'flatDr') return applyFlatDr(amount, step.amount);
  return afterTier(amount, step.kind, step.percent);
}

/** Applies automated defense step(s) in order to proposed damage. */
function afterDefenseAmount(proposed, automated) {
  const steps = automatedStepsOf(automated);
  let current = proposed;
  for (let i = 0; i < steps.length; i += 1) {
    current = applyDefenseStep(current, steps[i]);
  }
  return current;
}

/** Extracts non-zero numeric flat DR condition records from a token. */
function damageReductionConditions(token) {
  const records = Array.isArray(token && token.state && token.state.conditions) ? token.state.conditions : [];
  return records.filter(c => typeof (c && c.effects && c.effects.damageReduction) === 'number' && c.effects.damageReduction !== 0);
}

/** True when a resistance/vulnerability map carries a relevant entry (numeric 0 included for D-I Immune). */
function hasRelevantResistanceEntry(source, damageType) {
  if (!isPlain(source) || typeof damageType !== 'string' || !damageType) return false;
  const keys = [damageType, 'all', 'iron', 'copper'];
  return ['resistances', 'vulnerabilities'].some(function (field) {
    const map = source[field];
    if (!isPlain(map)) return false;
    return keys.some(function (key) {
      if (!Object.prototype.hasOwnProperty.call(map, key)) return false;
      const val = map[key];
      return val !== null && val !== undefined && val !== '';
    });
  });
}

/** True when any projected or authoritative token defense map carries a relevant resistance/vulnerability. */
function targetHasRelevantResistance(target, damageType) {
  if (!isPlain(target) || typeof damageType !== 'string' || !damageType) return false;
  return [target.character, target.stats, target.state, target.creature, target].some(function (src) {
    return hasRelevantResistanceEntry(src, damageType);
  });
}

/** Depletes temporary HP first, then base HP (never below 0). */
function settleHpPools(beforeHp, appliedAmount) {
  if (!isPlain(beforeHp)) throw Error('Target HP pools unavailable.');
  const current = beforeHp.current;
  const temp = beforeHp.temp === undefined || beforeHp.temp === null ? 0 : beforeHp.temp;
  if (!isWhole(current, 0) || !isWhole(temp, 0) || !isWhole(appliedAmount, 0)) {
    throw Error('HP pools and applied damage must be nonnegative whole numbers.');
  }
  const tempHpAbsorbed = Math.min(temp, appliedAmount);
  const overflow = appliedAmount - tempHpAbsorbed;
  const afterTemp = temp - tempHpAbsorbed;
  const afterCurrent = Math.max(0, current - overflow);
  const baseHpLost = current - afterCurrent;
  return {
    before: { current, temp },
    final: { current: afterCurrent, temp: afterTemp },
    appliedAmount,
    tempHpAbsorbed,
    baseHpLost,
    absorbedOnly: appliedAmount > 0 && baseHpLost === 0 && tempHpAbsorbed > 0,
    qualifiesDamageTrigger: baseHpLost >= 1
  };
}

/** Classifies automated vs GM-ruled defenses for typed incoming damage in the signed order:
 * eligible equipment DR -> lone positive flat DR -> published tier.
 * Equipment protects physical damage by default; criticals bypass armor while eligible shields apply usual DR and wear.
 * Fails closed on mixed damage types, off-tier/custom/edited entries, prose abilities, and critical + flat DR. */
function classifyTypedDefenses(params) {
  const p = params || {};
  const proposed = p.proposed;
  const damageTypes = p.damageTypes;
  const rollOutcome = p.rollOutcome || 'hit';
  const target = p.target;
  const loaded = p.loaded;
  const bundled = p.bundled;
  const abilities = Array.isArray(p.abilities) ? p.abilities : [];
  const bundledDataLoaded = p.bundledDataLoaded !== false;
  const equipmentBlock = p.equipmentBlock || null;

  const types = Array.isArray(damageTypes) ? damageTypes.filter(t => typeof t === 'string' && t.trim()) : [];
  const manual = [];
  const obsolete = [];
  const addManual = function (source, name, text) {
    manual.push({ source, name, text });
  };

  if (rollOutcome === 'miss') {
    return { automated: null, afterDefense: 0, manual: [], obsolete: [], damageTypes: types, mixedDamage: false, equipmentStatus: null };
  }

  const mixedDamage = types.length !== 1;
  if (mixedDamage) {
    addManual('mixed-damage', 'Mixed damage types (composition uncovered)', OPEN_RULE_GAPS.MIXED_DAMAGE);
    if (equipmentBlock) {
      addManual('equipment', equipmentBlock.name || 'Equipment block', OPEN_RULE_GAPS['D-B']);
    }
    return { automated: null, afterDefense: proposed, manual, obsolete, damageTypes: types, mixedDamage: true, equipmentStatus: null };
  }

  const type = types[0];
  const autoSteps = [];

  // Step 1: Eligible equipment DR (physical by default; criticals bypass armor, eligible shields roll & wear).
  const equipmentStatus = resolveEquipmentBlock(equipmentBlock, type, rollOutcome);
  if (equipmentStatus) {
    if (equipmentStatus.needsManual) {
      addManual('equipment', equipmentStatus.name || 'Equipment block', equipmentStatus.note || OPEN_RULE_GAPS['D-B']);
    } else if (equipmentStatus.eligible && equipmentStatus.amount >= 1) {
      autoSteps.push({
        kind: 'equipmentDr',
        amount: equipmentStatus.amount,
        pieceKind: equipmentStatus.pieceKind
      });
    }
  }

  // Step 2: Lone positive flat DR (1..1000, non-critical).
  const conditions = Array.isArray(target && target.state && target.state.conditions) ? target.state.conditions : [];
  const dr = conditions.filter(c => typeof (c && c.effects && c.effects.damageReduction) === 'number' && c.effects.damageReduction !== 0);
  const lone = dr.length === 1 &&
    Number.isInteger(dr[0].effects.damageReduction) &&
    dr[0].effects.damageReduction >= 1 &&
    dr[0].effects.damageReduction <= 1000 &&
    typeof (dr[0].recordId || dr[0].id) === 'string';

  let flatDrStep = null;
  if (lone && rollOutcome !== 'critical') {
    flatDrStep = {
      kind: 'flatDr',
      amount: dr[0].effects.damageReduction,
      recordId: dr[0].recordId || dr[0].id
    };
    autoSteps.push(flatDrStep);
  }

  // Step 3: Resistance or vulnerability tier.
  let tierStep = null;
  if (bundledDataLoaded) {
    const sameLibrary = Boolean(
      bundled && loaded &&
      canonical(loaded.resistances || {}) === canonical(bundled.resistances || {}) &&
      canonical(loaded.vulnerabilities || {}) === canonical(bundled.vulnerabilities || {})
    );
    if (!bundled) {
      addManual('custom', 'Custom creature: defenses not known to the VTT', 'Homebrew encoding, campaign prose, Defend and conversion require a GM ruling.');
    }
    const entry = loaded || bundled || (target && target.creature) || target || {};
    const entries = ['resistances', 'vulnerabilities'].reduce(function (acc, field) {
      const map = entry[field] || {};
      Object.keys(map).forEach(function (key) {
        acc.push({ key, value: map[key], kind: field === 'resistances' ? 'resistance' : 'vulnerability' });
      });
      return acc;
    }, []);
    const relevant = entries.filter(e => [type, 'all', 'iron', 'copper'].includes(e.key));
    const typed = entries.filter(e => e.key === type);
    if (sameLibrary && DAMAGE_TYPES.includes(type) && typed.length === 1 && PUBLISHED_TIERS.includes(typed[0].value) && !entries.some(e => e.key === 'all')) {
      tierStep = { kind: typed[0].kind, percent: typed[0].value };
      autoSteps.push(tierStep);
    }
    relevant.forEach(function (e) {
      if (!(tierStep && e === typed[0])) {
        addManual(
          bundled ? 'library' : 'custom',
          e.key + ' ' + e.kind + (sameLibrary ? '' : ' (custom or edited)'),
          e.value + ' — GM ruling; encoding/order not inferred.'
        );
      }
    });
    if (bundled) {
      abilities.forEach(function (a) {
        const effectsText = ((a.buffConfig && a.buffConfig.effects) || []).map(e => e.description || '').join(' ');
        const text = ((a.description || '') + ' ' + effectsText).trim();
        if (DEFENSIVE_PROSE_PATTERN.test(text)) {
          addManual('ability', a.name || a.id, text);
        }
      });
    }
  } else {
    const projected = (loaded && (loaded.resistances || loaded.vulnerabilities)) ? loaded
      : (target && target.character && (target.character.resistances || target.character.vulnerabilities)) ? target.character
      : (target && target.stats && (target.stats.resistances || target.stats.vulnerabilities)) ? target.stats
      : (target && target.state && (target.state.resistances || target.state.vulnerabilities)) ? target.state
      : null;
    if (projected) {
      ['resistances', 'vulnerabilities'].forEach(function (field) {
        const kind = field === 'resistances' ? 'resistance' : 'vulnerability';
        const map = projected[field] || {};
        Object.keys(map).forEach(function (key) {
          if ([type, 'all', 'iron', 'copper'].includes(key)) {
            addManual('library', key + ' ' + kind + ' (unverified reference)', String(map[key]) + ' — bundled library not loaded; GM rules final amount.');
          }
        });
      });
    }
  }

  conditions.forEach(function (c) {
    if (c && c.effects && c.effects.damageReduction != null && c.effects.damageReduction !== 0 &&
        !(flatDrStep && (c.recordId || c.id) === flatDrStep.recordId)) {
      const note = rollOutcome === 'critical'
        ? 'Critical interaction is GM-adjudicated; armor bypass is not a flat-DR rule.'
        : 'Combined or ambiguous DR needs a GM ruling.';
      addManual('condition', c.name || 'Flat DR', String(c.effects.damageReduction) + ' flat DR. ' + note);
    }
    if (c && c.effects && c.effects.armor != null) {
      obsolete.push((c.name || 'Condition') + ': armor ' + String(c.effects.armor) + ' — obsolete information, not applied.');
    }
  });

  const automated = composeAutomated(autoSteps);
  const afterDefense = afterDefenseAmount(proposed, automated);
  return { automated, afterDefense, manual, obsolete, damageTypes: types, mixedDamage: false, equipmentStatus };
}

/** Server-side strict validation of a chosenResult.defense record. */
function validateDefenseRecord(defense, options) {
  const opts = options || {};
  const damageTypes = opts.damageTypes;
  const proposed = opts.proposed;
  const rollOutcome = opts.rollOutcome || 'hit';
  const targetToken = opts.targetToken;
  const allowedManualSources = Array.isArray(opts.allowedManualSources) ? opts.allowedManualSources : MANUAL_SOURCES;

  if (!hasExactKeys(defense, DEFENSE_KEYS)) return { ok: false, code: 'invalid_adjudication' };
  if (typeof defense.damageType !== 'string' || !Array.isArray(defense.manual) || defense.manual.length > 8 ||
      defense.manual.some(source => !allowedManualSources.includes(source)) || !isWhole(defense.afterDefense, 0, 10000000)) {
    return { ok: false, code: 'invalid_adjudication' };
  }
  const singleType = Array.isArray(damageTypes) && damageTypes.length === 1 ? damageTypes[0] : null;
  if (singleType && defense.damageType !== singleType) return { ok: false, code: 'approval_mismatch' };
  if (!singleType && defense.automated !== null) return { ok: false, code: 'approval_mismatch' };

  let expected = proposed;
  const rootStep = defense.automated;
  if (rootStep !== null) {
    if (!isPlain(rootStep) || rollOutcome === 'miss' || !singleType) return { ok: false, code: 'approval_mismatch' };
    let steps;
    if (rootStep.kind === 'signedOrder') {
      if (!hasExactKeys(rootStep, ['kind', 'steps']) || !Array.isArray(rootStep.steps) || rootStep.steps.length < 2 || rootStep.steps.length > 3) {
        return { ok: false, code: 'invalid_adjudication' };
      }
      steps = rootStep.steps;
      let prevRank = 0;
      for (let r = 0; r < steps.length; r += 1) {
        const sItem = steps[r];
        if (!isPlain(sItem)) return { ok: false, code: 'invalid_adjudication' };
        const rank = stepRank(sItem);
        if (rank === 0) return { ok: false, code: 'invalid_adjudication' };
        if (rank <= prevRank) return { ok: false, code: 'approval_mismatch' };
        prevRank = rank;
      }
    } else {
      steps = [rootStep];
    }

    const hasTierStep = steps.some(function (item) { return item && (item.kind === 'resistance' || item.kind === 'vulnerability'); });
    const hasResistanceManual = defense.manual.includes('library') || defense.manual.includes('custom');

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (!isPlain(step)) return { ok: false, code: 'invalid_adjudication' };
      if (step.kind === 'equipmentDr') {
        if (!hasExactKeys(step, ['kind', 'amount', 'pieceKind'])) return { ok: false, code: 'invalid_adjudication' };
        if (!isWhole(step.amount, 1, 1000) || (step.pieceKind !== 'armor' && step.pieceKind !== 'shield')) {
          return { ok: false, code: 'invalid_adjudication' };
        }
        if (!PHYSICAL_DAMAGE_TYPES.includes(defense.damageType)) {
          return { ok: false, code: 'approval_mismatch' };
        }
        if (rollOutcome === 'critical' && step.pieceKind === 'armor') {
          return { ok: false, code: 'approval_mismatch' };
        }
        expected = applyEquipmentDr(expected, step.amount);
      } else if (step.kind === 'flatDr') {
        if (!hasExactKeys(step, ['kind', 'amount', 'recordId'])) return { ok: false, code: 'invalid_adjudication' };
        if (!isWhole(step.amount, 1, 1000) || typeof step.recordId !== 'string' || !step.recordId || step.recordId.length > 200) {
          return { ok: false, code: 'invalid_adjudication' };
        }
        const reductions = damageReductionConditions(targetToken);
        if (rollOutcome === 'critical' ||
            reductions.length !== 1 ||
            (reductions[0].recordId || reductions[0].id) !== step.recordId ||
            reductions[0].effects.damageReduction !== step.amount) {
          return { ok: false, code: 'approval_mismatch' };
        }
        if (targetHasRelevantResistance(targetToken, defense.damageType) && !hasTierStep && !hasResistanceManual) {
          return { ok: false, code: 'approval_mismatch' };
        }
        expected = applyFlatDr(expected, step.amount);
      } else if (step.kind === 'resistance' || step.kind === 'vulnerability') {
        if (!hasExactKeys(step, ['kind', 'percent'])) return { ok: false, code: 'invalid_adjudication' };
        if (!PUBLISHED_TIERS.includes(step.percent) || !DAMAGE_TYPES.includes(defense.damageType)) {
          return { ok: false, code: 'approval_mismatch' };
        }
        expected = afterTier(expected, step.kind, step.percent);
      } else {
        return { ok: false, code: 'invalid_adjudication' };
      }
    }
  }
  if (defense.afterDefense !== expected) return { ok: false, code: 'approval_mismatch' };

  if (defense.ruling !== null) {
    if (!hasExactKeys(defense.ruling, ['verdict', 'note'])) return { ok: false, code: 'invalid_adjudication' };
    if (!['not-applicable', 'applied-in-final'].includes(defense.ruling.verdict) ||
        typeof defense.ruling.note !== 'string' || defense.ruling.note.length > 300) {
      return { ok: false, code: 'invalid_adjudication' };
    }
  }
  if ((defense.ruling !== null) !== (defense.manual.length > 0)) {
    return { ok: false, code: 'defense_ruling_required' };
  }
  if (rollOutcome === 'miss' && (defense.manual.length || defense.ruling !== null)) {
    return { ok: false, code: 'approval_mismatch' };
  }
  return { ok: true, afterDefense: expected };
}

/** Server-side strict validation of a chosenResult.settlement record. */
function validateSettlementRecord(settlement, expected) {
  if (!hasExactKeys(settlement, SETTLEMENT_KEYS)) return { ok: false, code: 'approval_mismatch' };
  if (!hasExactKeys(settlement.beforeHp, POOL_KEYS) || !hasExactKeys(settlement.finalHp, POOL_KEYS)) {
    return { ok: false, code: 'approval_mismatch' };
  }
  const fields = ['proposed', 'afterDefense', 'appliedAmount', 'tempHpAbsorbed', 'baseHpLost'];
  for (let i = 0; i < fields.length; i += 1) {
    const k = fields[i];
    if (!isWhole(settlement[k], 0) || settlement[k] !== expected[k]) {
      return { ok: false, code: 'approval_mismatch' };
    }
  }
  for (let j = 0; j < POOL_KEYS.length; j += 1) {
    const pk = POOL_KEYS[j];
    if (!isWhole(settlement.beforeHp[pk], 0) || !isWhole(settlement.finalHp[pk], 0) ||
        settlement.beforeHp[pk] !== expected.beforeHp[pk] || settlement.finalHp[pk] !== expected.finalHp[pk]) {
      return { ok: false, code: 'approval_mismatch' };
    }
  }
  return { ok: true };
}

function tierDisplayLabel(automated) {
  if (!automated) return 'None';
  if (automated.kind === 'equipmentDr') {
    return (automated.pieceKind === 'shield' ? 'Shield DR ' : 'Armor DR ') + String(automated.amount);
  }
  if (automated.kind === 'flatDr') return 'Flat DR ' + String(automated.amount);
  if (automated.kind === 'signedOrder') {
    return automatedStepsOf(automated).map(tierDisplayLabel).join(' -> ');
  }
  const table = TIER_LABELS[automated.kind];
  if (table && table[automated.percent]) return table[automated.percent];
  return String(automated.kind) + ' ' + String(automated.percent) + '%';
}

function traceAutomatedSteps(proposed, automated) {
  const steps = automatedStepsOf(automated);
  const traced = [];
  let current = proposed;
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    const next = applyDefenseStep(current, s);
    traced.push({
      kind: s.kind,
      label: tierDisplayLabel(s),
      before: current,
      after: next
    });
    current = next;
  }
  return traced;
}

/** Builds the complete verified damage breakdown from typed damage to final HP. */
function calculateDamageBreakdown(params) {
  const p = params || {};
  const route = p.route || 'damage';
  const damageTypes = Array.isArray(p.damageTypes) ? p.damageTypes.slice() : [];
  const rollOutcome = p.rollOutcome || 'hit';
  const proposed = p.proposed;
  const defense = p.defense || null;
  const automated = defense ? defense.automated || null : null;
  const afterDefense = defense && isWhole(defense.afterDefense, 0) ? defense.afterDefense : afterDefenseAmount(proposed, automated);
  const gmFinalAmount = p.gmFinalAmount === undefined || p.gmFinalAmount === null ? afterDefense : p.gmFinalAmount;
  const adjustmentReason = typeof p.adjustmentReason === 'string' ? p.adjustmentReason.trim() : '';
  const save = p.save || null;
  const saveBranch = p.saveBranch || null;

  if (!isWhole(proposed, 0) || !isWhole(gmFinalAmount, 0)) {
    throw Error('Damage breakdown amounts must be nonnegative whole numbers.');
  }

  let appliedAmount = gmFinalAmount;
  if (save) {
    appliedAmount = directSave.appliedAmount(save, saveBranch, gmFinalAmount);
  }
  if (rollOutcome === 'miss') {
    appliedAmount = 0;
  }

  const poolResult = settleHpPools(p.beforeHp, appliedAmount);
  const manual = defense && Array.isArray(defense.manual) ? defense.manual.slice() : [];
  const obsolete = defense && Array.isArray(defense.obsolete) ? defense.obsolete.slice() : [];
  const automatedSteps = automated && rollOutcome !== 'miss' ? traceAutomatedSteps(proposed, automated) : [];

  const steps = [];
  steps.push({
    step: 'roll',
    label: rollOutcome === 'miss' ? 'Miss (0 damage)' : rollOutcome === 'critical' ? 'Critical roll' : 'Damage roll',
    damageTypes: damageTypes.slice(),
    amount: proposed
  });
  for (let i = 0; i < automatedSteps.length; i += 1) {
    const s = automatedSteps[i];
    steps.push({
      step: s.kind === 'equipmentDr' ? 'equipment-dr' : s.kind === 'flatDr' ? 'flat-dr' : 'tier',
      label: s.label,
      before: s.before,
      after: s.after
    });
  }
  if (gmFinalAmount !== afterDefense || adjustmentReason) {
    steps.push({
      step: 'gm-adjustment',
      label: adjustmentReason || 'GM ruling',
      before: afterDefense,
      after: gmFinalAmount
    });
  }
  if (save) {
    steps.push({
      step: 'save',
      label: saveBranch === 'saved'
        ? (save.outcome === 'negates' ? 'Saved (negates)' : 'Saved (halved, rounded down)')
        : 'Failed save (full)',
      before: gmFinalAmount,
      after: appliedAmount
    });
  }
  if (poolResult.tempHpAbsorbed > 0) {
    steps.push({
      step: 'temp-hp',
      label: 'Temp HP absorbed',
      absorbed: poolResult.tempHpAbsorbed,
      beforeTemp: poolResult.before.temp,
      afterTemp: poolResult.final.temp
    });
  }
  steps.push({
    step: 'base-hp',
    label: 'Final base HP lost',
    lost: poolResult.baseHpLost,
    beforeHp: poolResult.before.current,
    afterHp: poolResult.final.current
  });

  const settlement = {
    proposed,
    afterDefense,
    appliedAmount,
    tempHpAbsorbed: poolResult.tempHpAbsorbed,
    baseHpLost: poolResult.baseHpLost,
    beforeHp: { current: poolResult.before.current, temp: poolResult.before.temp },
    finalHp: { current: poolResult.final.current, temp: poolResult.final.temp }
  };

  return {
    contract: CONTRACT,
    route,
    damageTypes,
    rollOutcome,
    proposed,
    automated,
    automatedSteps,
    afterDefense,
    preSaveFinal: gmFinalAmount,
    save: save ? { scope: save.scope, ability: save.ability, dc: save.dc, outcome: save.outcome, branch: saveBranch } : null,
    appliedAmount,
    beforeHp: settlement.beforeHp,
    tempHpAbsorbed: poolResult.tempHpAbsorbed,
    baseHpLost: poolResult.baseHpLost,
    finalHp: settlement.finalHp,
    absorbedOnly: poolResult.absorbedOnly,
    qualifiesDamageTrigger: poolResult.qualifiesDamageTrigger,
    manual,
    obsolete,
    steps,
    settlement
  };
}

/** Human-readable single-line breakdown for Weapon Strike, Wizard Spell, and receipts. */
function formatDamageBreakdownText(breakdown) {
  if (!breakdown) return '';
  if (breakdown.rollOutcome === 'miss') {
    return 'Miss -> 0 damage (HP ' + String(breakdown.beforeHp.current) + ', temp ' + String(breakdown.beforeHp.temp) + ' unchanged)';
  }
  const typeText = breakdown.damageTypes && breakdown.damageTypes.length ? ' ' + breakdown.damageTypes.join('/') : '';
  const parts = ['Roll ' + String(breakdown.proposed) + typeText];
  const autoSteps = Array.isArray(breakdown.automatedSteps)
    ? breakdown.automatedSteps
    : (breakdown.automated ? traceAutomatedSteps(breakdown.proposed, breakdown.automated) : []);
  for (let i = 0; i < autoSteps.length; i += 1) {
    parts.push(autoSteps[i].label + ' -> ' + String(autoSteps[i].after));
  }
  if (breakdown.preSaveFinal !== breakdown.afterDefense) {
    parts.push('GM final ' + String(breakdown.preSaveFinal));
  }
  if (breakdown.save) {
    const saveTag = breakdown.save.branch === 'saved'
      ? (breakdown.save.outcome === 'negates' ? 'Saved (negated)' : 'Saved (halved)')
      : 'Failed save';
    parts.push(saveTag + ' -> ' + String(breakdown.appliedAmount));
  }
  if (breakdown.tempHpAbsorbed > 0) {
    parts.push(String(breakdown.tempHpAbsorbed) + ' temp HP absorbed');
  }
  parts.push(
    String(breakdown.baseHpLost) + ' base HP lost (' +
    String(breakdown.beforeHp.current) + ' -> ' + String(breakdown.finalHp.current) + ' HP, ' +
    String(breakdown.beforeHp.temp) + ' -> ' + String(breakdown.finalHp.temp) + ' temp)'
  );
  if (breakdown.absorbedOnly) {
    parts.push('absorbed — no base HP lost');
  }
  return parts.join(' | ');
}

/** Reconstructs the verified breakdown from an accepted P7 receipt. */
function breakdownFromReceipt(result) {
  const receipt = result && result.receipt;
  const adjudication = receipt && receipt.adjudication;
  if (!receipt || !adjudication || typeof adjudication.chosenResult !== 'string') return null;
  let chosen;
  try { chosen = JSON.parse(adjudication.chosenResult); } catch (_) { return null; }
  if (!chosen || !chosen.settlement) return null;

  const s = chosen.settlement;
  const isStrike = chosen.capability === 'p12a-strike:v1';
  const damageTypes = isStrike
    ? (chosen.weapon && chosen.weapon.damageType ? [chosen.weapon.damageType] : [])
    : (Array.isArray(chosen.damageTypes) ? chosen.damageTypes.slice() : []);
  const rollOutcome = isStrike ? (chosen.rollOutcome || 'hit') : 'hit';
  const automated = chosen.defense ? chosen.defense.automated || null : null;
  const automatedSteps = automated && rollOutcome !== 'miss' ? traceAutomatedSteps(s.proposed, automated) : [];
  const preSaveFinal = adjudication.finalAmount;
  const save = chosen.save ? {
    scope: chosen.save.scope,
    ability: chosen.save.ability,
    dc: chosen.save.dc,
    outcome: chosen.save.outcome,
    branch: chosen.branch || null
  } : null;

  return {
    contract: CONTRACT,
    receiptId: receipt.commandId || null,
    route: isStrike ? 'weapon-strike' : 'wizard-spell',
    damageTypes,
    rollOutcome,
    proposed: s.proposed,
    automated,
    automatedSteps,
    afterDefense: s.afterDefense,
    preSaveFinal,
    save,
    appliedAmount: s.appliedAmount,
    beforeHp: s.beforeHp,
    tempHpAbsorbed: s.tempHpAbsorbed,
    baseHpLost: s.baseHpLost,
    finalHp: s.finalHp,
    absorbedOnly: s.appliedAmount > 0 && s.baseHpLost === 0 && s.tempHpAbsorbed > 0,
    qualifiesDamageTrigger: s.baseHpLost >= 1,
    settlement: s
  };
}

module.exports = {
  CONTRACT,
  DAMAGE_TYPES,
  PHYSICAL_DAMAGE_TYPES,
  PUBLISHED_TIERS,
  MANUAL_SOURCES,
  SIGNED_DEFENSE_ORDER,
  EQUIPMENT_LADDER,
  TIER_LABELS,
  OPEN_RULE_GAPS,
  DEFENSIVE_PROSE_PATTERN,
  afterTier,
  applyEquipmentDr,
  applyFlatDr,
  deriveEquipmentWear,
  resolveEquipmentBlock,
  automatedStepsOf,
  traceAutomatedSteps,
  afterDefenseAmount,
  damageReductionConditions,
  hasRelevantResistanceEntry,
  targetHasRelevantResistance,
  settleHpPools,
  classifyTypedDefenses,
  validateDefenseRecord,
  validateSettlementRecord,
  tierDisplayLabel,
  calculateDamageBreakdown,
  formatDamageBreakdownText,
  breakdownFromReceipt
};
