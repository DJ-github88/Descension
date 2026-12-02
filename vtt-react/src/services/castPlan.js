/**
 * Shared cast plan v1 (`cast-plan:v1`): smallest common representation across Mythrill cast routes
 * covering separate targets, recorded dice, alternate outcomes, consent, timed effects, and one
 * atomic payment — plus target re-checking before commit and canonical O1 post-commit events.
 *
 * Pure data/validation only: no RNG, store, network, or mutation.
 * No object/array spread on purpose: bundled as CommonJS by the client build.
 */
const { canonical, sha256Hex } = require('./canonicalHash');
const authored = require('./authoredAbility');
const authoredEffect = require('./authoredEffect');
const authoredCondition = require('./authoredCondition');
const authoredChanneled = require('./authoredChanneled');
const authoredSummon = { CAPABILITY: 'authored-summon:v1', isSummon: () => false, termsFor: () => null };
const authoredTransform = { CAPABILITY: 'authored-transform:v1', GRANTED_ABILITY_CAPABILITY: 'authored-form-ability:v1',
  isTransform: () => false, isFormAbility: () => false, termsFor: () => null };
const classEffect = require('./classEffect');
const saveBranch = require('./saveBranch');
const directSave = require('./directSave');
const randomOutcome = require('./randomOutcome');
const conditionProfile = require('./sharedConditionProfile');

const PLAN_VERSION = 'cast-plan:v1';
const POST_COMMIT_EVENT_KINDS = Object.freeze([
  'immediate-damage',
  'immediate-healing',
  'random-outcome',
  'component-immediate-damage',
  'concentration-check',
  'summon-created',
  'summon-removed',
  'transform-applied',
  'transform-reverted'
]);
const CONSENT_MODES = Object.freeze(['none', 'designatable', 'required', 'refused-split-pc']);
const ALT_OUTCOME_KINDS = Object.freeze(['rider-save', 'direct-save', 'crit-gate', 'random-outcome', 'transform-save']);
const TARGET_ROLES = Object.freeze(['primary', 'damage', 'healing', 'area', 'tile', 'transform']);
const INVALID_TARGET_POLICIES = Object.freeze(['owner_reapproval_required', 'refuse']);
const KEY = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v, names) => plain(v) && Object.keys(v).length === names.length && names.every(n => Object.prototype.hasOwnProperty.call(v, n));
const clone = v => JSON.parse(JSON.stringify(v));
const int = (v, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= min && v <= max;

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.keys(value).forEach(k => deepFreeze(value[k]));
  }
  return value;
}

function PlanError(code, message) {
  const err = Error(message || code);
  err.code = code;
  return err;
}

function refuse(code, message) {
  throw PlanError(code, message);
}

function sameRef(a, b) {
  return !!a && !!b && canonical(a) === canonical(b);
}

function capabilityFromApproval(approval) {
  if (!plain(approval) || !plain(approval.spell)) return null;
  const hashStr = String(approval.spell.definitionHash || '');
  const slash = hashStr.indexOf('/');
  if (slash > 0) return hashStr.slice(0, slash);
  if (authored.isTwoTarget(approval)) return authored.TWO_TARGET_CAPABILITY;
  if (authored.isArea(approval)) return authored.AREA_CAPABILITY;
  if (authored.isOutcome(approval)) return authored.OUTCOME_CAPABILITY;
  if (authored.isHunterFlow(approval)) return authored.FLOW_CAPABILITY;
  if (authoredChanneled.isChanneled(approval)) return authored.CHANNELED_CAPABILITY;
  if (authoredSummon.isSummon(approval)) return authoredSummon.CAPABILITY;
  if (authoredTransform.isTransform(approval)) return authoredTransform.CAPABILITY;
  if (authoredTransform.isFormAbility(approval)) return authoredTransform.GRANTED_ABILITY_CAPABILITY;
  if (authoredEffect.isEffect(approval)) return authored.EFFECT_CAPABILITY;
  if (authoredCondition.isCondition(approval)) return authored.CONDITION_CAPABILITY;
  if (classEffect.isClassEffect(approval)) return classEffect.CAPABILITY;
  return authored.CAPABILITY;
}

function capabilityFromDefinition(definition) {
  if (!plain(definition)) return null;
  return definition.capability || authored.CAPABILITY;
}

/** Strict structural & invariant validation for cast-plan:v1. Refuses split-cast PC consent or partial resolution. */
function validateCastPlan(plan) {
  if (!exact(plan, ['version', 'capability', 'source', 'payment', 'targets', 'rolls', 'alternateOutcomes', 'consent', 'timedEffects', 'effects', 'revalidation']) ||
      plan.version !== PLAN_VERSION || typeof plan.capability !== 'string' || !plan.capability) {
    refuse('cast_plan_invalid', 'Invalid cast plan envelope.');
  }
  if (!exact(plan.source, ['kind', 'ref']) || !['character', 'creature'].includes(plan.source.kind) ||
      (plan.source.ref !== null && !plain(plan.source.ref))) {
    refuse('cast_plan_invalid', 'Invalid cast plan source.');
  }
  if (!exact(plan.payment, ['ap', 'mana', 'classPayment', 'atomic']) ||
      !int(plan.payment.ap, 0, 20) || !int(plan.payment.mana, 0, 10000) ||
      (plan.payment.classPayment !== null && !plain(plan.payment.classPayment))) {
    refuse('cast_plan_invalid', 'Invalid cast plan payment.');
  }
  if (plan.payment.atomic !== true) {
    refuse('cast_plan_partial_forbidden', 'Cast payment must be single and atomic.');
  }
  if (!exact(plan.revalidation, ['recheckTargetsAtCommit', 'onInvalidTarget', 'partialResolution']) ||
      plan.revalidation.recheckTargetsAtCommit !== true ||
      !INVALID_TARGET_POLICIES.includes(plan.revalidation.onInvalidTarget)) {
    refuse('cast_plan_invalid', 'Invalid cast plan revalidation policy.');
  }
  if (plan.revalidation.partialResolution !== false) {
    refuse('cast_plan_partial_forbidden', 'Partial resolution is not allowed in cast-plan:v1.');
  }
  if (!exact(plan.consent, ['sourceOwner', 'gmConfirmation', 'targetConsent']) ||
      !['required', 'gm-creature'].includes(plan.consent.sourceOwner) ||
      plan.consent.gmConfirmation !== 'required' ||
      !CONSENT_MODES.includes(plan.consent.targetConsent)) {
    refuse('cast_plan_invalid', 'Invalid cast plan consent policy.');
  }
  if (!Array.isArray(plan.targets) || !plan.targets.length) {
    refuse('cast_plan_invalid', 'Cast plan must declare at least one target slot.');
  }
  const slotIds = new Set();
  for (let i = 0; i < plan.targets.length; i++) {
    const slot = plan.targets[i];
    if (!exact(slot, ['slotId', 'role', 'restriction', 'rangeType', 'rangeFeet', 'actorKinds', 'enforceRange', 'ref']) ||
        typeof slot.slotId !== 'string' || !KEY.test(slot.slotId) || slotIds.has(slot.slotId) ||
        !TARGET_ROLES.includes(slot.role) ||
        !['enemy', 'ally', 'any', 'self'].includes(slot.restriction) ||
        (slot.rangeType !== null && typeof slot.rangeType !== 'string') ||
        (slot.rangeFeet !== null && !int(slot.rangeFeet, 0, 300)) ||
        !Array.isArray(slot.actorKinds) || (slot.role !== 'tile' && !slot.actorKinds.length) ||
        slot.actorKinds.some(k => !['creature', 'character'].includes(k)) ||
        typeof slot.enforceRange !== 'boolean' ||
        (slot.ref !== null && !plain(slot.ref))) {
      refuse('cast_plan_invalid', 'Invalid cast plan target slot.');
    }
    slotIds.add(slot.slotId);
  }
  // B33: the healing slot of a two-target split cast may name one other allied PC, with exact target consent required.
  const pcSlots = plan.targets.filter(slot => slot.ref && slot.ref.kind === 'character');
  if (plan.targets.length > 1 && (plan.consent.targetConsent === 'refused-split-pc' ||
      pcSlots.some(slot => !(plan.capability === authored.TWO_TARGET_CAPABILITY && slot.role === 'healing' && slot.restriction === 'ally')))) {
    refuse('two_target_character_consent_ruling_required', 'Only an allied player character in the healing slot may join a two-target cast, and that owner must consent.');
  }
  if (plan.targets.length > 1 && pcSlots.length && plan.consent.targetConsent !== 'required') {
    refuse('cast_plan_invalid', 'A split cast with an allied player character requires exact target consent.');
  }
  if (!Array.isArray(plan.rolls)) {
    refuse('cast_plan_invalid', 'Invalid cast plan rolls.');
  }
  const rollIds = new Set();
  for (let i = 0; i < plan.rolls.length; i++) {
    const r = plan.rolls[i];
    if (!exact(r, ['rollId', 'targetSlotId', 'formula', 'recorded']) ||
        typeof r.rollId !== 'string' || !KEY.test(r.rollId) || rollIds.has(r.rollId) ||
        !slotIds.has(r.targetSlotId) ||
        (r.formula !== null && typeof r.formula !== 'string') ||
        (r.recorded !== null && !plain(r.recorded))) {
      refuse('cast_plan_invalid', 'Invalid cast plan roll entry.');
    }
    rollIds.add(r.rollId);
  }
  if (plan.alternateOutcomes !== null) {
    const alt = plan.alternateOutcomes;
    if (!exact(alt, ['kind', 'branches', 'selectedBranch', 'outcome', 'gate']) ||
        !ALT_OUTCOME_KINDS.includes(alt.kind) ||
        !Array.isArray(alt.branches) || !alt.branches.length ||
        (alt.selectedBranch !== null && typeof alt.selectedBranch !== 'string') ||
        (alt.outcome !== null && !plain(alt.outcome)) ||
        (alt.gate !== null && !plain(alt.gate))) {
      refuse('cast_plan_invalid', 'Invalid cast plan alternate outcomes.');
    }
  }
  if (!Array.isArray(plan.timedEffects)) {
    refuse('cast_plan_invalid', 'Invalid cast plan timedEffects.');
  }
  const timedIds = new Set();
  for (let i = 0; i < plan.timedEffects.length; i++) {
    const te = plan.timedEffects[i];
    if (!exact(te, ['effectId', 'targetSlotId', 'condition', 'timing', 'appliesOn']) ||
        typeof te.effectId !== 'string' || !KEY.test(te.effectId) || timedIds.has(te.effectId) ||
        !slotIds.has(te.targetSlotId) || !plain(te.condition) || !plain(te.timing) ||
        !['always', 'failed-save', 'crit-hit'].includes(te.appliesOn)) {
      refuse('cast_plan_invalid', 'Invalid cast plan timed effect.');
    }
    timedIds.add(te.effectId);
  }
  if (!Array.isArray(plan.effects) || !plan.effects.length) {
    refuse('cast_plan_invalid', 'Cast plan must declare at least one effect.');
  }
  const compIds = new Set();
  for (let i = 0; i < plan.effects.length; i++) {
    const ef = plan.effects[i];
    if (!exact(ef, ['componentId', 'targetSlotId', 'kind', 'damageTypes', 'rollId', 'timedEffectId']) ||
        typeof ef.componentId !== 'string' || !ef.componentId || compIds.has(ef.componentId) ||
        !slotIds.has(ef.targetSlotId) || typeof ef.kind !== 'string' || !ef.kind ||
        !Array.isArray(ef.damageTypes) ||
        (ef.rollId !== null && !rollIds.has(ef.rollId)) ||
        (ef.timedEffectId !== null && !timedIds.has(ef.timedEffectId))) {
      refuse('cast_plan_invalid', 'Invalid cast plan effect link.');
    }
    compIds.add(ef.componentId);
  }
  return true;
}

function buildTargetConsentForEffect(terms, sourceKind, targetKind) {
  if (targetKind !== 'character') return 'none';
  const consent = authoredEffect.pcConsent(terms, sourceKind);
  if (!consent.ok) refuse(consent.code, consent.message);
  if (consent.a5) return 'none';
  return consent.acceptanceRequired ? 'required' : 'designatable';
}

/** Builds a cast-plan:v1 from a canonical admitted definition. */
function planFromDefinition(definition, options) {
  if (!plain(definition)) refuse('cast_plan_definition_invalid', 'Definition object required.');
  const opts = plain(options) ? options : {};
  const cap = capabilityFromDefinition(definition);
  const sourceKind = opts.sourceKind || 'character';
  const price = plain(definition.resourceCost) ? definition.resourceCost : { actionPoints: 0, mana: 0 };
  const payment = {
    ap: Number.isSafeInteger(price.actionPoints) ? price.actionPoints : 0,
    mana: Number.isSafeInteger(price.mana) ? price.mana : 0,
    classPayment: definition.classPayment ? clone(definition.classPayment) : null,
    atomic: true
  };
  let targets = [];
  let rolls = [];
  let alternateOutcomes = null;
  let timedEffects = [];
  let effects = [];
  let targetConsent = 'none';
  let onInvalidTarget = 'refuse';

  if (cap === authored.TWO_TARGET_CAPABILITY) {
    const dmg = definition.effects.damage;
    const heal = definition.effects.healing;
    targets = [
      {
        slotId: 'damage',
        role: 'damage',
        restriction: dmg.targeting.restriction,
        rangeType: dmg.targeting.rangeType || null,
        rangeFeet: dmg.targeting.rangeFeet,
        actorKinds: ['creature'],
        enforceRange: true,
        ref: null
      },
      {
        slotId: 'healing',
        role: 'healing',
        restriction: heal.targeting.restriction,
        rangeType: heal.targeting.rangeType || null,
        rangeFeet: heal.targeting.rangeFeet,
        actorKinds: heal.targeting.restriction === 'ally' ? ['creature', 'character'] : ['creature'],
        enforceRange: true,
        ref: null
      }
    ];
    rolls = [
      { rollId: 'damage', targetSlotId: 'damage', formula: dmg.formula, recorded: null },
      { rollId: 'healing', targetSlotId: 'healing', formula: heal.formula, recorded: null }
    ];
    if (opts.targetKind === 'character' && heal.targeting.restriction === 'ally') targetConsent = 'required';
    if (definition.effects.condition && definition.timing) {
      timedEffects = [{
        effectId: 'rider',
        targetSlotId: 'damage',
        condition: clone(definition.effects.condition),
        timing: clone(definition.timing),
        appliesOn: 'always'
      }];
    }
    effects = [
      {
        componentId: 'effects:damage',
        targetSlotId: 'damage',
        kind: 'damage',
        damageTypes: (dmg.damageTypes || []).slice(),
        rollId: 'damage',
        timedEffectId: timedEffects.length ? 'rider' : null
      },
      {
        componentId: 'effects:healing',
        targetSlotId: 'healing',
        kind: 'healing',
        damageTypes: [],
        rollId: 'healing',
        timedEffectId: null
      }
    ];
    onInvalidTarget = 'owner_reapproval_required';
  } else if (cap === authored.EFFECT_CAPABILITY) {
    const terms = authoredEffect.termsFor(definition);
    const t = definition.targeting;
    const creatureOnly = terms.condition.kind === 'periodic' || !!terms.save || !!terms.critGate || !!definition.classPayment;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: t.restriction,
      rangeType: t.rangeType || null,
      rangeFeet: t.rangeFeet,
      actorKinds: creatureOnly ? ['creature'] : ['creature', 'character'],
      enforceRange: false,
      ref: null
    }];
    if (terms.direct) {
      rolls = [{ rollId: 'direct', targetSlotId: 'target', formula: terms.direct.formula, recorded: null }];
    }
    if (terms.save) {
      alternateOutcomes = {
        kind: 'rider-save',
        branches: saveBranch.branches(terms.save),
        selectedBranch: null,
        outcome: null,
        gate: clone(terms.save)
      };
    } else if (terms.critGate) {
      alternateOutcomes = {
        kind: 'crit-gate',
        branches: ['crit', 'non-crit'],
        selectedBranch: null,
        outcome: null,
        gate: clone(terms.critGate)
      };
    }
    timedEffects = [{
      effectId: 'condition',
      targetSlotId: 'target',
      condition: clone(terms.condition),
      timing: clone(terms.timing),
      appliesOn: terms.save ? 'failed-save' : terms.critGate ? 'crit-hit' : 'always'
    }];
    effects = terms.direct ? [{
      componentId: 'effects:direct',
      targetSlotId: 'target',
      kind: terms.direct.kind,
      damageTypes: (terms.direct.damageTypes || []).slice(),
      rollId: 'direct',
      timedEffectId: 'condition'
    }] : [{
      componentId: 'effects:condition',
      targetSlotId: 'target',
      kind: 'effect',
      damageTypes: [],
      rollId: null,
      timedEffectId: 'condition'
    }];
    if (opts.targetKind === 'character') {
      targetConsent = buildTargetConsentForEffect(terms, sourceKind, 'character');
    }
  } else if (cap === authored.OUTCOME_CAPABILITY) {
    const t = definition.targeting;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: t.restriction,
      rangeType: t.rangeType || null,
      rangeFeet: t.rangeFeet,
      actorKinds: ['creature'],
      enforceRange: false,
      ref: null
    }];
    alternateOutcomes = {
      kind: 'random-outcome',
      branches: (definition.outcomeTable.branches || []).map(b => b.branchId),
      selectedBranch: null,
      outcome: null,
      gate: clone(definition.outcomeTable.spec)
    };
    effects = [{
      componentId: 'outcome',
      targetSlotId: 'target',
      kind: 'outcome',
      damageTypes: [],
      rollId: null,
      timedEffectId: null
    }];
  } else if (cap === authored.CONDITION_CAPABILITY) {
    const t = definition.targeting;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: t.restriction,
      rangeType: t.rangeType || null,
      rangeFeet: t.rangeFeet,
      actorKinds: ['creature', 'character'],
      enforceRange: false,
      ref: null
    }];
    timedEffects = [{
      effectId: 'condition',
      targetSlotId: 'target',
      condition: clone(definition.effect),
      timing: clone(definition.timing),
      appliesOn: 'always'
    }];
    effects = [{
      componentId: 'effect',
      targetSlotId: 'target',
      kind: 'condition',
      damageTypes: [],
      rollId: null,
      timedEffectId: 'condition'
    }];
    targetConsent = opts.targetKind === 'character' ? 'designatable' : 'none';
  } else if (cap === authored.CHANNELED_CAPABILITY) {
    const terms = authoredChanneled.termsFor(definition);
    const t = definition.targeting;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: t.restriction,
      rangeType: t.rangeType || null,
      rangeFeet: t.rangeFeet,
      actorKinds: ['creature'],
      enforceRange: true,
      ref: null
    }];
    timedEffects = [{
      effectId: 'channel',
      targetSlotId: 'target',
      condition: clone(terms.tickEffect),
      timing: clone(terms.timing),
      appliesOn: 'always'
    }];
    effects = [{
      componentId: 'tickEffect',
      targetSlotId: 'target',
      kind: 'channeled',
      damageTypes: (terms.tickEffect.damageTypes || []).slice(),
      rollId: null,
      timedEffectId: 'channel'
    }];
  } else if (cap === authored.AREA_CAPABILITY) {
    const t = definition.targeting;
    targets = [{
      slotId: 'area_0',
      role: 'area',
      restriction: t.restriction,
      rangeType: 'ranged',
      rangeFeet: t.rangeFeet,
      actorKinds: ['creature'],
      enforceRange: true,
      ref: null
    }];
    rolls = [{ rollId: 'shared', targetSlotId: 'area_0', formula: definition.effect.formula, recorded: null }];
    effects = [{
      componentId: 'effect',
      targetSlotId: 'area_0',
      kind: definition.effect.kind,
      damageTypes: (definition.effect.damageTypes || []).slice(),
      rollId: 'shared',
      timedEffectId: null
    }];
    onInvalidTarget = 'owner_reapproval_required';
  } else if (cap === authoredSummon.CAPABILITY) {
    const terms = authoredSummon.termsFor(definition);
    const t = definition.targeting || { rangeFeet: 30 };
    targets = [{
      slotId: 'placement',
      role: 'tile',
      restriction: 'any',
      rangeType: 'ranged',
      rangeFeet: Number.isSafeInteger(t.rangeFeet) ? t.rangeFeet : 30,
      actorKinds: [],
      enforceRange: true,
      ref: null
    }];
    effects = [{
      componentId: 'summon',
      targetSlotId: 'placement',
      kind: 'summon',
      damageTypes: [],
      rollId: null,
      timedEffectId: null
    }];
  } else if (cap === authoredTransform.CAPABILITY) {
    const terms = authoredTransform.termsFor(definition);
    const t = definition.targeting || { restriction: 'self', rangeFeet: 0 };
    const actorKinds = terms.targetPolicy === 'self' ? ['character', 'creature'] : ['creature'];
    targets = [{
      slotId: 'target',
      role: 'transform',
      restriction: t.restriction || (terms.targetPolicy === 'self' ? 'self' : terms.targetPolicy === 'willing' ? 'ally' : 'enemy'),
      rangeType: t.rangeType || null,
      rangeFeet: Number.isSafeInteger(t.rangeFeet) ? t.rangeFeet : 0,
      actorKinds: actorKinds,
      enforceRange: terms.targetPolicy !== 'self',
      ref: null
    }];
    if (terms.save) {
      alternateOutcomes = {
        kind: 'transform-save',
        branches: ['saved', 'failed'],
        selectedBranch: null,
        outcome: null,
        gate: clone(terms.save)
      };
    }
    effects = [{
      componentId: 'transform',
      targetSlotId: 'target',
      kind: 'transform',
      damageTypes: [],
      rollId: null,
      timedEffectId: null
    }];
  } else if (cap === authoredTransform.GRANTED_ABILITY_CAPABILITY) {
    const t = definition.targeting || { restriction: 'enemy', rangeFeet: 5 };
    const eff = definition.effect || { kind: 'damage', formula: '1d6', damageTypes: [] };
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: t.restriction || 'enemy',
      rangeType: t.rangeType || null,
      rangeFeet: Number.isSafeInteger(t.rangeFeet) ? t.rangeFeet : 5,
      actorKinds: ['creature'],
      enforceRange: false,
      ref: null
    }];
    rolls = [{ rollId: 'direct', targetSlotId: 'target', formula: eff.formula || null, recorded: null }];
    effects = [{
      componentId: 'effect',
      targetSlotId: 'target',
      kind: eff.kind,
      damageTypes: (eff.damageTypes || []).slice(),
      rollId: 'direct',
      timedEffectId: null
    }];
  } else {
    const t = definition.targeting || { restriction: 'any', rangeFeet: null };
    const eff = definition.effect || { kind: 'damage', formula: '1d4', damageTypes: [] };
    const save = authored.directSaveOf(definition);
    const targetRoute = definition.targetRoute || 'creature';
    const actorKinds = targetRoute === 'primary-pc-healing' ? ['character'] : t.restriction === 'self' ? ['character'] : ['creature'];
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: t.restriction || 'any',
      rangeType: t.rangeType || null,
      rangeFeet: Number.isSafeInteger(t.rangeFeet) ? t.rangeFeet : null,
      actorKinds,
      enforceRange: t.selectionMethod === 'lowest_health',
      ref: null
    }];
    rolls = [{ rollId: 'direct', targetSlotId: 'target', formula: eff.formula || null, recorded: null }];
    if (save) {
      alternateOutcomes = {
        kind: 'direct-save',
        branches: directSave.BRANCHES.slice(),
        selectedBranch: null,
        outcome: null,
        gate: clone(save)
      };
    }
    effects = [{
      componentId: 'effect',
      targetSlotId: 'target',
      kind: eff.kind,
      damageTypes: (eff.damageTypes || []).slice(),
      rollId: 'direct',
      timedEffectId: null
    }];
    if (targetRoute === 'primary-pc-healing' && t.restriction !== 'self') {
      targetConsent = 'required';
    }
  }

  const plan = {
    version: PLAN_VERSION,
    capability: cap,
    source: { kind: sourceKind, ref: null },
    payment,
    targets,
    rolls,
    alternateOutcomes,
    consent: {
      sourceOwner: sourceKind === 'creature' ? 'gm-creature' : 'required',
      gmConfirmation: 'required',
      targetConsent
    },
    timedEffects,
    effects,
    revalidation: {
      recheckTargetsAtCommit: true,
      onInvalidTarget,
      partialResolution: false
    }
  };
  if (opts.validate !== false) validateCastPlan(plan);
  return deepFreeze(plan);
}

/** Builds a cast-plan:v1 from an owner approval (and optional definition/branch/targetPolicy context). */
function planFromApproval(approval, options) {
  if (!plain(approval) || !plain(approval.spell) || !plain(approval.source)) {
    refuse('cast_plan_approval_invalid', 'Approval object required.');
  }
  const opts = plain(options) ? options : {};
  const cap = capabilityFromApproval(approval);
  const price = plain(approval.price) ? approval.price : { ap: 0, mana: 0 };
  const payment = {
    ap: Number.isSafeInteger(price.ap) ? price.ap : 0,
    mana: Number.isSafeInteger(price.mana) ? price.mana : 0,
    classPayment: approval.classPayment ? clone(approval.classPayment) : null,
    atomic: true
  };
  let targets = [];
  let rolls = [];
  let alternateOutcomes = null;
  let timedEffects = [];
  let effects = [];
  let targetConsent = 'none';
  let onInvalidTarget = 'refuse';

  if (cap === authored.TWO_TARGET_CAPABILITY) {
    const terms = approval.twoTargetTerms;
    if (!plain(terms) || !plain(terms.damage) || !plain(terms.healing)) {
      refuse('cast_plan_approval_invalid', 'Two-target terms required.');
    }
    const rawTargets = Array.isArray(approval.targets) ? approval.targets : [];
    const dmgRef = rawTargets[0] ? clone(rawTargets[0]) : null;
    const healRef = rawTargets[1] ? clone(rawTargets[1]) : null;
    targets = [
      {
        slotId: 'damage',
        role: 'damage',
        restriction: terms.damage.targeting.restriction,
        rangeType: terms.damage.targeting.rangeType || null,
        rangeFeet: terms.damage.targeting.rangeFeet,
        actorKinds: ['creature'],
        enforceRange: true,
        ref: dmgRef
      },
      {
        slotId: 'healing',
        role: 'healing',
        restriction: terms.healing.targeting.restriction,
        rangeType: terms.healing.targeting.rangeType || null,
        rangeFeet: terms.healing.targeting.rangeFeet,
        actorKinds: terms.healing.targeting.restriction === 'ally' ? ['creature', 'character'] : ['creature'],
        enforceRange: true,
        ref: healRef
      }
    ];
    rolls = [
      { rollId: 'damage', targetSlotId: 'damage', formula: terms.damage.formula, recorded: approval.rolls && approval.rolls.damage ? clone(approval.rolls.damage) : null },
      { rollId: 'healing', targetSlotId: 'healing', formula: terms.healing.formula, recorded: approval.rolls && approval.rolls.healing ? clone(approval.rolls.healing) : null }
    ];
    if (terms.condition && terms.timing) {
      timedEffects = [{
        effectId: 'rider',
        targetSlotId: 'damage',
        condition: clone(terms.condition),
        timing: clone(terms.timing),
        appliesOn: 'always'
      }];
    }
    effects = [
      {
        componentId: 'effects:damage',
        targetSlotId: 'damage',
        kind: 'damage',
        damageTypes: (terms.damage.damageTypes || []).slice(),
        rollId: 'damage',
        timedEffectId: timedEffects.length ? 'rider' : null
      },
      {
        componentId: 'effects:healing',
        targetSlotId: 'healing',
        kind: 'healing',
        damageTypes: [],
        rollId: 'healing',
        timedEffectId: null
      }
    ];
    if (healRef && healRef.kind === 'character') targetConsent = 'required';
    onInvalidTarget = 'owner_reapproval_required';
  } else if (cap === authored.EFFECT_CAPABILITY) {
    const terms = approval.effectTerms;
    if (!plain(terms) || !plain(terms.condition) || !plain(terms.timing)) {
      refuse('cast_plan_approval_invalid', 'Effect bundle terms required.');
    }
    const defT = opts.definition && opts.definition.targeting ? opts.definition.targeting : null;
    const creatureOnly = terms.condition.kind === 'periodic' || !!terms.save || !!terms.critGate || !!approval.classPayment;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: defT && defT.restriction ? defT.restriction : 'any',
      rangeType: defT && defT.rangeType ? defT.rangeType : null,
      rangeFeet: defT && Number.isSafeInteger(defT.rangeFeet) ? defT.rangeFeet : null,
      actorKinds: creatureOnly ? ['creature'] : ['creature', 'character'],
      enforceRange: false,
      ref: approval.target ? clone(approval.target) : null
    }];
    if (terms.direct) {
      rolls = [{ rollId: 'direct', targetSlotId: 'target', formula: terms.direct.formula, recorded: approval.roll ? clone(approval.roll) : null }];
    }
    if (terms.save) {
      alternateOutcomes = {
        kind: 'rider-save',
        branches: saveBranch.branches(terms.save),
        selectedBranch: typeof opts.branch === 'string' ? opts.branch : null,
        outcome: null,
        gate: clone(terms.save)
      };
    } else if (terms.critGate) {
      alternateOutcomes = {
        kind: 'crit-gate',
        branches: ['crit', 'non-crit'],
        selectedBranch: approval.roll ? (authoredEffect.isCriticalRoll(approval.roll) ? 'crit' : 'non-crit') : null,
        outcome: null,
        gate: clone(terms.critGate)
      };
    }
    timedEffects = [{
      effectId: 'condition',
      targetSlotId: 'target',
      condition: clone(terms.condition),
      timing: clone(terms.timing),
      appliesOn: terms.save ? 'failed-save' : terms.critGate ? 'crit-hit' : 'always'
    }];
    effects = terms.direct ? [{
      componentId: 'effects:direct',
      targetSlotId: 'target',
      kind: terms.direct.kind,
      damageTypes: (terms.direct.damageTypes || []).slice(),
      rollId: 'direct',
      timedEffectId: 'condition'
    }] : [{
      componentId: 'effects:condition',
      targetSlotId: 'target',
      kind: 'effect',
      damageTypes: [],
      rollId: null,
      timedEffectId: 'condition'
    }];
    targetConsent = buildTargetConsentForEffect(terms, approval.source.kind, approval.target && approval.target.kind);
  } else if (cap === authored.OUTCOME_CAPABILITY) {
    const defT = opts.definition && opts.definition.targeting ? opts.definition.targeting : null;
    const branch = approval.chosenBranch;
    const branches = opts.definition && opts.definition.outcomeTable && Array.isArray(opts.definition.outcomeTable.branches)
      ? opts.definition.outcomeTable.branches.map(b => b.branchId)
      : (branch ? [branch.branchId] : ['branch']);
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: defT && defT.restriction ? defT.restriction : 'any',
      rangeType: defT && defT.rangeType ? defT.rangeType : null,
      rangeFeet: defT && Number.isSafeInteger(defT.rangeFeet) ? defT.rangeFeet : null,
      actorKinds: ['creature'],
      enforceRange: false,
      ref: approval.target ? clone(approval.target) : null
    }];
    if (approval.roll) {
      rolls = [{
        rollId: 'branch',
        targetSlotId: 'target',
        formula: branch && branch.effect ? branch.effect.formula : null,
        recorded: clone(approval.roll)
      }];
    }
    alternateOutcomes = {
      kind: 'random-outcome',
      branches,
      selectedBranch: branch ? branch.branchId : null,
      outcome: approval.outcome ? clone(approval.outcome) : null,
      gate: opts.definition && opts.definition.outcomeTable ? clone(opts.definition.outcomeTable.spec) : null
    };
    effects = [{
      componentId: 'outcome',
      targetSlotId: 'target',
      kind: branch && branch.effect ? branch.effect.kind : 'outcome',
      damageTypes: branch && branch.effect && Array.isArray(branch.effect.damageTypes) ? branch.effect.damageTypes.slice() : [],
      rollId: approval.roll ? 'branch' : null,
      timedEffectId: null
    }];
  } else if (cap === authored.CONDITION_CAPABILITY) {
    const terms = approval.conditionTerms || { conditionKey: 'stunned', timing: approval.resolution && approval.resolution.timing };
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: 'any',
      rangeType: null,
      rangeFeet: null,
      actorKinds: ['creature', 'character'],
      enforceRange: false,
      ref: approval.target ? clone(approval.target) : null
    }];
    timedEffects = [{
      effectId: 'condition',
      targetSlotId: 'target',
      condition: { kind: 'stunned' },
      timing: clone(terms.timing || { expiryPolicy: 'gm-manual', durationText: 'GM removes', gmNote: '' }),
      appliesOn: 'always'
    }];
    effects = [{
      componentId: 'effect',
      targetSlotId: 'target',
      kind: 'condition',
      damageTypes: [],
      rollId: null,
      timedEffectId: 'condition'
    }];
    targetConsent = approval.target && approval.target.kind === 'character'
      ? (opts.targetPolicy ? 'required' : 'designatable')
      : 'none';
  } else if (cap === authored.CHANNELED_CAPABILITY) {
    const terms = approval.channelTerms;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: 'any',
      rangeType: null,
      rangeFeet: terms && terms.channel ? terms.channel.rangeFeet : null,
      actorKinds: ['creature'],
      enforceRange: true,
      ref: approval.target ? clone(approval.target) : null
    }];
    timedEffects = [{
      effectId: 'channel',
      targetSlotId: 'target',
      condition: clone(terms.tickEffect),
      timing: clone(terms.timing),
      appliesOn: 'always'
    }];
    effects = [{
      componentId: 'tickEffect',
      targetSlotId: 'target',
      kind: 'channeled',
      damageTypes: (terms.tickEffect.damageTypes || []).slice(),
      rollId: null,
      timedEffectId: 'channel'
    }];
  } else if (cap === authored.AREA_CAPABILITY) {
    const rawTargets = Array.isArray(approval.targets) ? approval.targets : [];
    const areaT = approval.areaTerms || { restriction: 'any', rangeFeet: null };
    targets = rawTargets.map((tRef, idx) => ({
      slotId: 'area_' + idx,
      role: 'area',
      restriction: areaT.restriction || 'any',
      rangeType: areaT.rangeFeet === 0 ? 'self_centered' : 'ranged',
      rangeFeet: Number.isSafeInteger(areaT.rangeFeet) ? areaT.rangeFeet : null,
      actorKinds: ['creature'],
      enforceRange: true,
      ref: clone(tRef)
    }));
    rolls = approval.roll ? [{
      rollId: 'shared',
      targetSlotId: targets[0].slotId,
      formula: approval.roll.reading || null,
      recorded: clone(approval.roll)
    }] : [];
    effects = targets.map(slot => ({
      componentId: 'effect:' + slot.slotId,
      targetSlotId: slot.slotId,
      kind: approval.spell.kind,
      damageTypes: (approval.spell.damageTypes || []).slice(),
      rollId: approval.roll ? 'shared' : null,
      timedEffectId: null
    }));
    onInvalidTarget = 'owner_reapproval_required';
  } else if (cap === classEffect.CAPABILITY) {
    const terms = approval.effectTerms;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: 'any',
      rangeType: null,
      rangeFeet: null,
      actorKinds: ['creature'],
      enforceRange: false,
      ref: approval.target ? clone(approval.target) : null
    }];
    rolls = approval.roll ? [{ rollId: 'direct', targetSlotId: 'target', formula: terms.direct ? terms.direct.formula : null, recorded: clone(approval.roll) }] : [];
    if (terms && terms.save) {
      alternateOutcomes = {
        kind: 'rider-save',
        branches: classEffect.branches(terms),
        selectedBranch: typeof opts.branch === 'string' ? opts.branch : null,
        outcome: null,
        gate: clone(terms.save)
      };
    }
    if (terms && terms.condition) {
      timedEffects = [{
        effectId: 'rider',
        targetSlotId: 'target',
        condition: clone(terms.condition),
        timing: clone(terms.timing || { expiryPolicy: 'gm-manual', durationText: 'GM removes', gmNote: '' }),
        appliesOn: terms.save ? 'failed-save' : 'always'
      }];
    }
    effects = [{
      componentId: 'effects:direct',
      targetSlotId: 'target',
      kind: terms && terms.direct ? terms.direct.kind : 'damage',
      damageTypes: (approval.spell.damageTypes || []).slice(),
      rollId: approval.roll ? 'direct' : null,
      timedEffectId: timedEffects.length ? 'rider' : null
    }];
  } else if (cap === authoredSummon.CAPABILITY) {
    const terms = approval.summonTerms || {};
    targets = [{
      slotId: 'placement',
      role: 'tile',
      restriction: 'any',
      rangeType: 'ranged',
      rangeFeet: Number.isSafeInteger(terms.placementRangeFeet) ? terms.placementRangeFeet : 30,
      actorKinds: [],
      enforceRange: true,
      ref: approval.placement ? clone(approval.placement) : null
    }];
    effects = [{
      componentId: 'summon',
      targetSlotId: 'placement',
      kind: 'summon',
      damageTypes: [],
      rollId: null,
      timedEffectId: null
    }];
  } else if (cap === authoredTransform.CAPABILITY) {
    const terms = approval.transformTerms || {};
    targets = [{
      slotId: 'target',
      role: 'transform',
      restriction: terms.targetPolicy === 'self' ? 'self' : terms.targetPolicy === 'willing' ? 'ally' : 'enemy',
      rangeType: null,
      rangeFeet: null,
      actorKinds: terms.targetPolicy === 'self' ? ['character', 'creature'] : ['creature'],
      enforceRange: false,
      ref: approval.target ? clone(approval.target) : null
    }];
    if (terms.save) {
      alternateOutcomes = {
        kind: 'transform-save',
        branches: ['saved', 'failed'],
        selectedBranch: typeof opts.branch === 'string' ? opts.branch : null,
        outcome: null,
        gate: clone(terms.save)
      };
    }
    effects = [{
      componentId: 'transform',
      targetSlotId: 'target',
      kind: 'transform',
      damageTypes: [],
      rollId: null,
      timedEffectId: null
    }];
  } else if (cap === authoredTransform.GRANTED_ABILITY_CAPABILITY) {
    const defT = opts.definition && opts.definition.targeting ? opts.definition.targeting : null;
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction: defT && defT.restriction ? defT.restriction : 'enemy',
      rangeType: defT && defT.rangeType ? defT.rangeType : null,
      rangeFeet: defT && Number.isSafeInteger(defT.rangeFeet) ? defT.rangeFeet : 5,
      actorKinds: ['creature'],
      enforceRange: false,
      ref: approval.target ? clone(approval.target) : null
    }];
    rolls = approval.roll ? [{ rollId: 'direct', targetSlotId: 'target', formula: approval.roll.reading || null, recorded: clone(approval.roll) }] : [];
    effects = [{
      componentId: 'effect',
      targetSlotId: 'target',
      kind: approval.spell.kind || 'damage',
      damageTypes: (approval.spell.damageTypes || []).slice(),
      rollId: approval.roll ? 'direct' : null,
      timedEffectId: null
    }];
  } else {
    const defT = opts.definition && opts.definition.targeting ? opts.definition.targeting : null;
    const isSelf = approval.target && sameRef(approval.source, approval.target);
    const restriction = defT && defT.restriction ? defT.restriction : (isSelf ? 'self' : 'any');
    const save = approval.saveTerms || (opts.definition ? authored.directSaveOf(opts.definition) : null);
    targets = [{
      slotId: 'target',
      role: 'primary',
      restriction,
      rangeType: defT && defT.rangeType ? defT.rangeType : null,
      rangeFeet: defT && Number.isSafeInteger(defT.rangeFeet) ? defT.rangeFeet : null,
      actorKinds: approval.target && approval.target.kind === 'character' ? ['character'] : ['creature'],
      enforceRange: !!(defT && defT.selectionMethod === 'lowest_health'),
      ref: approval.target ? clone(approval.target) : null
    }];
    rolls = approval.roll ? [{
      rollId: 'direct',
      targetSlotId: 'target',
      formula: approval.roll.reading || null,
      recorded: clone(approval.roll)
    }] : [];
    if (save) {
      alternateOutcomes = {
        kind: 'direct-save',
        branches: directSave.BRANCHES.slice(),
        selectedBranch: typeof opts.branch === 'string' ? opts.branch : null,
        outcome: null,
        gate: clone(save)
      };
    }
    effects = [{
      componentId: 'effect',
      targetSlotId: 'target',
      kind: approval.spell.kind,
      damageTypes: (approval.spell.damageTypes || []).slice(),
      rollId: approval.roll ? 'direct' : null,
      timedEffectId: null
    }];
    if (authored.isFormula(approval) && approval.target && approval.target.kind === 'character' && !isSelf && approval.spell.kind === 'healing') {
      targetConsent = 'required';
    }
  }

  const plan = {
    version: PLAN_VERSION,
    capability: cap,
    source: { kind: approval.source.kind, ref: clone(approval.source) },
    payment,
    targets,
    rolls,
    alternateOutcomes,
    consent: {
      sourceOwner: approval.source.kind === 'creature' ? 'gm-creature' : 'required',
      gmConfirmation: 'required',
      targetConsent
    },
    timedEffects,
    effects,
    revalidation: {
      recheckTargetsAtCommit: true,
      onInvalidTarget,
      partialResolution: false
    }
  };
  if (opts.validate !== false) validateCastPlan(plan);
  return deepFreeze(plan);
}

const planHash = plan => sha256Hex(canonical(plan));

/**
 * Re-checks all target slots against live room state before approval or commit.
 * On routes with `onInvalidTarget === 'owner_reapproval_required'` at `stage === 'commit'`,
 * any invalid target fails atomically with `owner_reapproval_required` (zero cost, zero effects,
 * retained rolls, fresh approval required). Hidden targets omit `'hidden'`, names, and token IDs.
 */
function recheckTargets(plan, probe) {
  if (!plain(plan) || !plain(probe)) {
    return { ok: false, code: 'cast_plan_invalid', reason: 'Cast plan and probe are required.', invalidSlotId: null, cause: 'invalid_input' };
  }
  const stage = probe.stage === 'commit' ? 'commit' : 'approval';
  const commitReapprove = stage === 'commit' && plan.revalidation && plan.revalidation.onInvalidTarget === 'owner_reapproval_required';

  const failTarget = (slotId, approvalCode, commitReason, approvalReason, cause) => ({
    ok: false,
    code: commitReapprove ? 'owner_reapproval_required' : approvalCode,
    reason: commitReapprove ? commitReason : approvalReason,
    invalidSlotId: slotId,
    cause
  });

  const pcSlots = plan.targets.filter(slot => slot.ref && slot.ref.kind === 'character');
  if (plan.targets.length > 1 && (plan.consent.targetConsent === 'refused-split-pc' ||
      pcSlots.some(slot => !(plan.capability === authored.TWO_TARGET_CAPABILITY && slot.role === 'healing' && slot.restriction === 'ally')))) {
    const invalid = pcSlots.find(slot => !(plan.capability === authored.TWO_TARGET_CAPABILITY && slot.role === 'healing' && slot.restriction === 'ally')) || pcSlots[0];
    return {
      ok: false,
      code: 'two_target_character_consent_ruling_required',
      reason: 'Only an allied player character in the healing slot may join a two-target cast, and that owner must consent.',
      invalidSlotId: invalid?.slotId || null,
      cause: 'split_pc_consent_unsettled'
    };
  }

  let sourceLocated = null;
  if (plan.source.ref) {
    try {
      sourceLocated = probe.locate(plan.source.ref);
    } catch (err) {
      return {
        ok: false,
        code: err.code || 'actor_not_found',
        reason: err.message || 'Source actor could not be located.',
        invalidSlotId: null,
        cause: 'source_missing'
      };
    }
  }

  const seenRefs = new Set();
  for (let i = 0; i < plan.targets.length; i++) {
    const slot = plan.targets[i];
    if (slot.role === 'tile') {
      const pos = slot.ref;
      if (!pos || typeof pos.mapId !== 'string' || !pos.mapId || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
        return failTarget(slot.slotId, 'invalid_placement', 'A valid placement tile on the map is required.', 'Valid placement tile required.', 'tile_missing');
      }
      continue;
    }
    const tRef = slot.ref;
    if (!tRef) {
      return failTarget(slot.slotId, 'authored_target_mismatch', 'A selected target is missing before confirmation — nothing was applied or spent; owner must review and re-approve.', 'Target selection required.', 'target_missing');
    }
    if (!slot.actorKinds.includes(tRef.kind)) {
      return failTarget(slot.slotId, 'authored_target_mismatch', 'A selected target is no longer an eligible actor type before confirmation — nothing was applied or spent; owner must review and re-approve.', 'Target actor type is not supported on this route.', 'target_kind_mismatch');
    }
    if (plan.source.ref && sameRef(plan.source.ref, tRef) && slot.restriction !== 'self') {
      return failTarget(slot.slotId, 'authored_target_mismatch', 'Target cannot equal caster before confirmation — nothing was applied or spent; owner must review and re-approve.', 'Damage and healing components must name distinct targets.', 'source_as_target');
    }
    const refHash = sha256Hex(canonical(tRef));
    if (seenRefs.has(refHash)) {
      return failTarget(slot.slotId, 'duplicate_target_actor', 'Selected targets must be distinct before confirmation — nothing was applied or spent; owner must review and re-approve.', 'Damage and healing components must name two distinct creature targets.', 'duplicate_target_actor');
    }
    seenRefs.add(refHash);

    if (plan.source.ref && tRef.mapId !== plan.source.ref.mapId) {
      return failTarget(slot.slotId, 'cross_map_target', 'A selected target is no longer on the same map before confirmation — nothing was applied or spent; owner must review and re-approve.', 'Target must be on the caster’s map.', 'cross_map_target');
    }

    let located = null;
    try {
      located = probe.locate(tRef);
    } catch (err) {
      const code = err && err.code ? err.code : 'actor_not_found';
      return failTarget(slot.slotId, code, 'One of the selected targets is no longer available before confirmation — nothing was applied or spent; owner must review and re-approve.', err.message || 'Target actor is no longer present.', 'target_unavailable');
    }

    if (typeof probe.isHidden === 'function' && probe.isHidden(located.token)) {
      // Privacy-safe wording: never reveal 'hidden', target names, or token IDs.
      return failTarget(slot.slotId, 'actor_not_found', 'One of the selected targets is no longer available before confirmation — nothing was applied or spent; owner must review and re-approve.', 'Target actor is unavailable.', 'target_unavailable');
    }

    if (['enemy', 'ally'].includes(slot.restriction) && typeof probe.relationshipOf === 'function' && plan.source.ref && !sameRef(plan.source.ref, tRef)) {
      const rel = probe.relationshipOf(plan.source.ref, tRef);
      if (rel !== slot.restriction) {
        const label = slot.role === 'damage' ? 'Damage' : slot.role === 'healing' ? 'Healing' : 'Target';
        const wanted = slot.restriction === 'enemy' ? 'an enemy' : 'an ally';
        return failTarget(
          slot.slotId,
          'target_relationship_mismatch',
          `${label} target is no longer marked as ${wanted}; owner must review and re-approve.`,
          `${label} component targets ${slot.restriction === 'enemy' ? 'enemies' : 'allies'} only.`,
          'relationship_mismatch'
        );
      }
    }

    if (slot.enforceRange && Number.isSafeInteger(slot.rangeFeet) && slot.rangeFeet > 0 && typeof probe.distanceFeet === 'function' && sourceLocated) {
      if (typeof probe.hasPosition === 'function' && (!probe.hasPosition(sourceLocated.token) || !probe.hasPosition(located.token))) {
        return failTarget(slot.slotId, 'manual_targeting_geometry_required', 'Actor positions unavailable to verify component ranges before confirmation.', 'Valid square-grid token positions required to verify per-component ranges.', 'geometry_unavailable');
      }
      const dist = probe.distanceFeet(sourceLocated.token, located.token);
      if (!Number.isFinite(dist)) {
        return failTarget(slot.slotId, 'manual_targeting_geometry_required', 'Actor positions unavailable to verify component ranges before confirmation.', 'Valid square-grid token positions required to verify per-component ranges.', 'geometry_unavailable');
      }
      if (dist > slot.rangeFeet + 1e-6) {
        const label = slot.role === 'damage' ? 'Damage' : slot.role === 'healing' ? 'Healing' : 'Target';
        return failTarget(
          slot.slotId,
          'target_out_of_range',
          `${label} target moved out of ${slot.rangeFeet} ft range (${Math.round(dist * 10) / 10} ft) before confirmation — nothing was applied or spent; owner must re-approve.`,
          `${label} target is ${Math.round(dist * 10) / 10} ft away, beyond the ${slot.rangeFeet} ft range.`,
          'out_of_range'
        );
      }
    }
  }

  return { ok: true, code: null, reason: null, invalidSlotId: null, cause: null };
}

/**
 * Computes the canonical post-commit event descriptors that agree 1:1 with O1
 * (`committedTriggers.js` whole/component/outcome occurrences + `actorConsequences.js` concentrationChecks).
 */
function expectedPostCommitKinds(plan, options) {
  validateCastPlan(plan);
  const opts = plain(options) ? options : {};
  const kinds = [];
  const cap = plan.capability;
  const isWholeImmediateCap = cap === authored.CAPABILITY || cap === authored.FORMULA_CAPABILITY ||
    cap === authored.HEALTH_CAPABILITY || cap === authored.DETERMINISTIC_CAPABILITY ||
    cap === 'p9-spell:v1' || cap === authored.FLOW_CAPABILITY;

  if (cap === authored.OUTCOME_CAPABILITY) {
    const effKind = plan.effects[0] ? plan.effects[0].kind : null;
    if (effKind === 'damage') kinds.push('immediate-damage');
    else if (effKind === 'healing') kinds.push('immediate-healing');
    kinds.push('random-outcome');
  } else if (isWholeImmediateCap && plan.targets.length === 1 && plan.targets[0].role === 'primary') {
    const effKind = plan.effects[0] ? plan.effects[0].kind : null;
    if (effKind === 'damage') kinds.push('immediate-damage');
    else if (effKind === 'healing') kinds.push('immediate-healing');
  }
  if (opts.watchedDamage === true && plan.source.kind === 'character' &&
      (cap === authored.EFFECT_CAPABILITY || isWholeImmediateCap) &&
      plan.effects.some(e => e.kind === 'damage' && (e.componentId === 'effects:direct' || e.componentId === 'effect'))) {
    kinds.push('component-immediate-damage');
  }
  if (opts.triggersConcentration === true) {
    kinds.push('concentration-check');
  }
  return kinds;
}

function postCommitEvents(plan, context) {
  validateCastPlan(plan);
  const ctx = plain(context) ? context : {};
  const receipt = ctx.receipt;
  if (!plain(receipt) || !Array.isArray(receipt.actors)) {
    refuse('cast_plan_receipt_invalid', 'Committed receipt required to derive post-commit events.');
  }
  const events = [];
  const cap = plan.capability;
  const isOutcome = cap === authored.OUTCOME_CAPABILITY;
  const isWholeImmediateCap = cap === authored.CAPABILITY || cap === authored.FORMULA_CAPABILITY ||
    cap === authored.HEALTH_CAPABILITY || cap === authored.DETERMINISTIC_CAPABILITY ||
    cap === 'p9-spell:v1' || cap === authored.FLOW_CAPABILITY;
  const beforeByActor = plain(ctx.beforeByActor) ? ctx.beforeByActor : {};

  // 1. Whole-spell immediate-damage / immediate-healing (matches committedTriggers.occurrenceOf)
  if ((isWholeImmediateCap || isOutcome) && plan.targets.length === 1 && plan.targets[0].ref) {
    const targetRef = plan.targets[0].ref;
    const effKind = plan.effects[0] ? plan.effects[0].kind : null;
    const entry = receipt.actors.find(a => sameRef(a.ref, targetRef));
    if (entry && (effKind === 'damage' || effKind === 'healing')) {
      const targetKey = sha256Hex(canonical(targetRef));
      const before = beforeByActor[targetKey] || null;
      const after = entry.finalResources && entry.finalResources.hp ? entry.finalResources.hp : null;
      const rollTotal = plan.rolls[0] && plan.rolls[0].recorded ? plan.rolls[0].recorded.total : null;
      let adjudicatedAmount = receipt.adjudication ? receipt.adjudication.finalAmount : null;
      if (plan.alternateOutcomes && plan.alternateOutcomes.kind === 'direct-save' && receipt.adjudication) {
        try {
          const parsed = JSON.parse(receipt.adjudication.chosenResult);
          adjudicatedAmount = directSave.appliedAmount(plan.alternateOutcomes.gate, parsed.branch, adjudicatedAmount);
        } catch (_) {
          adjudicatedAmount = null;
        }
      }
      const kind = effKind === 'damage' ? 'immediate-damage' : 'immediate-healing';
      const evidence = before && after
        ? (effKind === 'damage'
          ? { proposedTotal: rollTotal, adjudicatedAmount, baseHpLost: before.current - after.current, tempHpAbsorbed: before.temp - after.temp }
          : { proposedTotal: rollTotal, adjudicatedAmount, hpRestored: after.current - before.current })
        : { proposedTotal: rollTotal, adjudicatedAmount };
      events.push({
        eventKind: kind,
        scope: 'whole-spell',
        source: clone(plan.source.ref),
        target: clone(targetRef),
        evidence,
        definitionId: receipt.adjudication ? receipt.adjudication.definitionId : null
      });
    }
  }

  // 2. Random-outcome event (matches committedTriggers.outcomeOccurrenceOf)
  if (isOutcome && plan.targets.length === 1 && plan.targets[0].ref) {
    const targetRef = plan.targets[0].ref;
    const entry = receipt.actors.find(a => sameRef(a.ref, targetRef));
    if (entry && plan.alternateOutcomes && plan.alternateOutcomes.outcome) {
      events.push({
        eventKind: 'random-outcome',
        scope: 'whole-spell',
        source: clone(plan.source.ref),
        target: clone(targetRef),
        mechanic: plan.alternateOutcomes.outcome.mechanic || null,
        selectedBranch: plan.alternateOutcomes.selectedBranch,
        definitionId: receipt.adjudication ? receipt.adjudication.definitionId : null
      });
    }
  }

  // 3. Component-level immediate-damage watch (matches committedTriggers.componentOccurrenceOf)
  if (ctx.componentWatch && Array.isArray(ctx.componentResults) && plan.source.kind === 'character') {
    const watch = ctx.componentWatch;
    const matched = ctx.componentResults.filter(r => r && r.componentId === watch.componentId && r.kind === 'damage');
    if (matched.length === 1) {
      const res = matched[0];
      events.push({
        eventKind: 'component-immediate-damage',
        scope: 'component',
        componentId: watch.componentId,
        wizardKey: watch.wizardKey,
        source: clone(res.source),
        target: clone(res.target),
        evidence: {
          proposedTotal: res.proposedAmount,
          adjudicatedAmount: res.adjudicatedAmount,
          baseHpLost: res.baseHpLost,
          tempHpAbsorbed: res.tempHpAbsorbed
        },
        definitionId: res.definition ? res.definition.definitionId : null
      });
    }
  }

  // 4. Concentration checks (matches actorConsequences.stage concentrationChecks)
  if (Array.isArray(receipt.concentrationChecks) && receipt.concentrationChecks.length) {
    receipt.concentrationChecks.forEach(check => {
      events.push({
        eventKind: 'concentration-check',
        scope: 'channel-continuity',
        caster: clone(check.caster),
        target: clone(check.target),
        recordId: check.recordId,
        spellName: check.spellName,
        damageTaken: check.damageTaken,
        concentrationDC: check.concentrationDC !== undefined ? check.concentrationDC : null,
        dcType: check.dcType !== undefined ? check.dcType : null
      });
    });
  } else if (Array.isArray(ctx.activeChannels) && ctx.activeChannels.length) {
    const seen = new Set();
    receipt.actors.forEach(actor => {
      const key = sha256Hex(canonical(actor.ref));
      const before = beforeByActor[key];
      const after = actor.finalResources && actor.finalResources.hp ? actor.finalResources.hp : null;
      if (!before || !after) return;
      const hpLost = (before.current + before.temp) - (after.current + after.temp);
      if (hpLost <= 0) return;
      ctx.activeChannels.forEach(cond => {
        if (!conditionProfile.isChanneledTick(cond) || seen.has(cond.recordId)) return;
        if (!conditionProfile.sameRef(actor.ref, cond.sourceActor)) return;
        seen.add(cond.recordId);
        events.push({
          eventKind: 'concentration-check',
          scope: 'channel-continuity',
          caster: clone(actor.ref),
          target: clone(cond.target),
          recordId: cond.recordId,
          spellName: cond.name,
          damageTaken: hpLost,
          concentrationDC: cond.concentrationDC !== undefined ? cond.concentrationDC : null,
          dcType: cond.dcType !== undefined ? cond.dcType : null
        });
      });
    });
  }

  return events;
}

module.exports = {
  PLAN_VERSION,
  POST_COMMIT_EVENT_KINDS,
  CONSENT_MODES,
  ALT_OUTCOME_KINDS,
  TARGET_ROLES,
  INVALID_TARGET_POLICIES,
  PlanError,
  validateCastPlan,
  planFromDefinition,
  planFromApproval,
  planHash,
  recheckTargets,
  expectedPostCommitKinds,
  postCommitEvents
};
