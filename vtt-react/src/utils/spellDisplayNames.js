import spellDisplayNamesData from '../data/spellDisplayNames.json';

/**
 * Frozen table of presentational display-name reconciliations keyed by official
 * definition ID (`byDefinitionId`). Raw persisted `spell.name`, definition hashes,
 * server approvals, and `spellMapEffects` IDs remain untouched.
 */
export const SPELL_DISPLAY_NAME_TABLE = Object.freeze(
  spellDisplayNamesData?.byDefinitionId || {}
);

function normalizeCandidateId(value) {
  if (typeof value !== 'string') return [];
  const trimmed = value.trim();
  if (!trimmed) return [];
  const candidates = [trimmed];
  if (trimmed.startsWith('catalogue-')) {
    const stripped = trimmed.slice('catalogue-'.length);
    if (stripped) candidates.push(stripped);
  }
  return candidates;
}

/**
 * Resolves the display-name override entry for an official spell, approval,
 * or receipt subject without mutating the input record.
 *
 * @param {string|object|null|undefined} spellOrId
 * @param {object} [table=SPELL_DISPLAY_NAME_TABLE]
 * @returns {{displayName: string, legacyName?: string, classId?: string, source?: string}|null}
 */
export function getSpellDisplayEntry(spellOrId, table = SPELL_DISPLAY_NAME_TABLE) {
  if (!spellOrId || !table || typeof table !== 'object') return null;

  if (typeof spellOrId === 'string') {
    for (const candidate of normalizeCandidateId(spellOrId)) {
      if (Object.prototype.hasOwnProperty.call(table, candidate)) {
        return table[candidate];
      }
    }
    return null;
  }

  if (typeof spellOrId !== 'object') return null;

  const rawIds = [
    spellOrId.definitionId,
    spellOrId.catalogueSource?.recordId,
    spellOrId.authoredDraft?.catalogueSource?.recordId,
    spellOrId.id
  ];

  for (const rawId of rawIds) {
    for (const candidate of normalizeCandidateId(rawId)) {
      if (Object.prototype.hasOwnProperty.call(table, candidate)) {
        return table[candidate];
      }
    }
  }

  return null;
}

/**
 * Returns the reconciled display name for an official spell when applicable,
 * while preserving user-customized names (e.g. duplicated or edited Wizard drafts).
 *
 * @param {string|object|null|undefined} spellOrId
 * @param {string} [fallbackName='']
 * @param {object} [table=SPELL_DISPLAY_NAME_TABLE]
 * @returns {string}
 */
export function getSpellDisplayName(
  spellOrId,
  fallbackName = '',
  table = SPELL_DISPLAY_NAME_TABLE
) {
  const rawName =
    (typeof fallbackName === 'string' && fallbackName) ||
    (spellOrId && typeof spellOrId === 'object'
      ? spellOrId.name || spellOrId.spellName || ''
      : '');

  const entry = getSpellDisplayEntry(spellOrId, table);
  if (entry && typeof entry.displayName === 'string' && entry.displayName) {
    if (!rawName || rawName === entry.legacyName || rawName === entry.displayName) {
      return entry.displayName;
    }
    // Preserve custom names authored by players who duplicated/edited a spell in Wizard
    return rawName;
  }

  return rawName || '';
}

/**
 * Returns true if the normalized search query matches either the spell's raw
 * canonical name or its reconciled display name.
 *
 * @param {object|null|undefined} spell
 * @param {string} normalizedQuery
 * @param {object} [table=SPELL_DISPLAY_NAME_TABLE]
 * @returns {boolean}
 */
export function matchesSpellDisplaySearch(
  spell,
  normalizedQuery,
  table = SPELL_DISPLAY_NAME_TABLE
) {
  if (!spell || !normalizedQuery) return false;
  const rawName = typeof spell.name === 'string' ? spell.name.toLowerCase() : '';
  if (rawName && rawName.includes(normalizedQuery)) return true;

  const displayName = getSpellDisplayName(spell, '', table).toLowerCase();
  return Boolean(displayName && displayName.includes(normalizedQuery));
}

/**
 * Returns the recorded legacy name for a reconciled official spell ID, if any.
 *
 * @param {string|object|null|undefined} spellOrId
 * @param {object} [table=SPELL_DISPLAY_NAME_TABLE]
 * @returns {string|null}
 */
export function getSpellLegacyName(spellOrId, table = SPELL_DISPLAY_NAME_TABLE) {
  const entry = getSpellDisplayEntry(spellOrId, table);
  return entry?.legacyName || null;
}

export default getSpellDisplayName;
