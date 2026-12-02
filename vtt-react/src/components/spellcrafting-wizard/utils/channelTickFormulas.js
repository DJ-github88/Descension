/**
 * Wizard-side helpers for the B44 per-tick channel formula contract.
 *
 * Wire format (docs/CHANNELED_SPELL_CONTRACT.md):
 *   channelingConfig.perRoundFormulas = {
 *     dot_damage: [{ round: 1, formula: '1d4', description: 'Round 1 damage' }, ...]
 *   }
 *
 * The compiler also accepts the single-key aliases `damage` / `healing`, but the
 * Wizard always writes the canonical `dot_damage` / `hot_healing` key so the outer
 * library record, authoredDraft, and serializedData stay identical.
 */
import { validTickFormula } from '../../../services/sharedConditionProfile';

export const TICK_EFFECT_KEYS = Object.freeze({
  damage: 'dot_damage',
  healing: 'hot_healing'
});

export const TICK_EFFECT_KEY_ALIASES = Object.freeze({
  damage: Object.freeze(['dot_damage', 'damage']),
  healing: Object.freeze(['hot_healing', 'healing'])
});

export const MAX_CHANNEL_TICKS = 10;
const ENTRY_FIELDS = ['round', 'formula', 'description', 'areaInfo'];

/**
 * Only a strictly single-effect damage or healing channel owns a tick sequence.
 * Mixed effects are refused by the compiler and stay without a tick editor.
 */
export function tickKindForEffectTypes(effectTypes) {
  const list = Array.isArray(effectTypes) ? effectTypes : [];
  if (list.length !== 1) return null;
  return list[0] === 'damage' || list[0] === 'healing' ? list[0] : null;
}

export function canonicalTickKey(kind) {
  return TICK_EFFECT_KEYS[kind] || null;
}

/** Compact plain dice: no whitespace, lowercase `d` (the compiler grammar). */
export function compactTickFormula(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/\s+/g, '')
    .toLowerCase();
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Read an authored tick sequence without mutating it.
 * Returns { ok, absent, key, rows, formulas, tickOneSynced, reason }.
 */
export function readTickFormulas(perRoundFormulas, duration, kind, baseFormula = '') {
  const key = canonicalTickKey(kind);
  const fail = (reason) => ({ ok: false, absent: false, key, rows: [], formulas: [], tickOneSynced: false, reason });
  if (!key) return fail('channel effect type');
  if (perRoundFormulas === undefined || perRoundFormulas === null) {
    return { ok: true, absent: true, key, rows: [], formulas: [], tickOneSynced: false, reason: null };
  }
  if (!isPlainObject(perRoundFormulas)) return fail('perRoundFormulas must be a plain object');
  const keys = Object.keys(perRoundFormulas);
  if (keys.length === 0) {
    return { ok: true, absent: true, key, rows: [], formulas: [], tickOneSynced: false, reason: null };
  }
  const allowed = TICK_EFFECT_KEY_ALIASES[kind] || [];
  if (keys.length !== 1 || !allowed.includes(keys[0])) {
    return fail(`use exactly one ${key} key and no other effects`);
  }
  const entries = perRoundFormulas[keys[0]];
  const total = Number(duration);
  if (!Number.isSafeInteger(total) || total < 1 || total > MAX_CHANNEL_TICKS) {
    return fail(`channel duration must be 1..${MAX_CHANNEL_TICKS}`);
  }
  if (!Array.isArray(entries) || entries.length !== total) {
    return fail(`one formula per tick is required (${total} ${total === 1 ? 'tick' : 'ticks'})`);
  }
  const rows = [];
  const formulas = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!isPlainObject(entry)) return fail(`tick ${i + 1} must be a plain object`);
    const extra = Object.keys(entry).find((field) => !ENTRY_FIELDS.includes(field));
    if (extra) return fail(`tick ${i + 1} has an unsupported field (${extra})`);
    if (entry.round !== i + 1) return fail(`ticks must be sequential 1..${total}`);
    if (typeof entry.formula !== 'string' || !validTickFormula(entry.formula)) {
      return fail(`tick ${i + 1} needs plain dice such as 2d6+1 with no spaces`);
    }
    if (entry.description !== undefined && (typeof entry.description !== 'string' || entry.description.length > 300)) {
      return fail(`tick ${i + 1} description must be 300 characters or fewer`);
    }
    if (entry.areaInfo !== undefined && entry.areaInfo !== null) {
      return fail('area-expanding channel ticks await a creator decision');
    }
    rows.push({
      round: entry.round,
      formula: entry.formula,
      ...(typeof entry.description === 'string' ? { description: entry.description } : {})
    });
    formulas.push(entry.formula);
  }
  const compactBase = compactTickFormula(baseFormula);
  return {
    ok: true,
    absent: false,
    key,
    rows,
    formulas,
    tickOneSynced: !compactBase || formulas[0] === compactBase,
    reason: null
  };
}

/**
 * Rows shown in the editor: authored values win, anything missing falls back to
 * the Step 3 effect formula. Tick 1 always displays the base effect formula so
 * the editor and the compiled definition can never disagree.
 */
export function tickRowsFor(perRoundFormulas, duration, kind, baseFormula) {
  const total = Math.max(1, Math.min(MAX_CHANNEL_TICKS, Number(duration) || 1));
  const base = compactTickFormula(baseFormula);
  const key = canonicalTickKey(kind);
  const source = isPlainObject(perRoundFormulas) && key
    ? (perRoundFormulas[key] || perRoundFormulas[kind === 'damage' ? 'damage' : 'healing'])
    : null;
  let fill = base;
  const rows = Array.from({ length: total }, (_, index) => {
    const stored = Array.isArray(source) ? source[index] : null;
    const raw = isPlainObject(stored) ? stored.formula : (typeof stored === 'string' ? stored : '');
    const formula = index === 0 ? base : (compactTickFormula(raw) || fill);
    fill = formula;
    const description = isPlainObject(stored) && typeof stored.description === 'string' ? stored.description : '';
    return {
      round: index + 1,
      formula,
      ...(description ? { description } : {})
    };
  });
  return rows;
}

/**
 * Normalize editor rows into the canonical perRoundFormulas payload:
 * exactly `duration` sequential ticks, Tick 1 equals the base effect formula.
 */
export function buildTickPerRoundFormulas(perRoundFormulas, duration, kind, baseFormula, rows) {
  const key = canonicalTickKey(kind);
  if (!key) return {};
  const total = Math.max(1, Math.min(MAX_CHANNEL_TICKS, Number(duration) || 1));
  const base = compactTickFormula(baseFormula);
  const source = Array.isArray(rows) ? rows : [];
  const existing = isPlainObject(perRoundFormulas) && key
    ? (perRoundFormulas[key] || perRoundFormulas[kind === 'damage' ? 'damage' : 'healing'])
    : null;
  let prevFormula = base;
  const nextRows = Array.from({ length: total }, (_, index) => {
    const row = source[index];
    const stored = isPlainObject(existing) ? existing[index] : null;
    const raw = isPlainObject(row) ? row.formula : (typeof row === 'string' ? row : '');
    const inherited = index > 0 ? (prevFormula || base) : base;
    const formula = index === 0 ? base : (compactTickFormula(raw) || inherited);
    prevFormula = formula;
    const description = isPlainObject(row) && typeof row.description === 'string' && row.description
      ? row.description
      : (isPlainObject(stored) && typeof stored.description === 'string' && stored.description
        ? stored.description
        : `Round ${index + 1} ${kind}`);
    return { round: index + 1, formula, description };
  });
  return { [key]: nextRows };
}

export function tickFormulasText(formulas) {
  return Array.isArray(formulas) && formulas.length > 1 ? formulas.join(' → ') : '';
}

export function hasVariedTickFormulas(formulas) {
  return Array.isArray(formulas) && formulas.length > 1 && formulas.some((formula) => formula !== formulas[0]);
}
