import { getDamageTypeColor } from './damageTypes';
import { getCustomIconUrl, getIconUrl } from '../utils/assetManager';

/**
 * Presentational spell-to-map-effect catalog for P9/B46 settled results.
 *
 * Art drop-in point:
 * 1. Drop a new visual asset under `vtt-react/public/assets/effects/<name>.png`
 *    (or reuse an existing icon under `vtt-react/public/assets/icons/abilities/`).
 * 2. Register an effect preset in `SPELL_MAP_EFFECT_CATALOG` (set `assetUrl` to
 *    `'/assets/effects/<name>.png'` or set `iconId` + `iconCategory`).
 * 3. Assign the preset ID to a spell's `definitionId` (preferred) or `spellName`
 *    in `SPELL_MAP_EFFECT_ASSIGNMENTS`.
 *
 * Keep this table 100% presentational so canonical spell definition hashes stay untouched.
 */
export const SPELL_MAP_EFFECT_CATALOG = Object.freeze({
  'arcane-impact-burst': Object.freeze({
    id: 'arcane-impact-burst',
    label: 'Arcane Impact Burst',
    iconId: 'Force/Energy Burst',
    iconCategory: 'abilities',
    assetUrl: null,
    accentColor: getDamageTypeColor('arcane'),
    durationMs: 750,
    kind: 'burst'
  })
});

export const SPELL_MAP_EFFECT_ASSIGNMENTS = Object.freeze({
  byDefinitionId: Object.freeze({
    arc_spark_bolt: 'arcane-impact-burst'
  }),
  bySpellName: Object.freeze({})
});

export function resolveEffectAssetUrl(effect) {
  if (!effect || typeof effect !== 'object') return null;
  if (typeof effect.assetUrl === 'string' && effect.assetUrl.trim()) {
    const trimmed = effect.assetUrl.trim();
    if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    return getCustomIconUrl(trimmed, effect.iconCategory || 'abilities');
  }
  if (typeof effect.iconId === 'string' && effect.iconId.trim()) {
    return getIconUrl(effect.iconId.trim(), effect.iconCategory || 'abilities');
  }
  return null;
}

export function resolveSpellMapEffect(receipt, capability = null) {
  if (!receipt || receipt.readOnly === true || !receipt.adjudication) return null;
  if (capability?.kind === 'none') return null;

  const definitionId = String(receipt.adjudication.definitionId || '');
  const definitionVersionOrHash = String(receipt.adjudication.definitionVersionOrHash || '');
  if (definitionId.endsWith(':undisclosed') || definitionVersionOrHash.endsWith('/undisclosed')) {
    return null;
  }

  let chosen = null;
  if (typeof receipt.adjudication.chosenResult === 'string' && receipt.adjudication.chosenResult) {
    try {
      chosen = JSON.parse(receipt.adjudication.chosenResult);
    } catch (_) {
      chosen = null;
    }
  }

  if (chosen && (chosen.rollOutcome === 'miss' || chosen.notApplied === true)) {
    return null;
  }

  const spellName = String(chosen?.spellName || capability?.label || '').trim();
  const effectId =
    SPELL_MAP_EFFECT_ASSIGNMENTS.byDefinitionId[definitionId] ||
    (spellName ? SPELL_MAP_EFFECT_ASSIGNMENTS.bySpellName[spellName] : null);

  if (!effectId || !Object.prototype.hasOwnProperty.call(SPELL_MAP_EFFECT_CATALOG, effectId)) {
    return null;
  }

  const effect = SPELL_MAP_EFFECT_CATALOG[effectId];
  return {
    ...effect,
    assetUrl: resolveEffectAssetUrl(effect)
  };
}
