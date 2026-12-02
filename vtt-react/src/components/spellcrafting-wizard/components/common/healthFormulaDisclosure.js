const HEALTH_TERM = /caster_missing_health(?:\/(\d+))?/i;

/** The exact authored formula that reads the caster's missing base HP, if any. */
export function missingHealthFormula(spell) {
  const candidates = [
    spell?.damageConfig?.formula,
    spell?.healingConfig?.formula,
    spell?.formula,
    spell?.damageFormula,
    spell?.healingFormula,
    spell?.effect?.formula
  ];
  return candidates.find(value => typeof value === 'string' && HEALTH_TERM.test(value)) || null;
}

export function missingHealthDivisor(formula) {
  const match = typeof formula === 'string' && HEALTH_TERM.exec(formula);
  const divisor = match ? Number(match[1] || 1) : 1;
  return Number.isSafeInteger(divisor) && divisor > 0 ? divisor : 1;
}

function casterHealth(spell) {
  const hp = spell?.casterHealth || spell?.rollHealth;
  if (!hp || !Number.isSafeInteger(hp.current) || !Number.isSafeInteger(hp.max)) return null;
  return { current: hp.current, max: hp.max };
}

/** Action-card disclosure for the signed caster_missing_health formula. */
export function missingHealthDisclosure(spell) {
  const formula = missingHealthFormula(spell);
  if (!formula) return null;
  const divisor = missingHealthDivisor(formula);
  const hp = casterHealth(spell);
  const missing = hp ? Math.max(0, hp.max - hp.current) : null;
  const contribution = hp ? Math.floor(missing / divisor) : null;
  const hpText = hp
    ? ` Current base HP ${hp.current}/${hp.max} → missing ${missing}${divisor > 1 ? ` ÷ ${divisor} = ${contribution}` : ''}, rounded down.`
    : ' It reads your current and maximum base HP at the moment of approval.';
  const cost = spell?.resourceCost || {};
  const rawAp = cost.actionPoints ?? spell?.apCost ?? 0;
  const rawMana = cost.mana ?? cost.resourceValues?.mana ?? spell?.manaCost ?? 0;
  const ap = Number.isFinite(Number(rawAp)) ? Number(rawAp) : 0;
  const mana = Number.isFinite(Number(rawMana)) ? Number(rawMana) : 0;
  return `Caster missing base HP: max(0, maximum base HP − current base HP) ÷ ${divisor}, rounded down.${hpText} Temporary HP is excluded. Approved cost: ${ap} AP · ${mana} Mana. If your base HP changes before GM confirmation, this cast needs fresh approval with the same rolled faces.`;
}
