/** Original P9 only: supported immediate single-target DICE damage/healing.
 * Pure support adapter, approved formula reading, class-owned payment typing and
 * strict command preparation. No mitigation, defense, reactions or rules engine:
 * unsupported data stays manual with a precise diagnostic.
 */
import { CLASS_DATA_MAP } from '../data/classSpellGenerator';
import { getManagedSpellResourcePlan, normalizeManagedClassResource, getManagedResourceId, changeManagedClassResource } from '../data/classResourceContracts';
import { toCanonicalSphere, MINSTREL_PITCHES } from '../data/classResourceBanks';
import { canonical, depleteTempFirst, exactActor, sameExactRef } from './featherSlash';
import { authoredSupport, catalogueEntry, signedGrantSupport, installedEntries } from './authoredAbilityRegistry';
import { isSignedGrantId } from './grantAbilityRuntime';
import { cataloguePinFor } from './catalogueAbility.cjs';
import { CAPABILITY as AUTHORED, CLASS_IDS, FORMULA_CAPABILITY, AREA_CAPABILITY, CHAIN_CAPABILITY, MAX_CHAIN_TARGETS, TWO_TARGET_CAPABILITY, FLOW_CAPABILITY, OUTCOME_CAPABILITY, AREA_ROLL_PROCEDURE, AREA_ROLL_UNAPPROVED_REASON, isAreaRollProcedureApproved, MAX_AREA_TARGETS, actionId, isAuthored, isFormula, isArea, isChain, isTwoTarget, isHunterFlow, isOutcome, definitionFromWizard } from './authoredAbility';
import { getStore } from '../store/storeRegistry';
import * as authoredCondition from './authoredCondition';
import * as authoredEffect from './authoredEffect';
import * as authoredChanneled from './authoredChanneled';
import * as classEffect from './classEffect';
import * as directSave from './directSave';
import * as randomOutcome from './randomOutcome';
import { movementCombination } from './sharedConditionProfile';
import { combatAttributes } from './combatAttributes';
import { HEALTH_CAPABILITY, isHealth, DETERMINISTIC_CAPABILITY, isDeterministic } from './authoredAbility';
import { roomResourceProjection } from './actorConsequenceService';
import * as chainPolicy from './chainPropagationPolicy';
import { hopExpectation } from './chainPropagation';
import { resolveQuickDrawOutcome, validateFlowCheckRoll, FLOW_MIN, FLOW_MAX } from './hunterFlow';
import { classifyTypedDefenses, calculateDamageBreakdown } from './damageSettlement';
import { validateItemGrantShape, evaluateEquippedItemEligibility } from './itemAbilityEligibility';
import {
  normalizeClassId,
  getSignedDomains,
  getSignedAdapter,
  evaluateCast as evaluateClassCast,
  hasValidClassPayment,
  formatClassPriceNote,
  describeClassState,
  buildCostDisclosure
} from './classResourceRuntime';

/** Rollback switch (contract F9 rollback): false returns every producer to manual. */
export const P9_SPELL_EXECUTION = true;
export const P9_CAPABILITY = 'p9-spell:v1';
export const ATTRIBUTES = Object.freeze(['strength', 'agility', 'constitution', 'intelligence', 'spirit', 'charisma']);
export const REFUSED_TOKENS = Object.freeze(['int', 'str', 'agi', 'con', 'spi', 'cha', 'wis', 'dex', 'intellect']);
export const SUPPORTED_DOMAINS = Object.freeze(['none', ...getSignedDomains()]);
export { evaluateClassCast, hasValidClassPayment, formatClassPriceNote, buildCostDisclosure };
const ABBREVIATION = { strength: 'STR', agility: 'AGI', constitution: 'CON', intelligence: 'INT', spirit: 'SPI', charisma: 'CHA' };
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const onlyKeys = (value, allowed) => isObject(value) && Object.keys(value).every(key => allowed.includes(key));
const extraKeys = (value, allowed) => isObject(value) ? Object.keys(value).filter(key => !allowed.includes(key)) : [];
const manual = reason => ({ supported: false, reason });
const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const isTokenHidden = token => Boolean(
  token?.state?.hiddenFromPlayers ||
  token?.hiddenFromPlayers ||
  token?.state?.isHidden ||
  token?.isHidden
);

// ── SHA-256 (synchronous, for the pinned definition identity) ───────────────
const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
export function sha256Hex(input) {
  // UTF-8 bytes without relying on TextEncoder (absent in some test/runtime hosts).
  const bytes = [];
  for (const char of String(input)) {
    const code = char.codePointAt(0);
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let shift = 56; shift >= 0; shift -= 8) bytes.push(shift >= 32 ? Math.floor(bitLength / 2 ** shift) & 0xff : (bitLength >>> shift) & 0xff);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = (bytes[offset + 4 * i] << 24) | (bytes[offset + 4 * i + 1] << 16) | (bytes[offset + 4 * i + 2] << 8) | bytes[offset + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((value, i) => { h[i] = (h[i] + value) | 0; });
  }
  return h.map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
}
export const definitionHash = raw => `${P9_CAPABILITY}/${sha256Hex(canonical(raw))}`;

// ── Original definition ─────────────────────────────────────────────────────
export const baseClassName = className => String(className || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
/** Raw authored class entry only: never a slot copy, alias card or formulation. */
export function resolveOriginalSpell(className, spellId) {
  const data = CLASS_DATA_MAP[baseClassName(className)];
  const matches = (Array.isArray(data?.spells) ? data.spells : []).filter(spell => spell?.id === spellId);
  return matches.length === 1 ? matches[0] : null;
}

// ── Approved formula vocabulary ─────────────────────────────────────────────
export function readFormula(formula, stats = {}) {
  if (typeof formula !== 'string' || !formula.trim() || formula.length > 120) return manual('Formula is missing or too long.');
  const clean = formula.replace(/\s+/g, '').toLowerCase();
  const parts = clean.match(/[+-]?[^+-]+/g) || [];
  if (parts.join('') !== clean) return manual(`Formula "${formula}" is outside the approved vocabulary.`);
  const dice = [], terms = [];
  let constant = 0;
  const score = attribute => {
    const value = stats?.[attribute];
    return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) ? value : null;
  };
  for (const part of parts) {
    const sign = part.startsWith('-') ? -1 : 1;
    const body = part.replace(/^[+-]/, '');
    let match;
    if ((match = body.match(/^(\d+)d(\d+)$/))) {
      const count = Number(match[1]), sides = Number(match[2]);
      if (sign < 0 || !integer(count, 1, 50) || !integer(sides, 2, 100)) return manual(`Dice term "${body}" is outside the supported bounds.`);
      dice.push({ count, sides }); terms.push(`${count}d${sides}`);
    } else if ((match = body.match(/^(\d+)$/))) {
      const value = Number(match[1]);
      if (!integer(value, 0, 10000)) return manual(`Constant "${body}" is outside the supported bounds.`);
      constant += sign * value; terms.push(`${sign < 0 ? '-' : '+'} ${value}`);
    } else if ((match = body.match(/^([a-z]+)\/(\d+)$/))) {
      const [, name, divisorText] = match, divisor = Number(divisorText);
      if (REFUSED_TOKENS.includes(name)) return manual(`"${name}" is not an approved attribute token; use the full attribute name.`);
      if (!ATTRIBUTES.includes(name) || !integer(divisor, 1, 100)) return manual(`Term "${body}" is outside the approved vocabulary.`);
      const value = score(name);
      if (value === null) return manual(`${ABBREVIATION[name]} score is unavailable on the selected character.`);
      const quotient = Math.floor(value / divisor);
      constant += sign * quotient; terms.push(`${sign < 0 ? '-' : '+'} ${quotient} (${ABBREVIATION[name]} ${value} ÷ ${divisor}, rounded down)`);
    } else if ((match = body.match(/^([a-z]+?)(_modifier|mod)$/))) {
      const name = match[1];
      if (REFUSED_TOKENS.includes(name)) return manual(`"${name}" is not an approved attribute token; use the full attribute name.`);
      if (!ATTRIBUTES.includes(name)) return manual(`Term "${body}" is outside the approved vocabulary.`);
      const value = score(name);
      if (value === null) return manual(`${ABBREVIATION[name]} score is unavailable on the selected character.`);
      const modifier = Math.floor((value - 10) / 2);
      constant += sign * modifier; terms.push(`${sign * modifier < 0 ? '-' : '+'} ${Math.abs(modifier)} (${ABBREVIATION[name]} modifier, score ${value})`);
    } else if ((match = body.match(/^([a-z]+)$/))) {
      const name = match[1];
      if (REFUSED_TOKENS.includes(name)) return manual(`"${name}" is not an approved attribute token; use the full attribute name.`);
      if (!ATTRIBUTES.includes(name)) return manual(`"${name}" is not part of the approved formula vocabulary.`);
      const value = score(name);
      if (value === null) return manual(`${ABBREVIATION[name]} score is unavailable on the selected character.`);
      constant += sign * value; terms.push(`${sign < 0 ? '-' : '+'} ${value} (${ABBREVIATION[name]} score)`);
    } else return manual(`Term "${body}" is outside the approved vocabulary (no multiplication, parentheses or percentages).`);
  }
  if (!dice.length) return manual('Supported spells must roll at least one die (DICE resolution).');
  return { supported: true, dice, constant, reading: `${formula.trim()} → ${terms.join(' ')}`.slice(0, 300) };
}

// ── Spell shape ─────────────────────────────────────────────────────────────
const TOP_KEYS = ['id', 'name', 'description', 'level', 'spellType', 'icon', 'typeConfig', 'targetingConfig', 'resourceCost', 'effectTypes', 'damageConfig', 'healingConfig',
  'cooldownConfig', 'tags', 'specialization', 'categoryIds', 'resolution', 'enhancesCombo', 'flavorText', 'devotionRequired', 'devotionGain', 'devotionCost', 'musicalCombo', 'sphereCost', 'durationConfig',
  'verbalText', 'somaticText', 'materialText'];
const RESOURCE_KEYS = ['resourceTypes', 'resourceValues', 'useFormulas', 'actionPoints', 'mana', 'components', 'verbalText', 'somaticText', 'materialText', 'spheres', 'classResource', 'notes'];
function commonPrice(raw) {
  const cost = raw.resourceCost;
  if (!onlyKeys(cost, RESOURCE_KEYS)) return manual(`Resource cost has unsupported fields: ${extraKeys(cost, RESOURCE_KEYS).join(', ') || 'missing'}.`);
  if (cost.useFormulas !== undefined && (!isObject(cost.useFormulas) || Object.keys(cost.useFormulas).length)) return manual('Formula-based resource costs stay manual.');
  if (!integer(cost.actionPoints, 0, 20)) return manual('Action point cost must be an explicit whole number.');
  const values = isObject(cost.resourceValues) ? cost.resourceValues : {};
  const allowedValueKey = key => ['mana', 'classResource', 'devotion_cost', 'devotion_required', 'devotion_gain'].includes(key) || /_sphere$/i.test(key) || /^note_/i.test(key);
  const odd = Object.keys(values).filter(key => !allowedValueKey(key));
  if (odd.length) return manual(`Resource values ${odd.join(', ')} have no supported P9 payer (stays manual).`);
  const manaSources = [values.mana, cost.mana].filter(value => value !== undefined);
  if (manaSources.some(value => !integer(value, 0, 10000)) || new Set(manaSources).size > 1) return manual('Mana cost encodings are missing or disagree.');
  return { supported: true, ap: cost.actionPoints, mana: manaSources[0] ?? 0 };
}
function cooldownOf(raw) {
  const config = raw.cooldownConfig;
  if (config === undefined) return { supported: true, type: 'none', value: 0 };
  if (!onlyKeys(config, ['cooldownType', 'cooldownValue']) || !['turn_based', 'real_time', 'none'].includes(config.cooldownType) || !integer(config.cooldownValue, 0, 1000)) {
    return manual('Cooldown configuration is outside the supported shape.');
  }
  return { supported: true, type: config.cooldownType, value: config.cooldownValue };
}
/** Positive validation of the authored spell itself (independent of the caster). */
export function supportShape(raw) {
  if (!isObject(raw)) return manual('Original authored definition unavailable — library, custom, formulation and weapon actions stay manual.');
  const extra = extraKeys(raw, TOP_KEYS);
  if (extra.length) return manual(`Authored fields ${extra.join(', ')} are not executed by P9 (manual).`);
  if (raw.spellType !== 'ACTION') return manual(`${raw.spellType || 'Untyped'} spells stay manual; P9 executes immediate actions only.`);
  if (raw.typeConfig?.castTimeType !== 'IMMEDIATE' || extraKeys(raw.typeConfig, ['school', 'icon', 'tags', 'castTime', 'castTimeType', 'element']).length) return manual('Only immediate casts are supported.');
  if (raw.durationConfig !== undefined && canonical(raw.durationConfig) !== canonical({ durationType: 'instant' })) return manual('Durations stay manual.');
  const targeting = raw.targetingConfig;
  if (targeting?.targetingType !== 'single' || extraKeys(targeting, ['targetingType', 'rangeType', 'rangeDistance', 'targetRestrictions', 'maxTargets']).length ||
    (targeting.maxTargets !== undefined && targeting.maxTargets !== 1)) return manual('Only single-target spells are supported (area, chain and multi-target stay manual).');
  const effects = raw.effectTypes;
  const kind = canonical(effects) === canonical(['damage']) ? 'damage' : canonical(effects) === canonical(['healing']) ? 'healing' : null;
  if (!kind) return manual(`Effect types ${JSON.stringify(effects || [])} are not exactly damage or healing (mixed effects stay manual).`);
  const config = kind === 'damage' ? raw.damageConfig : raw.healingConfig;
  if (raw[kind === 'damage' ? 'healingConfig' : 'damageConfig'] !== undefined) return manual('Damage and healing configurations are mixed.');
  const allowed = kind === 'damage' ? ['formula', 'damageTypes', 'resolution', 'description', 'elementType'] : ['formula', 'healingType', 'hasHotEffect', 'description', 'resolution'];
  const configExtra = extraKeys(config, allowed);
  if (!isObject(config) || configExtra.length) return manual(`${kind} fields ${configExtra.join(', ') || 'missing'} (critical, save, over-time, chain, auto-hit …) stay manual.`);
  if ((config.resolution ?? raw.resolution) !== 'DICE' || (config.resolution && raw.resolution && config.resolution !== raw.resolution)) return manual('Only DICE resolution is supported.');
  if (kind === 'damage' && (!Array.isArray(config.damageTypes) || !config.damageTypes.length || config.damageTypes.some(type => typeof type !== 'string' || !type))) return manual('Damage spells need a declared damage type.');
  if (kind === 'healing' && (config.healingType !== 'direct' || config.hasHotEffect === true)) return manual('Only direct healing is supported (healing over time stays manual).');
  const price = commonPrice(raw);
  if (!price.supported) return price;
  const cooldown = cooldownOf(raw);
  if (!cooldown.supported) return cooldown;
  return { supported: true, kind, formula: config.formula, damageTypes: kind === 'damage' ? [...config.damageTypes] : [], price: { ap: price.ap, mana: price.mana }, cooldown };
}

// ── Class-owned payment (existing planners, typed results) ──────────────────
const countMap = list => list.reduce((map, item) => ({ ...map, [item]: (map[item] || 0) + 1 }), {});
function classComponent(raw) {
  const cost = raw.resourceCost || {}, values = cost.resourceValues || {};
  return cost.classResource !== undefined || values.classResource !== undefined || cost.spheres !== undefined || cost.notes !== undefined ||
    raw.sphereCost !== undefined || raw.musicalCombo !== undefined || raw.devotionCost !== undefined || raw.devotionGain !== undefined || raw.devotionRequired !== undefined ||
    Object.keys(values).some(key => /_sphere$/i.test(key) || /^note_/i.test(key) || /^devotion_/.test(key));
}
/** Approved cadence resolver pair only (Opening Chord → Resolving Strike). The class-owned
 * planner pays from `musicalCombo.requires`; every other resolver/cadence stays manual. */
const APPROVED_MINSTREL_RESOLVERS = Object.freeze({ minstrel_resolving_strike: [{ note: 'I', count: 1 }, { note: 'V', count: 1 }] });
function resolverConflict(raw, generic) {
  const combo = raw.musicalCombo, approved = APPROVED_MINSTREL_RESOLVERS[raw.id];
  if (!approved) return 'This cadence resolver is outside the approved P9 pair (manual).';
  if (!onlyKeys(generic, ['type', 'cost', 'resolvesCadence']) || generic.type !== 'musical_notes' || generic.resolvesCadence !== true || !integer(generic.cost, 0, 35) ||
    !onlyKeys(combo, ['type', 'requires', 'cadenceName']) || combo.type !== 'resolver' || typeof combo.cadenceName !== 'string' ||
    canonical(combo.requires) !== canonical(approved)) return 'Cadence resolver encoding differs from the approved recipe (manual).';
  return null;
}
function encodingConflict(raw, domain) {
  const cost = raw.resourceCost || {}, values = cost.resourceValues || {};
  const generic = cost.classResource ?? values.classResource;
  if (domain === 'musicalNotes' && (generic?.resolvesCadence !== undefined || raw.musicalCombo?.type === 'resolver')) {
    // The legacy generic count is not a payer; the exact pitch recipe above is.
    const conflict = resolverConflict(raw, generic);
    if (conflict) return conflict;
    if (cost.notes !== undefined || cost.spheres !== undefined || raw.sphereCost !== undefined ||
      raw.devotionCost !== undefined || raw.devotionGain !== undefined || raw.devotionRequired !== undefined ||
      Object.keys(values).some(key => /_sphere$/i.test(key) || /^devotion_/.test(key))) return 'Conflicting non-recipe class resource encodings stay manual.';
    if (cost.classResource !== undefined && values.classResource !== undefined && canonical(cost.classResource) !== canonical(values.classResource)) return 'Duplicate class resource encodings disagree.';
    return Object.keys(values).some(key => /^note_/i.test(key)) ? 'Note recipe encodings disagree (musical combo vs typed note values).' : null;
  }
  if (generic !== undefined && (!onlyKeys(generic, ['type', 'cost', 'gain']) || [generic.cost, generic.gain].some(value => value !== undefined && !integer(value, 0, 35)))) {
    return `Class resource fields ${JSON.stringify(generic)} need a mechanic P9 does not execute (manual).`;
  }
  if (cost.classResource !== undefined && values.classResource !== undefined && canonical(cost.classResource) !== canonical(values.classResource)) return 'Duplicate class resource encodings disagree.';
  if (domain === 'elementalSpheres') {
    const explicit = raw._arcanoneerElements ?? raw.elements ?? cost.spheres ?? raw.sphereCost;
    const typed = Object.entries(values).filter(([key]) => /_sphere$/i.test(key) && !/generate|gain/i.test(key))
      .flatMap(([key, amount]) => Array(Number(amount) || 0).fill(toCanonicalSphere(key)));
    if (explicit !== undefined && typed.length && canonical(countMap((Array.isArray(explicit) ? explicit : []).map(toCanonicalSphere))) !== canonical(countMap(typed))) {
      return 'Sphere recipe encodings disagree (explicit list vs typed sphere counts); creator resolution required.';
    }
  }
  if (domain === 'musicalNotes') {
    const typed = Object.entries(values).filter(([key]) => /^note_/i.test(key));
    if (typed.length && raw.musicalCombo) return 'Note recipe encodings disagree (musical combo vs typed note values).';
  }
  if (domain === 'devotionGauge') {
    for (const [dedicated, nested, genericKey] of [[raw.devotionCost, values.devotion_cost, 'cost'], [raw.devotionGain, values.devotion_gain, 'gain']]) {
      const sources = [dedicated, nested, generic?.[genericKey]].filter(value => value !== undefined && !(value === 0 && genericKey === 'cost'));
      if (new Set(sources.map(Number)).size > 1) return 'Devotion encodings disagree.';
    }
  }
  return null;
}
export function typedClassValue(resource, className, domain) {
  const normalized = normalizeManagedClassResource(resource, className);
  if (!normalized) return null;
  if (domain === 'elementalSpheres') return { type: domain, spheres: [...(normalized.spheres || [])] };
  if (domain === 'musicalNotes') return { type: domain, notes: [...(normalized.notes || [])] };
  if (domain === 'devotionGauge') {
    const { current, max, damage, earnedLevels, spentLevels, bonusLevels } = normalized;
    return { type: domain, current, max, damage, earnedLevels, spentLevels, bonusLevels };
  }
  if (domain === 'hunterFlow') {
    return { type: domain, flow: normalized.flow ?? normalized.current ?? FLOW_MIN };
  }
  const adapter = getSignedAdapter(domain);
  if (adapter && typeof adapter.extractStateFromCharacter === 'function') {
    return adapter.extractStateFromCharacter(normalized, className);
  }
  return null;
}
/** Reads the caster's class payment through the unchanged owning planner and shared A34 cast evaluator. */
export function planClassPayment(raw, classResource, className) {
  const normalized = normalizeManagedClassResource(classResource, className);
  const plan = getManagedSpellResourcePlan(raw, normalized, className);
  if (!plan.handled) {
    if (classComponent(raw)) return manual('This class component has no supported P9 payer (stays manual).');
    return { supported: true, domain: 'none', affordable: true, classPayment: null };
  }
  const domain = plan.bank ? plan.id : plan.id === 'devotionGauge' ? 'devotionGauge' : plan.id;
  if (!getSignedAdapter(domain)) return manual(`${plan.label || domain} payments have no revisioned room home in P9 (stays manual).`);
  const conflict = encodingConflict(raw, domain);
  if (conflict) return manual(conflict);
  if (getManagedResourceId(normalized, className) !== domain) return manual(`This spell is paid with ${plan.label}; the selected character does not own that resource.`);
  if (!plan.affordable) return { supported: true, domain, affordable: false, reason: `Requires ${plan.label}${plan.bank ? ` (${plan.costs.join(', ') || 'recipe'})` : ` ${Math.max(plan.cost, plan.required)}`}; current class state cannot pay.` };
  const before = typedClassValue(normalized, className, domain);
  const price = domain === 'devotionGauge'
    ? { cost: plan.cost, gain: plan.gain, required: plan.required }
    : { costs: [...plan.costs], gains: [...plan.gains] };
  const evaluated = evaluateClassCast(domain, { before, price, strictCapacity: false });
  if (!evaluated.ok) {
    return {
      supported: true,
      domain,
      affordable: false,
      reason: evaluated.reason || `Requires ${plan.label}${plan.bank ? ` (${plan.costs.join(', ') || 'recipe'})` : ` ${Math.max(plan.cost, plan.required)}`}; current class state cannot pay.`
    };
  }
  return {
    supported: true,
    domain,
    affordable: true,
    classPayment: { domain, before: evaluated.before, after: evaluated.after, price: evaluated.price },
    castEffect: evaluated.castEffect,
    disclosure: evaluated.disclosure,
    label: plan.label
  };
}
/** M4B: turn the admitted formula's typed price into the existing bank plan. */
function classPaymentRecord(spec) {
  const { domain, price } = spec;
  if (domain === 'devotionGauge') return { resourceCost: { actionPoints: 0, mana: 0 }, devotionCost: price.cost, devotionGain: price.gain, devotionRequired: price.required };
  if (domain === 'elementalSpheres') return { resourceCost: { spheres: [...price.costs] }, sphereGenerate: [...price.gains] };
  if (domain === 'musicalNotes') {
    const values = {};
    for (const note of price.costs || []) values[`note_${note}`] = (values[`note_${note}`] || 0) - 1;
    for (const note of price.gains || []) values[`note_${note}`] = (values[`note_${note}`] || 0) + 1;
    return { resourceCost: { resourceValues: values } };
  }
  return null;
}
function authoredPayment(support, character) {
  if (!support?.classPaymentSpec) return support;
  const record = classPaymentRecord(support.classPaymentSpec);
  const payment = record ? planClassPayment(record, character?.classResource, character?.class) : manual('This typed class payment has no existing planner.');
  if (!payment.supported) return payment;
  if (!payment.classPayment || canonical(payment.classPayment.price) !== canonical(support.classPaymentSpec.price) ||
    payment.classPayment.domain !== support.classPaymentSpec.domain) return manual('The existing class planner produced a different typed price; manual play only.');
  if (support.kind === 'effect') {
    const { domain, before, price } = payment.classPayment;
    const strictCheck = evaluateClassCast(domain, { before, price, strictCapacity: true });
    if (!strictCheck.ok) return manual(strictCheck.reason || 'The complete gain does not fit; this composed payment stays manual. Nothing was applied.');
  }
  return { ...support, payment };
}
/** Complete support decision for one caster (shape, payer, formula). */
export function supportSpell(spellLike, character) {
  try { return supportSpellUnchecked(spellLike, character); } catch (error) {
    // Repair N3: malformed or missing class state is a manual diagnostic, never an exception.
    return manual(`Class resource state is unavailable or malformed (${error.message}); manual play only.`);
  }
}
function supportSpellUnchecked(spellLike, character) {
  if (!P9_SPELL_EXECUTION) return manual('P9 execution is disabled (rollback); manual play only.');
  if (isSignedGrantId(spellLike?.id)) {
    const hp = roomResourceProjection()?.health;
    const support = signedGrantSupport(spellLike.id, getStore('gameStore')?.getState().multiplayerRoom?.id, character, combatAttributes(character), hp ? { current: hp.current, max: hp.max } : undefined);
    return support.supported ? authoredPayment(support, character) : support;
  }
  if (isAuthored(spellLike)) {
    const hp = roomResourceProjection()?.health;
    const support = authoredSupport(spellLike.id, getStore('gameStore')?.getState().multiplayerRoom?.id, character?.class, combatAttributes(character), hp ? { current: hp.current, max: hp.max } : undefined);
    return support.supported ? authoredPayment(support, character) : support;
  }
  const raw = resolveOriginalSpell(character?.class, spellLike?.id);
  if (!raw) {
    const resolveAdmittedEntry = (entry, roomId) => {
      const hp = roomResourceProjection()?.health;
      const support = authoredSupport(
        actionId(entry.definitionRef),
        roomId,
        character?.class,
        combatAttributes(character),
        hp ? { current: hp.current, max: hp.max } : undefined
      );
      return support.supported ? authoredPayment(support, character) : support;
    };
    const roomId = getStore('gameStore')?.getState().multiplayerRoom?.id;
    const roomEntries = (roomId && spellLike?.authoredDefinitionId && typeof installedEntries === 'function')
      ? installedEntries(roomId)
          .filter(e => e?.definitionRef?.definitionId === spellLike.authoredDefinitionId && e?.definitionRef?.roomId === roomId)
          .sort((a, b) => (b.definitionRef?.definitionVersion || 0) - (a.definitionRef?.definitionVersion || 0))
      : [];
    const latestActivePcEntry = roomEntries.find(e => !e.revoked && !e.creatureOnly) || null;
    if (isObject(spellLike?.authoredDraft)) {
      const rawClassId = spellLike.catalogueSource?.classId || normalizeClassId(character?.class);
      const classId = CLASS_IDS.includes(rawClassId) ? rawClassId : null;
      const subject = {
        ...spellLike.authoredDraft,
        ...(spellLike.authoredDefinitionId !== undefined ? { authoredDefinitionId: spellLike.authoredDefinitionId } : {}),
        ...(spellLike.catalogueSource !== undefined ? { catalogueSource: spellLike.catalogueSource } : {}),
        authoredDraft: spellLike.authoredDraft
      };
      if (roomEntries.length) {
        let matchedActiveEntry = null;
        let matchedRevokedEntry = null;
        let matchedCreatureOnly = false;
        for (const entry of roomEntries) {
          const entryClassId = entry.canonicalDefinition?.binding?.classId ?? null;
          const entryCompiled = definitionFromWizard(subject, {
            roomId,
            classId: entryClassId,
            definitionVersion: entry.definitionRef?.definitionVersion ?? 1
          });
          if (entryCompiled?.ok && canonical(entryCompiled.definition) === canonical(entry.canonicalDefinition)) {
            if (entry.revoked) {
              if (!matchedRevokedEntry) matchedRevokedEntry = entry;
              continue;
            }
            if (entry.creatureOnly) {
              matchedCreatureOnly = true;
              continue;
            }
            if (!matchedActiveEntry) matchedActiveEntry = entry;
          }
        }
        const matchedEntry = matchedActiveEntry || matchedRevokedEntry;
        if (matchedEntry && latestActivePcEntry && (latestActivePcEntry.definitionRef?.definitionVersion || 0) > (matchedEntry.definitionRef?.definitionVersion || 0)) {
          return resolveAdmittedEntry(latestActivePcEntry, roomId);
        }
        if (matchedActiveEntry) return resolveAdmittedEntry(matchedActiveEntry, roomId);
        if (matchedRevokedEntry) return manual('This installed version was revoked. Manual play only.');
        if (matchedCreatureOnly) return manual('This room admission is for a placed creature only; PC Action Bar casts stay manual (Use Admitted abilities).');
        return manual('This Wizard spell was edited after GM admission. Re-submit and admit this exact revision, or Use Admitted abilities for the admitted version; unreviewed edits stay manual.');
      }
      const compiled = definitionFromWizard(subject, { roomId, classId, definitionVersion: 1 });
      if (!compiled.ok) return manual(compiled.reason);
    } else if (roomEntries.length) {
      if (latestActivePcEntry) return resolveAdmittedEntry(latestActivePcEntry, roomId);
      if (roomEntries.some(e => e.revoked)) return manual('This installed version was revoked. Manual play only.');
      if (roomEntries.some(e => e.creatureOnly)) return manual('This room admission is for a placed creature only; PC Action Bar casts stay manual (Use Admitted abilities).');
    }
    return manual('No original class definition or admitted execution reference for this card. Use Admitted abilities for a GM-admitted Wizard version; other library, formulation and weapon actions stay manual.');
  }
  // A slot/library copy that carries different mechanics is not the authored original.
  const mechanics = ['spellType', 'typeConfig', 'targetingConfig', 'resourceCost', 'effectTypes', 'damageConfig', 'healingConfig'];
  const altered = mechanics.filter(key => spellLike[key] !== undefined && canonical(spellLike[key]) !== canonical(raw[key]));
  if (altered.length) return manual(`This copy's ${altered.join(', ')} differ from the authored original; edited or library versions stay manual.`);
  // M4B: a class card whose whole record matches an admitted formula version uses that
  // immutable definition (typed payment and PC-healing consent included) before P9.
  const roomId = getStore('gameStore')?.getState().multiplayerRoom?.id;
  const classId = String(character?.class || '').replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase().replace(/ /g, '_');
  const catalogue = roomId && classId ? catalogueEntry(roomId, raw.id, classId, sha256Hex(canonical(raw))) : null;
  if (catalogue) {
    const hp = roomResourceProjection()?.health;
    const support = authoredSupport(actionId(catalogue.definitionRef), roomId, character?.class, combatAttributes(character), hp ? { current: hp.current, max: hp.max } : undefined);
    if (!support.supported) return support;
    return authoredPayment(support, character);
  }
  // D3=B: a reviewed catalogue spell never falls back to P9 when its admitted version is missing,
  // revoked or unavailable. The server gate is authoritative; this keeps the ordinary UI honest.
  if (cataloguePinFor(raw.id, classId)) {
    return manual('This spell is a reviewed catalogue spell but its admitted version is missing, revoked or unavailable in this room. Refresh admitted abilities or ask the GM to re-admit or repair it. Catalogue spells do not use the P9 fallback; nothing was submitted.');
  }
  // M1: a class record with one debuff block is executable only as an admitted class-effect:v1 profile.
  if (raw.debuffConfig !== undefined) return classEffectSupport(raw, character);
  const shape = supportShape(raw);
  if (!shape.supported) return shape;
  const payment = planClassPayment(raw, character.classResource, character.class);
  if (!payment.supported) return payment;
  const reading = readFormula(shape.formula, combatAttributes(character));
  if (!reading.supported) return reading;
  return { ...shape, raw, payment, reading, definitionId: raw.id, definitionHash: definitionHash(raw), name: raw.name };
}

/**
 * M1 class-effect:v1: the composed effect comes from the reviewed, hash-pinned profile; price, targeting,
 * cooldown and the direct block are validated by the unchanged P9 support helpers on the direct projection,
 * the class payment by the unchanged owning planner and the roll by the approved formula vocabulary with
 * effective attributes. Anything that does not match the profile stays manual with its reason.
 */
function classEffectSupport(raw, character) {
  const recordHash = sha256Hex(canonical(raw));
  const admitted = classEffect.admit(raw, recordHash);
  if (!admitted.ok) return manual(admitted.reason);
  const { entry, terms, kind } = admitted;
  const projection = JSON.parse(JSON.stringify(raw));
  delete projection.debuffConfig; projection.effectTypes = [kind];
  const shape = supportShape(projection);
  if (!shape.supported) return shape;
  if (canonical(shape.price) !== canonical(entry.price)) return manual('Authored AP/mana price differs from the admitted profile (manual).');
  const payment = planClassPayment(raw, character.classResource, character.class);
  if (!payment.supported) return payment;
  if (entry.payment ? payment.domain !== entry.payment.domain || (payment.classPayment && canonical(payment.classPayment.price) !== canonical(entry.payment.price)) : payment.domain !== 'none') {
    return manual('Class payment differs from the admitted profile (manual).');
  }
  const stats = combatAttributes(character), reading = readFormula(shape.formula, stats);
  if (!reading.supported) return reading;
  // The server re-reads the pinned formula with exactly these owner-attested effective scores (review M-1).
  const rollAttributes = Object.fromEntries(classEffect.formulaAttributes(shape.formula).map(name => [name, stats?.[name]]));
  const bound = classEffect.readFormula(shape.formula, rollAttributes);
  if (!bound.supported || bound.reading !== reading.reading || bound.constant !== reading.constant) return manual('The formula reading cannot be bound for the server (manual).');
  return { ...shape, kind: 'class-effect', directKind: kind, raw, payment, reading, rollAttributes, effectTerms: terms, disclosure: classEffect.disclosure(entry),
    branchLines: classEffect.branchLines(terms), damageTypes: terms.direct.damageTypes || [], definitionId: raw.id, definitionHash: classEffect.definitionHash(recordHash), name: raw.name };
}

// ── Rolls ───────────────────────────────────────────────────────────────────
export function recordRoll(mode, reading, faces) {
  if (!(reading.dice.length === 0 ? mode === 'deterministic' : ['digital', 'physical'].includes(mode)) || !Array.isArray(faces) || faces.length !== reading.dice.length) throw Error('Enter every die face for this formula, or calculate a zero-dice proposal.');
  const dice = reading.dice.map((group, index) => {
    const values = faces[index];
    if (!Array.isArray(values) || values.length !== group.count || values.some(face => !Number.isInteger(face) || face < 1 || face > group.sides)) {
      throw Error(`Enter ${group.count} whole d${group.sides} face${group.count > 1 ? 's' : ''} from 1 to ${group.sides}.`);
    }
    return { sides: group.sides, faces: [...values] };
  });
  const total = dice.reduce((sum, group) => sum + group.faces.reduce((a, b) => a + b, 0), reading.constant);
  return { mode, dice, constant: reading.constant, total, reading: reading.reading };
}
export function digitalRoll(reading, random = Math.random) {
  return recordRoll('digital', reading, reading.dice.map(group => Array.from({ length: group.count }, () => Math.floor(random() * group.sides) + 1)));
}

// ── Owner approval and GM command ───────────────────────────────────────────
export function sourcePools(token) {
  if (token?.state?.actorContract?.kind === 'creature') return {
    ap: { current: token.state.currentActionPoints, temp: token.state.tempActionPoints ?? 0 },
    mana: { current: token.state.currentMana, temp: token.state.tempMana ?? 0 }
  };
  const c = token?.character || {};
  return { ap: { current: c.actionPoints?.current, temp: c.tempActionPoints || 0 }, mana: { current: c.mana?.current, temp: c.tempMana || 0 } };
}
/** HP pool for either a creature token or a primary PC attachment. */
export function actorHpValues(token, kind) {
  if (kind === 'character') {
    const h = token?.character?.health || {};
    return { current: h.current, temp: token?.character?.tempHealth || 0, max: h.max };
  }
  return { current: token?.state?.currentHp, temp: token?.state?.tempHealth || 0, max: token?.state?.maxHp ?? token?.stats?.maxHp };
}
export function affordable(pools, price) {
  return ['ap', 'mana'].every(pool => price[pool] === 0 || (Number.isFinite(pools[pool].current) && pools[pool].current + pools[pool].temp >= price[pool]));
}
/** Truthful wording (repair B2): only a refusal of the FIRST submission proves nothing
 * was recorded. A refused re-check can never be read as "no payment". */
const codeLabel = code => String(code || 'refused').replace(/_/g, ' ');
// The server's structured detail names the exact release boundary, retired clock or missing attachment.
const refusalDetail = (code, detail) => typeof detail === 'string' && detail.trim() && detail.trim() !== code ? detail.trim() : '';
const sentence = text => /[.!?]$/.test(String(text).trim()) ? String(text).trim() : `${String(text).trim()}.`;
const noCharge = text => /nothing (?:was|is) (?:applied|charged)/i.test(text) ? '' : ' Nothing was applied or charged.';
const noAppliedOrSpent = text => /nothing (?:was|is) (?:applied|spent)/i.test(text) ? '' : ' Nothing was applied or spent.';
const noPayment = text => /no payment|nothing (?:was|is) (?:applied|charged|spent)/i.test(text) ? '' : ' No payment was recorded.';
const ownerControl = {
  ability_on_cooldown: ' Wait for the existing authenticated turn control to reach the release boundary; do not submit a new approval.',
  cooldown_clock_retired: ' The authenticated cooldown clock is retired; the GM must resolve it manually. Do not submit a new approval.',
  cooldown_clock_required: ' Use the existing combat turn controls to enable authenticated turn tracking, then approve again.',
  cooldown_source_not_in_roster: ' The caster must be in the exact authenticated turn roster; the GM enables turn tracking before another approval.',
  cooldown_capacity: ' The retained cooldown capacity is full; the GM must resolve this cooldown manually.',
  actor_not_found: ' If the exact source or target changed, select its current attachment and approve again.',
  actor_binding_conflict: ' If the exact source or target changed, select its current attachment and approve again.',
  secondary_attachment: ' If the exact source or target changed, select its current attachment and approve again.',
  stale_actor_revision: ' Review the exact current source and target, then approve again with the retained dice.',
  class_home_required: ' Review the current class resource value and approve again.',
  insufficient_resources: ' Review the current AP and mana and approve again.',
  owner_reapproval_required: ' Review the changed terms and approve again with the retained dice.',
  chain_target_order_mismatch: ' The nearest-enemy chain order changed; review the planned order and approve again with the retained dice.',
  chain_target_capacity_exceeded: ' A Chain runs the primary plus at most two additional targets; deselect the extra targets and approve again.',
  stale_area_placement: ' Re-aim the placed area on the current map state, then approve again with the retained dice.',
  area_origin_out_of_range: ' Place the area origin inside the authored range from the caster, then approve again.',
  area_direction_required: ' Set a non-zero line aim direction on the map, then approve again.',
  target_out_of_range: ' Choose an eligible target within the ability\'s range and submit a fresh action.',
  target_out_of_range: ' Choose an eligible target within the spell\'s authored range and approve again.',
  target_not_lowest_hp: ' Review the current lowest-HP eligible target in range and approve again.',
  no_eligible_target_in_range: ' Move into range of an eligible target or have one enter range, then approve again.',
  item_grant_required: ' Equip the granting item copy and use its action from that item.',
  item_grant_ineligible: ' Equip the granting item copy in an eligible slot and try again.',
  item_not_equipped: ' Equip the granting item copy first, then use its action from that item.',
  item_copy_mismatch: ' Equip the exact granting item copy before approving.',
  item_broken: ' Repair the granting item before using its ability.',
  item_slot_disabled: ' Free the off-hand slot from the two-handed weapon before using this item ability.',
  item_ability_mismatch: ' Refresh room admission and use the item copy that carries this exact ability.',
  grant_not_eligible: ' Learn the granting talent rank (and prerequisites) or select the granting heritage before casting.',
  grant_eligibility_changed: ' Your talent rank or heritage selection changed while pending; review the updated grant before approving again.',
  grant_rank_unsupported: ' This talent rank introduces mechanics that are not yet automated in shared combat.',
  grant_rank_mismatch: ' Re-open the grant from your current character sheet so it binds your current learned rank.',
  material_requirement_unmet: ' Add the missing reusable focus (or equip it) or the missing ingredient quantity in your private inventory, then approve again. A reusable focus stays owned; a consumed ingredient is deducted only when the cast is accepted.',
  approval_material_requirement_unmet: ' The required focus or ingredient quantity was removed while approval was pending, so nothing was spent. Restore it in your private inventory and submit a fresh approval.',
  verbal_component_blocked: ' Remove Silenced before casting a spell with a Verbal component.',
  somatic_component_blocked: ' Remove Bound Hands or free a casting hand before casting a spell with a Somatic component.',
  component_requirement_unmet: ' Remove the blocking Silenced or Bound Hands condition (or free a casting hand), then approve again.'
};
const gmControl = {
  effect_schedule_unavailable: ' Enable the existing authenticated turn tracking with this exact target in the roster, or resolve this attempt manually; no new command is sent automatically.',
  ability_on_cooldown: ' Wait for the existing authenticated turn control to reach the release boundary; this confirmation is not replaced automatically.',
  cooldown_clock_retired: ' The authenticated cooldown clock is retired; the GM must resolve it manually. This confirmation is not replaced automatically.',
  cooldown_clock_required: ' Use the existing combat turn controls to enable authenticated turn tracking, then explicitly confirm again.',
  cooldown_source_not_in_roster: ' The caster must be in the exact authenticated turn roster; the GM enables turn tracking before confirming again.',
  cooldown_capacity: ' The retained cooldown capacity is full; the GM must resolve this cooldown manually.',
  actor_not_found: ' The owner must select the exact current attachment and approve again; this confirmation is not replaced automatically.',
  actor_binding_conflict: ' The owner must select the exact current attachment and approve again; this confirmation is not replaced automatically.',
  secondary_attachment: ' The owner must select the exact current attachment and approve again; this confirmation is not replaced automatically.',
  item_grant_required: ' The granting item is required and was not present; this approval cannot resolve.',
  item_grant_ineligible: ' The granting item is no longer eligible; this approval cannot resolve.',
  item_not_equipped: ' The granting item was unequipped; this approval is closed and cannot resolve.',
  item_copy_mismatch: ' The equipped item copy changed; this approval is closed and cannot resolve.',
  item_broken: ' The granting item is broken; this approval is closed and cannot resolve.',
  item_slot_disabled: ' The granting off-hand slot is disabled; this approval is closed and cannot resolve.',
  item_ability_mismatch: ' The granting item ability changed; this approval is closed and cannot resolve.',
  grant_not_eligible: ' The character does not currently hold this talent rank or heritage grant; this approval cannot resolve.',
  grant_eligibility_changed: ' The character\'s talent rank, prerequisite, or ancestry changed before confirmation; this approval is closed and nothing was applied or spent.',
  grant_rank_unsupported: ' The character\'s current talent rank is not supported for automated room execution.',
  grant_rank_mismatch: ' The character\'s learned rank changed since this approval was prepared; close it and approve again.',
  material_requirement_unmet: ' A required linked material reagent or focus is missing from the caster\'s private holdings; this approval is closed with zero spend and effects.',
  approval_material_requirement_unmet: ' This approval was closed because a required reagent became unavailable; the owner must replenish and submit a fresh approval.',
  verbal_component_blocked: ' A Verbal component condition prevents casting; this approval is closed with zero spend and effects.',
  somatic_component_blocked: ' A Somatic component condition prevents casting; this approval is closed with zero spend and effects.',
  component_requirement_unmet: ' A spell component requirement was not met; this approval is closed with zero spend and effects.',
  target_out_of_range: ' Move the target back inside range or cancel this pending action and submit a fresh legal action.'
};
const gmFallback = {
  effect_schedule_unavailable: 'Structured expiry needs active authenticated turn tracking with this target in the exact roster (and schedule capacity)',
  ability_on_cooldown: 'The ability is on cooldown',
  cooldown_clock_retired: 'The authenticated cooldown clock is retired or unavailable',
  cooldown_clock_required: 'Authenticated turn tracking is not enabled',
  cooldown_source_not_in_roster: 'The caster is not in the exact authenticated turn roster',
  cooldown_capacity: 'The retained cooldown capacity is full',
  actor_not_found: 'The exact source or target is missing, replaced or no longer bound',
  actor_binding_conflict: 'The exact source or target is missing, replaced or no longer bound',
  secondary_attachment: 'The exact source or target is missing, replaced or no longer bound',
  item_grant_required: 'An eligible equipped granting item copy is required',
  item_grant_ineligible: 'The granting item copy is no longer eligible',
  item_not_equipped: 'The granting item copy is no longer equipped',
  item_copy_mismatch: 'The equipped item does not match the exact granting item copy',
  item_broken: 'The granting item copy is broken',
  item_slot_disabled: 'The granting item slot is disabled',
  item_ability_mismatch: 'The granting item copy no longer matches the admitted ability',
  grant_not_eligible: 'The character does not hold the required talent rank or heritage grant',
  grant_eligibility_changed: 'The character\'s talent rank or heritage grant eligibility changed while pending',
  grant_rank_unsupported: 'The learned talent rank uses effects that stay manual in shared rooms',
  grant_rank_mismatch: 'The approval version does not match the character\'s current learned rank',
  material_requirement_unmet: 'A required linked material component is missing from private inventory holdings',
  approval_material_requirement_unmet: 'A required linked material component was removed while approval was pending',
  verbal_component_blocked: 'A Verbal casting component requirement is currently blocked',
  somatic_component_blocked: 'A Somatic casting component requirement is currently blocked',
  component_requirement_unmet: 'A spell component requirement is currently unmet',
  target_out_of_range: 'Target is out of range of the ability'
};
export const OWNER_REAPPROVAL_TEXT = 'The server closed this approval before acceptance because its terms changed. Nothing was applied or spent. Review the changed terms and the retained dice, then approve again.';
export function ownerRefusal(firstSubmission, code, detail = '') {
  if (code === 'approval_consumed') return { phase: 'unresolved', message: 'This approval was already used; the payment was recorded (its receipt is no longer retained). Reconcile with the GM.' };
  if (firstSubmission && code !== 'retry_window_expired') {
    const reason = refusalDetail(code, detail);
    const text = reason ? `Not registered: ${sentence(reason)}` : `Not registered (${codeLabel(code)})`;
    return { phase: 'refused', message: `${text}${reason ? noPayment(text) : ' — no payment was recorded.'}${ownerControl[code] || ''}` };
  }
  return { phase: 'unresolved', message: `The server can no longer confirm this approval (${codeLabel(code)}). A payment may have been recorded; reconcile with the GM. It is never re-sent automatically.` };
}
export function gmRefusal(isRetry, code, detail = '') {
  // A11: movement combinations — say why, and whether reviewing again can help.
  if (!isRetry && code === 'modifier_combination_changed') return { phase: 'retry', message: 'The target’s movement effects changed since this outcome was shown. Nothing was applied; review the add/refresh outcome and accept again.' };
  if (!isRetry && ['modifier_combination_unresolved', 'movement_modifier_capacity', 'modifier_identity_required'].includes(code)) return { phase: 'refused', message: `${typeof detail === 'string' && detail && detail !== code ? detail : 'This movement combination is not decided by the recorded policy.'} Nothing was applied or charged; the GM resolves it manually.` };
  if (code === 'creature_revalidation_required') return { phase: 'retry', message: 'Creature state changed. Nothing applied. Review current HP, bounds and conditions, then explicitly revalidate the original attempt with the same faces.' };
  if (code === 'actor_stunned') return { phase: 'retry', message: 'Stunned: no actions or reactions. Nothing applied. Retain the command and roll; remove all source instances, then review and accept again.' };
  // A re-check that cannot be confirmed may already have landed; never turn it into a no-mutation claim.
  if (isRetry || code === 'retry_window_expired') return { phase: 'unresolved', message: `The server can no longer confirm this command (${codeLabel(code)}). It may have been applied; reconcile before acting again. It was not resubmitted.` };
  if (code === 'owner_reapproval_required') {
    const reason = refusalDetail(code, detail) || 'The approved caster state, inputs or price changed';
    return { phase: 'reapproval', message: `${sentence(reason)}${noAppliedOrSpent(reason)} The owner must review the changed terms and approve again with the retained dice; this confirmation is not resubmitted.` };
  }
  if (gmControl[code]) {
    const reason = refusalDetail(code, detail) || gmFallback[code];
    return { phase: 'refused', message: `${sentence(reason)}${noCharge(reason)}${gmControl[code]}` };
  }
  if (['stale_actor_revision', 'insufficient_resources'].includes(code)) return { phase: 'retry', message: `Actors changed (${codeLabel(code)}). Nothing was applied or charged; review and accept again.` };
  return { phase: 'refused', message: `Refused (${codeLabel(code)}); nothing was applied.` };
}
export function buildApproval(args) {
  const payload = buildApprovalPayload(args);
  if (Array.isArray(args?.support?.materials) && args.support.materials.length > 0 && !payload.materials) {
    return Object.freeze(JSON.parse(JSON.stringify({ ...payload, materials: args.support.materials })));
  }
  return payload;
}
function buildApprovalPayload({ support, tokens, sourceRef, targetRef, targetRefs, areaOrigin, areaTarget, roomId, mapId, actionEpoch, baseCommitSequence, roll, rolls, flowCheck, approvalId, triggerOfferId, outcome, chosenBranch, itemGrant }) {
  if (triggerOfferId !== undefined && !/^[0-9a-f]{64}$/.test(triggerOfferId)) throw Error('The selected trigger offer is malformed; nothing submitted.');
  const source = exactActor(tokens, sourceRef, roomId, mapId);
  if (sourceRef.kind !== 'character') throw Error('The caster must be your exact primary character attachment.');
  if (itemGrant !== undefined && itemGrant !== null) {
    const shape = validateItemGrantShape(itemGrant);
    if (!shape.ok) throw Error(shape.reason);
    const check = evaluateEquippedItemEligibility({ equipment: source.character?.equipment, grant: itemGrant });
    if (!check.eligible) throw Error(`${check.reason} Nothing submitted.`);
  }
  if (support?.isTwoTarget || isTwoTarget({ spell: support })) {
    if (!support?.supported || !support.payment?.affordable) throw Error(support?.payment?.reason || 'This spell cannot be paid right now.');
    if (!affordable(sourcePools(source), support.price)) throw Error('Insufficient AP or mana (temporary pools count first); nothing submitted.');
    if (!Array.isArray(targetRefs) || targetRefs.length !== 2) throw Error('Choose one enemy target for damage and one ally target for healing.');
    const [dmgRef, healRef] = targetRefs;
    const healPc = healRef?.kind === 'character';
    for (const [label, tRef] of [['damage', dmgRef], ['healing', healRef]]) {
      if (!tRef || typeof tRef !== 'object') throw Error(`Choose a valid bound ${label} target.`);
      if (sameExactRef(sourceRef, tRef)) throw Error('Two-target immediate spells require two distinct targets.');
      if (label === 'damage' && tRef.kind !== 'creature') throw Error('The damage component must target one creature.');
      if (label === 'healing' && tRef.kind !== 'creature' && !(healPc && tRef.kind === 'character')) throw Error('Choose one creature or one allied player character for the healing component.');
      if (tRef.mapId !== mapId) throw Error('Both targets must be on the caster’s map.');
      const tok = exactActor(tokens, tRef, roomId, mapId);
      if (tok?.state?.hiddenFromPlayers === true || tok?.hiddenFromPlayers === true || tok?.state?.isHidden === true || tok?.isHidden === true) {
        throw Error('Choose exact visible bound targets on the current map.');
      }
    }
    if (healPc && support.twoTargetTerms?.healing?.targeting?.restriction !== 'ally') {
      throw Error('Only an allied player character may be healed by a two-target cast.');
    }
    if (sameExactRef(dmgRef, healRef)) throw Error('Damage and healing components must target two different actors.');
    if (!rolls?.damage || rolls.damage.reading !== support.readings?.damage?.reading) throw Error('Record one roll for the damage component first.');
    if (!rolls?.healing || rolls.healing.reading !== support.readings?.healing?.reading) throw Error('Record one roll for the healing component first.');
    if (!Number.isSafeInteger(baseCommitSequence) || baseCommitSequence < 0) throw Error('Current room snapshot required (commit sequence).');
    return Object.freeze(JSON.parse(JSON.stringify({
      version: 1, roomId, approvalId, actionEpoch, baseCommitSequence, source: sourceRef, targets: [dmgRef, healRef],
      twoTargetTerms: support.twoTargetTerms,
      spell: { definitionId: support.definitionId, definitionHash: support.definitionHash, name: support.name, kind: 'two-target', damageTypes: support.damageTypes },
      roll: null, rolls: { damage: rolls.damage, healing: rolls.healing }, price: support.price, classPayment: null,
      ...(triggerOfferId ? { triggerOfferId } : {}),
      ...(itemGrant ? { itemGrant } : {})
    })));
  }
  if (support?.isArea || String(support?.definitionHash || '').startsWith(`${AREA_CAPABILITY}/`)) {
    if (!isAreaRollProcedureApproved()) throw Error(AREA_ROLL_UNAPPROVED_REASON);
    if (!support?.supported || !support.payment?.affordable) throw Error(support?.payment?.reason || 'This spell cannot be paid right now.');
    if (!affordable(sourcePools(source), support.price)) throw Error('Insufficient AP or mana (temporary pools count first); nothing submitted.');
    if (support.areaTerms?.aoeShape === 'line' || support.areaTerms?.aoeShape === 'cone') {
      const isCone = support.areaTerms?.aoeShape === 'cone';
      if (!areaOrigin || !Number.isFinite(areaOrigin.x) || !Number.isFinite(areaOrigin.y) ||
          !areaTarget || !Number.isFinite(areaTarget.x) || !Number.isFinite(areaTarget.y) ||
          Math.hypot(areaTarget.x - areaOrigin.x, areaTarget.y - areaOrigin.y) <= 1e-6) {
        throw Error(isCone
          ? 'Aim the 90° cone from the caster’s centre before approving.'
          : 'Aim the line direction on the map before approving (it starts at the caster).');
      }
    }
    if (!Array.isArray(targetRefs) || targetRefs.length < 1) throw Error('Select at least one creature target in the placed area first.');
    const cap = Math.min(MAX_AREA_TARGETS, support.areaTerms?.maxTargets || MAX_AREA_TARGETS);
    if (targetRefs.length > MAX_AREA_TARGETS || targetRefs.length > cap) {
      throw Error(`area_target_capacity_exceeded: Technical limit of ${cap} creature targets (up to 9 actors including source) exceeded; deselect targets before approving.`);
    }
    targetRefs.forEach((tRef, idx) => {
      if (!tRef || typeof tRef !== 'object') throw Error('Choose exact bound creature targets.');
      if (sameExactRef(sourceRef, tRef)) throw Error('source_in_targets: Caster cannot be included in area targets.');
      if (tRef.kind !== 'creature') throw Error('unsupported_area_target_kind: M6A area execution supports creature targets only; PC targets are excluded.');
      if (tRef.mapId !== mapId) throw Error('cross_map_area_target: Every area target must be on the caster’s map.');
      const targetToken = exactActor(tokens, tRef, roomId, mapId);
      if (targetToken?.state?.hiddenFromPlayers === true || targetToken?.hiddenFromPlayers === true) {
        throw Error('Choose an exact bound room actor on the current map.');
      }
      if (targetRefs.slice(0, idx).some(other => sameExactRef(other, tRef))) throw Error('duplicate_target_actor: Duplicate area target actor refused.');
    });
    if (support.areaTerms?.aoeShape === 'circle' && (!areaOrigin || !Number.isFinite(areaOrigin.x) || !Number.isFinite(areaOrigin.y))) {
      throw Error('Place the circle on the map before approving.');
    }
    if (!roll || roll.reading !== support.reading.reading) throw Error('Record one roll for this exact formula first.');
    if (!Number.isSafeInteger(baseCommitSequence) || baseCommitSequence < 0) throw Error('Current room snapshot required (commit sequence).');
    return Object.freeze(JSON.parse(JSON.stringify({
      version: 1, roomId, approvalId, actionEpoch, baseCommitSequence, source: sourceRef, targets: targetRefs,
      spell: { definitionId: support.definitionId, definitionHash: support.definitionHash, name: support.name, kind: support.kind, damageTypes: support.damageTypes },
      areaTerms: support.areaTerms, areaRollProcedure: AREA_ROLL_PROCEDURE,
      ...(areaOrigin && Number.isFinite(areaOrigin.x) && Number.isFinite(areaOrigin.y) ? { areaOrigin: { x: areaOrigin.x, y: areaOrigin.y } } : {}),
      ...((support.areaTerms?.aoeShape === 'line' || support.areaTerms?.aoeShape === 'cone') && areaTarget && Number.isFinite(areaTarget.x) && Number.isFinite(areaTarget.y) ? { areaTarget: { x: areaTarget.x, y: areaTarget.y } } : {}),
      roll, price: support.price, classPayment: support.payment.classPayment, ...(triggerOfferId ? { triggerOfferId } : {}),
      ...(itemGrant ? { itemGrant } : {}),
      ...(support.rollAttributes && Object.keys(support.rollAttributes).length ? {
        rollAttributes: support.rollAttributes,
        formulaSourceRevision: source.state.actorContract.revision,
        formulaSourceHash: sha256Hex(canonical({ character: source.character, conditions: source.state?.conditions || [] }))
      } : {})
    })));
  }
  if (support?.isChain || String(support?.definitionHash || '').startsWith(`${CHAIN_CAPABILITY}/`)) {
    if (!chainPolicy.approved()) throw Error(chainPolicy.UNAPPROVED_REASON);
    if (!support?.supported || !support.payment?.affordable) throw Error(support?.payment?.reason || 'This spell cannot be paid right now.');
    if (!affordable(sourcePools(source), support.price)) throw Error('Insufficient AP or mana (temporary pools count first); nothing submitted.');
    if (!Array.isArray(targetRefs) || targetRefs.length < 1) throw Error('Select at least one creature target for the chain spell first.');
    const cap = Math.min(MAX_CHAIN_TARGETS, 1 + (support.chainTerms?.maxJumps || 0));
    if (targetRefs.length > MAX_CHAIN_TARGETS || targetRefs.length > cap) {
      throw Error(`chain_target_capacity_exceeded: Chain limit of ${cap} creature targets exceeded; deselect targets before approving.`);
    }
    targetRefs.forEach((tRef, idx) => {
      if (!tRef || typeof tRef !== 'object') throw Error('Choose exact bound creature targets.');
      if (sameExactRef(sourceRef, tRef)) throw Error('source_in_targets: Caster cannot be included in chain targets.');
      if (tRef.kind !== 'creature') throw Error('unsupported_area_target_kind: Chain execution supports creature targets only; PC targets are excluded.');
      if (tRef.mapId !== mapId) throw Error('cross_map_target: Every chain target must be on the caster map.');
      const targetToken = exactActor(tokens, tRef, roomId, mapId);
      if (isTokenHidden(targetToken)) throw Error('Choose an exact bound room actor on the current map.');
      if (targetRefs.slice(0, idx).some(other => sameExactRef(other, tRef))) throw Error('duplicate_target_actor: Chain spells cannot revisit the same target.');
    });
    if (!roll || roll.reading !== support.reading.reading) throw Error('Record one roll for this exact formula first.');
    if (!Number.isSafeInteger(baseCommitSequence) || baseCommitSequence < 0) throw Error('Current room snapshot required (commit sequence).');
    return Object.freeze(JSON.parse(JSON.stringify({
      version: 1, roomId, approvalId, actionEpoch, baseCommitSequence, source: sourceRef, targets: targetRefs,
      spell: { definitionId: support.definitionId, definitionHash: support.definitionHash, name: support.name, kind: support.kind, damageTypes: support.damageTypes },
      chainTerms: support.chainTerms,
      roll, price: support.price, classPayment: null, ...(triggerOfferId ? { triggerOfferId } : {}),
      ...(itemGrant ? { itemGrant } : {}),
      ...(support.rollAttributes && Object.keys(support.rollAttributes).length ? {
        rollAttributes: support.rollAttributes,
        formulaSourceRevision: source.state.actorContract.revision,
        formulaSourceHash: sha256Hex(canonical({ character: source.character, conditions: source.state?.conditions || [] }))
      } : {})
    })));
  }
  exactActor(tokens, targetRef, roomId, mapId);
  if (support?.saveTerms && (targetRef.kind !== 'creature' || sameExactRef(sourceRef, targetRef))) throw Error('A spell with a saving throw on its Direct Damage part targets one other creature; a player character target stays manual. Nothing submitted.');
  const health = !!support?.rollHealth;
  const formula = isFormula({ spell: support });
  const pcHealing = formula && support?.targetRoute === 'primary-pc-healing';
  const selfHealing = support?.selfHealing === true;
  if (selfHealing && (!sameExactRef(sourceRef, targetRef) || targetRef.kind !== 'character' || support.kind !== 'healing')) {
    throw Error('This self-targeted healing ability applies only to your own exact primary character.');
  }
  if (!selfHealing && isAuthored(support) && support.kind === 'healing' && sameExactRef(sourceRef, targetRef)) {
    throw Error('This authored ability does not permit self targeting.');
  }
  if (formula && !selfHealing && (pcHealing ? (targetRef.kind !== 'character' || sameExactRef(sourceRef, targetRef) || support.kind !== 'healing')
    : targetRef.kind !== 'creature')) throw Error(pcHealing ? 'This formula version requires one distinct primary player character target.' : 'This formula version supports one distinct creature target; PC/self routes need separate admission support.');
  if (!support?.supported || !support.payment?.affordable) throw Error(support?.payment?.reason || 'This spell cannot be paid right now.');
  if (!affordable(sourcePools(source), support.price)) throw Error('Insufficient AP or mana (temporary pools count first); nothing submitted.');
  const condition = support.kind === 'condition', composed = support.kind === 'class-effect', bundle = support.kind === 'effect', direct = bundle && !!support.effectTerms.direct, outcomeSpell = support.isOutcome === true || support.kind === 'outcome', channeled = support.isChanneled === true || support.kind === 'channeled';
  if (channeled) {
    if (targetRef.kind !== 'creature' || sameExactRef(sourceRef, targetRef)) throw Error('Channeled spells target one distinct creature.');
    if (!Number.isSafeInteger(baseCommitSequence) || baseCommitSequence < 0) throw Error('Current room snapshot required (commit sequence).');
    return Object.freeze(JSON.parse(JSON.stringify({
      version: 1, roomId, approvalId, actionEpoch, baseCommitSequence, source: sourceRef, target: targetRef,
      spell: { definitionId: support.definitionId, definitionHash: support.definitionHash, name: support.name, kind: 'channeled', damageTypes: support.damageTypes || [] },
      channelTerms: support.channelTerms,
      roll: null, price: support.price, classPayment: null,
      ...(triggerOfferId ? { triggerOfferId } : {}),
      ...(itemGrant ? { itemGrant } : {})
    })));
  }
  if (outcomeSpell) {
    if (targetRef.kind !== 'creature' || sameExactRef(sourceRef, targetRef)) throw Error('Outcome-branched spells target one distinct creature.');
    let resolvedOutcome;
    try {
      randomOutcome.validateSettledOutcome(outcome);
      resolvedOutcome = randomOutcome.resolveBranch(support.outcomeTable, outcome);
    } catch (err) {
      throw Error(err.message);
    }
    if (!resolvedOutcome.ok) throw Error(resolvedOutcome.reason);
    if (chosenBranch && canonical(chosenBranch) !== canonical(resolvedOutcome.branch)) {
      throw Error('Selected branch does not match the recorded random outcome.');
    }
    const reading = randomOutcome.readBranchFormula(resolvedOutcome.branch.effect.formula);
    const validRoll = reading.dice.length === 0
      ? (roll && roll.mode === 'deterministic' && Array.isArray(roll.dice) && roll.dice.length === 0 &&
          roll.constant === reading.constant && roll.total === reading.constant && roll.reading === reading.reading)
      : (roll && roll.reading === reading.reading && ['digital', 'physical'].includes(roll.mode) &&
          roll.dice?.length === 1 && roll.dice[0].sides === reading.dice[0].sides && roll.dice[0].faces?.length === reading.dice[0].count);
    if (!validRoll) throw Error(`Record one roll for "${resolvedOutcome.branch.label}" (${reading.reading}) first.`);
    if (!Number.isSafeInteger(baseCommitSequence) || baseCommitSequence < 0) throw Error('Current room snapshot required (commit sequence).');
    return Object.freeze(JSON.parse(JSON.stringify({
      version: 1, roomId, approvalId, actionEpoch, baseCommitSequence, source: sourceRef, target: targetRef,
      spell: { definitionId: support.definitionId, definitionHash: support.definitionHash, name: support.name, kind: 'outcome', damageTypes: [] },
      outcome: resolvedOutcome.outcome,
      chosenBranch: resolvedOutcome.branch,
      roll, price: support.price, classPayment: null,
      ...(triggerOfferId ? { triggerOfferId } : {}),
      ...(itemGrant ? { itemGrant } : {})
    })));
  }
  if (composed && (sameExactRef(sourceRef, targetRef) || targetRef.kind !== 'creature')) throw Error('Choose one distinct exact bound creature target.');
  if (bundle) {
    if (sameExactRef(sourceRef, targetRef)) throw Error('Choose one distinct exact bound creature or primary PC target.');
    if (targetRef.kind === 'character') {
      const consent = authoredEffect.pcConsent(support.effectTerms, 'character');
      if (!consent.ok) throw Error(consent.message);
      if (support.effectTerms.direct?.kind === 'damage' && roll?.total === 0) throw Error('bundle_zero_damage_unsupported: Nothing is charged or applied; resolve this whole bundle manually.');
    }
  }
  if (condition ? sameExactRef(sourceRef, targetRef) : (!bundle || direct) && (!roll || roll.reading !== support.reading.reading)) throw Error(condition ? 'Choose one distinct exact bound creature or primary PC target.' : 'Record one roll for this exact formula first.');
  if (!Number.isSafeInteger(baseCommitSequence) || baseCommitSequence < 0) throw Error('Current room snapshot required (commit sequence).');
  const hunterFlowAction = support?.isHunterFlow || String(support?.definitionHash || '').startsWith(`${FLOW_CAPABILITY}/`);
  let hunterClassPayment = support.payment.classPayment;
  let validatedFlowCheck = null;
  if (hunterFlowAction) {
    if (targetRef.kind !== 'creature' || sameExactRef(sourceRef, targetRef)) throw Error('Quick Draw targets one other creature; player character targets stay manual.');
    let flowFaces;
    try {
      flowFaces = validateFlowCheckRoll(flowCheck);
    } catch (_) {
      throw Error('Record one 2d6 Flow check roll for Quick Draw first.');
    }
    const preRollFlow = source.committedHunterFlow;
    if (!Number.isSafeInteger(preRollFlow) || preRollFlow < FLOW_MIN || preRollFlow > FLOW_MAX) throw Error('Hunter Flow is not confirmed for this actor.');
    const outcome = evaluateClassCast('hunterFlow', {
      before: { type: 'hunterFlow', flow: preRollFlow },
      price: { kind: 'flow-check' },
      castInput: { mode: flowCheck.mode, dice: [{ sides: 6, faces: flowFaces }] },
      roll,
      hit: true
    });
    validatedFlowCheck = { mode: flowCheck.mode, dice: [{ sides: 6, faces: flowFaces }] };
    hunterClassPayment = {
      domain: 'hunterFlow',
      before: outcome.before,
      after: outcome.after,
      price: outcome.price
    };
  }
  return Object.freeze(JSON.parse(JSON.stringify({ version: 1, roomId, approvalId, actionEpoch, baseCommitSequence, source: sourceRef, target: targetRef,
    spell: { definitionId: support.definitionId, definitionHash: support.definitionHash, name: support.name, kind: support.kind, damageTypes: support.damageTypes },
    roll: condition || (bundle && !direct) ? null : roll, price: support.price, classPayment: hunterClassPayment, ...(triggerOfferId ? { triggerOfferId } : {}),
    ...(itemGrant ? { itemGrant } : {}),
    ...(hunterFlowAction ? { flowCheck: validatedFlowCheck } : {}),
    ...(condition ? { conditionTerms: { conditionKey: 'stunned', timing: support.timing } } : {}), ...(bundle ? { effectTerms: support.effectTerms } : {}),
    ...(composed ? { effectTerms: support.effectTerms, disclosure: support.disclosure, rollAttributes: support.rollAttributes } : {}),
    ...(health ? { rollHealth: support.rollHealth } : {}),
    // Direct-damage save: the admitted save term, approved for both recorded outcomes (owner PC -> one creature only).
    ...(support.saveTerms ? { saveTerms: support.saveTerms } : {}),
    // M5 composition + M4A: the same owner-attested inputs and caster-snapshot binding as a formula action.
    ...(bundle && direct && support.rollAttributes ? { rollAttributes: support.rollAttributes, formulaSourceRevision: source.state.actorContract.revision,
      formulaSourceHash: sha256Hex(canonical({ character: source.character, conditions: source.state?.conditions || [] })) } : {}),
    ...(formula ? { rollAttributes: support.rollAttributes, formulaSourceRevision: source.state.actorContract.revision,
      formulaSourceHash: sha256Hex(canonical({ character: source.character, conditions: source.state?.conditions || [] })) } : {}) })));
}
/** A05 / A43: classify typed defenses (eligible equipment DR, lone flat DR, published 25/50/100 tiers in signed order) for single-target immediate damage spells. */
export function classifySpellDefenses({ approval, target, loaded, bundled, abilities = [], equipmentBlock = null, rollOutcome = 'hit', bundledDataLoaded = true }) {
  if (!approval || approval.spell?.kind !== 'damage') return null;
  return classifyTypedDefenses({
    proposed: approval.roll?.total ?? 0,
    damageTypes: approval.spell.damageTypes,
    rollOutcome,
    target,
    loaded,
    bundled,
    abilities,
    equipmentBlock,
    bundledDataLoaded
  });
}

export function planSpellCommand({ approval, contentHash, tokens, roomId, mapId, finalAmount, reason = '', adjudicated, resolution, branch, targetOutcomes, twoTargetOutcomes, hit, defense = null, verdict = null, verdictNote = '', tieRulings }) {
  if (isTwoTarget(approval)) {
    return planTwoTargetSpellCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, twoTargetOutcomes });
  }
  if (isArea(approval)) {
    if (!isAreaRollProcedureApproved()) throw Error(AREA_ROLL_UNAPPROVED_REASON);
    return planAreaSpellCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, targetOutcomes });
  }
  if (isChain(approval)) {
    if (!chainPolicy.approved()) throw Error(chainPolicy.UNAPPROVED_REASON);
    return planChainSpellCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, targetOutcomes, hit, tieRulings });
  }
  if (classEffect.isClassEffect(approval)) return planClassEffectCommand({ approval, contentHash, tokens, roomId, mapId, finalAmount, reason, adjudicated, branch });
  if (authoredEffect.isEffect(approval)) return planEffectCommand({ approval, contentHash, tokens, roomId, mapId, finalAmount, reason, adjudicated, resolution, branch });
  if (authoredChanneled.isChanneled(approval)) return planChanneledCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, resolution });
  if (authoredCondition.isCondition(approval)) {
    if (approval.source.kind === 'character') {
      if (canonical(resolution?.timing) !== canonical(approval.conditionTerms.timing) || !resolution?.timingNote?.trim() || resolution.timingNote.length > 300 || typeof resolution.evidence !== 'string' || resolution.evidence.length > 2000) throw Error('Required GM timing clarification must retain the owner-approved duration. Changed terms need new approval.');
      approval = { ...approval, resolution };
    }
    if (adjudicated !== true || approval.resolution?.gmConfirmed !== true) throw Error('Explicit GM-confirmed successful outcome required.');
    const source = exactActor(tokens, approval.source, roomId, mapId), target = exactActor(tokens, approval.target, roomId, mapId);
    const pools = sourcePools(source), payment = {};
    for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
    if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
    return { entries: [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment },
      { ref: approval.target, expectedRevision: target.state.actorContract.revision, conditions: [{ op: 'add', recordId: approval.approvalId, record: authoredCondition.recordFor(approval) }] }],
      extra: { source: approval.source, target: approval.target, approval: { approvalId: approval.approvalId, contentHash }, adjudication: {
        definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash, chosenResult: JSON.stringify(authoredCondition.resultFor(approval)), finalAmount: 0, adjustmentReason: '' } } };
  }
  if (adjudicated !== true) throw Error('GM must explicitly adjudicate legality, range, defense and mitigation.');
  if (!integer(finalAmount, 0, 100000)) throw Error('Enter a whole, nonnegative final amount.');
  const hunterFlowAction = isHunterFlow(approval.spell) || String(approval.spell?.definitionHash || '').startsWith(`${FLOW_CAPABILITY}/`);
  if (hunterFlowAction) {
    if (typeof hit !== 'boolean') throw Error('Record whether Quick Draw hit or missed first.');
    if (!hit && finalAmount !== 0) throw Error('Quick Draw miss must deal 0 final damage (D-S1).');
  }
  const outcomeSpell = isOutcome(approval);
  const effectiveKind = outcomeSpell ? approval.chosenBranch?.effect?.kind : approval.spell.kind;
  let defenseRecord = null;
  let expectedBaseline = approval.roll.total;
  if (defense && effectiveKind === 'damage' && !hunterFlowAction && !outcomeSpell) {
    const categories = [...new Set((defense.manual || []).map(item => item.source))];
    if (categories.length && !['not-applicable', 'applied-in-final'].includes(verdict)) {
      throw Error('Choose one verdict for the listed defenses.');
    }
    defenseRecord = {
      damageType: approval.spell.damageTypes?.[0] || '',
      automated: defense.automated || null,
      afterDefense: defense.afterDefense,
      manual: categories,
      ruling: categories.length ? { verdict, note: String(verdictNote || '').slice(0, 300) } : null
    };
    expectedBaseline = defenseRecord.afterDefense;
  }
  if (!hunterFlowAction && (typeof reason !== 'string' || reason.length > 2000 || (finalAmount !== expectedBaseline && !reason.trim()))) throw Error('Explain the adjustment from the recorded total.');
  if (hunterFlowAction && (typeof reason !== 'string' || reason.length > 2000)) throw Error('Explain the adjustment from the recorded total.');
  // Direct-damage save: the GM records one owner-approved outcome; the amount applied is derived from the GM's final amount by the
  // shared rule (the server re-derives it and refuses any other number).
  const save = approval.saveTerms || null;
  if (save && !directSave.BRANCHES.includes(branch)) throw Error('Record whether the target saved or failed first.');
  if (save && directSave.policyRefusal(save)) throw Error(directSave.policyRefusal(save));
  const appliedAmount = save ? directSave.appliedAmount(save, branch, finalAmount) : finalAmount;
  const source = exactActor(tokens, approval.source, roomId, mapId), target = exactActor(tokens, approval.target, roomId, mapId);
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  const targetValues = approval.target.kind === 'character' ? { current: target.character?.health?.current, temp: target.character?.tempHealth || 0, max: target.character?.health?.max }
    : { current: target.state?.currentHp, temp: target.state?.tempHealth || 0, max: target.state?.maxHp ?? target.stats?.maxHp };
  const isImmediateDamage = effectiveKind === 'damage' && !outcomeSpell && !hunterFlowAction;
  const breakdown = isImmediateDamage && Number.isFinite(targetValues.current) ? calculateDamageBreakdown({
    route: 'wizard-spell',
    damageTypes: approval.spell.damageTypes,
    roll: approval.roll,
    rollOutcome: 'hit',
    proposed: approval.roll.total,
    defense: defense || null,
    gmFinalAmount: finalAmount,
    adjustmentReason: reason.trim(),
    save,
    saveBranch: save ? branch : null,
    beforeHp: { current: targetValues.current, temp: targetValues.temp }
  }) : null;
  const hp = breakdown ? breakdown.finalHp
    : effectiveKind === 'damage' ? depleteTempFirst(targetValues.current, targetValues.temp, appliedAmount)
    : { current: Math.min(targetValues.max, targetValues.current + finalAmount), temp: targetValues.temp };
  if (![hp.current, hp.temp].every(Number.isFinite)) throw Error('Target resources are unavailable; refresh the room snapshot.');
  const self = sameExactRef(approval.source, approval.target);
  if (isAuthored(approval.spell) && !self && !Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  const classPayment = approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: contentHash } } : {};
  const entries = [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: self ? { ...payment, hp } : payment, ...classPayment }];
  if (!self) entries.push({ ref: approval.target, expectedRevision: target.state.actorContract.revision, finalResources: { hp } });
  const names = { sourceName: source.character?.name || source.name || source.id, targetName: target.character?.name || target.state?.customName || target.name || target.id };
  const flowOutcome = hunterFlowAction
    ? resolveQuickDrawOutcome({
        preRollFlow: approval.classPayment?.before?.flow ?? approval.classPayment?.beforePublic?.current ?? FLOW_MIN,
        flowDice: approval.flowCheck?.dice?.[0]?.faces || [],
        hit,
        baseRollTotal: approval.roll?.total ?? 0
      })
    : null;
  return { entries, extra: { source: approval.source, target: approval.target, approval: { approvalId: approval.approvalId, contentHash },
    adjudication: { definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash,
      chosenResult: JSON.stringify({ capability: outcomeSpell ? OUTCOME_CAPABILITY : hunterFlowAction ? FLOW_CAPABILITY : isDeterministic(approval) ? DETERMINISTIC_CAPABILITY : isHealth(approval) ? HEALTH_CAPABILITY : isFormula(approval) ? FORMULA_CAPABILITY : isAuthored(approval.spell) ? AUTHORED : P9_CAPABILITY, approvalId: approval.approvalId, roll: approval.roll, kind: effectiveKind,
        ...(outcomeSpell ? { outcome: approval.outcome, chosenBranch: approval.chosenBranch } : {}),
        ...(hunterFlowAction ? { flowCheck: approval.flowCheck, hit, bonusDamage: flowOutcome.bonusDamage, preRollFlow: flowOutcome.flowResult.preRollFlow, postRollFlow: flowOutcome.flowResult.postRollFlow, outcome: flowOutcome.flowResult.outcome } : {}),
        ...(isHealth(approval) ? { rollHealth: approval.rollHealth, actualHealing: effectiveKind === 'healing' ? hp.current - targetValues.current : undefined } : {}),
        ...(((self && approval.source.kind === 'creature') || approval.target.kind === 'character') && effectiveKind === 'healing' ? { actualHealing: hp.current - targetValues.current } : {}),
        damageTypes: outcomeSpell ? (approval.chosenBranch?.effect?.damageTypes || []) : approval.spell.damageTypes, spellName: approval.spell.name, ...names, gmConfirmed: true,
        ...(save ? { save, branch, appliedAmount } : {}),
        ...(defenseRecord ? { defense: defenseRecord } : {}),
        ...(breakdown ? { settlement: breakdown.settlement } : {}) }),
      finalAmount, adjustmentReason: reason.trim() } },
    ...(breakdown ? { breakdown } : {}) };
}
/** A10: one command for the whole bundle — payment, optional direct HP change and the canonical effect. */
function planEffectCommand({ approval, contentHash, tokens, roomId, mapId, finalAmount, reason, adjudicated, resolution, branch }) {
  const pc = approval.source.kind === 'character', terms = approval.effectTerms, res = pc ? resolution : approval.resolution;
  // Shared GM-recorded save branch: the GM records one owner-approved branch; the negated effect installs only on "failed".
  const save = authoredEffect.saveOf(terms);
  if (save && !authoredEffect.branchesFor(terms).includes(branch)) throw Error('Record whether the target saved or failed first.');
  const recorded = save ? branch : undefined, applies = authoredEffect.conditionApplies(terms, recorded, approval.roll);
  if (pc && (canonical(res?.timing) !== canonical(terms.timing) || !res?.timingNote?.trim() || res.timingNote.length > 300 || typeof res.evidence !== 'string' || res.evidence.length > 2000)) throw Error('Required GM ruling must keep the owner-approved duration. Changed terms need new approval.');
  if (adjudicated !== true || res?.gmConfirmed !== true) throw Error('Explicit GM-confirmed successful outcome required.');
  const direct = terms.direct;
  if (direct && !integer(finalAmount, 0, 100000)) throw Error('Enter a whole, nonnegative final amount.');
  if (approval.target.kind === 'character') {
    const consent = authoredEffect.pcConsent(terms, approval.source.kind);
    if (!consent.ok || consent.a5) throw Error(consent.message || 'Use the existing target-owner attack offer route.');
    if (direct?.kind === 'damage' && (finalAmount === 0 || approval.roll?.total === 0)) throw Error('bundle_zero_damage_unsupported: Nothing is charged or applied; resolve this whole bundle manually.');
    // Changed healing amounts reach the existing server refusal/closure path so both owners
    // receive reapproval state. A repeated same-face proposal never authorizes a different amount.
  }
  if (direct && (typeof reason !== 'string' || reason.length > 2000 || (finalAmount !== approval.roll.total && !reason.trim()))) throw Error('Explain the adjustment from the recorded total.');
  const source = exactActor(tokens, approval.source, roomId, mapId), target = exactActor(tokens, approval.target, roomId, mapId);
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  // A11: the same pure plan the server binder and P7 stage derive — add, refresh (replace the one matching
  // instance) or an explicit refusal for combinations the recorded policy does not define.
  const plan = applies ? authoredEffect.conditionPlan(approval, target.state?.conditions || []) : { ops: null, combination: null };
  if (plan.refused) throw Object.assign(Error(plan.refused.message), { code: plan.refused.code });
  const targetEntry = { ref: approval.target, expectedRevision: target.state.actorContract.revision, ...(applies ? { conditions: plan.ops } : {}) };
  if (direct) {
    const values = approval.target.kind === 'character'
      ? { current: target.character?.health?.current, temp: target.character?.tempHealth || 0, max: target.character?.health?.max }
      : { current: target.state?.currentHp, temp: target.state?.tempHealth || 0, max: target.state?.maxHp ?? target.stats?.maxHp };
    const hp = direct.kind === 'damage' ? depleteTempFirst(values.current, values.temp, finalAmount) : { current: Math.min(values.max, values.current + finalAmount), temp: values.temp };
    if (![hp.current, hp.temp].every(Number.isFinite)) throw Error('Target resources are unavailable; refresh the room snapshot.');
    targetEntry.finalResources = { hp };
  }
  const classPayment = approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: contentHash } } : {};
  return { entries: [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment, ...classPayment }, targetEntry],
    extra: { source: approval.source, target: approval.target, approval: { approvalId: approval.approvalId, contentHash }, adjudication: {
      definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash, chosenResult: JSON.stringify(authoredEffect.resultFor(approval, res, plan.combination, recorded)),
      finalAmount: direct ? finalAmount : 0, adjustmentReason: direct ? reason.trim() : '' } } };
}
function planChanneledCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, resolution }) {
  const pc = approval.source.kind === 'character', terms = approval.channelTerms, res = pc ? resolution : approval.resolution;
  if (pc && (canonical(res?.timing) !== canonical(terms.timing) || !res?.timingNote?.trim() || res.timingNote.length > 300 || typeof res.evidence !== 'string' || res.evidence.length > 2000)) {
    throw Error('Required GM ruling must keep the owner-approved channel terms. Changed terms need new approval.');
  }
  if (adjudicated !== true || res?.gmConfirmed !== true) throw Error('Explicit GM-confirmed channel start outcome required.');
  const source = exactActor(tokens, approval.source, roomId, mapId), target = exactActor(tokens, approval.target, roomId, mapId);
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  const casterChannels = (Array.isArray(tokens) ? tokens : []).flatMap(tok =>
    Array.isArray(tok?.state?.conditions) ? tok.state.conditions.filter(c => sameExactRef(c?.sourceActor, approval.source)) : []);
  const plan = authoredChanneled.conditionPlan(approval, target.state?.conditions || [], casterChannels);
  if (plan.refused) throw Object.assign(Error(plan.refused.message), { code: plan.refused.code });
  return {
    entries: [
      { ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment },
      { ref: approval.target, expectedRevision: target.state.actorContract.revision, conditions: plan.ops }
    ],
    extra: {
      source: approval.source,
      target: approval.target,
      approval: { approvalId: approval.approvalId, contentHash },
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify(authoredChanneled.resultFor(approval, res, plan.combination)),
        finalAmount: 0,
        adjustmentReason: ''
      }
    }
  };
}
/** M1: one command for one recorded outcome branch — payment, direct HP change and (if that branch applies it) the rider. */
export function classRiderPlan(approval, conditions) {
  const found = classEffect.profileFor(classEffect.recordHashOf(approval), { requireConfirmation: false });
  if (!found.ok) return { refused: { code: 'class_effect_profile_unavailable', message: found.reason } };
  const record = classEffect.recordFor(approval, found.entry), plan = movementCombination(conditions, record);
  if (!plan.ok) return { refused: { code: plan.code, message: plan.message }, record };
  const add = { op: 'add', recordId: approval.approvalId, record };
  return { record, ops: plan.replaces ? [{ op: 'remove', recordId: plan.replaces }, add] : [add], combination: { outcome: plan.outcome, replacesInstanceId: plan.replaces } };
}
function planClassEffectCommand({ approval, contentHash, tokens, roomId, mapId, finalAmount, reason, adjudicated, branch }) {
  const terms = approval.effectTerms;
  if (adjudicated !== true) throw Error('GM must explicitly confirm the recorded outcome, legality and range.');
  if (!classEffect.branches(terms).includes(branch)) throw Error(terms.save ? 'Record whether the target saved or failed first.' : 'Confirm the outcome first.');
  if (!integer(finalAmount, 0, 100000)) throw Error('Enter a whole, nonnegative final amount.');
  if (typeof reason !== 'string' || reason.length > 2000 || (finalAmount !== approval.roll.total && !reason.trim())) throw Error('Explain the adjustment from the recorded total.');
  const source = exactActor(tokens, approval.source, roomId, mapId), target = exactActor(tokens, approval.target, roomId, mapId);
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  let ops = null, combination = null;
  if (classEffect.riderApplies(terms, branch)) {
    const plan = classRiderPlan(approval, target.state?.conditions || []);
    if (plan.refused) throw Object.assign(Error(plan.refused.message), { code: plan.refused.code });
    ({ ops, combination } = plan);
  }
  const values = { current: target.state?.currentHp, temp: target.state?.tempHealth || 0, max: target.state?.maxHp ?? target.stats?.maxHp };
  const hp = terms.direct.kind === 'damage' ? depleteTempFirst(values.current, values.temp, finalAmount) : { current: Math.min(values.max, values.current + finalAmount), temp: values.temp };
  if (![hp.current, hp.temp].every(Number.isFinite)) throw Error('Target resources are unavailable; refresh the room snapshot.');
  const classPayment = approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: contentHash } } : {};
  return { entries: [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment, ...classPayment },
    { ref: approval.target, expectedRevision: target.state.actorContract.revision, finalResources: { hp }, ...(ops ? { conditions: ops } : {}) }],
  extra: { source: approval.source, target: approval.target, approval: { approvalId: approval.approvalId, contentHash }, adjudication: {
    definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash, chosenResult: JSON.stringify(classEffect.resultFor(approval, branch, combination)),
    finalAmount, adjustmentReason: reason.trim() } } };
}
function planAreaSpellCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, targetOutcomes }) {
  if (adjudicated !== true) throw Error('GM must explicitly adjudicate legality, range, eligibility and per-target outcomes.');
  if (!Array.isArray(targetOutcomes) || targetOutcomes.length !== approval.targets.length) throw Error('Enter the adjudicated outcome for every selected creature target.');
  const source = exactActor(tokens, approval.source, roomId, mapId);
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  const classPayment = approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: contentHash } } : {};
  const entries = [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment, ...classPayment }];
  const recordedTargets = [], reasons = [];
  let totalFinalAmount = 0;
  for (let i = 0; i < approval.targets.length; i++) {
    const tRef = approval.targets[i], outcome = targetOutcomes[i];
    if (!outcome || !sameExactRef(outcome.ref || tRef, tRef)) throw Error('Per-target outcomes must match the approved target list in order.');
    const amt = outcome.finalAmount, rsn = typeof outcome.adjustmentReason === 'string' ? outcome.adjustmentReason : '';
    if (!integer(amt, 0, 100000)) throw Error('Enter a whole, nonnegative final amount for each target.');
    if (rsn.length > 500 || (amt !== approval.roll.total && !rsn.trim())) throw Error('Explain any per-target adjustment from the recorded roll total.');
    const target = exactActor(tokens, tRef, roomId, mapId);
    const values = { current: target.state?.currentHp, temp: target.state?.tempHealth || 0, max: target.state?.maxHp ?? target.stats?.maxHp };
    const hp = approval.spell.kind === 'damage' ? depleteTempFirst(values.current, values.temp, amt)
      : { current: Math.min(values.max, values.current + amt), temp: values.temp };
    if (![hp.current, hp.temp].every(Number.isFinite)) throw Error('Target resources are unavailable; refresh the room snapshot.');
    entries.push({ ref: tRef, expectedRevision: target.state.actorContract.revision, finalResources: { hp } });
    recordedTargets.push({ ref: tRef, finalAmount: amt, adjustmentReason: rsn.trim() });
    totalFinalAmount += amt;
    if (rsn.trim()) reasons.push(rsn.trim());
  }
  return { entries, extra: { source: approval.source, targets: approval.targets, approval: { approvalId: approval.approvalId, contentHash },
    adjudication: { definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash,
      chosenResult: JSON.stringify({ capability: AREA_CAPABILITY, approvalId: approval.approvalId, kind: approval.spell.kind,
        areaRollProcedure: AREA_ROLL_PROCEDURE, roll: approval.roll, damageTypes: approval.spell.damageTypes,
        spellName: approval.spell.name, sourceName: source.character?.name || source.name || source.id,
        areaTerms: approval.areaTerms, targets: recordedTargets, gmConfirmed: true }),
      finalAmount: totalFinalAmount, adjustmentReason: reasons.join('; ').slice(0, 2000) } } };
}
function planChainSpellCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, targetOutcomes, hit, tieRulings }) {
  if (adjudicated !== true) throw Error('GM must explicitly adjudicate legality, hop range, visibility, exact ties, and per-hop outcomes.');
  // PROP-CHAIN-1: the GM confirms the primary target as hit or missed. A miss stops the chain; a hit continues even when temporary HP absorbs it.
  if (typeof hit !== 'boolean') throw Error('GM must confirm whether the primary target was hit or missed (a miss stops the chain).');
  if (!chainPolicy.APPROVED_EFFECT_KINDS.includes(approval.spell.kind)) throw Error(chainPolicy.OUT_OF_SCOPE_REASON);
  if (!Array.isArray(targetOutcomes) || targetOutcomes.length !== approval.targets.length) throw Error('Enter the adjudicated outcome for every hop target in order.');
  // Exact ties are the GM's to decide. A ruling is recorded only when it names exactly the target the owner approved at that hop.
  const rulings = [];
  if (tieRulings !== undefined) {
    if (!Array.isArray(tieRulings) || tieRulings.length > approval.targets.length) throw Error('Tie rulings must name a hop and its approved target.');
    for (const ruling of tieRulings) {
      const idx = ruling?.hopIndex;
      if (!Number.isSafeInteger(idx) || idx < 1 || idx >= approval.targets.length || !sameExactRef(ruling.ref, approval.targets[idx])) {
        throw Error('A tie ruling that differs from the approved target order needs a fresh owner approval; nothing was submitted.');
      }
      rulings.push({ hopIndex: idx, ref: approval.targets[idx] });
    }
  }
  const source = exactActor(tokens, approval.source, roomId, mapId);
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  const entries = [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment }];
  const recordedTargets = [], reasons = [];
  let totalFinalAmount = 0;
  for (let i = 0; i < approval.targets.length; i++) {
    const tRef = approval.targets[i], outcome = targetOutcomes[i];
    if (!outcome || !sameExactRef(outcome.ref || tRef, tRef)) throw Error('Per-hop outcomes must match the approved chain target order.');
    const { reached, proposedAmount } = hopExpectation(approval.roll.total, i, approval.chainTerms.decayPercent, hit);
    const missed = hit === false && (i === 0 || !reached);
    // A missed primary and every target after it carry exactly 0 and need no explanation; they are never reached.
    const amt = missed ? 0 : (outcome.finalAmount !== undefined ? outcome.finalAmount : proposedAmount);
    const rsn = missed && i > 0 ? '' : (typeof outcome.adjustmentReason === 'string' ? outcome.adjustmentReason : '');
    if (!integer(amt, 0, 100000)) throw Error('Enter a whole, nonnegative final amount for each chain target.');
    if (rsn.length > 500 || (!missed && amt !== proposedAmount && !rsn.trim())) throw Error('Explain any per-hop adjustment from the decayed roll total.');
    const target = exactActor(tokens, tRef, roomId, mapId);
    const values = { current: target.state?.currentHp, temp: target.state?.tempHealth || 0, max: target.state?.maxHp ?? target.stats?.maxHp };
    const hp = approval.spell.kind === 'damage' ? depleteTempFirst(values.current, values.temp, amt)
      : { current: Math.min(values.max, values.current + amt), temp: values.temp };
    if (![hp.current, hp.temp].every(Number.isFinite)) throw Error('Target resources are unavailable; refresh the room snapshot.');
    entries.push({ ref: tRef, expectedRevision: target.state.actorContract.revision, finalResources: { hp } });
    recordedTargets.push({ ref: tRef, hopIndex: i, reached, proposedAmount, finalAmount: amt, adjustmentReason: rsn.trim() });
    totalFinalAmount += amt;
    if (rsn.trim()) reasons.push(rsn.trim());
  }
  return { entries, extra: { source: approval.source, targets: approval.targets, approval: { approvalId: approval.approvalId, contentHash },
    adjudication: { definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash,
      chosenResult: JSON.stringify({ capability: CHAIN_CAPABILITY, approvalId: approval.approvalId, kind: approval.spell.kind,
        roll: approval.roll, damageTypes: approval.spell.damageTypes,
        spellName: approval.spell.name, sourceName: source.character?.name || source.name || source.id,
        chainTerms: approval.chainTerms, primaryHit: hit, targets: recordedTargets, ...(rulings.length ? { tieRulings: rulings } : {}), gmConfirmed: true }),
      finalAmount: totalFinalAmount, adjustmentReason: reasons.join('; ').slice(0, 2000) } } };
}
function planTwoTargetSpellCommand({ approval, contentHash, tokens, roomId, mapId, adjudicated, twoTargetOutcomes, resolution }) {
  if (adjudicated !== true) throw Error('GM must explicitly adjudicate per-component legality, range, defense and mitigation for both targets.');
  const dmgOut = twoTargetOutcomes?.damage, healOut = twoTargetOutcomes?.healing;
  if (!dmgOut || !healOut) throw Error('Enter the adjudicated outcome for both damage and healing components.');
  const dmgAmt = dmgOut.finalAmount, dmgReason = typeof dmgOut.adjustmentReason === 'string' ? dmgOut.adjustmentReason : '';
  const healAmt = healOut.finalAmount, healReason = typeof healOut.adjustmentReason === 'string' ? healOut.adjustmentReason : '';
  if (!integer(dmgAmt, 0, 100000)) throw Error('Enter a whole, nonnegative final damage amount.');
  if (dmgReason.length > 1000 || (dmgAmt !== approval.rolls.damage.total && !dmgReason.trim())) throw Error('Explain any damage adjustment from the recorded roll total.');
  if (!integer(healAmt, 0, 100000)) throw Error('Enter a whole, nonnegative final healing amount.');
  if (healReason.length > 1000 || (healAmt !== approval.rolls.healing.total && !healReason.trim())) throw Error('Explain any healing adjustment from the recorded roll total.');
  const source = exactActor(tokens, approval.source, roomId, mapId);
  const dmgTarget = exactActor(tokens, approval.targets[0], roomId, mapId);
  const healTarget = exactActor(tokens, approval.targets[1], roomId, mapId);
  const hasRider = Boolean(approval.twoTargetTerms?.condition && approval.twoTargetTerms?.timing);
  let riderPlan = null;
  if (hasRider) {
    if (canonical(resolution?.timing) !== canonical(approval.twoTargetTerms.timing) || resolution?.gmConfirmed !== true ||
        !resolution?.timingNote?.trim() || resolution.timingNote.length > 300 ||
        typeof resolution.evidence !== 'string' || resolution.evidence.length > 2000) {
      throw Error('Required GM rider confirmation and timing clarification must retain the owner-approved duration. Changed terms need new approval.');
    }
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
    riderPlan = authoredEffect.conditionPlan(adaptedApproval, dmgTarget.state?.conditions || []);
    if (riderPlan.refused) throw Error(riderPlan.refused.message);
  }
  const pools = sourcePools(source), payment = {};
  for (const pool of ['ap', 'mana']) if (approval.price[pool] > 0) payment[pool] = depleteTempFirst(pools[pool].current, pools[pool].temp, approval.price[pool], true);
  if (!Object.keys(payment).length) payment.ap = depleteTempFirst(pools.ap.current, pools.ap.temp, 0, true);
  const dmgValues = actorHpValues(dmgTarget, approval.targets[0].kind);
  const dmgHp = depleteTempFirst(dmgValues.current, dmgValues.temp, dmgAmt);
  if (![dmgHp.current, dmgHp.temp].every(Number.isFinite)) throw Error('Damage target resources are unavailable; refresh the room snapshot.');
  const healValues = actorHpValues(healTarget, approval.targets[1].kind);
  const healHp = { current: Math.min(healValues.max, healValues.current + healAmt), temp: healValues.temp };
  if (![healHp.current, healHp.temp].every(Number.isFinite)) throw Error('Healing target resources are unavailable; refresh the room snapshot.');
  const actualHealing = Math.max(0, healHp.current - healValues.current);
  const sourceName = source.character?.name || source.name || source.id;
  const combinedReason = [
    dmgReason.trim() ? `Damage: ${dmgReason.trim()}` : '',
    healReason.trim() ? `Healing: ${healReason.trim()}` : ''
  ].filter(Boolean).join('; ').slice(0, 2000);
  return {
    entries: [
      { ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: payment },
      { ref: approval.targets[0], expectedRevision: dmgTarget.state.actorContract.revision, finalResources: { hp: dmgHp }, ...(hasRider ? { conditions: riderPlan.ops } : {}) },
      { ref: approval.targets[1], expectedRevision: healTarget.state.actorContract.revision, finalResources: { hp: healHp } }
    ],
    extra: {
      source: approval.source,
      targets: approval.targets,
      approval: { approvalId: approval.approvalId, contentHash },
      adjudication: {
        definitionId: approval.spell.definitionId,
        definitionVersionOrHash: approval.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: TWO_TARGET_CAPABILITY,
          approvalId: approval.approvalId,
          kind: 'two-target',
          spellName: approval.spell.name,
          sourceName,
          rolls: approval.rolls,
          twoTargetTerms: approval.twoTargetTerms,
          damage: {
            ref: approval.targets[0],
            proposedAmount: approval.rolls.damage.total,
            finalAmount: dmgAmt,
            adjustmentReason: dmgReason.trim(),
            damageTypes: approval.twoTargetTerms.damage.damageTypes,
            rangeFeet: approval.twoTargetTerms.damage.targeting.rangeFeet,
            rangeType: approval.twoTargetTerms.damage.targeting.rangeType
          },
          healing: {
            ref: approval.targets[1],
            proposedAmount: approval.rolls.healing.total,
            finalAmount: healAmt,
            actualHealing,
            adjustmentReason: healReason.trim(),
            rangeFeet: approval.twoTargetTerms.healing.targeting.rangeFeet,
            rangeType: approval.twoTargetTerms.healing.targeting.rangeType
          },
          ...(hasRider ? {
            condition: JSON.parse(JSON.stringify(approval.twoTargetTerms.condition)),
            conditionInstanceId: approval.approvalId,
            expiryPolicy: approval.twoTargetTerms.timing.expiryPolicy,
            ...(approval.twoTargetTerms.timing.occurrences !== undefined ? { occurrences: approval.twoTargetTerms.timing.occurrences } : {}),
            resolution: JSON.parse(JSON.stringify(resolution)),
            ...(riderPlan.combination ? { combination: riderPlan.combination } : {})
          } : {}),
          gmConfirmed: true
        }),
        finalAmount: dmgAmt + healAmt,
        adjustmentReason: combinedReason
      }
    }
  };
}
/** Parses an accepted P9 receipt for presentation; null for anything else. */
export function spellReceipt(result) {
  const receipt = result?.receipt, adjudication = receipt?.adjudication;
  const capabilities = [P9_CAPABILITY, AUTHORED, FLOW_CAPABILITY, OUTCOME_CAPABILITY, FORMULA_CAPABILITY, HEALTH_CAPABILITY, DETERMINISTIC_CAPABILITY, AREA_CAPABILITY, CHAIN_CAPABILITY, TWO_TARGET_CAPABILITY, authoredCondition.CAPABILITY, authoredEffect.CAPABILITY, authoredChanneled.CAPABILITY, classEffect.CAPABILITY];
  if (!result?.success || receipt?.version !== 1 || !['owner-approval-gm', 'gm-creature-ability'].includes(receipt.authorization?.kind) || !capabilities.some(cap => String(adjudication?.definitionVersionOrHash || '').startsWith(`${cap}/`))) return null;
  try {
    const recorded = JSON.parse(adjudication.chosenResult);
    if (!capabilities.includes(recorded.capability) || recorded.approvalId !== receipt.authorization.proposalId || !integer(adjudication.finalAmount, 0, 800000)) return null;
    const source = receipt.actors.find(actor => sameExactRef(actor.ref, receipt.source));
    if (recorded.capability === AREA_CAPABILITY || recorded.capability === CHAIN_CAPABILITY || recorded.capability === TWO_TARGET_CAPABILITY) {
      if (!source || !Array.isArray(receipt.targets) || !receipt.targets.length) return null;
      const targets = receipt.targets.map(t => receipt.actors.find(actor => sameExactRef(actor.ref, t)));
      if (targets.some(t => !t)) return null;
      return { receipt, recorded, source, target: targets[0], targets, approvalId: receipt.authorization.proposalId,
        status: receipt.checkpointRevision === null ? 'live-only' : result.status === 'checkpoint-confirmed' ? 'checkpoint-confirmed' : 'accepted-live / checkpoint pending' };
    }
    const target = receipt.actors.find(actor => sameExactRef(actor.ref, receipt.target));
    const concealedEffect = recorded.capability === authoredEffect.CAPABILITY && recorded.kind === 'effect' && receipt.target?.kind === 'character';
    if ((!source && recorded.kind !== 'condition' && !concealedEffect) || !target) return null;
    return { receipt, recorded, source, target, approvalId: receipt.authorization.proposalId,
      status: receipt.checkpointRevision === null ? 'live-only' : result.status === 'checkpoint-confirmed' ? 'checkpoint-confirmed' : 'accepted-live / checkpoint pending' };
  } catch (_) { return null; }
}
export function describeClassPublic(value) {
  if (!value) return '';
  return describeClassState(value, {
    viewer: value?.spentLevels !== undefined || Array.isArray(value?.notes) ? 'owner' : 'public'
  });
}

