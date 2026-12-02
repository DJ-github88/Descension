/**
 * Thin server-side adapter wiring N7's pure CommonJS `evasionBeforeParry`
 * module into the existing P12A / P12B / P13B-W / P14 attack paths.
 *
 * Confirmed Prism scope wired here:
 *  - Ordinary single-die attacks only (`1dS[±M]`): natural 1 and confirmed
 *    Evasion missed faces miss before Parry (0 damage, Parry skipped, 0 AP).
 *  - Cleared faces (`face > confirmedThreshold`, or `face > uncappedThreshold`
 *    when above half-die cap) allow the existing hit / Parry / blocking flow.
 *
 * Open rules and missing-input blockers preserved fail-closed as GM rulings:
 *  - `approved_evasion_source_unavailable`: no approved persistent Evasion
 *    field or condition family exists on bound tokens yet (`actorConsequences`
 *    MODIFIERS, `roomAccessService` projections, `sharedConditionProfiles.json`
 *    have no Evasion field). An epoch-scoped WeakMap seam (`setApprovedEvasion`)
 *    supplies approved Evasion for verification without touching `room.gameState`.
 *  - `validated_single_die_face_unavailable`: multi-die formulas or unparseable
 *    notation keep the existing GM ruling path.
 *  - Wizard formula attacks (`authored`), D-F1 stacking/cap/top-face/extra-fumble,
 *    criticals, Parry comparisons (D13-5), and mitigation (D-B/D-C/D-D) stay open.
 */
const actors = require('./actorConsequences');
const evasionBeforeParry = require('../shared/services/evasionBeforeParry');

const BLOCKERS = Object.freeze({
  APPROVED_EVASION_UNAVAILABLE: 'approved_evasion_source_unavailable',
  VALIDATED_DIE_FACE_UNAVAILABLE: 'validated_single_die_face_unavailable'
});

const APPROVED_EVASION_BLOCKER_REASON =
  'No approved persistent room-state Evasion owner exists on bound actors yet ' +
  '(actorConsequences.MODIFIERS, roomAccessService projections, and sharedConditionProfiles.json ' +
  'carry no Evasion field; D-F1 open). Keeping existing GM ruling path.';

const SINGLE_DIE_RE = /^\s*1d([2-9]|[1-9][0-9]|100)(?:\s*([+-])\s*([0-9]{1,5}))?\s*$/i;
const states = new WeakMap();

function stateOf(room) {
  const epoch = actors.epoch(room);
  let entry = states.get(room);
  if (!entry || entry.epoch !== epoch) {
    entry = {
      epoch,
      evasionByTarget: new Map(),
      missedAttacks: new Map(),
      evaluations: new Map()
    };
    states.set(room, entry);
  }
  return entry;
}

function targetKey(room, targetRef) {
  const located = actors.locate(room, targetRef);
  return { located, key: actors.hash(actors.refFor(located.contract)) };
}

/**
 * Epoch-scoped approved Evasion seam (disabled/empty by default; never persisted
 * in `room.gameState` or checkpoints). Validates input with N7's `validateDefense`.
 */
function setApprovedEvasion(room, targetRef, defenseInput) {
  const { key } = targetKey(room, targetRef);
  const normalized = evasionBeforeParry.validateDefense(defenseInput);
  const hasSourcesInput = !!(defenseInput && Object.prototype.hasOwnProperty.call(defenseInput, 'evasionSources'));
  const storedDefense = (hasSourcesInput || normalized.stackingOpen || normalized.sources.length > 1)
    ? { evasionSources: normalized.sources }
    : { evasion: normalized.evasion };
  if (normalized.parry) storedDefense.parry = normalized.parry;
  stateOf(room).evasionByTarget.set(key, {
    targetRef: actors.clone(targetRef),
    defense: actors.clone(storedDefense)
  });
  return actors.clone(normalized);
}

function clearApprovedEvasion(room, targetRef) {
  const { key } = targetKey(room, targetRef);
  return stateOf(room).evasionByTarget.delete(key);
}

function resolveApprovedEvasion(room, targetRef) {
  if (!room || !targetRef) {
    return { available: false, blocker: BLOCKERS.APPROVED_EVASION_UNAVAILABLE, reason: APPROVED_EVASION_BLOCKER_REASON, defense: null };
  }
  const { key } = targetKey(room, targetRef);
  const entry = stateOf(room).evasionByTarget.get(key);
  if (!entry) {
    return { available: false, blocker: BLOCKERS.APPROVED_EVASION_UNAVAILABLE, reason: APPROVED_EVASION_BLOCKER_REASON, defense: null };
  }
  return { available: true, blocker: null, reason: null, defense: actors.clone(entry.defense) };
}

/** Strictly parse ordinary single-die notation (`1dS`, `1dS+M`, `1dS-M`). */
function parseOrdinarySingleDieNotation(diceText) {
  if (typeof diceText !== 'string') return null;
  const match = SINGLE_DIE_RE.exec(diceText);
  if (!match) return null;
  const sides = Number(match[1]);
  const sign = match[2] === '-' ? -1 : 1;
  const magnitude = match[3] !== undefined ? Number(match[3]) : 0;
  const modifier = sign * magnitude;
  if (!Number.isSafeInteger(sides) || sides < 2 || sides > 100) return null;
  if (!Number.isSafeInteger(modifier) || modifier < -10000 || modifier > 10000) return null;
  return { sides, modifier };
}

function buildWizardAttackFromRoll(roll, spell, fallbackLabel = '') {
  const label = spell?.name || fallbackLabel || '';
  const damageType = Array.isArray(spell?.damageTypes) && spell.damageTypes.length ? spell.damageTypes[0] : null;
  const groups = Array.isArray(roll?.dice) ? roll.dice : [];
  const allFaces = groups.flatMap(group => Array.isArray(group?.faces) ? group.faces : []);
  const constant = Number.isSafeInteger(roll?.constant) ? roll.constant : 0;

  if (!groups.length || !allFaces.length) {
    return {
      kind: 'wizard',
      dice: { count: 0, sides: null },
      faces: [],
      modifier: Number.isSafeInteger(roll?.total) ? roll.total : constant,
      damageType,
      label
    };
  }

  const uniformSides = groups.every(group => group.sides === groups[0].sides);
  if (!uniformSides) {
    return {
      kind: 'wizard',
      dice: { count: 0, sides: null },
      faces: [],
      modifier: Number.isSafeInteger(roll?.total) ? roll.total : allFaces.reduce((a, b) => a + b, constant),
      damageType,
      label
    };
  }

  return {
    kind: 'wizard',
    dice: { count: allFaces.length, sides: groups[0].sides },
    faces: allFaces,
    modifier: constant,
    damageType,
    label
  };
}

function outcomeResult(evaluation) {
  if (evaluation.status === 'resolved') {
    return { applied: true, status: 'resolved', blocker: null, reason: null, evaluation };
  }
  return { applied: false, status: 'open-gm-ruling', blocker: null, reason: evaluation.evasion?.reason || null, evaluation };
}

function blockerResult(blocker, reason) {
  return { applied: false, status: 'gm-ruling-blocker', blocker, reason, evaluation: null };
}

function buildNaturalOneMissWithoutEvasionSource(validatedAttack) {
  const halfDie = Math.floor(validatedAttack.dice.sides / 2);
  return {
    ruleId: evasionBeforeParry.RULE_ID,
    status: 'resolved',
    attackKind: 'ordinary',
    attackLanded: false,
    outcome: 'miss',
    missReason: 'natural-1',
    evasion: {
      applied: false,
      value: null,
      sources: [],
      missedFaces: [1],
      confirmedThreshold: 1,
      uncappedThreshold: null,
      halfDieCap: halfDie,
      fumbleStatus: 'confirmed-natural-1',
      reason: 'Natural 1 always misses on an ordinary single-die attack before Parry (D-EV-SRC remains open).'
    },
    parry: {
      stage: 'skipped',
      momentOpens: false,
      defenderEligible: false,
      defenderIneligibleReasons: [],
      apCost: 0,
      reactionId: evasionBeforeParry.PARRY_REACTION_ID,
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

/** Evaluate P12B creature -> PC attack offer (ordinary or authored Wizard). */
function evaluateBlockOffer(room, attack) {
  const resolved = resolveApprovedEvasion(room, attack?.target);
  if (!resolved.available) {
    if (!attack?.authored) {
      const parsed = parseOrdinarySingleDieNotation(attack?.roll?.dice);
      if (parsed) {
        try {
          const validatedAttack = evasionBeforeParry.validateAttack({
            kind: 'ordinary',
            dice: { count: 1, sides: parsed.sides },
            faces: attack.roll.faces,
            modifier: parsed.modifier,
            damageType: attack.damageType || null,
            label: attack.ability?.name || ''
          });
          if (validatedAttack.faces[0] === 1) {
            return outcomeResult(buildNaturalOneMissWithoutEvasionSource(validatedAttack));
          }
        } catch (_) {
          // Fall through to fail-closed blocker when attack roll validation fails.
        }
      }
    }
    return blockerResult(resolved.blocker, resolved.reason);
  }

  if (attack.authored) {
    const attempt = attack.authored.attempt;
    const wizardAttack = buildWizardAttackFromRoll(attempt.roll, attempt.spell, attack.ability?.name);
    const evaluation = evasionBeforeParry.evaluateEvasionBeforeParry({
      attack: wizardAttack,
      defense: resolved.defense
    });
    return outcomeResult(evaluation);
  }

  const parsed = parseOrdinarySingleDieNotation(attack?.roll?.dice);
  if (!parsed) {
    return blockerResult(
      BLOCKERS.VALIDATED_DIE_FACE_UNAVAILABLE,
      'Attack notation is not a validated ordinary single-die roll (D-F2 open for multi-die formulas); keeping GM ruling path.'
    );
  }

  let validatedAttack;
  try {
    validatedAttack = evasionBeforeParry.validateAttack({
      kind: 'ordinary',
      dice: { count: 1, sides: parsed.sides },
      faces: attack.roll.faces,
      modifier: parsed.modifier,
      damageType: attack.damageType || null,
      label: attack.ability?.name || ''
    });
  } catch (error) {
    return blockerResult(BLOCKERS.VALIDATED_DIE_FACE_UNAVAILABLE, error.message);
  }

  const evaluation = evasionBeforeParry.evaluateEvasionBeforeParry({
    attack: validatedAttack,
    defense: resolved.defense
  });
  return outcomeResult(evaluation);
}

/**
 * Check a P12B `actor_block_offer` against Evasion before opening Parry/blocking.
 * Two-phase friendly: pre-await (`recordMiss: false`) defers recording/throwing until
 * after the handler's authority await (`recordMiss: true`).
 */
function checkBlockOffer(room, commandId, attack, { recordMiss = false } = {}) {
  const result = evaluateBlockOffer(room, attack);
  if (result.applied && result.evaluation.attackLanded === false) {
    if (!recordMiss) {
      return { confirmedMissDeferred: true, ...result };
    }
    const code = result.evaluation.missReason === 'natural-1' ? 'attack_missed_natural_1' : 'attack_missed_evasion';
    const state = stateOf(room);
    if (commandId) {
      state.missedAttacks.set(commandId, {
        commandId,
        code,
        evaluation: actors.clone(result.evaluation),
        sourceHash: actors.hash(attack.source),
        targetHash: actors.hash(attack.target)
      });
      state.evaluations.set(commandId, actors.clone(result));
    }
    const error = new Error(result.evaluation.evasion.reason);
    error.code = code;
    error.details = { commandId: commandId || null, evasionEvaluation: actors.clone(result.evaluation) };
    throw error;
  }

  if (recordMiss && commandId) {
    stateOf(room).evaluations.set(commandId, actors.clone(result));
  }
  return result;
}

/** Refuse opening a Parry reaction window if its causeId is a confirmed Evasion/natural-1 miss. */
function assertParryWindowAllowed(room, trigger) {
  const causeId = trigger?.causeId;
  if (!room || typeof causeId !== 'string' || !causeId) return;
  const miss = stateOf(room).missedAttacks.get(causeId);
  if (miss) {
    const error = new Error(miss.evaluation.evasion.reason);
    error.code = miss.code;
    error.details = { commandId: miss.commandId, evasionEvaluation: actors.clone(miss.evaluation) };
    throw error;
  }
}

/** Evaluate P12A PC -> Creature single-die weapon strike against approved Evasion. */
function evaluateStrikeApproval(room, approval) {
  const resolved = resolveApprovedEvasion(room, approval?.target);
  if (!resolved.available) {
    try {
      const validatedAttack = evasionBeforeParry.validateAttack({
        kind: 'ordinary',
        dice: { count: 1, sides: approval.weapon.die },
        faces: approval.roll.faces,
        modifier: approval.weapon.modifier,
        damageType: approval.weapon.damageType || null,
        label: approval.weapon.name || ''
      });
      if (validatedAttack.faces[0] === 1) {
        return outcomeResult(buildNaturalOneMissWithoutEvasionSource(validatedAttack));
      }
    } catch (_) {
      // Fall through to fail-closed blocker when strike validation fails.
    }
    return blockerResult(resolved.blocker, resolved.reason);
  }

  let validatedAttack;
  try {
    validatedAttack = evasionBeforeParry.validateAttack({
      kind: 'ordinary',
      dice: { count: 1, sides: approval.weapon.die },
      faces: approval.roll.faces,
      modifier: approval.weapon.modifier,
      damageType: approval.weapon.damageType || null,
      label: approval.weapon.name || ''
    });
  } catch (error) {
    return blockerResult(BLOCKERS.VALIDATED_DIE_FACE_UNAVAILABLE, error.message);
  }

  const evaluation = evasionBeforeParry.evaluateEvasionBeforeParry({
    attack: validatedAttack,
    defense: resolved.defense
  });
  return outcomeResult(evaluation);
}

/** Evaluate P9/P14 Wizard formula spell approval: always stays D-F2 GM ruling. */
function evaluateSpellApproval(room, approval) {
  const resolved = resolveApprovedEvasion(room, approval?.target);
  if (!resolved.available) {
    return blockerResult(resolved.blocker, resolved.reason);
  }

  const wizardAttack = buildWizardAttackFromRoll(approval?.roll, approval?.spell);
  const evaluation = evasionBeforeParry.evaluateEvasionBeforeParry({
    attack: wizardAttack,
    defense: resolved.defense
  });
  return outcomeResult(evaluation);
}

function recordStrikeMiss(room, approval, evaluation) {
  if (!room || !approval?.approvalId || evaluation?.status !== 'resolved' || evaluation.attackLanded !== false) {
    return;
  }
  const code = evaluation.missReason === 'natural-1' ? 'attack_missed_natural_1' : 'attack_missed_evasion';
  const state = stateOf(room);
  state.missedAttacks.set(approval.approvalId, {
    commandId: approval.approvalId,
    code,
    evaluation: actors.clone(evaluation),
    sourceHash: actors.hash(approval.source),
    targetHash: actors.hash(approval.target)
  });
  state.evaluations.set(approval.approvalId, actors.clone(outcomeResult(evaluation)));
}

function getMissedAttack(room, commandId) {
  if (!room || typeof commandId !== 'string') return null;
  const found = stateOf(room).missedAttacks.get(commandId);
  return found ? actors.clone(found) : null;
}

function getAttackEvaluation(room, commandId) {
  if (!room || typeof commandId !== 'string') return null;
  const found = stateOf(room).evaluations.get(commandId);
  return found ? actors.clone(found) : null;
}

module.exports = {
  BLOCKERS,
  APPROVED_EVASION_BLOCKER_REASON,
  setApprovedEvasion,
  clearApprovedEvasion,
  resolveApprovedEvasion,
  parseOrdinarySingleDieNotation,
  evaluateBlockOffer,
  checkBlockOffer,
  assertParryWindowAllowed,
  evaluateStrikeApproval,
  evaluateSpellApproval,
  recordStrikeMiss,
  getMissedAttack,
  getAttackEvaluation
};
