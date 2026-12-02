/* global module */
/**
 * Native Step 3 Timed Buff & Debuff Adapter (authored-effect:v1).
 * Pure CommonJS with no ES module helpers or object/array spread so both
 * server admission and vtt-react client CRA builds load the same byte-synced file.
 */
const { canonical } = require('./canonicalHash');
const conditionProfile = require('./sharedConditionProfile');
const formulaContract = require('./classEffect');
const saveBranch = require('./saveBranch');

const ADAPTER_VERSION = 'native-buff-debuff-adapter:v1';
const EFFECT_CAPABILITY = 'authored-effect:v1';
const EXPLICIT_TIMING_TYPES = Object.freeze(['gm_manual', 'target_turn_start', 'target_turn_end']);
const SUPPORTED_ATTRIBUTE_STATS = Object.freeze(conditionProfile.ATTRIBUTE.attributes.slice());
const SUPPORTED_BUFF_STATS = Object.freeze(SUPPORTED_ATTRIBUTE_STATS.concat(['movement_speed', 'damage_reduction']));
const SUPPORTED_DEBUFF_STATS = Object.freeze(SUPPORTED_ATTRIBUTE_STATS.concat(['movement_speed']));

const BUFF_CONFIG_KEYS = Object.freeze([
  'buffType', 'duration', 'durationValue', 'durationType', 'durationUnit',
  'restType', 'canBeDispelled', 'concentrationRequired', 'stackingRule',
  'stacks', 'maxStacks', 'dispelDifficulty', 'magnitude', 'magnitudeType',
  'statModifiers', 'statusEffects', 'isProgressive', 'progressiveStages',
  'effects', '_statModifiersConverted', 'label'
]);

const DEBUFF_CONFIG_KEYS = Object.freeze([
  'debuffType', 'duration', 'durationValue', 'durationType', 'durationUnit',
  'restType', 'canBeDispelled', 'concentrationRequired', 'stackingRule',
  'stacks', 'maxStacks', 'magnitude', 'magnitudeType', 'statPenalties',
  'statusEffects', 'isProgressive', 'progressiveStages', 'hasSavingThrow',
  'difficultyClass', 'savingThrow', 'saveOutcome', 'effects', 'label'
]);

const STAT_ENTRY_KEYS = Object.freeze([
  'id', 'name', 'description', 'defaultValue', 'category', 'icon',
  'affects', 'derivedFrom', 'regenerates', 'magnitude', 'magnitudeType',
  'resistanceType', 'resistanceLevel', 'customFormula', 'value'
]);

const SAVE_ABILITY_SHORTHAND = Object.freeze({
  str: 'strength',
  agi: 'agility',
  con: 'constitution',
  int: 'intelligence',
  spi: 'spirit',
  spirit: 'spirit',
  cha: 'charisma'
});

function sortedTypesKey(effectTypes) {
  if (!Array.isArray(effectTypes)) return '';
  return canonical(effectTypes.slice().sort());
}

/**
 * Returns true when an immediate unified-targeting draft authors one of the
 * four native Step 3 Buff/Debuff shapes:
 *   ['buff'], ['healing', 'buff'], ['debuff'], ['damage', 'debuff']
 */
function isNativeBuffDebuffDraft(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    return false;
  }
  if (d.spellType !== 'ACTION' || !d.typeConfig || d.typeConfig.castTimeType !== 'IMMEDIATE') {
    return false;
  }
  if (d.targetingMode !== undefined && d.targetingMode !== 'unified') {
    return false;
  }
  if (d.controlConfig && typeof d.controlConfig === 'object' && Object.keys(d.controlConfig).length > 0) {
    return false;
  }
  if (d.rollableTable && d.rollableTable.enabled === true) {
    return false;
  }
  const key = sortedTypesKey(d.effectTypes);
  return key === '["buff"]' || key === '["buff","healing"]' || key === '["debuff"]' || key === '["damage","debuff"]';
}

function assertEffectLabel(labelValue, refuse) {
  if (typeof labelValue !== 'string' || !labelValue.trim() || labelValue !== labelValue.trim() || labelValue.length > 60) {
    refuse('Buff/debuff effect label (1-60 characters, no outer spaces) required');
  }
}

function resolveExplicitTiming(cfg, label, authoredDuration, refuse) {
  const durationType = cfg.durationType;
  if (!EXPLICIT_TIMING_TYPES.includes(durationType)) {
    refuse('buff/debuff timing (choose explicit gm_manual, target_turn_start, or target_turn_end; rounds, turns, rest, time, and permanent stay GM-manual)');
  }
  if (durationType === 'gm_manual') {
    return {
      expiryPolicy: 'gm-manual',
      durationText: 'GM removes (' + label + ')',
      authoredDuration: authoredDuration,
      gmNote: 'GM removes ' + label + ' manually.'
    };
  }
  const durationValue = cfg.durationValue;
  if (!Number.isSafeInteger(durationValue) || durationValue < 1 || durationValue > conditionProfile.MAX_OCCURRENCES) {
    refuse('buff/debuff duration (whole number 1..' + conditionProfile.MAX_OCCURRENCES + ' target turns required)');
  }
  const isStart = durationType === 'target_turn_start';
  const isCounted = durationValue >= 2;
  const expiryPolicy = isStart
    ? (isCounted ? 'target-start-count' : 'target-next-start')
    : (isCounted ? 'target-end-count' : 'target-next-end');

  const durationText = durationValue === 1
    ? (isStart ? '1 target turn start (' + expiryPolicy + ')' : '1 target turn end (' + expiryPolicy + ')')
    : (durationValue + (isStart ? ' target turn starts' : ' target turn ends'));

  const gmNote = 'GM resolves eligibility, range and timing (' + label + ': ' + durationText + ').';

  const timing = {
    expiryPolicy: expiryPolicy,
    durationText: durationText,
    authoredDuration: authoredDuration,
    gmNote: gmNote
  };
  if (isCounted) {
    timing.occurrences = durationValue;
  }
  return timing;
}

function isInstantDurationConfig(dc) {
  if (!dc || typeof dc !== 'object' || Array.isArray(dc)) return false;
  const keys = Object.keys(dc);
  for (let i = 0; i < keys.length; i += 1) {
    if (!['durationType', 'durationValue', 'durationUnit'].includes(keys[i])) return false;
  }
  return dc.durationType === 'instant' &&
    (dc.durationValue === undefined || dc.durationValue === 0) &&
    (dc.durationUnit === undefined || dc.durationUnit === 'instant');
}

function normalizedAuthoredDuration(d, ctx) {
  if (d.durationConfig === undefined || d.durationConfig === null || ctx.empty(d.durationConfig)) {
    return null;
  }
  return { durationType: 'instant' };
}

function isNormalizedBuffStatMirror(cfg) {
  if (!cfg || cfg._statModifiersConverted !== true) return false;
  if (!Array.isArray(cfg.statModifiers) || cfg.statModifiers.length !== 1) return false;
  if (!Array.isArray(cfg.effects) || cfg.effects.length !== 1) return false;
  const m = cfg.statModifiers[0];
  const e = cfg.effects[0];
  if (!m || !e || typeof e !== 'object' || !e.statModifier || typeof e.statModifier !== 'object') return false;
  const extraKeys = Object.keys(e).filter(function (k) { return !['id', 'name', 'description', 'statModifier'].includes(k); });
  if (extraKeys.length > 0) return false;
  const expectedStat = m.stat || m.id;
  const expectedMag = m.magnitude !== undefined ? m.magnitude : (m.value !== undefined ? m.value : 0);
  const expectedType = m.magnitudeType || m.type || 'flat';
  return e.statModifier.stat === expectedStat &&
    e.statModifier.magnitude === expectedMag &&
    e.statModifier.magnitudeType === expectedType;
}

function assertSharedConfigGuards(cfg, prefix, refuse, allowNormalizedBuffMirror) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    refuse(prefix + ' required');
  }
  if (Array.isArray(cfg.statusEffects) && cfg.statusEffects.length > 0) {
    refuse(prefix + '.statusEffects (status effect overlays stay GM-manual)');
  }
  if (Array.isArray(cfg.effects) && cfg.effects.length > 0 && !(allowNormalizedBuffMirror && isNormalizedBuffStatMirror(cfg))) {
    refuse(prefix + '.effects (custom preset effect bundles stay GM-manual)');
  }
  if (cfg.concentrationRequired === true) {
    refuse(prefix + '.concentrationRequired (concentration-bound buffs/debuffs stay GM-manual)');
  }
  if (cfg.isProgressive === true || (Array.isArray(cfg.progressiveStages) && cfg.progressiveStages.length > 0)) {
    refuse(prefix + '.isProgressive (progressive buff/debuff stages stay GM-manual)');
  }
  if (cfg.stackingRule !== undefined && cfg.stackingRule !== '' && cfg.stackingRule !== 'replace' && cfg.stackingRule !== 'none') {
    refuse(prefix + '.stackingRule (custom/self-stacking policies stay GM-manual)');
  }
  if (cfg.maxStacks !== undefined && cfg.maxStacks !== 1) {
    refuse(prefix + '.maxStacks (multi-stack buffs/debuffs stay GM-manual)');
  }
  if (cfg.stacks !== undefined && cfg.stacks !== 1) {
    refuse(prefix + '.stacks (multi-stack buffs/debuffs stay GM-manual)');
  }
}

function validateDirectPart(d, record, directKind, conditionKind, ctx) {
  const allowScaled = conditionKind === 'movement';
  const direct = ctx.readDirect(d, record, directKind, allowScaled, false, false, false, false);
  if (allowScaled) {
    let scaled = false;
    try {
      ctx.readFormula(direct.formula);
    } catch (_) {
      scaled = true;
    }
    if (scaled && !ctx.formulaAttributes(direct.formula).length) {
      ctx.refuse('effect.formula (plain NdM+-K, or the M4A attribute vocabulary naming at least one attribute)');
    }
  }
  return direct;
}

function compileBuffCondition(d, ctx) {
  const cfg = d.buffConfig;
  assertSharedConfigGuards(cfg, 'buffConfig', ctx.refuse, true);
  ctx.only(cfg, BUFF_CONFIG_KEYS, 'buffConfig');
  assertEffectLabel(cfg.label, ctx.refuse);

  const list = cfg.statModifiers;
  if (!Array.isArray(list) || list.length !== 1) {
    ctx.refuse('buffConfig.statModifiers (select exactly one supported flat stat modifier)');
  }
  const entry = list[0];
  ctx.only(entry, STAT_ENTRY_KEYS, 'buffConfig.statModifiers[0]');
  if (!SUPPORTED_BUFF_STATS.includes(entry.id)) {
    ctx.refuse('buffConfig.statModifiers (supported buff stats: agility, intelligence, spirit, movement_speed, damage_reduction)');
  }
  if (entry.magnitudeType !== 'flat') {
    ctx.refuse('buffConfig.statModifiers.magnitudeType (flat numeric modifiers only)');
  }
  const amount = entry.magnitude;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    ctx.refuse('buffConfig.statModifiers.magnitude (positive whole number required for buffs)');
  }

  let condition;
  if (entry.id === 'movement_speed') {
    if (amount < 5 || amount > 60 || amount % 5 !== 0) {
      ctx.refuse('Movement change must be a positive multiple of 5 ft from +5 to +60');
    }
    condition = { kind: 'movement', feet: amount, label: cfg.label };
  } else if (entry.id === 'damage_reduction') {
    if (!conditionProfile.validDamageReductionAmount(amount)) {
      ctx.refuse('Flat damage reduction must be a positive whole number from +' + conditionProfile.DAMAGE_REDUCTION.minAmount + ' to +' + conditionProfile.DAMAGE_REDUCTION.maxAmount);
    }
    condition = { kind: 'damageReduction', amount: amount, label: cfg.label };
  } else {
    if (!conditionProfile.validAttributeAmount(amount)) {
      ctx.refuse('Attribute change must be a positive whole number from +1 to +' + conditionProfile.ATTRIBUTE.maxAmount);
    }
    condition = { kind: 'attribute', attribute: entry.id, amount: amount, label: cfg.label };
  }

  const timing = resolveExplicitTiming(cfg, cfg.label, normalizedAuthoredDuration(d, ctx), ctx.refuse);
  return { condition: condition, timing: timing, save: null };
}

function compileDebuffCondition(d, directKind, ctx) {
  const cfg = d.debuffConfig;
  assertSharedConfigGuards(cfg, 'debuffConfig', ctx.refuse);
  ctx.only(cfg, DEBUFF_CONFIG_KEYS, 'debuffConfig');
  assertEffectLabel(cfg.label, ctx.refuse);

  const list = cfg.statPenalties;
  if (!Array.isArray(list) || list.length !== 1) {
    ctx.refuse('debuffConfig.statPenalties (select exactly one supported flat stat penalty)');
  }
  const entry = list[0];
  ctx.only(entry, STAT_ENTRY_KEYS, 'debuffConfig.statPenalties[0]');
  if (!SUPPORTED_DEBUFF_STATS.includes(entry.id)) {
    ctx.refuse('debuffConfig.statPenalties (supported debuff stats: agility, intelligence, spirit, movement_speed)');
  }
  if (entry.magnitudeType !== 'flat') {
    ctx.refuse('debuffConfig.statPenalties.magnitudeType (flat numeric penalties only)');
  }
  const amount = entry.magnitude;
  if (!Number.isSafeInteger(amount) || amount >= 0) {
    ctx.refuse('debuffConfig.statPenalties.magnitude (negative whole number required for debuffs)');
  }

  let condition;
  if (entry.id === 'movement_speed') {
    if (amount > -5 || amount < -60 || amount % 5 !== 0) {
      ctx.refuse('Movement penalty must be a negative multiple of 5 ft from -60 to -5');
    }
    condition = { kind: 'movement', feet: amount, label: cfg.label };
  } else {
    if (!conditionProfile.validAttributeAmount(amount)) {
      ctx.refuse('Attribute penalty must be a negative whole number from ' + conditionProfile.ATTRIBUTE.minAmount + ' to -1');
    }
    condition = { kind: 'attribute', attribute: entry.id, amount: amount, label: cfg.label };
  }

  let save = null;
  if (cfg.hasSavingThrow === true) {
    if (directKind !== 'damage') {
      ctx.refuse('debuffConfig.hasSavingThrow (a debuff saving throw currently requires an immediate Direct Damage part; standalone debuff saves stay manual)');
    }
    if (cfg.saveOutcome !== 'negates') {
      ctx.refuse('debuffConfig.saveOutcome (only "negates" is supported; halves_effects outcomes await a creator decision)');
    }
    const rawAbility = typeof cfg.savingThrow === 'string' ? cfg.savingThrow.trim().toLowerCase() : cfg.savingThrow;
    const ability = SAVE_ABILITY_SHORTHAND[rawAbility] || rawAbility;
    const dc = cfg.difficultyClass;
    const candidateSave = { scope: 'condition', ability: ability, dc: dc, outcome: 'negates' };
    if (!Number.isSafeInteger(dc) || dc < 1 || dc > 30 || !saveBranch.validSave(candidateSave, ['condition'])) {
      ctx.refuse('debuffConfig.savingThrow (choose a valid saving ability and whole-number DC from 1 to 30)');
    }
    if (ctx.combatCooldown && condition.kind !== 'movement') {
      ctx.refuse('cooldownConfig (a caster-start cooldown with a debuff saving throw supports movement penalties only)');
    }
    save = candidateSave;
  } else if (cfg.saveOutcome !== undefined && cfg.saveOutcome !== '' && cfg.saveOutcome !== 'negates') {
    ctx.refuse('debuffConfig.saveOutcome (only "negates" is supported when saving throws are enabled)');
  }

  const timing = resolveExplicitTiming(cfg, cfg.label, normalizedAuthoredDuration(d, ctx), ctx.refuse);
  return { condition: condition, timing: timing, save: save };
}

/**
 * Compiles an already-guarded native Step 3 Buff or Debuff draft into the
 * installed A10/M2A `authored-effect:v1` (schemaVersion 3) runtime definition.
 */
function compileNativeBuffDebuffFromWizard(d, record, ctx) {
  if (!ctx || typeof ctx !== 'object') {
    throw Error('buffDebuffEffectAdapter: compiler context required');
  }
  if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 120) {
    ctx.refuse('name');
  }
  if (d.description !== undefined && (typeof d.description !== 'string' || d.description.length > 4000)) {
    ctx.refuse('description');
  }
  if (ctx.restrictions[0] === 'self' || ctx.rangeDistance === 0) {
    ctx.refuse('distinct creature targeting required');
  }
  if (ctx.selectionMethod !== 'manual') {
    ctx.refuse('selectionMethod (native buff/debuff effects require manual target selection)');
  }
  if (ctx.critGate) {
    ctx.refuse('triggers (Critical Hit on an effect is supported on a composed Control authored-effect:v1 follow-up with a single-die Direct Damage part only)');
  }
  if (ctx.hasHunterFlow) {
    ctx.refuse('mechanicsConfig (Hunter Flow Slice 1 supports plain single-target Quick Draw only)');
  }
  if (canonical(record.durationConfig !== undefined ? record.durationConfig : null) !== canonical(d.durationConfig !== undefined ? d.durationConfig : null)) {
    ctx.refuse('library/draft durationConfig');
  }
  if (!ctx.empty(d.durationConfig) && !isInstantDurationConfig(d.durationConfig)) {
    ctx.refuse('durationConfig (the explicit buff/debuff target-turn or gm_manual expiry policy is the only executed duration)');
  }

  const typesKey = sortedTypesKey(d.effectTypes);
  const isBuff = typesKey === '["buff"]' || typesKey === '["buff","healing"]';
  const directKind = typesKey === '["buff","healing"]' ? 'healing' : typesKey === '["damage","debuff"]' ? 'damage' : null;
  const effectKey = isBuff ? 'buff' : 'debuff';

  const wantResolutions = directKind
    ? { [directKind]: 'DICE', [effectKey]: 'MANUAL' }
    : { [effectKey]: 'MANUAL' };
  if (!ctx.empty(d.effectResolutions) && canonical(d.effectResolutions) !== canonical(wantResolutions)) {
    ctx.refuse('effectResolutions');
  }

  const compiled = isBuff
    ? compileBuffCondition(d, ctx)
    : compileDebuffCondition(d, directKind, ctx);

  const directPart = directKind
    ? validateDirectPart(d, record, directKind, compiled.condition.kind, ctx)
    : null;

  let componentWatch = null;
  if (ctx.watchShape) {
    if (directKind !== 'damage' || !directPart || d.damageConfig?.damageType !== 'direct') {
      ctx.refuse('triggers (Follow-up After My Damage is watched only on a Direct Damage part)');
    }
    const part = Object.prototype.hasOwnProperty.call(ctx.COMPONENT_WATCH_PARTS, ctx.watchShape.wizardKey)
      ? ctx.COMPONENT_WATCH_PARTS[ctx.watchShape.wizardKey]
      : null;
    if (!part) {
      ctx.refuse('triggers (Follow-up After My Damage is watched only on the Direct Damage part; the "' + ctx.watchShape.wizardKey + '" part removes no HP of its own)');
    }
    const placement = ctx.componentWatchPlacement(ctx.watchShape.wizardKey, part.componentId);
    if (!placement || placement.shape !== 'bundle') {
      ctx.refuse('triggers (unsupported watched part)');
    }
    componentWatch = {
      contract: ctx.COMPONENT_WATCH,
      componentId: part.componentId,
      wizardKey: ctx.watchShape.wizardKey
    };
  }

  const effectsObj = {
    direct: directPart,
    condition: compiled.condition
  };
  if (compiled.save) {
    effectsObj.save = compiled.save;
  }

  const definition = {
    schemaVersion: 3,
    capability: EFFECT_CAPABILITY,
    scope: { roomId: ctx.roomId },
    definitionId: record.authoredDefinitionId,
    definitionVersion: ctx.definitionVersion,
    name: d.name,
    description: typeof d.description === 'string' ? d.description : '',
    binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: ctx.classId },
    spellType: 'ACTION',
    castTimeType: 'IMMEDIATE',
    targeting: ctx.singleTargeting,
    resourceCost: Object.assign({ actionPoints: ctx.cost.actionPoints, mana: ctx.mana },
      Array.isArray(ctx.components) && ctx.components.length ? { components: ctx.components.slice() } : {},
      Array.isArray(ctx.materials) && ctx.materials.length ? { materials: ctx.materials.map(entry => Object.assign({}, entry)) } : {}),
    effects: effectsObj,
    timing: compiled.timing
  };
  if (ctx.combatCooldown) {
    definition.cooldown = ctx.cd;
  }
  if (ctx.followUp) {
    definition.followUp = ctx.followUp;
  }
  if (componentWatch) {
    definition.componentWatch = componentWatch;
  }
  return { ok: true, definition: definition };
}

function describeNativeBuffDebuffPolicy() {
  return Object.freeze({
    adapterVersion: ADAPTER_VERSION,
    capability: EFFECT_CAPABILITY,
    schemaVersion: 3,
    unlockedRows: Object.freeze([
      'effect:buff',
      'effect:debuff',
      'statMod.PRIMARY_STAT_MODIFIERS:agility',
      'statMod.PRIMARY_STAT_MODIFIERS:intelligence',
      'statMod.PRIMARY_STAT_MODIFIERS:spirit',
      'statMod.RESISTANCE_MODIFIERS:damage_reduction',
      'statMod.UTILITY_STAT_MODIFIERS:movement_speed'
    ]),
    supportedBuffStats: SUPPORTED_BUFF_STATS,
    supportedDebuffStats: SUPPORTED_DEBUFF_STATS,
    explicitTimings: EXPLICIT_TIMING_TYPES,
    maxOccurrences: conditionProfile.MAX_OCCURRENCES
  });
}

module.exports = {
  ADAPTER_VERSION: ADAPTER_VERSION,
  EFFECT_CAPABILITY: EFFECT_CAPABILITY,
  EXPLICIT_TIMING_TYPES: EXPLICIT_TIMING_TYPES,
  SUPPORTED_BUFF_STATS: SUPPORTED_BUFF_STATS,
  SUPPORTED_DEBUFF_STATS: SUPPORTED_DEBUFF_STATS,
  isNativeBuffDebuffDraft: isNativeBuffDebuffDraft,
  compileNativeBuffDebuffFromWizard: compileNativeBuffDebuffFromWizard,
  describeNativeBuffDebuffPolicy: describeNativeBuffDebuffPolicy
};
