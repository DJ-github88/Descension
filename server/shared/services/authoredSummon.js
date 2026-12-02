/**
 * Shared contract for spell-driven ephemeral summons (`authored-summon:v1`).
 * Pure CommonJS without object/array spread so client Webpack and Node share exact bytes.
 */
const data = require('../data/approvedSummonTemplates.json');

const CAPABILITY = 'authored-summon:v1';
const COMPILER = 'p14-n5-summon-1';
const FOLLOWUP_COMPILER = 'p14-n5-summon-followup-1';
const FOLLOWUP_COOLDOWN_COMPILER = 'p14-n5-summon-followup-cooldown-1';
const SCHEMA_VERSION = 11;
const CONTROL_TYPES = Object.freeze(['verbal', 'mental', 'empathic']);
const CONTROL_RANGES = Object.freeze([30, 60, 120, 300, 0]);
const INITIATIVE_RULES = Object.freeze(['after-caster', 'end', 'manual']);
const MAX_DURATION_ROUNDS = 10;

const clone = value => JSON.parse(JSON.stringify(value));

function isSummon(value) {
  if (!value || typeof value !== 'object') return false;
  if (value.capability === CAPABILITY || value.capabilityId === CAPABILITY) return true;
  if (value.spell && typeof value.spell.definitionHash === 'string') {
    return value.spell.definitionHash.indexOf(CAPABILITY + '/') === 0;
  }
  if (typeof value.definitionHash === 'string') {
    return value.definitionHash.indexOf(CAPABILITY + '/') === 0;
  }
  return false;
}

function listTemplates() {
  const templates = (data && data.templates) || {};
  return Object.keys(templates).sort().map(id => clone(templates[id]));
}

function findTemplate(templateId, version) {
  const templates = (data && data.templates) || {};
  if (typeof templateId !== 'string' || !Object.prototype.hasOwnProperty.call(templates, templateId)) {
    return null;
  }
  const tpl = templates[templateId];
  if (version !== undefined && version !== null && tpl.version !== version) {
    return null;
  }
  return clone(tpl);
}

function summonTimingFor(duration, durationUnit, hasDuration) {
  if (hasDuration === false) {
    return {
      expiryPolicy: 'gm-manual',
      durationText: 'Until dismissed or defeated (GM removes)',
      authoredDuration: null,
      gmNote: 'GM manages summon removal manually.'
    };
  }
  if (durationUnit !== 'rounds' || !Number.isSafeInteger(duration) || duration < 1 || duration > MAX_DURATION_ROUNDS) {
    return null;
  }
  if (duration === 1) {
    return {
      expiryPolicy: 'caster-end-count',
      occurrences: 1,
      durationText: '1 round (expires at end of caster next turn)',
      authoredDuration: null,
      gmNote: 'Expires automatically at caster turn boundary.'
    };
  }
  return {
    expiryPolicy: 'caster-end-count',
    occurrences: duration,
    durationText: duration + ' rounds (expires at caster turn boundary)',
    authoredDuration: null,
    gmNote: 'Expires automatically at caster turn boundary.'
  };
}

function termsFor(definition) {
  if (!definition || typeof definition !== 'object' || !definition.summon) return null;
  const out = {
    templateId: definition.summon.templateId,
    templateVersion: definition.summon.templateVersion,
    templateName: definition.summon.templateName,
    quantity: definition.summon.quantity,
    controlType: definition.summon.controlType,
    controlRangeFeet: definition.summon.controlRangeFeet,
    initiativeRule: definition.summon.initiativeRule,
    concentration: definition.summon.concentration === true,
    placementRangeFeet: definition.targeting ? definition.targeting.rangeFeet : 30,
    timing: definition.timing
  };
  if (Number.isSafeInteger(definition.summon.maxActiveSummons)) {
    out.maxActiveSummons = definition.summon.maxActiveSummons;
  }
  return clone(out);
}

function describeSummon(terms) {
  if (!terms) return 'Summon effect';
  const rangeStr = terms.controlRangeFeet === 0 ? 'unlimited command range' : (terms.controlRangeFeet + ' ft command range');
  const durStr = terms.timing && terms.timing.durationText ? terms.timing.durationText : 'GM-managed duration';
  const concStr = terms.concentration ? ' · Concentration' : '';
  const capStr = Number.isSafeInteger(terms.maxActiveSummons) ? ', max active ' + terms.maxActiveSummons : '';
  return 'Summon 1 ' + terms.templateName + ' (' + terms.controlType + ', ' + rangeStr + ', initiative: ' + terms.initiativeRule + capStr + ') · ' + durStr + concStr;
}

const MAX_ACTIVE_SUMMONS = 4;
const MIN_PLACEMENT_RANGE_FEET = 5;
const MAX_PLACEMENT_RANGE_FEET = 300;
const DEFAULT_MIXED_STAGE_SUMMON_DURATION = 3;

function resolveApprovedTemplate(templateId, version) {
  const direct = findTemplate(templateId, version);
  if (direct) return direct;
  if (typeof templateId === 'string' && templateId.trim() && templateId.indexOf('summon_') !== 0) {
    return findTemplate('summon_' + templateId.trim(), version);
  }
  return null;
}

module.exports = {
  CAPABILITY,
  COMPILER,
  FOLLOWUP_COMPILER,
  FOLLOWUP_COOLDOWN_COMPILER,
  SCHEMA_VERSION,
  CONTROL_TYPES,
  CONTROL_RANGES,
  INITIATIVE_RULES,
  MAX_DURATION_ROUNDS,
  MAX_ACTIVE_SUMMONS,
  MIN_PLACEMENT_RANGE_FEET,
  MAX_PLACEMENT_RANGE_FEET,
  DEFAULT_MIXED_STAGE_SUMMON_DURATION,
  isSummon,
  listTemplates,
  findTemplate,
  resolveApprovedTemplate,
  summonTimingFor,
  termsFor,
  describeSummon
};
