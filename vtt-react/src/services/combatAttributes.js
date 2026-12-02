import { ATTRIBUTE_IDS } from '../utils/attributeProfile';
import { resolveCanonicalAttributes, resolveStatCheckSnapshot } from '../utils/canonicalStatCheck';
import useConditionStore from '../store/conditionStore';

// Both live characters and plain saved records resolve primary attributes through the shared
// A06/A14 canonical stat resolver (base, heritage, passive heritage, origin, level-up, equipment,
// talents, and active conditions).
export const combatAttributes = character => {
  if (typeof character?.getTotalStatsWithEffects !== 'function') {
    const canonical = resolveCanonicalAttributes(character, {
      includeLiveConditions: false,
      includeEncumbrance: false
    });
    const attributes = {};
    ATTRIBUTE_IDS.forEach(id => {
      if (Number.isFinite(character?.stats?.[id])) {
        attributes[id] = canonical.scores[id];
      }
    });
    return attributes;
  }
  const conditions = useConditionStore.getState();
  const buffEffects = conditions.getActiveEffects('buff');
  const debuffEffects = conditions.getActiveEffects('debuff');
  const totalStats = character.getTotalStatsWithEffects(buffEffects, debuffEffects);
  const canonical = resolveCanonicalAttributes(character, {
    buffEffects,
    debuffEffects,
    includeLiveConditions: false,
    includeEncumbrance: false
  });
  ATTRIBUTE_IDS.forEach(id => {
    if (Number.isFinite(character.stats?.[id])) {
      totalStats[id] = canonical.scores[id];
    }
  });
  return totalStats;
};

/**
 * Reusable canonical attribute, modifier, skill check, and formula snapshot for combat, B06, and B07.
 */
export const combatAttributeProfile = (character, options = {}) => resolveStatCheckSnapshot(character, {
  includeLiveConditions: typeof character?.getTotalStatsWithEffects === 'function',
  includeEncumbrance: false,
  ...options
});
