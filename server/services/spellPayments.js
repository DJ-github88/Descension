/** Original P9: named source-owned class payment adapter and owner approvals.
 * A P9 request is authorized only against the reviewed server-held definition table
 * (`p9AbilityDefinitions`): exact id/hash/name/kind/damage types, AP/mana price, dice,
 * formula reading and typed class payment. Catalogue-pinned spells are refused first.
 * The approved typed result is bound here to the exact owner-approved outcome.
 */
const actors = require('./actorConsequences');

const { fail, keys, own, clone, hash } = actors;
const classResourceRuntime = require('../shared/services/classResourceRuntime');
const ELEMENTS = classResourceRuntime.ELEMENTS;
const PITCHES = classResourceRuntime.PITCHES;
const THRESHOLDS = classResourceRuntime.MARTYR_THRESHOLDS;
const CAPABILITY = 'p9-spell:v1';
const hunterFlow = require('../shared/services/hunterFlow');
// One server-held table authorizes both the Minstrel specs and every other reviewed P9 definition.
const p9Definitions = require('./p9AbilityDefinitions');
const APPROVED_MINSTREL_SPELLS = p9Definitions.specsForClass('minstrel');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const approvals = new WeakMap();
const condition = require('../shared/services/authoredCondition');
const effect = require('../shared/services/authoredEffect');
const authoredChanneled = require('../shared/services/authoredChanneled');
const classEffect = require('../shared/services/classEffect');
const saveBranch = require('../shared/services/saveBranch');
// Direct-damage save (handoff/direct-damage-save/CONTRACT.md): one GM-recorded save on the only part of a single-target immediate damage spell.
const directSave = require('../shared/services/directSave');
const randomOutcome = require('../shared/services/randomOutcome');
const damageSettlement = require('../shared/services/damageSettlement');
const itemEligibility = require('../shared/services/itemAbilityEligibility');
const spellMaterialPolicy = require('../shared/services/spellMaterialPolicy');
const privateHoldings = require('./privateHoldings');
const targetResolver = require('../shared/services/targetResolver');
const chainPolicy = require('../shared/services/chainPropagationPolicy');
const chainPropagation = require('../shared/services/chainPropagation');
const authoredTransform = (() => {
  try { return require('../shared/services/authoredTransform'); } catch (_) { return { isFormAbility: () => false }; }
})();
// Closed (withdrawn/declined/re-approval) IDs are never silently re-registered.
const closedApprovals = new WeakMap();
const closedDetails = new WeakMap();
const int = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const text = (value, max = 200) => typeof value === 'string' && value.length > 0 && value.length <= max;
function withRuntimeErrors(fn) {
  try {
    return fn();
  } catch (error) {
    fail(error.code || 'invalid_class_payment', error.message);
  }
}

function validateValue(domain, value) {
  return withRuntimeErrors(() => classResourceRuntime.validateValue(domain, value));
}
function validatePrice(domain, price) {
  return withRuntimeErrors(() => classResourceRuntime.validatePrice(domain, price));
}
function validateMinstrelSpellApproval(approval) {
  const spec = APPROVED_MINSTREL_SPELLS[approval.spell.definitionId];
  if (!spec) {fail('unsupported_spell_definition');}
  if (approval.spell.definitionHash !== spec.definitionHash || approval.spell.name !== spec.name ||
      approval.spell.kind !== spec.kind || hash(approval.spell.damageTypes) !== hash(spec.damageTypes)) {
    fail('invalid_spell_approval');
  }
  if (approval.price.ap !== spec.price.ap || approval.price.mana !== spec.price.mana) {
    fail('invalid_spell_approval');
  }
  if (!approval.classPayment || approval.classPayment.domain !== 'musicalNotes') {
    fail('invalid_spell_approval');
  }
  if (hash(approval.classPayment.price) !== hash(spec.classPrice)) {
    fail('class_payment_mismatch');
  }
  if (approval.roll.dice.length !== spec.dice.length ||
      spec.dice.some((group, index) => approval.roll.dice[index].sides !== group.sides || approval.roll.dice[index].faces.length !== group.count)) {
    fail('invalid_spell_approval');
  }
  if (spec.constantRule === 'zero' && approval.roll.constant !== 0) {fail('invalid_spell_approval');}
  if (spec.constantRule === 'spirit_score' && (!int(approval.roll.constant, 0, 1000) || !/^1d8 \+ spirit → 1d8(?: [+-] \d+)? \(SPI score\)$/.test(approval.roll.reading))) {
    fail('invalid_spell_approval');
  }
  return spec;
}
/** Typed price conservation: uses the exact shared runtime `evaluateCast` calculation
 * so preview and settlement always agree on affordability, caps/floors, and after-state. */
function conserve(domain, before, after, price, options = {}) {
  return withRuntimeErrors(() => classResourceRuntime.conserve(domain, before, after, price, options));
}
function publicValue(domain, value) {
  return withRuntimeErrors(() => classResourceRuntime.publicValue(domain, value));
}
function home(token) {
  const stored = token?.state?.classPayment;
  if (stored === undefined || stored === null) {return null;}
  if (stored.version !== 1) {fail('unsupported_actor_contract');}
  validateValue(stored.domain, stored.value);
  return { domain: stored.domain, value: stored.value };
}
function validateHomeShape(value, allowNull) {
  if (value === null && allowNull) {return null;}
  keys(value, ['domain', 'value']);
  validateValue(value.domain, value.value);
  return value;
}
function validateEntry(payment) {
  if (!payment || typeof payment !== 'object' || Array.isArray(payment)) {fail('invalid_class_payment');}
  if (payment.mode === 'sync') {
    keys(payment, ['mode', 'before', 'after']);
    if (!own(payment, 'before') || !own(payment, 'after')) {fail('invalid_class_payment');}
    validateHomeShape(payment.before, true); validateHomeShape(payment.after, false);
    const adapter = classResourceRuntime.getSignedAdapter(payment.after.domain);
    const beforeAdapter = payment.before ? classResourceRuntime.getSignedAdapter(payment.before.domain) : null;
    if (payment.after.domain === 'hunterFlow' || payment.before?.domain === 'hunterFlow') {
      fail('invalid_class_payment', 'Hunter Flow cannot be set by client sync; it updates only through approved Flow actions or encounter reset.');
    }
    if (!adapter?.allowClientSync || (beforeAdapter && !beforeAdapter.allowClientSync)) {
      fail('invalid_class_payment', `${adapter?.label || payment.after.domain} cannot be set by client sync.`);
    }
  } else if (payment.mode === 'spell') {
    keys(payment, ['mode', 'domain', 'approvalHash']);
    if (!classResourceRuntime.getSignedAdapter(payment.domain)) {fail('unsupported_class_payment');}
    if (!/^[0-9a-f]{64}$/.test(payment.approvalHash || '')) {fail('invalid_class_payment');}
  } else if (payment.mode === 'event') {
    keys(payment, ['mode', 'domain', 'event', 'before', 'after']);
    if (!own(payment, 'before') || !own(payment, 'after') || !own(payment, 'event')) {fail('invalid_class_payment');}
    const adapter = classResourceRuntime.getSignedAdapter(payment.domain);
    if (!adapter) {fail('unsupported_class_payment');}
    const effectiveBefore = payment.before === null
      ? (typeof adapter.defaultHome === 'function' ? adapter.defaultHome() : fail('invalid_class_payment'))
      : validateValue(payment.domain, payment.before);
    validateValue(payment.domain, payment.after);
    const evaluated = withRuntimeErrors(() => classResourceRuntime.evaluateEarningEvent(payment.domain, { before: effectiveBefore, event: payment.event }));
    if (!evaluated?.ok || hash(evaluated.after) !== hash(payment.after)) {fail('class_payment_mismatch');}
  } else if (payment.mode === 'recovery') {
    keys(payment, ['mode', 'domain', 'recovery', 'before', 'after']);
    if (!own(payment, 'before') || !own(payment, 'after') || !own(payment, 'recovery')) {fail('invalid_class_payment');}
    const adapter = classResourceRuntime.getSignedAdapter(payment.domain);
    if (!adapter) {fail('unsupported_class_payment');}
    const effectiveBefore = payment.before === null
      ? (typeof adapter.defaultHome === 'function' ? adapter.defaultHome() : fail('invalid_class_payment'))
      : validateValue(payment.domain, payment.before);
    validateValue(payment.domain, payment.after);
    const evaluated = withRuntimeErrors(() => classResourceRuntime.evaluateRecoveryEvent(payment.domain, { before: effectiveBefore, recovery: payment.recovery }));
    if (!evaluated?.ok || hash(evaluated.after) !== hash(payment.after)) {fail('class_payment_mismatch');}
  } else {fail('invalid_class_payment');}
  return payment;
}
/** Exact actor whose owner must approve a beneficial PC target. Two-target approvals name their allies in `targets[1]`. */
function consentTargetRef(approval) {
  if (!approval) return null;
  if (require('../shared/services/authoredAbility').isTwoTarget(approval)) return approval.targets?.[1] || null;
  return approval.target || null;
}
function validateRoll(roll, deterministic = false) {
  keys(roll, ['mode', 'dice', 'constant', 'total', 'reading']);
  if (!(deterministic ? roll.mode === 'deterministic' : ['digital', 'physical'].includes(roll.mode)) || !Array.isArray(roll.dice) || (deterministic ? roll.dice.length !== 0 : !roll.dice.length) || roll.dice.length > 8 ||
    !Number.isSafeInteger(roll.constant) || Math.abs(roll.constant) > 10000 || !text(roll.reading, 300)) {fail('invalid_spell_approval');}
  let total = roll.constant;
  for (const group of roll.dice) {
    keys(group, ['sides', 'faces']);
    if (!int(group.sides, 2, 100) || !Array.isArray(group.faces) || !group.faces.length || group.faces.length > 50 || group.faces.some(face => !int(face, 1, group.sides))) {fail('invalid_spell_approval');}
    total += group.faces.reduce((sum, face) => sum + face, 0);
  }
  if (roll.total !== total) {fail('invalid_spell_approval');}
  return roll;
}
function validateApprovalShape(approval, creature = false) {
  const bundle = effect.isEffect(approval), composed = classEffect.isClassEffect(approval);
  const channeled = authoredChanneled.isChanneled(approval);
  const authored = require('../shared/services/authoredAbility');
  const formula = authored.isFormula(approval), area = authored.isArea(approval), chain = authored.isChain(approval), twoTarget = authored.isTwoTarget(approval);
  if (area) {
    if (creature) fail('unsupported_source_route');
    if (!authored.isAreaRollProcedureApproved()) fail('area_roll_procedure_unapproved', authored.AREA_ROLL_UNAPPROVED_REASON);
    keys(approval, ['version', 'roomId', 'approvalId', 'actionEpoch', 'baseCommitSequence', 'source', 'targets', 'areaTerms', 'areaOrigin', 'areaTarget', 'areaRollProcedure', 'spell', 'roll', 'rollAttributes', 'formulaSourceRevision', 'formulaSourceHash', 'price', 'classPayment', 'triggerOfferId', 'itemGrant', 'materials']);
    if (approval.triggerOfferId !== undefined && !/^[0-9a-f]{64}$/.test(approval.triggerOfferId)) {fail('invalid_spell_approval');}
  if (!creature && area && approval.itemGrant !== undefined) {
    if (!authored.isAuthored(approval.spell) || !itemEligibility.validateItemGrantShape(approval.itemGrant).ok) {fail('invalid_spell_approval');}
  }
    if (approval.version !== 1 || !text(approval.roomId) || !UUID.test(approval.approvalId || '') || !text(approval.actionEpoch) || !int(approval.baseCommitSequence) ||
      actors.bytes(approval) > 32768 || !authored.isAuthored(approval.spell) || approval.areaRollProcedure !== authored.AREA_ROLL_PROCEDURE) fail('invalid_spell_approval');
    const shape = approval.areaTerms?.aoeShape;
    if (shape === 'line') {
      keys(approval.areaTerms, ['kind', 'aoeShape', 'lengthFeet', 'widthFeet', 'rangeFeet', 'maxTargets', 'restriction']);
      if (approval.spell.kind !== 'damage' ||
        approval.areaTerms.kind !== 'area' || !int(approval.areaTerms.lengthFeet, 5, 120) || approval.areaTerms.lengthFeet % 5 !== 0 ||
        !int(approval.areaTerms.widthFeet, 5, 20) || approval.areaTerms.widthFeet % 5 !== 0 ||
        !int(approval.areaTerms.rangeFeet, 1, 300) || !int(approval.areaTerms.maxTargets, 1, authored.MAX_AREA_TARGETS) || !['any', 'ally', 'enemy'].includes(approval.areaTerms.restriction)) {
        fail('invalid_spell_approval');
      }
      if (!approval.areaOrigin || !approval.areaTarget) fail('invalid_spell_approval');
      keys(approval.areaOrigin, ['x', 'y']);
      keys(approval.areaTarget, ['x', 'y']);
      if (![approval.areaOrigin.x, approval.areaOrigin.y, approval.areaTarget.x, approval.areaTarget.y].every(v => typeof v === 'number' && Number.isFinite(v))) {
        fail('invalid_spell_approval');
      }
    } else if (shape === 'cone') {
      // X04: the caster centre is the apex; the authored rangeFeet is the cone reach and the
      // aperture is the signed 90°. areaOrigin is carried so the server can prove the apex.
      keys(approval.areaTerms, ['kind', 'aoeShape', 'rangeFeet', 'maxTargets', 'restriction']);
      if (approval.areaTerms.kind !== 'area' || !int(approval.areaTerms.rangeFeet, 1, 300) ||
        !int(approval.areaTerms.maxTargets, 1, authored.MAX_AREA_TARGETS) || !['any', 'ally', 'enemy'].includes(approval.areaTerms.restriction)) {
        fail('invalid_spell_approval');
      }
      if (!approval.areaOrigin || !approval.areaTarget) fail('invalid_spell_approval');
      keys(approval.areaOrigin, ['x', 'y']);
      keys(approval.areaTarget, ['x', 'y']);
      if (![approval.areaOrigin.x, approval.areaOrigin.y, approval.areaTarget.x, approval.areaTarget.y].every(v => typeof v === 'number' && Number.isFinite(v))) {
        fail('invalid_spell_approval');
      }
    } else {
      if (approval.areaTarget !== undefined) fail('invalid_spell_approval');
      keys(approval.areaTerms, ['kind', 'aoeShape', 'radiusFeet', 'rangeFeet', 'maxTargets', 'restriction']);
      if (approval.areaTerms.kind !== 'area' || shape !== 'circle' || !int(approval.areaTerms.radiusFeet, 5, 60) || approval.areaTerms.radiusFeet % 5 !== 0 ||
        !int(approval.areaTerms.rangeFeet, 1, 300) || !int(approval.areaTerms.maxTargets, 1, authored.MAX_AREA_TARGETS) || !['any', 'ally', 'enemy'].includes(approval.areaTerms.restriction)) fail('invalid_spell_approval');
      if (!approval.areaOrigin) fail('invalid_spell_approval');
      keys(approval.areaOrigin, ['x', 'y']);
      if (typeof approval.areaOrigin.x !== 'number' || !Number.isFinite(approval.areaOrigin.x) || typeof approval.areaOrigin.y !== 'number' || !Number.isFinite(approval.areaOrigin.y)) fail('invalid_spell_approval');
    }
    actors.validateRef(approval.source);
    if (approval.source.kind !== 'character' || approval.source.roomId !== approval.roomId) fail('invalid_spell_approval');
    if (!Array.isArray(approval.targets) || approval.targets.length < 1) fail('invalid_spell_approval');
    if (approval.targets.length > authored.MAX_AREA_TARGETS || approval.targets.length > approval.areaTerms.maxTargets) {
      fail('area_target_capacity_exceeded', 'Technical limit of 8 creature targets (9 actors including source) exceeded; do not truncate.');
    }
    const seenTargets = new Set();
    for (const targetRef of approval.targets) {
      actors.validateRef(targetRef);
      if (hash(targetRef) === hash(approval.source)) fail('source_in_targets');
      if (targetRef.kind !== 'creature') fail('unsupported_area_target_kind');
      if (targetRef.roomId !== approval.roomId || targetRef.mapId !== approval.source.mapId) fail('cross_map_area_target');
      const th = hash(targetRef);
      if (seenTargets.has(th)) fail('duplicate_target_actor');
      seenTargets.add(th);
    }
    if (approval.formulaSourceRevision !== undefined && !int(approval.formulaSourceRevision)) fail('invalid_spell_approval');
    if (approval.formulaSourceHash !== undefined && !/^[0-9a-f]{64}$/.test(approval.formulaSourceHash || '')) fail('invalid_spell_approval');
  } else if (chain) {
    if (creature) fail('unsupported_source_route');
    if (!chainPolicy.approved()) fail('chain_propagation_unapproved', chainPolicy.UNAPPROVED_REASON);
    keys(approval, ['version', 'roomId', 'approvalId', 'actionEpoch', 'baseCommitSequence', 'source', 'targets', 'chainTerms', 'spell', 'roll', 'rollAttributes', 'formulaSourceRevision', 'formulaSourceHash', 'price', 'classPayment', 'triggerOfferId', 'itemGrant', 'materials']);
    if (approval.triggerOfferId !== undefined && !/^[0-9a-f]{64}$/.test(approval.triggerOfferId)) {fail('invalid_spell_approval');}
    if (approval.itemGrant !== undefined) {
      if (!authored.isAuthored(approval.spell) || !itemEligibility.validateItemGrantShape(approval.itemGrant).ok) {fail('invalid_spell_approval');}
    }
    if (approval.version !== 1 || !text(approval.roomId) || !UUID.test(approval.approvalId || '') || !text(approval.actionEpoch) || !int(approval.baseCommitSequence) ||
      actors.bytes(approval) > 32768 || !authored.isAuthored(approval.spell) || approval.classPayment !== null) fail('invalid_spell_approval');
    if (!approval.chainTerms || typeof approval.chainTerms !== 'object' || Array.isArray(approval.chainTerms)) fail('invalid_spell_approval');
    keys(approval.chainTerms, ['primaryRangeFeet', 'restriction', 'method', 'behavior', 'maxJumps', 'hopRangeFeet', 'decayPercent']);
    if (!chainPropagation.validChainSpec(approval.chainTerms).ok) fail('invalid_spell_approval');
    if (!chainPolicy.APPROVED_EFFECT_KINDS.includes(approval.spell.kind)) fail('unsupported_chain_effect', chainPolicy.OUT_OF_SCOPE_REASON);
    actors.validateRef(approval.source);
    if (approval.source.kind !== 'character' || approval.source.roomId !== approval.roomId) fail('invalid_spell_approval');
    if (!Array.isArray(approval.targets) || approval.targets.length < 1) fail('invalid_spell_approval');
    if (approval.targets.length > 1 + approval.chainTerms.maxJumps || approval.targets.length > authored.MAX_CHAIN_TARGETS) {
      fail('chain_target_capacity_exceeded', `Chain runs at most ${authored.MAX_CHAIN_TARGETS} creature targets (the primary plus up to ${chainPolicy.MAX_CHAIN_JUMPS}); do not truncate.`);
    }
    const seenTargets = new Set();
    for (const targetRef of approval.targets) {
      actors.validateRef(targetRef);
      if (hash(targetRef) === hash(approval.source)) fail('source_in_targets');
      if (targetRef.kind !== 'creature') fail('unsupported_area_target_kind');
      if (targetRef.roomId !== approval.roomId || targetRef.mapId !== approval.source.mapId) fail('cross_map_target');
      const th = hash(targetRef);
      if (seenTargets.has(th)) fail('duplicate_target_actor');
      seenTargets.add(th);
    }
    if (approval.formulaSourceRevision !== undefined && !int(approval.formulaSourceRevision)) fail('invalid_spell_approval');
    if (approval.formulaSourceHash !== undefined && !/^[0-9a-f]{64}$/.test(approval.formulaSourceHash || '')) fail('invalid_spell_approval');
  } else if (twoTarget) {
    if (creature) fail('unsupported_source_route');
    keys(approval, ['version', 'roomId', 'approvalId', 'actionEpoch', 'baseCommitSequence', 'source', 'targets', 'twoTargetTerms', 'spell', 'roll', 'rolls', 'price', 'classPayment', 'triggerOfferId', 'itemGrant']);
    if (approval.triggerOfferId !== undefined && !/^[0-9a-f]{64}$/.test(approval.triggerOfferId)) {fail('invalid_spell_approval');}
    if (approval.itemGrant !== undefined) {
      if (!authored.isAuthored(approval.spell) || !itemEligibility.validateItemGrantShape(approval.itemGrant).ok) {fail('invalid_spell_approval');}
    }
    if (approval.version !== 1 || !text(approval.roomId) || !UUID.test(approval.approvalId || '') || !text(approval.actionEpoch) || !int(approval.baseCommitSequence) ||
        actors.bytes(approval) > 32768 || !authored.isAuthored(approval.spell) || approval.roll !== null || approval.classPayment !== null) fail('invalid_spell_approval');
    actors.validateRef(approval.source);
    if (approval.source.kind !== 'character' || approval.source.roomId !== approval.roomId) fail('invalid_spell_approval');
    if (!Array.isArray(approval.targets) || approval.targets.length !== 2) fail('invalid_spell_approval');
    const [dmgRef, healRef] = approval.targets;
    const healRestriction = approval.twoTargetTerms?.healing?.targeting?.restriction;
    for (const targetRef of approval.targets) {
      actors.validateRef(targetRef);
      if (hash(targetRef) === hash(approval.source)) fail('invalid_spell_approval');
      if (targetRef.roomId !== approval.roomId || targetRef.mapId !== approval.source.mapId) fail('invalid_spell_approval');
    }
    // B33 allied-PC consent: damage stays creature-only; the healing slot may name one other allied PC.
    if (dmgRef.kind !== 'creature') fail('invalid_spell_approval');
    if (healRef.kind === 'character') {
      if (healRestriction !== 'ally') fail('two_target_character_consent_ruling_required', 'Only an allied player character may be healed by a two-target cast; other PC targets remain refused.');
    } else if (healRef.kind !== 'creature') {
      fail('invalid_spell_approval');
    }
    if (hash(dmgRef) === hash(healRef)) fail('duplicate_target_actor');
    const hasTwoTargetRider = Object.prototype.hasOwnProperty.call(approval.twoTargetTerms || {}, 'condition') ||
      Object.prototype.hasOwnProperty.call(approval.twoTargetTerms || {}, 'timing');
    keys(approval.twoTargetTerms, hasTwoTargetRider ? ['damage', 'healing', 'condition', 'timing'] : ['damage', 'healing']);
    if (hasTwoTargetRider) {
      if (!approval.twoTargetTerms.condition || typeof approval.twoTargetTerms.condition !== 'object' || Array.isArray(approval.twoTargetTerms.condition) ||
          !['movement', 'stunned'].includes(approval.twoTargetTerms.condition.kind) ||
          !approval.twoTargetTerms.timing || typeof approval.twoTargetTerms.timing !== 'object' || Array.isArray(approval.twoTargetTerms.timing)) {
        fail('invalid_spell_approval');
      }
    }
    keys(approval.rolls, ['damage', 'healing']);
    validateRoll(approval.rolls.damage);
    validateRoll(approval.rolls.healing);
  } else {
    const isFlow = !creature && authored.isHunterFlow(approval);
    const isOutcome = !creature && authored.isOutcome(approval);
    if (creature && authored.isOutcome(approval)) fail('unsupported_source_route');
    keys(approval, ['version', 'roomId', 'approvalId', 'actionEpoch', 'baseCommitSequence', 'source', 'target', 'spell', 'roll', 'price', 'classPayment', ...(isFlow ? ['flowCheck'] : []), ...(isOutcome ? ['outcome', 'chosenBranch'] : []), ...(creature ? ['sourceAuthority', ...(condition.isCondition(approval) || bundle || channeled ? ['resolution'] : [])] : condition.isCondition(approval) ? ['conditionTerms'] : []), ...(bundle ? ['effectTerms'] : []), ...(channeled ? ['channelTerms'] : []), ...(authored.isFormulaBundle(approval) ? ['rollAttributes', 'formulaSourceRevision', 'formulaSourceHash'] : []), ...(composed ? ['effectTerms', 'disclosure', 'rollAttributes'] : []), ...(formula ? ['rollAttributes', 'formulaSourceRevision', 'formulaSourceHash'] : []), ...(authored.isHealth(approval) ? ['rollHealth'] : []), ...(creature ? [] : ['triggerOfferId', 'saveTerms', 'itemGrant', 'materials'])]);
    if (!creature && approval.itemGrant !== undefined) {
      if (!authored.isAuthored(approval.spell) || !itemEligibility.validateItemGrantShape(approval.itemGrant).ok) {fail('invalid_spell_approval');}
    }
    // Direct-damage save: the exact save term of the admitted definition, owner PC -> one creature, plain immediate damage, no class price.
    if (approval.saveTerms !== undefined && (creature || formula || bundle || composed || condition.isCondition(approval) || !authored.isAuthored(approval.spell) ||
      !approval.spell.definitionHash.startsWith(`${authored.CAPABILITY}/`) || approval.spell.kind !== 'damage' || !directSave.validSave(approval.saveTerms) ||
      approval.target?.kind !== 'creature' || approval.classPayment !== null)) {fail('invalid_spell_approval');}
    if (!creature && approval.triggerOfferId !== undefined && !/^[0-9a-f]{64}$/.test(approval.triggerOfferId)) {fail('invalid_spell_approval');}
    if (authored.isHealth(approval)) {
      keys(approval.rollHealth, ['current', 'max']);
      if (!int(approval.rollHealth.current, 0, 100000) || !int(approval.rollHealth.max, 0, 100000) || approval.target?.kind !== 'creature' || approval.classPayment !== null) fail('invalid_spell_approval');
    }
    if (formula && (creature || !authored.isAuthored(approval.spell) ||
      !['creature', 'character'].includes(approval.target?.kind) || (approval.target.kind === 'character' && approval.spell.kind !== 'healing') ||
      !int(approval.formulaSourceRevision) || !/^[0-9a-f]{64}$/.test(approval.formulaSourceHash || ''))) fail('invalid_spell_approval');
    if (approval.version !== 1 || !text(approval.roomId) || !UUID.test(approval.approvalId || '') || !text(approval.actionEpoch) || !int(approval.baseCommitSequence) ||
      actors.bytes(approval) > 32768) {fail('invalid_spell_approval');}
    actors.validateRef(approval.source); actors.validateRef(approval.target);
    if (approval.source.kind !== (creature ? 'creature' : 'character') || approval.source.roomId !== approval.roomId || approval.target.roomId !== approval.roomId ||
      approval.target.mapId !== approval.source.mapId) {fail('invalid_spell_approval');}
  }
  if (creature && approval.materials !== undefined) {
    fail('unsupported_source_route', 'Material component transactions require a primary owner PC source; creature sources remain manual.');
  }
  if (approval.materials !== undefined) {
    const matShape = spellMaterialPolicy.validateMaterialSnapshotShape(approval.materials);
    if (!matShape.ok) fail('invalid_spell_approval', matShape.reason);
  }
  keys(approval.spell, ['definitionId', 'definitionHash', 'name', 'kind', 'damageTypes']);
  const isOutcome = !creature && authored.isOutcome(approval);
  if (!text(approval.spell.definitionId) || !/^(p9-spell:v1|authored-immediate:v[1234]|authored-area:v1|authored-two-target:v1|authored-chain:v1|authored-condition:v1|authored-effect:v1|authored-channeled:v1|class-effect:v1|authored-hunter-flow:v1|authored-outcome:v1)\/[0-9a-f]{64}$/.test(approval.spell.definitionHash || '') || !text(approval.spell.name) ||
    !(twoTarget ? approval.spell.kind === 'two-target' && approval.spell.damageTypes?.length >= 1 : condition.isCondition(approval) ? approval.spell.kind === 'condition' && approval.spell.damageTypes?.length === 0 : bundle ? approval.spell.kind === 'effect' : channeled ? approval.spell.kind === 'channeled' : composed ? approval.spell.kind === 'class-effect' : isOutcome ? approval.spell.kind === 'outcome' && approval.spell.damageTypes?.length === 0 : ['damage', 'healing'].includes(approval.spell.kind)) || !Array.isArray(approval.spell.damageTypes) || approval.spell.damageTypes.length > 8 ||
    approval.spell.damageTypes.some(type => !text(type, 40)) || (approval.spell.kind === 'damage' && !approval.spell.damageTypes.length)) {fail('invalid_spell_approval');}
  if (composed) {
    // M1: the whole composed effect is pinned by a reviewed profile entry; nothing here is taken from the client.
    if (creature) fail('unsupported_creature_target');
    validateRoll(approval.roll);
    checkClassEffectTerms(approval);
  } else if (bundle) {
    // A10: whole-bundle terms; exact equality with the installed definition is checked against the room.
    const saved = approval.effectTerms && Object.hasOwn(approval.effectTerms, 'save');
    const critGated = approval.effectTerms && Object.hasOwn(approval.effectTerms, 'critGate');
    keys(approval.effectTerms, ['direct', 'condition', 'timing', ...(saved ? ['save'] : []), ...(critGated ? ['critGate'] : [])]);
    // Reconciliation gate: the reviewed class-paid composition route never combines with the reviewed save branch or crit gate.
    if (saved && approval.classPayment !== null) fail('unsupported_class_payment_route', 'A typed class payment with a GM-recorded save branch is not a reviewed combination; nothing was registered.');
    if (critGated && saved) fail('invalid_spell_approval');
    if (critGated && approval.classPayment !== null) fail('unsupported_class_payment_route', 'A typed class payment with a critical-hit gated follow-up is not supported; nothing was registered.');
    if (critGated && creature) fail('unsupported_source_route', 'A critical-hit gated follow-up currently requires a primary owner PC source.');
    if (critGated && approval.target.kind !== 'creature') fail('pc_target_crit_gate_unsupported', effect.PC_REFUSALS.pc_target_crit_gate_unsupported);
    if (critGated && (!approval.effectTerms.direct || approval.effectTerms.direct.kind !== 'damage')) fail('invalid_spell_approval');
    if (critGated) {
      keys(approval.effectTerms.critGate, ['trigger', 'source', 'rule']);
      if (approval.effectTerms.critGate.trigger !== 'critical_hit' || approval.effectTerms.critGate.source !== 'effects:direct' || approval.effectTerms.critGate.rule !== 'max-die-face') fail('invalid_spell_approval');
    }
    if ((approval.classPayment !== null && (creature || approval.target.kind !== 'creature')) || (approval.effectTerms.direct === null) !== (approval.roll === null) || !approval.effectTerms.condition || !approval.effectTerms.timing) fail('invalid_spell_approval');
    // Shared GM-recorded save branch: one rider-local "negates" save, owner PC → one creature, with a direct part.
    // Timing is the installed definition's own (manual or a structured target-turn expiry; termsFor equality and the registry check it).
    if (saved && (!saveBranch.validSave(approval.effectTerms.save, ['condition']) || approval.effectTerms.direct === null || ['periodic', 'damageReduction'].includes(approval.effectTerms.condition?.kind))) { fail('invalid_spell_approval'); }
    if (saved && creature) fail('unsupported_source_route', 'A GM-recorded save branch currently requires a primary owner PC source.');
    if (saved && approval.target.kind !== 'creature') fail('pc_target_save_unsupported', effect.PC_REFUSALS.pc_target_save_unsupported);
    if (approval.roll !== null) validateRoll(approval.roll);
    // M5 composition + M4A: an attribute-reading immediate part carries the M4A input disclosure and caster-snapshot binding (owner PC only).
    if (authored.isFormulaBundle(approval) && (creature || !int(approval.formulaSourceRevision) || !/^[0-9a-f]{64}$/.test(approval.formulaSourceHash || '') ||
      !approval.rollAttributes || typeof approval.rollAttributes !== 'object' || Array.isArray(approval.rollAttributes))) fail('invalid_spell_approval');
    if (creature) validateConditionResolution(approval.resolution);
  } else if (condition.isCondition(approval)) {
    if (approval.roll !== null || approval.classPayment !== null) fail('invalid_spell_approval');
    if (creature) validateConditionResolution(approval.resolution);
    else {
      keys(approval.conditionTerms, ['conditionKey', 'timing']);
      if (approval.conditionTerms.conditionKey !== 'stunned' || !approval.conditionTerms.timing) fail('invalid_spell_approval');
    }
  } else if (isOutcome) {
    if (approval.classPayment !== null || approval.target?.kind !== 'creature' || hash(approval.source) === hash(approval.target)) {fail('invalid_spell_approval');}
    try { randomOutcome.validateSettledOutcome(approval.outcome); } catch (err) { fail(err.code || 'invalid_spell_approval', err.message); }
    keys(approval.chosenBranch, ['branchId', 'label', 'matcher', 'effect']);
    if (!approval.chosenBranch.effect || !['damage', 'healing'].includes(approval.chosenBranch.effect.kind) || typeof approval.chosenBranch.effect.formula !== 'string') {
      fail('invalid_spell_approval');
    }
    validateRoll(approval.roll, approval.roll?.mode === 'deterministic');
  } else if (channeled) {
    if (approval.roll !== null || approval.classPayment !== null || approval.target?.kind !== 'creature' || hash(approval.source) === hash(approval.target)) fail('invalid_spell_approval');
    if (!approval.channelTerms || typeof approval.channelTerms !== 'object' || Array.isArray(approval.channelTerms)) fail('invalid_spell_approval');
    keys(approval.channelTerms, ['tickEffect', 'channel', 'timing']);
    if (!approval.channelTerms.tickEffect || !approval.channelTerms.channel || !approval.channelTerms.timing) fail('invalid_spell_approval');
    if (creature) validateConditionResolution(approval.resolution);
  } else if (!twoTarget) validateRoll(approval.roll, authored.isDeterministic(approval));
  if (authored.isHunterFlow(approval)) {
    const flowFaces = hunterFlow.validateFlowCheckRoll(approval.flowCheck);
    if (!approval.classPayment || approval.classPayment.domain !== 'hunterFlow') fail('invalid_spell_approval');
    const flowEval = withRuntimeErrors(() => classResourceRuntime.evaluateCast('hunterFlow', {
      before: approval.classPayment.before,
      price: approval.classPayment.price,
      castInput: approval.flowCheck,
      roll: approval.roll,
      hit: true
    }));
    if (approval.classPayment.after.flow !== flowEval.after.flow) fail('class_payment_mismatch');
    void flowFaces;
  }
  keys(approval.price, ['ap', 'mana']);
  if (!int(approval.price.ap, 0, 100) || !int(approval.price.mana, 0, 10000)) {fail('invalid_spell_approval');}
  if (approval.classPayment !== null) {
    keys(approval.classPayment, ['domain', 'before', 'after', 'price']);
    conserve(approval.classPayment.domain, approval.classPayment.before, approval.classPayment.after, approval.classPayment.price, {
      strictCapacity: bundle,
      castInput: authored.isHunterFlow(approval) ? approval.flowCheck : undefined,
      roll: approval.roll,
      hit: true
    });
  }
  if (!creature && !condition.isCondition(approval) && !bundle && !composed && !area && !chain && !twoTarget && !formula &&
      (approval.classPayment?.domain === 'musicalNotes' || approval.spell.definitionId.startsWith('minstrel_'))) {
    validateMinstrelSpellApproval(approval);
  }
  return approval;
}
function validateApproval(approval) { return validateApprovalShape(approval); }
/** M1: exact equality with the confirmed, hash-pinned class-effect profile (terms, price, typed payment price, disclosure). */
function classEffectEntry(approval) {
  const found = classEffect.profileFor(classEffect.recordHashOf(approval));
  if (!found.ok) fail('class_effect_profile_unavailable', found.reason);
  return found.entry;
}
function checkClassEffectTerms(approval) {
  const entry = classEffectEntry(approval);
  if (approval.spell.definitionId !== entry.spellId || approval.spell.name !== entry.name || hash(approval.spell.damageTypes) !== hash(entry.terms.direct.damageTypes || []) ||
      hash(approval.effectTerms) !== hash(entry.terms) || hash(approval.price) !== hash(entry.price) || hash(approval.disclosure) !== hash(classEffect.disclosure(entry)) ||
      (entry.payment ? approval.classPayment?.domain !== entry.payment.domain || hash(approval.classPayment.price) !== hash(entry.payment.price) : approval.classPayment !== null)) {
    fail('class_effect_terms_mismatch', 'The approval does not match the admitted class-effect profile; nothing was registered.');
  }
  // Review M-1: the roll is exactly the pinned formula read with the owner-attested effective scores.
  if (!classEffect.rollMatches(entry.terms.direct.formula, approval.roll, approval.rollAttributes)) fail('class_effect_roll_mismatch', 'The recorded roll does not match the admitted formula; nothing was registered.');
  if (approval.target.kind !== 'creature' || hash(approval.source) === hash(approval.target)) fail('unsupported_class_effect_target');
  return entry;
}
function validateConditionResolution(resolution) {
  keys(resolution, ['gmConfirmed', 'timing', 'timingNote', 'evidence']);
  if (resolution.gmConfirmed !== true || !text(resolution.timingNote, 300) || !resolution.timingNote.trim() || typeof resolution.evidence !== 'string' || resolution.evidence.length > 2000) fail('invalid_condition_resolution');
}
function validateCreatureApproval(approval, primaryPc = false) {
  validateApprovalShape(approval, true);
  keys(approval.sourceAuthority, ['admissionId', 'associationHash', 'gmUid']);
  const channeled = authoredChanneled.isChanneled(approval);
  if (!UUID.test(approval.sourceAuthority.admissionId || '') || !/^[0-9a-f]{64}$/.test(approval.sourceAuthority.associationHash || '') || !text(approval.sourceAuthority.gmUid) ||
    (!condition.isCondition(approval) && !(effect.isEffect(approval) ? ['character', 'creature'].includes(approval.target.kind) : channeled ? approval.target.kind === 'creature' : approval.target.kind === (primaryPc ? 'character' : 'creature'))) || (hash(approval.source) === hash(approval.target) && (primaryPc || approval.spell.kind !== 'healing')) || approval.classPayment !== null ||
    !(approval.spell.definitionHash.startsWith('authored-immediate:v1/') || condition.isCondition(approval) || effect.isEffect(approval) || channeled)) fail('unsupported_creature_target');
  return approval;
}
/** Temporary pools are counted and spent first (approved creator rule). */
function tempFirst(current, temp, amount) {
  if (![current, temp, amount].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) {fail('invalid_resources');}
  if (amount > current + temp) {fail('insufficient_resources');}
  const fromTemp = Math.min(temp, amount);
  return { current: current - (amount - fromTemp), temp: temp - fromTemp };
}
function sourcePools(token, kind = 'character') {
  const values = actors.resources(token, kind);
  return values;
}
function validPool(pool) {
  if (![pool.current, pool.temp, pool.max].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0) || pool.current > pool.max) fail('invalid_resources');
  return pool;
}
// A6 validation evidence belongs to the existing pending attempt, not a second actor/store.
function selfState(room, approval) {
  if ((condition.isCondition(approval) || effect.isEffect(approval) || authoredChanneled.isChanneled(approval)) && approval.source.kind === 'creature') return hash([approval.source, approval.target].map(ref => { const a = actors.locate(room, ref); return { contract: a.contract, resources: actors.resources(a.token, ref.kind), conditions: a.token.state?.conditions || [] }; }));
  if (approval.source.kind !== 'creature' || !approval.target || hash(approval.source) !== hash(approval.target)) return null;
  const source = actors.locate(room, approval.source);
  return hash({ contract: source.contract, resources: actors.resources(source.token, 'creature'), conditions: source.token.state?.conditions || [] });
}
/** Server-derived source-relative relationship binding for admitted ally/enemy restrictions.
 * Unrestricted/self approvals return null and keep their existing stale-input behavior. */
function relationshipState(room, approval, stage = 'approval') {
  const authored = require('../shared/services/authoredAbility');
  if (!approval?.spell || !(authored.isAuthored(approval.spell) || authored.isFormula(approval) || authored.isArea(approval) || authored.isChain(approval) || authored.isOutcome(approval))) {return null;}
  let sourceToken = null;
  try { sourceToken = actors.locate(room, approval.source).token; } catch (_) {}
  const entry = require('./installedAuthoredAbilities').lookup(room, approval.spell, sourceToken, stage);
  if (authored.isTwoTarget(approval)) {
    const relationships = require('./actorRelationships');
    return hash((approval.targets || []).map(target => [hash(target), relationships.get(room, approval.source, target)]));
  }
  const restriction = entry.canonicalDefinition?.targeting?.restriction;
  if (!['ally', 'enemy'].includes(restriction)) {return null;}
  const targets = Array.isArray(approval.targets) ? approval.targets : [approval.target];
  if (!targets.length || targets.some(target => !target)) {return null;}
  const relationships = require('./actorRelationships');
  return hash(targets.map(target => [hash(target), relationships.get(room, approval.source, target)]));
}
function checkRelationshipRevalidation(room, entry) {
  if (entry.relationshipState === undefined || entry.relationshipState === null) {return;}
  if (relationshipState(room, entry.approval, 'commit') !== entry.relationshipState) {
    fail('owner_reapproval_required', 'The source-relative relationship between the caster and a selected target changed after approval. Nothing was applied or spent. Review the target and approve again.');
  }
}
/** Checks an approval's linked material focus/ingredient requirements against server-authoritative private holdings. */
function checkMaterialRequirements(room, approval, stage = 'approval') {
  if (!Array.isArray(approval?.materials) || approval.materials.length === 0) {
    return null;
  }
  if (approval.source?.kind !== 'character') {
    fail('unsupported_source_route', 'Material component transactions require a primary owner PC source; creature sources remain manual.');
  }
  const shape = spellMaterialPolicy.validateMaterialSnapshotShape(approval.materials);
  if (!shape.ok) {
    fail('invalid_spell_approval', shape.reason);
  }
  if (!spellMaterialPolicy.isMaterialExecutionApproved()) {
    fail('material_policy_unapproved', 'Material component execution policy is not approved.');
  }
  const source = actors.locate(room, approval.source);
  const res = privateHoldings.evaluateForActor(room, approval.source, source.token, approval.materials);
  if (!res.ok) {
    fail('material_requirement_unmet', res.reason, { stage, missing: res.missing || null });
  }
  return res;
}
/** Checks an approval against current authoritative room state. */
function checkAgainstRoom(room, approval, stage = 'approval') {
  require('./catalogueP9Gate').check(room, approval);
  p9Definitions.check(room, approval);
  const authored = require('../shared/services/authoredAbility');
  if (authored.isAuthored(approval.spell) || authored.isFormula(approval) || authored.isArea(approval) || authored.isChain(approval) || authored.isHunterFlow(approval) || authored.isOutcome(approval) || approval.spell.definitionHash.startsWith(`${authored.CAPABILITY}/`)) {
    require('./installedAuthoredAbilities').checkApproval(room, approval, false, stage);
  }
  if (approval.triggerOfferId !== undefined) {require('./committedTriggers').checkOfferApproval(room, approval);}
  actors.assertCanAct(room, approval.source);
  checkMaterialRequirements(room, approval, stage);
  const source = actors.locate(room, approval.source);
  if (authored.isArea(approval) || authored.isChain(approval) || authored.isTwoTarget(approval)) {
    const targets = approval.targets.map(tRef => {
      const t = actors.locate(room, tRef);
      if (targetResolver.isTokenHidden(t.token)) fail('actor_not_found');
      validPool(actors.resources(t.token, tRef.kind).hp);
      return t;
    });
    const pools = sourcePools(source.token, approval.source.kind);
    for (const [pool, key] of [['ap', 'ap'], ['mana', 'mana']]) {
      if (approval.price[key] > 0) tempFirst(pools[pool].current, pools[pool].temp, approval.price[key]);
    }
    if (approval.classPayment) {
      if (hash(home(source.token)) !== hash({ domain: approval.classPayment.domain, value: approval.classPayment.before })) {fail('class_home_required');}
    }
    return { source, targets };
  }
  const target = actors.locate(room, approval.target);
  // Review m-3: a class effect is cast only by a character of the admitted entry's class.
  if (classEffect.isClassEffect(approval) && classEffect.classIdOf(source.token.character?.class) !== classEffectEntry(approval).classId) fail('class_effect_class_mismatch');
  const pools = sourcePools(source.token, approval.source.kind);
  for (const [pool, key] of [['ap', 'ap'], ['mana', 'mana']]) {
    if (approval.price[key] > 0) {if (approval.source.kind === 'creature') validPool(pools[pool]); tempFirst(pools[pool].current, pools[pool].temp, approval.price[key]);}
  }
  if (approval.source.kind === 'creature') { validPool(pools.ap); if (!condition.isCondition(approval)) validPool(actors.resources(target.token, approval.target.kind).hp); }
  else if (hash(approval.source) === hash(approval.target) && !condition.isCondition(approval)) { validPool(actors.resources(target.token, approval.target.kind).hp); }
  if (approval.classPayment) {
    const storedHome = home(source.token);
    const adapter = classResourceRuntime.getSignedAdapter(approval.classPayment.domain);
    const effectiveHome = storedHome === null && typeof adapter?.defaultHome === 'function'
      ? { domain: adapter.domain, value: adapter.defaultHome(source.token) }
      : storedHome;
    if (hash(effectiveHome) !== hash({ domain: approval.classPayment.domain, value: approval.classPayment.before })) {fail('class_home_required');}
  }
  return { source, target };
}
function registry(room) {
  let entries = approvals.get(room);
  if (!entries) {entries = new Map(); approvals.set(room, entries);}
  return entries;
}
function get(room, approvalId) { return approvals.get(room)?.get(approvalId) || null; }
function pendingFor(room, ownerUid, characterId) {
  if (!room || !ownerUid) {return null;}
  return Array.from(approvals.get(room)?.values() || []).find(entry => entry.approval.source.ownerUid === ownerUid &&
    (characterId === undefined || entry.approval.source.characterId === characterId)) || null;
}
function add(room, entry) {
  const entries = registry(room);
  if (entry.approval.source.kind === 'creature' ? listAll(room).some(e => hash(e.approval.source) === hash(entry.approval.source)) : pendingFor(room, entry.approval.source.ownerUid, entry.approval.source.characterId)) {fail('approval_pending');}
  if ((closedApprovals.get(room)?.size || 0) + entries.size >= CLOSED_LIMIT) {fail('approval_capacity');}
  if (entries.size >= 32 || actors.bytes(Array.from(entries.values()).map(value => value.approval).concat(entry.approval)) > 512 * 1024) {fail('approval_capacity');}
  if (entry.relationshipState === undefined) {entry.relationshipState = relationshipState(room, entry.approval);}
  entries.set(entry.approval.approvalId, entry);
  return entry;
}
function invalidatePendingFormApprovals(roomOrState, actorRef) {
  if (!roomOrState || !actorRef) return [];
  const room = approvals.has(roomOrState) ? roomOrState : (gameStateToRoom.get(roomOrState) || roomOrState);
  const map = approvals.get(room);
  if (!map || !map.size) return [];
  const targetHash = hash(actorRef);
  const invalidated = [];
  for (const entry of Array.from(map.values())) {
    if (!entry?.approval || !authoredTransform.isFormAbility(entry.approval)) continue;
    if (hash(entry.approval.source) !== targetHash) continue;
    const approvalId = entry.approval.approvalId;
    const contentHash = entry.contentHash;
    const ownerUid = entry.ownerUid;
    const targetOwnerUid = entry.targetPolicy ? consentTargetRef(entry.approval)?.ownerUid : null;
    close(room, approvalId, 'form_ended_before_confirmation', entry);
    invalidated.push({
      approvalId,
      contentHash,
      ownerUid,
      targetOwnerUid,
      code: 'form_ended_before_confirmation',
      reason: 'form_ended_before_confirmation',
      ruling: 'Transformation ended before GM confirmation; pending form ability closed with no cost or effect applied.'
    });
  }
  return invalidated;
}
function remove(room, approvalId) { return approvals.get(room)?.delete(approvalId) || false; }
function listAll(room) { return Array.from(approvals.get(room)?.values() || []); }
// Closed and consumed IDs are remembered for the whole runtime (never evicted).
// A runtime change resets them, but a new runtime also has a new admission epoch,
// so an old approval is outcome_unknown there and can never be registered again.
const CLOSED_LIMIT = 4096;
function close(room, approvalId, code, reasonOrEvidence = null, maybeReason = null) {
  let closed = closedApprovals.get(room);
  if (!closed) {closed = new Map(); closedApprovals.set(room, closed);}
  const liveEntry = get(room, approvalId);
  if (!closed.has(approvalId) && closed.size + (approvals.get(room)?.size || 0) - (liveEntry ? 1 : 0) >= CLOSED_LIMIT) fail('approval_capacity');
  const evidenceObj = reasonOrEvidence && typeof reasonOrEvidence === 'object' ? reasonOrEvidence : null;
  const entry = liveEntry || (evidenceObj?.approval ? evidenceObj : null);
  const evidence = evidenceObj || liveEntry;
  const rawReason = typeof reasonOrEvidence === 'string' ? reasonOrEvidence
    : (typeof maybeReason === 'string' ? maybeReason : evidenceObj?.reason);
  const exactReason = typeof rawReason === 'string' && rawReason.trim() ? rawReason : null;
  closed.set(approvalId, { code, contentHash: evidence?.contentHash, ownerUid: evidence?.ownerUid, ...(exactReason ? { reason: exactReason } : {}) });
  if (entry || exactReason) {
    let details = closedDetails.get(room);
    if (!details) { details = new Map(); closedDetails.set(room, details); }
    details.set(approvalId, {
      approvalId,
      code,
      reason: exactReason,
      spellName: entry?.approval?.spell?.name || null,
      itemGrant: entry?.approval?.itemGrant ? actors.clone(entry.approval.itemGrant) : null,
      source: entry?.approval?.source ? actors.clone(entry.approval.source) : null,
      closedAt: Date.now()
    });
  }
  return remove(room, approvalId);
}
function closedEntry(room, approvalId) { return closedApprovals.get(room)?.get(approvalId) || null; }
function closedCode(room, approvalId) { return closedEntry(room, approvalId)?.code || null; }
function closedDetail(room, approvalId) {
  const detail = closedDetails.get(room)?.get(approvalId);
  return detail ? actors.clone(detail) : null;
}
function recentClosedForGm(room, limit = 10) {
  const details = closedDetails.get(room);
  if (!details || !details.size || limit <= 0) return [];
  const out = [];
  for (const detail of details.values()) {
    if (detail.code !== 'consumed' && (detail.reason || detail.itemGrant)) {
      out.push(actors.clone(detail));
    }
  }
  return out.slice(-limit);
}
function consumedReceipt(room, approvalId) {
  return actors.ledger(room).receipts.find(receipt => ['owner-approval-gm', 'gm-creature-ability'].includes(receipt.authorization?.kind) && receipt.authorization.proposalId === approvalId) || null;
}
/** GM-visible privacy projection: class values are reduced to public fields. */
function gmProjection(entry) {
  const { approval } = entry;
  return { ...clone(approval), classPayment: approval.classPayment ? { domain: approval.classPayment.domain, price: clone(approval.classPayment.price),
    beforePublic: publicValue(approval.classPayment.domain, approval.classPayment.before), afterPublic: publicValue(approval.classPayment.domain, approval.classPayment.after) } : null };
}
function ownerMember(room, ownerUid) {
  return room.gmId === ownerUid || Array.from(room.players?.values?.() || []).some(player => player.userId === ownerUid);
}
/** Registration window (repair B2): an approval is bound to the commit sequence it
 * was prepared from. Once its receipt could have been pruned (floor above the base),
 * the server can no longer prove non-consumption, so the outcome is unknown. */
function checkWindow(room, approval) {
  const state = actors.ledger(room);
  if (approval.baseCommitSequence < state.replayFloor) {fail('retry_window_expired');}
  if (approval.baseCommitSequence > state.commitSequence) {fail('invalid_spell_approval');}
}
/** Binds a GM command to one pending owner approval (F9.3 step 4). */
function bindCommand(room, player, command, authorization) {
  if (!player.isGM) {fail('forbidden');}
  // Repair B1: only the GM's own direct consequence may consume an owner approval.
  if (authorization?.kind !== 'gm') {fail('approval_requires_gm');}
  keys(command.approval, ['approvalId', 'contentHash']);
  const entry = get(room, command.approval.approvalId);
  if (!entry) {
    const closed = closedCode(room, command.approval.approvalId);
    fail(consumedReceipt(room, command.approval.approvalId) ? 'approval_consumed' : closed ? `approval_${closed}` : 'outcome_unknown');
  }
  if (entry.contentHash !== command.approval.contentHash) {fail('command_id_conflict');}
  const { approval } = entry;
  require('./catalogueP9Gate').check(room, approval);
  p9Definitions.check(room, approval);
  checkRelationshipRevalidation(room, entry);
  checkMaterialRequirements(room, approval, 'commit');
  if (condition.isCondition(approval)) return bindCondition(room, player, command, authorization, entry);
  if (effect.isEffect(approval)) return bindEffect(room, player, command, authorization, entry);
  if (authoredChanneled.isChanneled(approval)) return bindChanneled(room, player, command, authorization, entry);
  if (classEffect.isClassEffect(approval)) return bindClassEffect(room, player, command, authorization, entry);
  const authored = require('../shared/services/authoredAbility');
  if (authored.isHunterFlow(approval)) return bindHunterFlow(room, player, command, authorization, entry);
  if (authored.isOutcome(approval)) return bindOutcome(room, player, command, authorization, entry);
  if (authored.isArea(approval)) return bindArea(room, player, command, authorization, entry);
  if (authored.isChain(approval)) return bindChain(room, player, command, authorization, entry);
  if (authored.isTwoTarget(approval)) return bindTwoTarget(room, player, command, authorization, entry);
  const authoredImmediate = authored.isAuthored(approval.spell) || authored.isFormula(approval);
  const capability = authored.isDeterministic(approval) ? authored.DETERMINISTIC_CAPABILITY : authored.isHealth(approval) ? authored.HEALTH_CAPABILITY : authored.isFormula(approval) ? authored.FORMULA_CAPABILITY : authoredImmediate ? authored.CAPABILITY : CAPABILITY;
  if (authoredImmediate) {
    checkAgainstRoom(room, approval, 'commit');
    if (selfState(room, approval) !== (entry.selfState ?? null)) fail('creature_revalidation_required');
    if (approval.source.kind === 'character' && actors.locate(room, approval.source).token.ownerUserId !== approval.source.ownerUid) {fail('forbidden');}
  }
  if (approval.source.kind === 'creature') {
    validateCreatureApproval(approval);
    if (entry.ownerUid !== room.gmId || authorization.authorizerUid !== room.gmId) fail('forbidden');
  } else if (!ownerMember(room, approval.source.ownerUid)) {fail('owner_unavailable');}
  if (hash(command.source) !== hash(approval.source) || hash(command.target) !== hash(approval.target)) {fail('approval_mismatch');}
  const adjudication = command.adjudication || {};
  if (adjudication.definitionId !== approval.spell.definitionId || adjudication.definitionVersionOrHash !== approval.spell.definitionHash) {fail('approval_mismatch');}
  let chosen;
  try {chosen = JSON.parse(adjudication.chosenResult);} catch (_) {fail('approval_mismatch');}
  if (!chosen || chosen.capability !== capability || chosen.approvalId !== approval.approvalId || chosen.kind !== approval.spell.kind ||
    chosen.gmConfirmed !== true || hash(chosen.roll) !== hash(approval.roll)) {fail('approval_mismatch');}
  if (authored.isHealth(approval) && hash(chosen.rollHealth) !== hash(approval.rollHealth)) fail('approval_mismatch');
  const finalAmount = adjudication.finalAmount;
  if (!int(finalAmount, 0, 100000)) {fail('invalid_final_amount');}
  const { source, target } = { source: actors.locate(room, approval.source), target: actors.locate(room, approval.target) };
  let expectedBaseline = approval.roll.total;
  if (own(chosen, 'defense')) {
    if (approval.spell.kind !== 'damage') {fail('approval_mismatch');}
    const validDefense = damageSettlement.validateDefenseRecord(chosen.defense, {
      damageTypes: approval.spell.damageTypes,
      proposed: approval.roll.total,
      rollOutcome: 'hit',
      targetToken: target.token
    });
    if (!validDefense.ok) {fail(validDefense.code);}
    expectedBaseline = validDefense.afterDefense;
  }
  if (typeof adjudication.adjustmentReason !== 'string' || adjudication.adjustmentReason.length > 2000 ||
    (finalAmount !== expectedBaseline && !adjudication.adjustmentReason.trim())) {fail('adjustment_reason_required');}
  // Direct-damage save: the GM records one owner-approved branch; the final amount is the GM's ruling before the save (mitigation
  // included). The damage applied is derived here, from the approved terms and the creator's halving rule, never taken from the client.
  // The recorded branch, terms and applied amount are part of the bound result, so a changed term or branch can never be substituted.
  const save = approval.saveTerms !== undefined ? approval.saveTerms : null;
  if (!save && (chosen.save !== undefined || chosen.branch !== undefined || chosen.appliedAmount !== undefined)) fail('approval_mismatch');
  let amount = finalAmount;
  if (save) {
    if (!authoredImmediate || approval.spell.kind !== 'damage') fail('approval_mismatch');
    if (hash(chosen.save) !== hash(save)) fail('approval_mismatch');
    if (!directSave.BRANCHES.includes(chosen.branch)) fail('save_branch_unbound', 'Only an outcome the owner approved (saved or failed) can be recorded; nothing was applied.');
    if (directSave.policyRefusal(save)) fail('direct_save_policy_unanswered', directSave.policyRefusal(save));
    amount = directSave.appliedAmount(save, chosen.branch, finalAmount);
    if (chosen.appliedAmount !== amount) fail('approval_mismatch');
  }
  // Revision bumps are CAS refusals (GM re-prepares explicitly), never owner re-approval.
  for (const actor of command.actors) {
    if (actors.locate(room, actor.ref).contract.revision !== actor.expectedRevision) {fail('stale_actor_revision');}
  }
  if (approval.classPayment && hash(home(source.token)) !== hash({ domain: approval.classPayment.domain, value: approval.classPayment.before })) {fail('owner_reapproval_required');}
  const self = hash(approval.source) === hash(approval.target);
  if (require('../shared/services/authoredAbility').isFormula(approval)) require('./installedAuthoredAbilities').checkApproval(room, approval, false, 'commit');
  if (require('../shared/services/authoredAbility').isFormula(approval) && approval.target.kind === 'character' && !self) {
    checkTargetAcceptance(room, entry);
    if (amount !== approval.roll.total) fail('owner_reapproval_required', 'The accepted healing amount changed; the target owner must accept the exact amount again. Nothing was applied.');
  }
  const pools = sourcePools(source.token, approval.source.kind);
  const expectedSource = {};
  for (const pool of ['ap', 'mana']) {
    if (approval.price[pool] > 0) {expectedSource[pool] = tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);}
  }
  // P7 requires an explicit operation on every participating actor. For a free remote action,
  // compare-and-set the unchanged AP projection; this is not an inferred price or a debit.
  if (authoredImmediate && !self && !Object.keys(expectedSource).length) {expectedSource.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);}
  const targetPools = actors.resources(target.token, approval.target.kind);
  // Immediate damage uses the one direct-part arithmetic (temporary HP first); healing keeps its own cap rule below.
  const damagePart = approval.spell.kind === 'damage' ? directPartResult(targetPools.hp, 'damage', amount) : null;
  if (own(chosen, 'settlement')) {
    if (approval.spell.kind !== 'damage' || !damagePart) {fail('approval_mismatch');}
    const validSettlement = damageSettlement.validateSettlementRecord(chosen.settlement, {
      proposed: approval.roll.total,
      afterDefense: expectedBaseline,
      appliedAmount: amount,
      tempHpAbsorbed: damagePart.tempHpAbsorbed,
      baseHpLost: damagePart.baseHpLost,
      beforeHp: { current: targetPools.hp.current, temp: targetPools.hp.temp },
      finalHp: damagePart.final
    });
    if (!validSettlement.ok) {fail(validSettlement.code);}
  }
  const hp = damagePart ? damagePart.final : { current: Math.min(targetPools.hp.max, targetPools.hp.current + amount), temp: targetPools.hp.temp };
  const explicitSelfHeal = authoredImmediate && self && approval.source.kind === 'character' &&
    authored.ownerSelfHealing(require('./installedAuthoredAbilities').lookup(room, approval.spell, source.token, 'commit')?.canonicalDefinition);
  if (((self && approval.source.kind === 'creature') || explicitSelfHeal || (authored.isFormula(approval) && approval.target.kind === 'character') || chosen.actualHealing !== undefined) &&
    approval.spell.kind === 'healing' && chosen.actualHealing !== hp.current - targetPools.hp.current) fail('approval_mismatch');
  const expected = [{ ref: approval.source, finalResources: self ? { ...expectedSource, hp } : expectedSource,
    ...(approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: entry.contentHash } } : {}) }];
  if (!self) {expected.push({ ref: approval.target, finalResources: { hp } });}
  if (command.actors.length !== expected.length) {fail('approval_mismatch');}
  expected.forEach((value, index) => {
    const actual = command.actors[index];
    if (authoredImmediate && (actual.equipmentWear !== undefined || actual.blockingDeclaration !== undefined)) {fail('approval_mismatch');}
    if (hash(actual.ref) !== hash(value.ref) || actual.conditions !== undefined ||
      hash(actual.finalResources || {}) !== hash(value.finalResources) || hash(actual.classPayment || null) !== hash(value.classPayment || null)) {fail('approval_mismatch');}
  });
  // Component-result provenance (one contract for every family): the authored one-part immediate damage result this binder just pinned.
  if (authoredImmediate && damagePart && !self) {recordComponentResult(command, entry, 'effect', targetPools.hp, amount, damagePart, save ? { save, branch: chosen.branch, finalAmount } : null);}
  return entry;
}
function bindHunterFlow(room, player, command, authorization, entry) {
  const { approval } = entry;
  const authored = require('../shared/services/authoredAbility');
  validateApproval(approval);
  checkAgainstRoom(room, approval, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (approval.source.kind !== 'character' || actors.locate(room, approval.source).token.ownerUserId !== approval.source.ownerUid) fail('forbidden');
  if (!ownerMember(room, approval.source.ownerUid)) fail('owner_unavailable');
  if (hash(command.source) !== hash(approval.source) || hash(command.target) !== hash(approval.target)) fail('approval_mismatch');
  const adjudication = command.adjudication || {};
  if (adjudication.definitionId !== approval.spell.definitionId || adjudication.definitionVersionOrHash !== approval.spell.definitionHash) fail('approval_mismatch');
  let chosen;
  try { chosen = JSON.parse(adjudication.chosenResult); } catch (_) { fail('approval_mismatch'); }
  if (!chosen || chosen.capability !== authored.FLOW_CAPABILITY || chosen.approvalId !== approval.approvalId || chosen.kind !== 'damage' ||
      chosen.gmConfirmed !== true || hash(chosen.roll) !== hash(approval.roll) || hash(chosen.flowCheck) !== hash(approval.flowCheck) ||
      typeof chosen.hit !== 'boolean') {
    fail('approval_mismatch');
  }
  const finalAmount = adjudication.finalAmount;
  if (!int(finalAmount, 0, 100000)) fail('invalid_final_amount');
  for (const actor of command.actors) {
    if (actors.locate(room, actor.ref).contract.revision !== actor.expectedRevision) fail('stale_actor_revision');
  }
  const { source, target } = { source: actors.locate(room, approval.source), target: actors.locate(room, approval.target) };
  const storedHome = home(source.token);
  const currentFlow = storedHome === null
    ? { domain: 'hunterFlow', value: { type: 'hunterFlow', flow: hunterFlow.FLOW_START } }
    : storedHome;
  if (hash(currentFlow) !== hash({ domain: approval.classPayment.domain, value: approval.classPayment.before })) {
    fail('owner_reapproval_required');
  }
  const flowEval = withRuntimeErrors(() => classResourceRuntime.evaluateCast('hunterFlow', {
    before: currentFlow.value,
    price: approval.classPayment.price,
    castInput: approval.flowCheck,
    roll: approval.roll,
    hit: chosen.hit
  }));
  if (approval.classPayment.after.flow !== flowEval.after.flow || chosen.bonusDamage !== flowEval.castEffect.bonusDamage) {
    fail('approval_mismatch');
  }
  if (!chosen.hit) {
    if (finalAmount !== 0) fail('approval_mismatch', 'A missed Quick Draw cannot deal damage.');
  } else if (typeof adjudication.adjustmentReason !== 'string' || adjudication.adjustmentReason.length > 2000 ||
      (finalAmount !== flowEval.castEffect.expectedAmount && !adjudication.adjustmentReason.trim())) {
    fail('adjustment_reason_required');
  }
  const pools = sourcePools(source.token, 'character');
  const expectedSource = {};
  for (const pool of ['ap', 'mana']) {
    if (approval.price[pool] > 0) expectedSource[pool] = tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);
  }
  if (!Object.keys(expectedSource).length) expectedSource.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const targetPools = actors.resources(target.token, 'creature');
  const hp = directPartResult(targetPools.hp, 'damage', chosen.hit ? finalAmount : 0).final;
  const expected = [
    { ref: approval.source, finalResources: expectedSource, classPayment: { mode: 'spell', domain: 'hunterFlow', approvalHash: entry.contentHash } },
    { ref: approval.target, finalResources: { hp } }
  ];
  if (command.actors.length !== expected.length) fail('approval_mismatch');
  expected.forEach((value, index) => {
    const actual = command.actors[index];
    if (actual.equipmentWear !== undefined || actual.blockingDeclaration !== undefined || actual.conditions !== undefined) fail('approval_mismatch');
    if (hash(actual.ref) !== hash(value.ref) || hash(actual.finalResources || {}) !== hash(value.finalResources) ||
        hash(actual.classPayment || null) !== hash(value.classPayment || null)) fail('approval_mismatch');
  });
  return entry;
}
function bindOutcome(room, player, command, authorization, entry) {
  const { approval } = entry;
  const authored = require('../shared/services/authoredAbility');
  validateApproval(approval);
  checkAgainstRoom(room, approval, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (approval.source.kind !== 'character' || actors.locate(room, approval.source).token.ownerUserId !== approval.source.ownerUid) fail('forbidden');
  if (!ownerMember(room, approval.source.ownerUid)) fail('owner_unavailable');
  if (hash(command.source) !== hash(approval.source) || hash(command.target) !== hash(approval.target)) fail('approval_mismatch');
  const adjudication = command.adjudication || {};
  if (adjudication.definitionId !== approval.spell.definitionId || adjudication.definitionVersionOrHash !== approval.spell.definitionHash) fail('approval_mismatch');
  let chosen;
  try { chosen = JSON.parse(adjudication.chosenResult); } catch (_) { fail('approval_mismatch'); }
  if (!chosen || chosen.capability !== authored.OUTCOME_CAPABILITY || chosen.approvalId !== approval.approvalId ||
      chosen.gmConfirmed !== true || hash(chosen.outcome) !== hash(approval.outcome) ||
      hash(chosen.chosenBranch) !== hash(approval.chosenBranch) || hash(chosen.roll) !== hash(approval.roll) ||
      chosen.kind !== approval.chosenBranch.effect.kind ||
      hash(chosen.damageTypes || []) !== hash(approval.chosenBranch.effect.damageTypes || [])) {
    fail('approval_mismatch');
  }
  const finalAmount = adjudication.finalAmount;
  if (!int(finalAmount, 0, 100000)) fail('invalid_final_amount');
  if (typeof adjudication.adjustmentReason !== 'string' || adjudication.adjustmentReason.length > 2000 ||
      (finalAmount !== approval.roll.total && !adjudication.adjustmentReason.trim())) {
    fail('adjustment_reason_required');
  }
  for (const actor of command.actors) {
    if (actors.locate(room, actor.ref).contract.revision !== actor.expectedRevision) fail('stale_actor_revision');
  }
  const source = actors.locate(room, approval.source), target = actors.locate(room, approval.target);
  const pools = sourcePools(source.token, 'character');
  const expectedSource = {};
  for (const pool of ['ap', 'mana']) {
    if (approval.price[pool] > 0) expectedSource[pool] = tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);
  }
  if (!Object.keys(expectedSource).length) expectedSource.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const targetPools = actors.resources(target.token, 'creature');
  const hp = directPartResult(targetPools.hp, approval.chosenBranch.effect.kind, finalAmount).final;
  const expected = [
    { ref: approval.source, finalResources: expectedSource },
    { ref: approval.target, finalResources: { hp } }
  ];
  if (command.actors.length !== expected.length) fail('approval_mismatch');
  expected.forEach((value, index) => {
    const actual = command.actors[index];
    if (actual.equipmentWear !== undefined || actual.blockingDeclaration !== undefined || actual.conditions !== undefined || actual.classPayment !== undefined) fail('approval_mismatch');
    if (hash(actual.ref) !== hash(value.ref) || hash(actual.finalResources || {}) !== hash(value.finalResources)) fail('approval_mismatch');
  });
  return entry;
}
function bindArea(room, player, command, authorization, entry) {
  const { approval } = entry;
  const authored = require('../shared/services/authoredAbility');
  validateApproval(approval);
  const { source, targets } = checkAgainstRoom(room, approval, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (entry.ownerUid !== approval.source.ownerUid || source.token.ownerUserId !== approval.source.ownerUid) fail('forbidden');
  if (!ownerMember(room, approval.source.ownerUid)) fail('owner_unavailable');
  if (hash(command.source) !== hash(approval.source) || !Array.isArray(command.targets) || hash(command.targets) !== hash(approval.targets)) fail('approval_mismatch');
  const adj = command.adjudication || {};
  if (adj.definitionId !== approval.spell.definitionId || adj.definitionVersionOrHash !== approval.spell.definitionHash) fail('approval_mismatch');
  let chosen;
  try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  if (!chosen || chosen.capability !== authored.AREA_CAPABILITY || chosen.approvalId !== approval.approvalId || chosen.kind !== approval.spell.kind ||
    chosen.areaRollProcedure !== authored.AREA_ROLL_PROCEDURE || chosen.gmConfirmed !== true || hash(chosen.roll) !== hash(approval.roll) ||
    !Array.isArray(chosen.targets) || chosen.targets.length !== approval.targets.length) fail('approval_mismatch');
  for (const actor of command.actors) {
    if (actors.locate(room, actor.ref).contract.revision !== actor.expectedRevision) fail('stale_actor_revision');
  }
  if (approval.classPayment && hash(home(source.token)) !== hash({ domain: approval.classPayment.domain, value: approval.classPayment.before })) fail('owner_reapproval_required');
  const pools = sourcePools(source.token, 'character');
  const expectedSource = {};
  for (const pool of ['ap', 'mana']) {
    if (approval.price[pool] > 0) expectedSource[pool] = tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);
  }
  if (!Object.keys(expectedSource).length) expectedSource.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const expected = [{ ref: approval.source, finalResources: expectedSource,
    ...(approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: entry.contentHash } } : {}) }];
  let totalFinalAmount = 0;
  for (let i = 0; i < approval.targets.length; i++) {
    const tRef = approval.targets[i], tOutcome = chosen.targets[i], targetLocated = targets[i];
    if (!tOutcome || typeof tOutcome !== 'object' || hash(tOutcome.ref) !== hash(tRef)) fail('approval_mismatch');
    const amount = tOutcome.finalAmount;
    if (!int(amount, 0, 100000)) fail('invalid_final_amount');
    if (typeof tOutcome.adjustmentReason !== 'string' || tOutcome.adjustmentReason.length > 2000 ||
      (amount !== approval.roll.total && !tOutcome.adjustmentReason.trim())) fail('adjustment_reason_required');
    totalFinalAmount += amount;
    const targetPools = actors.resources(targetLocated.token, 'creature');
    const hp = approval.spell.kind === 'damage' ? (() => {
      const fromTemp = Math.min(targetPools.hp.temp, amount);
      return { current: Math.max(0, targetPools.hp.current - (amount - fromTemp)), temp: targetPools.hp.temp - fromTemp };
    })() : { current: Math.min(targetPools.hp.max, targetPools.hp.current + amount), temp: targetPools.hp.temp };
    expected.push({ ref: tRef, finalResources: { hp } });
  }
  if (adj.finalAmount !== totalFinalAmount || typeof adj.adjustmentReason !== 'string' || adj.adjustmentReason.length > 2000) fail('approval_mismatch');
  if (command.actors.length !== expected.length) fail('approval_mismatch');
  expected.forEach((value, index) => {
    const actual = command.actors[index];
    if (actual.equipmentWear !== undefined || actual.blockingDeclaration !== undefined || actual.conditions !== undefined) fail('approval_mismatch');
    if (hash(actual.ref) !== hash(value.ref) || hash(actual.finalResources || {}) !== hash(value.finalResources) ||
      hash(actual.classPayment || null) !== hash(value.classPayment || null)) fail('approval_mismatch');
  });
  return entry;
}
function bindChain(room, player, command, authorization, entry) {
  const { approval } = entry;
  const authored = require('../shared/services/authoredAbility');
  validateApproval(approval);
  const { source, targets } = checkAgainstRoom(room, approval, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (entry.ownerUid !== approval.source.ownerUid || source.token.ownerUserId !== approval.source.ownerUid) fail('forbidden');
  if (!ownerMember(room, approval.source.ownerUid)) fail('owner_unavailable');
  if (hash(command.source) !== hash(approval.source) || !Array.isArray(command.targets) || hash(command.targets) !== hash(approval.targets)) fail('approval_mismatch');
  const adj = command.adjudication || {};
  if (adj.definitionId !== approval.spell.definitionId || adj.definitionVersionOrHash !== approval.spell.definitionHash) fail('approval_mismatch');
  let chosen;
  try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  if (!chosen || chosen.capability !== authored.CHAIN_CAPABILITY || chosen.approvalId !== approval.approvalId || chosen.kind !== approval.spell.kind ||
    chosen.gmConfirmed !== true || hash(chosen.roll) !== hash(approval.roll) || hash(chosen.chainTerms) !== hash(approval.chainTerms) ||
    !Array.isArray(chosen.targets) || chosen.targets.length !== approval.targets.length) fail('approval_mismatch');
  // PROP-CHAIN-1: the GM records the primary target as hit or missed. A miss stops the chain; a hit continues, whatever it did to HP.
  if (typeof chosen.primaryHit !== 'boolean') fail('approval_mismatch');
  if (!chainPolicy.APPROVED_EFFECT_KINDS.includes(approval.spell.kind)) fail('unsupported_chain_effect', chainPolicy.OUT_OF_SCOPE_REASON);
  for (const actor of command.actors) {
    if (actors.locate(room, actor.ref).contract.revision !== actor.expectedRevision) fail('stale_actor_revision');
  }
  const pools = sourcePools(source.token, 'character');
  const expectedSource = {};
  for (const pool of ['ap', 'mana']) {
    if (approval.price[pool] > 0) expectedSource[pool] = tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);
  }
  if (!Object.keys(expectedSource).length) expectedSource.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const expected = [{ ref: approval.source, finalResources: expectedSource }];
  let totalFinalAmount = 0;
  for (let i = 0; i < approval.targets.length; i++) {
    const tRef = approval.targets[i], tOutcome = chosen.targets[i], targetLocated = targets[i];
    if (!tOutcome || typeof tOutcome !== 'object' || hash(tOutcome.ref) !== hash(tRef) || tOutcome.hopIndex !== i) fail('approval_mismatch');
    const expectation = chainPropagation.hopExpectation(approval.roll.total, i, approval.chainTerms.decayPercent, chosen.primaryHit);
    if (tOutcome.proposedAmount !== expectation.proposedAmount || tOutcome.reached !== expectation.reached) fail('approval_mismatch');
    const expectedProposed = expectation.proposedAmount;
    const amount = tOutcome.finalAmount;
    if (!int(amount, 0, 100000)) fail('invalid_final_amount');
    const missed = chosen.primaryHit === false && (i === 0 || !expectation.reached);
    if (missed) {
      // A missed primary and every target after it carry exactly 0 and no adjustment: nothing is applied and nothing is reached.
      if (amount !== 0 || typeof tOutcome.adjustmentReason !== 'string' || tOutcome.adjustmentReason.length > 2000 || (i > 0 && tOutcome.adjustmentReason !== '')) fail('approval_mismatch');
    } else if (typeof tOutcome.adjustmentReason !== 'string' || tOutcome.adjustmentReason.length > 2000 ||
      (amount !== expectedProposed && !tOutcome.adjustmentReason.trim())) fail('adjustment_reason_required');
    totalFinalAmount += amount;
    const targetPools = actors.resources(targetLocated.token, 'creature');
    const hp = directPartResult(targetPools.hp, approval.spell.kind, amount).final;
    expected.push({ ref: tRef, finalResources: { hp } });
  }
  if (adj.finalAmount !== totalFinalAmount || typeof adj.adjustmentReason !== 'string' || adj.adjustmentReason.length > 2000) fail('approval_mismatch');
  if (command.actors.length !== expected.length) fail('approval_mismatch');
  expected.forEach((value, index) => {
    const actual = command.actors[index];
    if (actual.equipmentWear !== undefined || actual.blockingDeclaration !== undefined || actual.conditions !== undefined || actual.classPayment !== undefined) fail('approval_mismatch');
    if (hash(actual.ref) !== hash(value.ref) || hash(actual.finalResources || {}) !== hash(value.finalResources)) fail('approval_mismatch');
  });
  return entry;
}
function bindTwoTarget(room, player, command, authorization, entry) {
  const { approval } = entry;
  const authored = require('../shared/services/authoredAbility');
  validateApproval(approval);
  const { source, targets } = checkAgainstRoom(room, approval, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (entry.ownerUid !== approval.source.ownerUid || source.token.ownerUserId !== approval.source.ownerUid) fail('forbidden');
  if (!ownerMember(room, approval.source.ownerUid)) fail('owner_unavailable');
  if (hash(command.source) !== hash(approval.source) || !Array.isArray(command.targets) || hash(command.targets) !== hash(approval.targets)) fail('approval_mismatch');
  // Recheck the exact consent record after target revalidation and before any payment or effect.
  checkTargetAcceptance(room, entry);
  const adj = command.adjudication || {};
  if (adj.definitionId !== approval.spell.definitionId || adj.definitionVersionOrHash !== approval.spell.definitionHash) fail('approval_mismatch');
  let chosen;
  try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  if (!chosen || chosen.capability !== authored.TWO_TARGET_CAPABILITY || chosen.approvalId !== approval.approvalId || chosen.kind !== 'two-target' ||
      chosen.gmConfirmed !== true || chosen.spellName !== approval.spell.name ||
      typeof chosen.sourceName !== 'string' || !chosen.sourceName.trim() || chosen.sourceName.length > 200 ||
      hash(chosen.rolls) !== hash(approval.rolls) || hash(chosen.twoTargetTerms) !== hash(approval.twoTargetTerms)) {
    fail('approval_mismatch');
  }
  const hasRider = !!(approval.twoTargetTerms?.condition && approval.twoTargetTerms?.timing);
  let riderPlan = null;
  if (hasRider) {
    validateConditionResolution(chosen.resolution);
    if (hash(chosen.resolution.timing) !== hash(approval.twoTargetTerms.timing)) fail('owner_reapproval_required');
    const adaptedApproval = {
      approvalId: approval.approvalId,
      source: approval.source,
      target: approval.targets[0],
      spell: approval.spell,
      effectTerms: {
        direct: approval.twoTargetTerms.damage,
        condition: approval.twoTargetTerms.condition,
        timing: approval.twoTargetTerms.timing
      }
    };
    riderPlan = effect.conditionPlan(adaptedApproval, targets[0].token.state?.conditions || []);
    if (riderPlan.refused) fail(riderPlan.refused.code, riderPlan.refused.message);
    if (effect.TIMINGS[approval.twoTargetTerms.timing.expiryPolicy] !== 'manual') {
      const removed = (riderPlan.ops || []).filter(op => op.op === 'remove').map(op => op.recordId);
      if (!require('./sharedEffectLifecycle').schedulable(room, approval.targets[0], effect.recordFor(adaptedApproval), removed)) {
        fail('effect_schedule_unavailable', 'Structured expiry needs active authenticated turn tracking with the damage target in the exact roster (and schedule capacity). Nothing was applied or charged.');
      }
    }
    const expectedOccurrences = approval.twoTargetTerms.timing.occurrences;
    const expectedCombination = riderPlan.combination || undefined;
    if (hash(chosen.condition) !== hash(approval.twoTargetTerms.condition) ||
        chosen.conditionInstanceId !== approval.approvalId ||
        chosen.expiryPolicy !== approval.twoTargetTerms.timing.expiryPolicy ||
        chosen.occurrences !== expectedOccurrences ||
        hash(chosen.combination) !== hash(expectedCombination)) {
      fail(riderPlan.combination ? 'modifier_combination_changed' : 'approval_mismatch');
    }
  } else if (chosen.condition !== undefined || chosen.conditionInstanceId !== undefined ||
      chosen.expiryPolicy !== undefined || chosen.occurrences !== undefined ||
      chosen.resolution !== undefined || chosen.combination !== undefined) {
    fail('approval_mismatch');
  }
  for (const actor of command.actors) {
    if (actors.locate(room, actor.ref).contract.revision !== actor.expectedRevision) fail('stale_actor_revision');
  }
  const pools = sourcePools(source.token, 'character');
  const expectedSource = {};
  for (const pool of ['ap', 'mana']) {
    if (approval.price[pool] > 0) expectedSource[pool] = tempFirst(pools[pool].current, pools[pool].temp, approval.price[pool]);
  }
  if (!Object.keys(expectedSource).length) expectedSource.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const dmgOut = chosen.damage, healOut = chosen.healing;
  if (!dmgOut || typeof dmgOut !== 'object' || hash(dmgOut.ref) !== hash(approval.targets[0]) ||
      dmgOut.proposedAmount !== approval.rolls.damage.total || !int(dmgOut.finalAmount, 0, 100000) ||
      typeof dmgOut.adjustmentReason !== 'string' || dmgOut.adjustmentReason.length > 1000 ||
      (dmgOut.finalAmount !== approval.rolls.damage.total && !dmgOut.adjustmentReason.trim())) {
    fail(dmgOut && dmgOut.finalAmount !== approval.rolls.damage.total && typeof dmgOut.adjustmentReason === 'string' && !dmgOut.adjustmentReason.trim() ? 'adjustment_reason_required' : 'approval_mismatch');
  }
  if (!healOut || typeof healOut !== 'object' || hash(healOut.ref) !== hash(approval.targets[1]) ||
      healOut.proposedAmount !== approval.rolls.healing.total || !int(healOut.finalAmount, 0, 100000) ||
      typeof healOut.adjustmentReason !== 'string' || healOut.adjustmentReason.length > 1000 ||
      (healOut.finalAmount !== approval.rolls.healing.total && !healOut.adjustmentReason.trim())) {
    fail(healOut && healOut.finalAmount !== approval.rolls.healing.total && typeof healOut.adjustmentReason === 'string' && !healOut.adjustmentReason.trim() ? 'adjustment_reason_required' : 'approval_mismatch');
  }
  // The ally accepted one exact healing amount; a changed final amount needs that owner's fresh acceptance.
  if (consentTargetRef(approval)?.kind === 'character' && healOut.finalAmount !== approval.rolls.healing.total) {
    fail('owner_reapproval_required', 'The accepted healing amount changed; the allied player character must accept the exact amount again. Nothing was applied or spent.');
  }
  const dmgBefore = actors.resources(targets[0].token, 'creature').hp;
  const dmgPart = directPartResult(dmgBefore, 'damage', dmgOut.finalAmount);
  const healPart = directPartResult(actors.resources(targets[1].token, approval.targets[1].kind).hp, 'healing', healOut.finalAmount);
  if (healOut.actualHealing !== healPart.hpRestored) fail('approval_mismatch');
  if (adj.finalAmount !== dmgOut.finalAmount + healOut.finalAmount || typeof adj.adjustmentReason !== 'string' || adj.adjustmentReason.length > 2000) fail('approval_mismatch');
  const expected = [
    { ref: approval.source, finalResources: expectedSource },
    Object.assign({ ref: approval.targets[0], finalResources: { hp: dmgPart.final } }, hasRider ? { conditions: riderPlan.ops } : {}),
    { ref: approval.targets[1], finalResources: { hp: healPart.final } }
  ];
  if (command.actors.length !== expected.length) fail('approval_mismatch');
  expected.forEach((value, index) => {
    const actual = command.actors[index];
    if (actual.equipmentWear !== undefined || actual.blockingDeclaration !== undefined || actual.classPayment !== undefined) fail('approval_mismatch');
    if (value.conditions !== undefined ? hash(actual.conditions) !== hash(value.conditions) : actual.conditions !== undefined) fail('approval_mismatch');
    if (hash(actual.ref) !== hash(value.ref) || hash(actual.finalResources || {}) !== hash(value.finalResources)) fail('approval_mismatch');
  });
  // Component-result provenance: the two-target spell's committed direct DAMAGE part on targets[0] (ally healing & rider never qualify).
  recordComponentResult(command, entry, 'effects:damage', dmgBefore, dmgOut.finalAmount, dmgPart, null, {
    target: approval.targets[0],
    proposedAmount: approval.rolls.damage.total
  });
  return entry;
}
function bindCondition(room, player, command, authorization, entry) {
  const a = entry.approval;
  const pc = a.source.kind === 'character';
  (pc ? validateApproval : validateCreatureApproval)(a); checkAgainstRoom(room, a, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  checkTargetAcceptance(room, entry);
  if (pc) {
    if (entry.ownerUid !== a.source.ownerUid || actors.locate(room, a.source).token.ownerUserId !== entry.ownerUid || !ownerMember(room, entry.ownerUid)) fail('forbidden');
  } else {
    if (entry.ownerUid !== room.gmId) fail('forbidden');
    if (selfState(room, a) !== entry.selfState) fail('creature_revalidation_required');
  }
  if (hash(command.source) !== hash(a.source) || hash(command.target) !== hash(a.target)) fail('approval_mismatch');
  const adj = command.adjudication;
  if (adj?.definitionId !== a.spell.definitionId || adj.definitionVersionOrHash !== a.spell.definitionHash || adj.finalAmount !== 0 || adj.adjustmentReason !== '') fail('approval_mismatch');
  let chosen; try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  const resolved = pc ? { ...a, resolution: chosen.resolution } : a;
  validateConditionResolution(resolved.resolution);
  if (pc && hash(resolved.resolution.timing) !== hash(a.conditionTerms.timing)) fail('owner_reapproval_required');
  if (hash(chosen) !== hash(condition.resultFor(resolved))) fail('approval_mismatch');
  const pools = sourcePools(actors.locate(room, a.source).token, a.source.kind), payment = {};
  for (const pool of ['ap', 'mana']) if (a.price[pool] > 0) payment[pool] = tempFirst(pools[pool].current, pools[pool].temp, a.price[pool]);
  if (!Object.keys(payment).length) payment.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const expected = [{ ref: a.source, expectedRevision: actors.locate(room, a.source).contract.revision, finalResources: payment },
    { ref: a.target, expectedRevision: actors.locate(room, a.target).contract.revision, conditions: [{ op: 'add', recordId: a.approvalId, record: condition.recordFor(resolved) }] }];
  if (hash(command.actors) !== hash(expected)) fail('approval_mismatch');
  return entry;
}
/** A10 direct part: its own committed HP arithmetic, temporary HP first for damage and the maximum-HP cap for healing. The bundle
 * binder pins the target's final pool to exactly `final`; the trigger ledger reads this same function as that part's provenance
 * (handoff/component-scoped-trigger-execution). The bundle's condition part never changes HP at cast. Pure; no room access. */
/** Family expansion (handoff/component-trigger-family-expansion/CONTRACT.md): ONE authoritative component-result contract. Every supported
 * binder records, for the exact command it just bound, the result of each single-target immediate DAMAGE component it pinned, from its
 * own staged arithmetic (directPartResult) - never from a receipt total, a pool diff or client data. The record is keyed by the command
 * object the P7 stage is processing and bound to the exact approval entry it consumed; nothing outside this module can write it, and it
 * is never persisted (offers persist the trigger ledger's own occurrence). Readers get frozen copies. */
const COMPONENT_RESULT_CONTRACT = 'authored-component-result:v1';
const componentResults = new WeakMap();
const freezeDeep = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freezeDeep); Object.freeze(value); } return value; };
function recordComponentResult(command, entry, componentId, before, amount, part, saveGate = null, options = null) {
  const a = entry.approval;
  const targetRef = options && options.target ? options.target : a.target;
  const proposedAmount = options && options.proposedAmount !== undefined ? options.proposedAmount : a.roll?.total;
  const result = { contract: COMPONENT_RESULT_CONTRACT, origin: { commandId: command.commandId, approvalId: a.approvalId, approvalHash: entry.contentHash },
    source: JSON.parse(JSON.stringify(a.source)), target: JSON.parse(JSON.stringify(targetRef)),
    definition: { definitionId: a.spell.definitionId, definitionHash: a.spell.definitionHash }, componentId, kind: 'damage',
    proposedAmount, adjudicatedAmount: amount, tempHpAbsorbed: part.tempHpAbsorbed, baseHpLost: part.baseHpLost,
    before: { current: before.current, temp: before.temp }, final: { current: part.final.current, temp: part.final.temp } };
  // Direct-damage save: the gate that set this part's amount, from the same arithmetic (adjudicatedAmount is the amount applied after
  // the recorded save; gmFinalAmount is the GM's ruling before it). Absent for every unsaved part, whose record is unchanged.
  if (saveGate) result.save = { terms: JSON.parse(JSON.stringify(saveGate.save)), recorded: saveGate.branch, gmFinalAmount: saveGate.finalAmount };
  const prior = componentResults.get(command);
  componentResults.set(command, { entry, results: (prior && prior.entry === entry ? prior.results : []).concat([freezeDeep(result)]) });
}
/** The component results the binder recorded for exactly this command and this consumed approval entry; [] otherwise. */
function componentResultsFor(command, approved) {
  const stored = command && typeof command === 'object' ? componentResults.get(command) : null;
  return stored && approved && stored.entry === approved ? stored.results.slice() : [];
}
function directPartResult(hp, kind, amount) {
  if (kind === 'damage') {
    const settled = damageSettlement.settleHpPools(hp, amount);
    return { final: settled.final, baseHpLost: settled.baseHpLost, tempHpAbsorbed: settled.tempHpAbsorbed };
  }
  const final = { current: Math.min(hp.max, hp.current + amount), temp: hp.temp };
  return { final, hpRestored: final.current - hp.current };
}
function bindChanneled(room, player, command, authorization, entry) {
  const a = entry.approval, pc = a.source.kind === 'character';
  (pc ? validateApproval : validateCreatureApproval)(a);
  checkAgainstRoom(room, a, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (pc) {
    if (entry.ownerUid !== a.source.ownerUid || actors.locate(room, a.source).token.ownerUserId !== entry.ownerUid || !ownerMember(room, entry.ownerUid)) fail('forbidden');
  } else {
    if (entry.ownerUid !== room.gmId) fail('forbidden');
    if (selfState(room, a) !== entry.selfState) fail('creature_revalidation_required');
  }
  if (hash(command.source) !== hash(a.source) || hash(command.target) !== hash(a.target)) fail('approval_mismatch');
  const adj = command.adjudication;
  if (adj?.definitionId !== a.spell.definitionId || adj.definitionVersionOrHash !== a.spell.definitionHash) fail('approval_mismatch');
  if (adj.finalAmount !== 0 || adj.adjustmentReason !== '') fail('approval_mismatch');
  let chosen; try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  const resolution = pc ? chosen?.resolution : a.resolution;
  validateConditionResolution(resolution);
  if (hash(resolution.timing) !== hash(a.channelTerms.timing)) fail(pc ? 'owner_reapproval_required' : 'approval_mismatch');
  const target = actors.locate(room, a.target);
  const casterChannels = require('./installedAuthoredAbilities').findActiveChannelsByCaster(room, a.source);
  const plan = authoredChanneled.conditionPlan(a, target.token.state?.conditions || [], casterChannels);
  if (plan.refused) fail(plan.refused.code, plan.refused.message);
  const removed = (plan.ops || []).filter(op => op.op === 'remove').map(op => op.recordId);
  if (!require('./sharedEffectLifecycle').schedulable(room, a.target, authoredChanneled.recordFor(a), removed)) {
    fail('effect_schedule_unavailable', 'Structured caster-turn timing needs active authenticated turn tracking with the caster in the exact roster (and schedule capacity). Nothing was applied or charged.');
  }
  if (hash(chosen) !== hash(authoredChanneled.resultFor(a, resolution, plan.combination))) {
    fail(plan.combination ? 'modifier_combination_changed' : 'approval_mismatch');
  }
  const source = actors.locate(room, a.source);
  const pools = sourcePools(source.token, a.source.kind), payment = {};
  for (const pool of ['ap', 'mana']) if (a.price[pool] > 0) payment[pool] = tempFirst(pools[pool].current, pools[pool].temp, a.price[pool]);
  if (!Object.keys(payment).length) payment.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const expected = [
    { ref: a.source, expectedRevision: source.contract.revision, finalResources: payment },
    { ref: a.target, expectedRevision: target.contract.revision, conditions: plan.ops }
  ];
  if (hash(command.actors) !== hash(expected)) fail('approval_mismatch');
  return entry;
}
// A10: one GM-confirmed bundle — payment, optional direct HP change and one canonical effect (with any
// structured C4 schedule, installed by the P7 stage) — or nothing. Terms are bound to the installed definition.
function bindEffect(room, player, command, authorization, entry) {
  const a = entry.approval, pc = a.source.kind === 'character';
  if (a.classPayment && hash(home(actors.locate(room, a.source).token)) !== hash({ domain: a.classPayment.domain, value: a.classPayment.before })) fail('owner_reapproval_required');
  (pc ? validateApproval : validateCreatureApproval)(a); checkAgainstRoom(room, a, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (pc) {
    if (entry.ownerUid !== a.source.ownerUid || actors.locate(room, a.source).token.ownerUserId !== entry.ownerUid || !ownerMember(room, entry.ownerUid)) fail('forbidden');
  } else {
    if (entry.ownerUid !== room.gmId) fail('forbidden');
    if (selfState(room, a) !== entry.selfState) fail('creature_revalidation_required');
  }
  if (hash(command.source) !== hash(a.source) || hash(command.target) !== hash(a.target)) fail('approval_mismatch');
  const adj = command.adjudication;
  if (adj?.definitionId !== a.spell.definitionId || adj.definitionVersionOrHash !== a.spell.definitionHash) fail('approval_mismatch');
  let chosen; try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  const resolution = pc ? chosen?.resolution : a.resolution;
  validateConditionResolution(resolution);
  // Changed timing terms are never silently substituted for the owner-approved/admitted ones.
  if (hash(resolution.timing) !== hash(a.effectTerms.timing)) fail(pc ? 'owner_reapproval_required' : 'approval_mismatch');
  // Shared GM-recorded save branch: the GM records one of the owner-approved branches; the negated effect installs only on "failed".
  // The VTT never rolls or checks the save. The branch, like everything else in the result, is bound to the approved terms below.
  const save = effect.saveOf(a.effectTerms), critGate = effect.critGateOf(a.effectTerms), branch = save ? chosen?.branch : undefined;
  if (critGate && (a.classPayment || !pc || a.target.kind !== 'creature')) fail('invalid_spell_approval');
  if (save && a.classPayment) fail('unsupported_class_payment_route', 'A typed class payment with a GM-recorded save branch is not a reviewed combination; nothing was registered.');
  if (save && (!pc || a.target.kind !== 'creature')) fail('save_branch_route_unsupported', 'A GM-recorded save branch is supported for a primary owner PC source and one creature target only.');
  if (save && !effect.branchesFor(a.effectTerms).includes(branch)) fail('save_branch_unbound', 'Only an outcome the owner approved (saved or failed) can be recorded; nothing was applied.');
  // Timed save / crit-gate branch: the owner approved a structured expiry for the rider. Whichever branch/roll outcome happens,
  // that approved schedule must be installable now (live authenticated clock, target in the exact roster, capacity).
  if ((save || critGate) && effect.TIMINGS[a.effectTerms.timing.expiryPolicy] !== 'manual') {
    // Review F1 (timed): computed from the rider's own plan whatever the branch, so a refresh that frees its prior slot counts alike for both.
    const prior = effect.conditionPlan(a, actors.locate(room, a.target).token.state?.conditions || []);
    const removed = (prior.ops || []).filter(op => op.op === 'remove').map(op => op.recordId);
    if (!require('./sharedEffectLifecycle').schedulable(room, a.target, effect.recordFor(a), removed)) {
      fail('effect_schedule_unavailable', 'Structured expiry needs active authenticated turn tracking with this target in the exact roster (and schedule capacity). This applies to both recorded outcomes. Nothing was applied or charged.');
    }
  }
  // A11: add / refresh / refuse is derived here from the target's current authoritative conditions,
  // never taken from the client; the P7 stage re-derives it independently before installing anything.
  const target = actors.locate(room, a.target), applies = effect.conditionApplies(a.effectTerms, branch, a.roll);
  const plan = applies ? effect.conditionPlan(a, target.token.state?.conditions || []) : { ops: null, combination: null };
  if (plan.refused) fail(plan.refused.code, plan.refused.message);
  if (a.target.kind === 'character') {
    // M3A: the consent boundary is derived from the admitted terms here, never from the client. A creature's direct part uses A5's offer route instead.
    const consent = effect.pcConsent(a.effectTerms, a.source.kind);
    if (!consent.ok) fail(consent.code, consent.message);
    if (consent.a5) fail('pc_target_route_mismatch', 'A creature\'s direct damage or healing on a player character needs the owner\'s response; this command cannot apply it.');
    if (consent.acceptanceRequired && !entry.targetPolicy) fail('target_acceptance_required', 'The target\'s owner must explicitly accept this beneficial effect first.');
    checkTargetAcceptance(room, entry);
    // An accepted healing amount is the amount the owner was shown; any other amount needs a fresh acceptance (A5's rule).
    if (a.effectTerms.direct?.kind === 'healing' && adj.finalAmount !== a.roll.total) fail('owner_reapproval_required', 'The healing amount differs from the accepted proposal; the target\'s owner must accept again.');
  }
  if (hash(chosen) !== hash(effect.resultFor(a, resolution, plan.combination, branch))) fail(plan.combination ? 'modifier_combination_changed' : 'approval_mismatch');
  const direct = a.effectTerms.direct, amount = adj.finalAmount;
  if (direct) {
    if (!int(amount, 0, 100000)) fail('invalid_final_amount');
    if (a.target.kind === 'character' && direct.kind === 'damage' && (amount === 0 || a.roll?.total === 0)) fail('bundle_zero_damage_unsupported', 'Unsupported automation case: a bundle with zero direct damage is not automated. This does not mean the damage was fully blocked, and no rule is set that a rider needs positive damage. Nothing is charged or applied; the evidence is kept for manual adjudication.');
    if (typeof adj.adjustmentReason !== 'string' || adj.adjustmentReason.length > 2000 || (amount !== a.roll.total && !adj.adjustmentReason.trim())) fail('adjustment_reason_required');
  } else if (amount !== 0 || adj.adjustmentReason !== '') fail('approval_mismatch');
  const source = actors.locate(room, a.source);
  const pools = sourcePools(source.token, a.source.kind), payment = {};
  for (const pool of ['ap', 'mana']) if (a.price[pool] > 0) payment[pool] = tempFirst(pools[pool].current, pools[pool].temp, a.price[pool]);
  if (!Object.keys(payment).length) payment.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const targetEntry = { ref: a.target, expectedRevision: target.contract.revision, ...(applies ? { conditions: plan.ops } : {}) };
  let directResult = null, directBefore = null;
  if (direct) {
    const hp = actors.resources(target.token, a.target.kind).hp;
    validPool(hp);
    directBefore = hp; directResult = directPartResult(hp, direct.kind, amount);
    targetEntry.finalResources = { hp: directResult.final };
  }
  const expected = [{ ref: a.source, expectedRevision: source.contract.revision, finalResources: payment,
    ...(a.classPayment ? { classPayment: { mode: 'spell', domain: a.classPayment.domain, approvalHash: entry.contentHash } } : {}) }, targetEntry];
  if (hash(command.actors) !== hash(expected)) fail('approval_mismatch');
  // Component-result provenance: the bundle's direct DAMAGE part, from the arithmetic pinned above (the rider changes no HP at cast).
  if (direct && direct.kind === 'damage') { recordComponentResult(command, entry, 'effects:direct', directBefore, amount, directResult); }
  return entry;
}
/**
 * M1: one GM-confirmed class-paid composed effect. The GM records one of the owner-approved outcome branches;
 * payment (AP, mana, typed class payment) and the direct HP change apply on every branch, the movement rider only
 * on a branch the definition says applies it. A11 add/refresh/refusal is derived here from authoritative state
 * and re-derived by the P7 stage. One command, or nothing.
 */
function bindClassEffect(room, player, command, authorization, entry) {
  const a = entry.approval;
  validateApproval(a);
  const profileEntry = checkClassEffectTerms(a);
  const source = actors.locate(room, a.source);
  if (a.classPayment && hash(home(source.token)) !== hash({ domain: a.classPayment.domain, value: a.classPayment.before })) fail('owner_reapproval_required');
  checkAgainstRoom(room, a, 'commit');
  if (authorization.authorizerUid !== room.gmId) fail('forbidden');
  if (entry.ownerUid !== a.source.ownerUid || source.token.ownerUserId !== entry.ownerUid || !ownerMember(room, entry.ownerUid)) fail('forbidden');
  if (hash(command.source) !== hash(a.source) || hash(command.target) !== hash(a.target)) fail('approval_mismatch');
  const adj = command.adjudication;
  if (adj?.definitionId !== a.spell.definitionId || adj.definitionVersionOrHash !== a.spell.definitionHash) fail('approval_mismatch');
  let chosen; try { chosen = JSON.parse(adj.chosenResult); } catch (_) { fail('approval_mismatch'); }
  const branch = chosen?.branch;
  if (!classEffect.branches(a.effectTerms).includes(branch)) fail('class_effect_branch_unbound', 'Only an outcome the owner approved can be recorded.');
  const target = actors.locate(room, a.target);
  let ops = null, combination = null;
  if (classEffect.riderApplies(a.effectTerms, branch)) {
    const record = classEffect.recordFor(a, profileEntry), plan = conditionProfile.movementCombination(target.token.state?.conditions || [], record);
    if (!plan.ok) fail(plan.code, plan.message);
    const add = { op: 'add', recordId: a.approvalId, record };
    ops = plan.replaces ? [{ op: 'remove', recordId: plan.replaces }, add] : [add];
    combination = { outcome: plan.outcome, replacesInstanceId: plan.replaces };
  }
  if (hash(chosen) !== hash(classEffect.resultFor(a, branch, combination))) fail(combination ? 'modifier_combination_changed' : 'approval_mismatch');
  const amount = adj.finalAmount;
  if (!int(amount, 0, 100000)) fail('invalid_final_amount');
  if (typeof adj.adjustmentReason !== 'string' || adj.adjustmentReason.length > 2000 || (amount !== a.roll.total && !adj.adjustmentReason.trim())) fail('adjustment_reason_required');
  const pools = sourcePools(source.token, 'character'), payment = {};
  for (const pool of ['ap', 'mana']) if (a.price[pool] > 0) payment[pool] = tempFirst(pools[pool].current, pools[pool].temp, a.price[pool]);
  if (!Object.keys(payment).length) payment.ap = tempFirst(pools.ap.current, pools.ap.temp, 0);
  const hp = actors.resources(target.token, 'creature').hp;
  validPool(hp);
  const fromTemp = Math.min(hp.temp, amount);
  const finalHp = a.effectTerms.direct.kind === 'damage' ? { current: Math.max(0, hp.current - (amount - fromTemp)), temp: hp.temp - fromTemp } : { current: Math.min(hp.max, hp.current + amount), temp: hp.temp };
  const expected = [{ ref: a.source, expectedRevision: source.contract.revision, finalResources: payment,
    ...(a.classPayment ? { classPayment: { mode: 'spell', domain: a.classPayment.domain, approvalHash: entry.contentHash } } : {}) },
  { ref: a.target, expectedRevision: target.contract.revision, finalResources: { hp: finalHp }, ...(ops ? { conditions: ops } : {}) }];
  if (hash(command.actors) !== hash(expected)) fail('approval_mismatch');
  return entry;
}
// A9: GM designation and exact target consent live with the original A8 approval.
// No owner/client mode flag is accepted in the approval or command DTO.
// M3A: an authored-effect bundle uses the same record. Its exact terms (direct part, rider, timing, proposed amount) are bound too.
function bundleParts(a) {
  const t = a.effectTerms, c = t.condition;
  return { direct: t.direct ? { kind: t.direct.kind, damageTypes: t.direct.damageTypes || [], formula: t.direct.formula, proposedAmount: a.roll ? a.roll.total : null } : null,
    condition: clone(c), timing: clone(t.timing) };
}
function targetTerms(entry) {
  const a = entry.approval;
  const authored = require('../shared/services/authoredAbility');
  if (authored.isTwoTarget(a)) {
    const target = consentTargetRef(a);
    return { approvalId: a.approvalId, contentHash: entry.contentHash, source: clone(a.source), target: clone(target),
      targets: clone(a.targets), spell: clone(a.spell), price: clone(a.price), rolls: clone(a.rolls),
      twoTargetTerms: clone(a.twoTargetTerms), twoTarget: true,
      healing: { formula: a.rolls?.healing?.reading || '', proposedAmount: a.rolls?.healing?.total ?? null } };
  }
  if (effect.isEffect(a)) {
    return { approvalId: a.approvalId, contentHash: entry.contentHash, source: clone(a.source), target: clone(a.target),
      spell: clone(a.spell), price: clone(a.price), bundle: bundleParts(a) };
  }
  if (authored.isFormula(a) && a.target.kind === 'character') {
    return { approvalId: a.approvalId, contentHash: entry.contentHash, source: clone(a.source), target: clone(a.target),
      spell: clone(a.spell), price: clone(a.price), classPayment: clone(a.classPayment),
      healing: { formula: a.roll?.reading || '', proposedAmount: a.roll?.total ?? null } };
  }
  return { approvalId: a.approvalId, contentHash: entry.contentHash, source: clone(a.source), target: clone(a.target),
    spell: clone(a.spell), price: clone(a.price), conditionKey: 'stunned', timing: clone(a.conditionTerms?.timing || a.resolution.timing) };
}
function targetProposal(entry) {
  const p = entry.targetPolicy;
  if (!p) return null;
  const t = targetTerms(entry);
  const base = { proposalId: p.proposalId, approvalId: t.approvalId, termsHash: p.termsHash, target: t.target,
    price: t.price, definitionId: t.spell.definitionId, definitionVersionOrHash: t.spell.definitionHash,
    sourceHandle: p.sourceHandle, source: 'GM-designated source (identity withheld)',
    mode: p.mode, accepted: !!p.acceptedUid, withdrawn: p.withdrawn === true };
  // Exact terms hash binds the concealed source/definition without disclosing either.
  if (t.healing) return { ...base, healing: clone(t.healing), consent: 'required', ...(t.twoTarget ? { twoTarget: true } : {}) };
  if (t.bundle) {
    const c = t.bundle.condition;
    return { ...base, conditionKey: c.kind === 'stunned' ? 'stunned' : c.kind === 'attribute' ? 'attribute' : c.kind === 'damageReduction' ? 'damage-reduction' : 'movement', durationText: t.bundle.timing.durationText, expiryPolicy: t.bundle.timing.expiryPolicy,
      ...(t.bundle.timing.occurrences !== undefined ? { occurrences: t.bundle.timing.occurrences } : {}),
      bundle: { ...t.bundle, timing: { durationText: t.bundle.timing.durationText, expiryPolicy: t.bundle.timing.expiryPolicy, ...(t.bundle.timing.occurrences !== undefined ? { occurrences: t.bundle.timing.occurrences } : {}) } },
      consent: effect.pcConsent(entry.approval.effectTerms, entry.approval.source.kind) };
  }
  return { ...base, conditionKey: 'stunned', durationText: t.timing.durationText, expiryPolicy: 'gm-manual' };
}
/** What target consent an approval aimed at a PC needs: 'none' (hostile default), 'designatable' (GM may ask), 'required' (always asked). */
function targetConsent(approval) {
  const targetRef = consentTargetRef(approval);
  if (targetRef?.kind !== 'character' || hash(approval.source) === hash(targetRef)) return 'none';
  if (require('../shared/services/authoredAbility').isTwoTarget(approval)) return 'required';
  if (condition.isCondition(approval)) return 'designatable';
  if (!effect.isEffect(approval)) {
    // M4B: direct formula healing aimed at a primary PC always needs that owner's
    // affirmative acceptance. Hostile formula damage keeps the creature-only route.
    return require('../shared/services/authoredAbility').isFormula(approval) && approval.spell.kind === 'healing' ? 'required' : 'none';
  }
  const consent = effect.pcConsent(approval.effectTerms, approval.source.kind);
  return !consent.ok || consent.a5 ? 'none' : consent.acceptanceRequired ? 'required' : 'designatable';
}
/** One server-derived record: the GM designates it, or beneficial content makes it mandatory. Never an owner/client flag. */
function ensureTargetPolicy(entry, gmUid) {
  if (!entry.targetPolicy) entry.targetPolicy = { mode: 'voluntary', gmUid, proposalId: require('crypto').randomUUID(),
    sourceHandle: require('crypto').randomUUID(), termsHash: require('crypto').randomBytes(32).toString('hex'), bindingHash: hash(targetTerms(entry)) };
  return entry.targetPolicy;
}
function checkTargetAcceptance(room, entry) {
  const targetRef = consentTargetRef(entry.approval);
  const p = entry.targetPolicy;
  if (!p) {
    // M4B repair R3: beneficial PC healing always needs the exact target-owner record.
    if (targetRef?.kind === 'character' && targetConsent(entry.approval) === 'required') fail('target_acceptance_required', 'The target owner must accept this exact proposal first; nothing was paid or applied.');
    return; // Hostile default; authenticated current-GM command authorizes installation.
  }
  // Any changed target/term invalidates the prior consent, even if the replacement is a creature.
  if (p.gmUid !== room.gmId || p.bindingHash !== hash(targetTerms(entry))) fail('target_proposal_changed');
  if (p.mode === 'voluntary' && (p.withdrawn || p.acceptedUid !== targetRef?.ownerUid)) fail('target_acceptance_required');
}
function invalidateIneligibleItemApprovals(room, ref) {
  if (!room || !ref) return [];
  let source;
  try { source = actors.locate(room, ref); } catch (_) { return []; }
  const equipment = source.token?.character?.equipment;
  const refHash = hash(ref);
  const invalidated = [];
  for (const entry of listAll(room)) {
    const approval = entry?.approval;
    if (!approval || approval.source?.kind !== 'character' || !approval.itemGrant) continue;
    if (hash(approval.source) !== refHash) continue;
    const check = itemEligibility.evaluateEquippedItemEligibility({ equipment, grant: approval.itemGrant });
    if (!check.eligible) {
      invalidated.push({ approvalId: approval.approvalId, code: check.code || 'item_grant_ineligible', reason: check.reason || null, entry });
    }
  }
  return invalidated;
}
const conditionProfile = require('../shared/services/sharedConditionProfile');
const exported = { COMPONENT_RESULT_CONTRACT, componentResultsFor, directPartResult, CAPABILITY, ELEMENTS, PITCHES, APPROVED_MINSTREL_SPELLS, validateValue, validatePrice, validateMinstrelSpellApproval, conserve, publicValue, home, validateEntry, validateApproval, validateCreatureApproval,
  validateRoll, tempFirst, selfState, checkAgainstRoom, checkWindow, get, add, remove, listAll, close, closedCode, closedEntry, closedDetail, recentClosedForGm, pendingFor, consumedReceipt, gmProjection, bindCommand, ownerMember,
  targetTerms, targetProposal, checkTargetAcceptance, targetConsent, ensureTargetPolicy, consentTargetRef, invalidatePendingFormApprovals, invalidateIneligibleItemApprovals, checkMaterialRequirements };
Object.defineProperty(exported, 'DOMAINS', {
  enumerable: true,
  get: () => Object.freeze(classResourceRuntime.getSignedDomains())
});
module.exports = exported;

