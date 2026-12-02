/** P12C-B1 §3 (MYTHRILL_PROJECT_12C_B1_CONTRACT.md): in a shared room, an action that no supported
 * controller (P8/P9/P12A) resolves is manual and the VTT applies nothing — no AP, mana, class resource,
 * HP or cooldown. The old local cast path is not run; only a notice is posted. */
import { getStore } from '../store/storeRegistry';
import { spellDiagnostic } from './spellConsequenceService';
import { strikeDiagnostic } from './weaponStrikeService';
import { resolveSpellMaterialLinks } from '../components/spellcrafting-wizard/utils/spellMaterialLinks';
import { resolveSpellPropagation } from '../components/spellcrafting-wizard/utils/canonicalSpellContract';
import { getSpellDisplayName } from '../utils/spellDisplayNames';

export const MANUAL_NOTE = 'Manual — the VTT applies nothing in this room (no AP, mana, class resource, HP, cooldown or target change). Send this GM-managed draft to the GM with its original terms intact, pay any listed costs as agreed at the table, and let the GM record the manual ruling.';

const toNonNegNumber = (value) => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
};

const toNonNegInt = (value) => {
  const num = toNonNegNumber(value);
  return num !== null && Number.isInteger(num) ? num : null;
};

/**
 * Extracts a spell's preserved authored terms (range, propagation jumps/hop range/decay,
 * dice formula/type, and listed costs) without truncating or rewriting unsupported values.
 */
export function extractManualSpellDraft(action, { materialSummary = '' } = {}) {
  if (!action || typeof action !== 'object') return null;
  const draft = (action.authoredDraft && typeof action.authoredDraft === 'object' && !Array.isArray(action.authoredDraft))
    ? action.authoredDraft
    : action;
  const tc = (draft.targetingConfig && typeof draft.targetingConfig === 'object' ? draft.targetingConfig : null)
    || (action.targetingConfig && typeof action.targetingConfig === 'object' ? action.targetingConfig : {});

  const rawRangeType = typeof tc.rangeType === 'string'
    ? tc.rangeType.trim().toLowerCase()
    : (typeof action.rangeType === 'string' ? action.rangeType.trim().toLowerCase() : '');
  const rangeFeet = toNonNegNumber(
    tc.rangeDistance ?? tc.aoeParameters?.range ?? tc.aoeParameters?.length ?? action.rangeDistance
  );
  let rangeText = null;
  if (rawRangeType === 'self') rangeText = 'Self';
  else if (rawRangeType === 'touch') rangeText = 'Touch';
  else if (rawRangeType === 'sight') rangeText = 'Sight';
  else if (rawRangeType === 'unlimited') rangeText = 'Unlimited';
  else if (rangeFeet !== null) rangeText = `${rangeFeet} ft`;
  else if (rawRangeType) rangeText = rawRangeType;
  else if (typeof action.range === 'string' && action.range.trim()) rangeText = action.range.trim().slice(0, 60);

  if (tc.targetingType === 'area' && tc.aoeShape) {
    const shape = String(tc.aoeShape).trim();
    const sizeParts = [
      toNonNegNumber(tc.aoeParameters?.radius) !== null ? `${toNonNegNumber(tc.aoeParameters?.radius)} ft radius` : null,
      toNonNegNumber(tc.aoeParameters?.size) !== null ? `${toNonNegNumber(tc.aoeParameters?.size)} ft` : null,
      toNonNegNumber(tc.aoeParameters?.length) !== null ? `${toNonNegNumber(tc.aoeParameters?.length)} ft length` : null,
      toNonNegNumber(tc.aoeParameters?.width) !== null ? `${toNonNegNumber(tc.aoeParameters?.width)} ft width` : null,
      toNonNegNumber(tc.aoeParameters?.angle) !== null ? `${toNonNegNumber(tc.aoeParameters?.angle)}°` : null
    ].filter(Boolean);
    const aoeLabel = sizeParts.length > 0 ? `${shape} (${sizeParts.join(', ')})` : shape;
    rangeText = rangeText ? `${rangeText} · ${aoeLabel}` : aoeLabel;
  }

  const outerProp = resolveSpellPropagation(action);
  const prop = (outerProp && outerProp.method && outerProp.method !== 'none')
    ? outerProp
    : resolveSpellPropagation(draft);
  const propagationMethod = prop && prop.method && prop.method !== 'none' ? prop.method : null;
  const propagationBehavior = propagationMethod && typeof prop.behavior === 'string' && prop.behavior.trim()
    ? prop.behavior.trim()
    : null;
  const jumps = propagationMethod
    ? (toNonNegInt(prop.parameters?.count) ?? toNonNegInt(prop.parameters?.forkCount))
    : null;
  const hopRangeFeet = propagationMethod
    ? (toNonNegNumber(prop.parameters?.range) ?? toNonNegNumber(prop.parameters?.secondaryRadius))
    : null;
  const decayPercent = propagationMethod
    ? toNonNegNumber(prop.parameters?.decay)
    : null;

  let jumpsText = null;
  if (propagationMethod) {
    const label = propagationMethod === 'chain'
      ? (jumps !== null ? `${jumps} ${jumps === 1 ? 'jump' : 'jumps'}` : 'Chain')
      : (jumps !== null ? `${jumps} ${propagationMethod}` : propagationMethod);
    const qualifiers = [
      propagationBehavior,
      hopRangeFeet !== null ? `${hopRangeFeet} ft hop` : null
    ].filter(Boolean);
    jumpsText = qualifiers.length > 0 ? `${label} (${qualifiers.join(', ')})` : label;
  }

  let decayText = null;
  if (decayPercent !== null) {
    decayText = decayPercent === 0 ? '0% (no decay)' : `${decayPercent}% per jump`;
  }

  const effectTypes = Array.isArray(draft.effectTypes)
    ? draft.effectTypes
    : (Array.isArray(action.effectTypes) ? action.effectTypes : []);
  const damageCfg = draft.damageConfig || action.damageConfig || null;
  const healingCfg = draft.healingConfig || action.healingConfig || null;
  const damageFormula = typeof damageCfg?.formula === 'string' && damageCfg.formula.trim()
    ? damageCfg.formula.trim().slice(0, 80)
    : (typeof action.primaryDamage?.dice === 'string' && action.primaryDamage.dice.trim()
      ? action.primaryDamage.dice.trim().slice(0, 80)
      : '');
  const healingFormula = typeof healingCfg?.formula === 'string' && healingCfg.formula.trim()
    ? healingCfg.formula.trim().slice(0, 80)
    : (typeof action.healing?.dice === 'string' && action.healing.dice.trim()
      ? action.healing.dice.trim().slice(0, 80)
      : '');
  const fallbackFormula = (!damageFormula && !healingFormula && typeof action.formula === 'string' && action.formula.trim())
    ? action.formula.trim().slice(0, 80)
    : '';
  const damageTypes = Array.isArray(damageCfg?.damageTypes) && damageCfg.damageTypes.length > 0
    ? damageCfg.damageTypes.filter(Boolean).map(t => String(t).trim()).filter(Boolean)
    : (typeof damageCfg?.elementType === 'string' && damageCfg.elementType.trim()
      ? [damageCfg.elementType.trim()]
      : (Array.isArray(action.damageTypes) ? action.damageTypes.filter(Boolean).map(t => String(t).trim()).filter(Boolean) : []));
  const effectKind = (effectTypes.includes('damage') || damageFormula)
    ? 'damage'
    : ((effectTypes.includes('healing') || healingFormula) ? 'healing' : null);
  const diceParts = [];
  if (damageFormula) {
    diceParts.push(`${damageFormula}${damageTypes.length ? ` ${damageTypes.join('/')}` : ''} damage`);
  }
  if (healingFormula) {
    diceParts.push(`${healingFormula} healing`);
  }
  if (fallbackFormula) {
    diceParts.push(fallbackFormula);
  }
  const dice = damageFormula || healingFormula || fallbackFormula || null;
  const diceText = diceParts.length > 0 ? diceParts.join(' · ') : null;

  const rc = draft.resourceCost || action.resourceCost || {};
  const rv = rc.resourceValues || {};
  const hasAp = rv.actionPoints !== undefined || rc.actionPoints !== undefined || action.apCost !== undefined;
  const hasMana = rv.mana !== undefined || rc.mana !== undefined || action.manaCost !== undefined;
  const ap = hasAp ? (toNonNegInt(rv.actionPoints ?? rc.actionPoints ?? action.apCost) ?? 0) : null;
  const mana = hasMana ? (toNonNegInt(rv.mana ?? rc.mana ?? action.manaCost) ?? 0) : null;
  const health = toNonNegInt(rv.health ?? rc.health ?? action.healthCost);
  const trimmedMaterialSummary = typeof materialSummary === 'string' ? materialSummary.trim().slice(0, 160) : '';
  const costParts = [];
  if (ap !== null || mana !== null) {
    costParts.push(`${ap ?? 0} AP`, `${mana ?? 0} Mana`);
  }
  if (health !== null && health > 0) {
    costParts.push(`${health} HP`);
  }
  if (trimmedMaterialSummary) {
    costParts.push(`Materials: ${trimmedMaterialSummary}`);
  }
  const costsText = costParts.length > 0 ? costParts.join(', ') : null;

  const summaryParts = [
    rangeText ? `Range: ${rangeText}` : null,
    jumpsText ? `${propagationMethod === 'chain' ? 'Chain' : 'Propagation'}: ${jumpsText}` : null,
    decayText ? `Decay: ${decayText}` : null,
    diceText ? `Dice: ${diceText}` : null,
    costsText ? `Listed cost: ${costsText}` : null
  ].filter(Boolean);
  if (summaryParts.length === 0) return null;

  return {
    version: 1,
    rangeType: rawRangeType || null,
    rangeFeet,
    targetingType: typeof tc.targetingType === 'string' ? tc.targetingType.trim() : null,
    rangeText,
    propagationMethod,
    propagationBehavior,
    jumps,
    hopRangeFeet,
    jumpsText,
    decayPercent,
    decayText,
    dice,
    damageTypes,
    effectKind,
    diceText,
    listedCosts: {
      ap: ap ?? 0,
      mana: mana ?? 0,
      ...(health !== null && health > 0 ? { health } : {}),
      ...(trimmedMaterialSummary ? { materials: trimmedMaterialSummary } : {})
    },
    costsText,
    summaryText: summaryParts.join(' · ')
  };
}

const CHAR_REF_KEYS = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];

function cloneCharRef(ref) {
  if (!ref || typeof ref !== 'object') return null;
  if (ref.kind !== 'character') return null;
  if (!CHAR_REF_KEYS.every(key => typeof ref[key] === 'string' && ref[key].length > 0)) return null;
  return Object.fromEntries(CHAR_REF_KEYS.map(key => [key, ref[key]]));
}

/** Resolve ONLY the authenticated owner's exact bound primary character ref in this room (never by display name). */
function exactOwnerCasterRef(roomId) {
  if (!roomId) return null;
  const uid = getStore('authStore')?.getState?.()?.user?.uid;
  const charState = getStore('characterStore')?.getState?.();
  const charId = charState?.currentCharacterId || charState?.id;
  const tokens = getStore('characterTokenStore')?.getState?.()?.characterTokens || [];
  if (!uid || !charId || !Array.isArray(tokens)) return null;

  const projRef = cloneCharRef(charState?.roomActorProjection?.ref);
  if (projRef && projRef.roomId === roomId && projRef.ownerUid === uid && projRef.characterId === charId) {
    const exact = tokens.find(token => {
      const c = token?.state?.actorContract;
      return c?.version === 1 && c.primary === true && CHAR_REF_KEYS.every(key => c[key] === projRef[key]);
    });
    if (exact) return projRef;
  }

  const matches = tokens.filter(token => {
    const c = token?.state?.actorContract;
    return c?.version === 1 && c.primary === true && c.kind === 'character' &&
      c.roomId === roomId && c.ownerUid === uid && c.characterId === charId &&
      token.ownerUserId === uid && token.character?.id === charId;
  });
  return matches.length === 1 ? cloneCharRef(matches[0].state.actorContract) : null;
}

/** The reason this action is manual in the current shared room, or null (supported, or not in a shared room). */
export function manualSharedReason(action) {
  if (!action) return null;
  try { return strikeDiagnostic(action) || spellDiagnostic(action) || null; } catch (_) { return null; }
}

/** Posts the manual notice instead of a local cast. Returns true when the action was manual. */
export function postManualNotice(action, playerName = 'Player') {
  const reason = manualSharedReason(action);
  if (!reason) return false;
  const chat = getStore('chatStore')?.getState?.();
  const game = getStore('gameStore')?.getState?.();
  const roomId = game?.multiplayerRoom?.id || null;
  const noticeId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : `manual-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const actionName = (typeof action.name === 'string' && action.name.trim()) ? action.name.trim().slice(0, 120) : 'an action';
  const rc = action.resourceCost || {};
  const rawCatalogItems = getStore('itemStore')?.getState?.()?.items;
  const catalogItems = Array.isArray(rawCatalogItems) ? rawCatalogItems : [];
  const rawInventoryItems = getStore('inventoryStore')?.getState?.()?.items;
  const inventoryItems = Array.isArray(rawInventoryItems) ? rawInventoryItems : [];
  const charState = getStore('characterStore')?.getState?.();
  const equipment = charState?.equipment || charState?.currentCharacter?.equipment || null;
  const materialDisplay = resolveSpellMaterialLinks({
    materialComponents: rc.materialComponents ?? action.materialComponents,
    materialComponentRefs: rc.materialComponentRefs ?? action.materialComponentRefs,
    materialText: rc.materialText ?? action.materialText,
    catalogItems,
    inventoryItems,
    equipment
  });
  const materialSummary = materialDisplay.entries.length > 0
    ? materialDisplay.entries.map((entry) => (
      entry.consumeOnCastExplicit
        ? `${entry.displayName} — ${entry.requirementLabel} · ${entry.ownershipLabel}`
        : entry.gmManagedLabel
    )).join('; ')
    : materialDisplay.gmManagedLabel;
  const materialSuffix = materialSummary
    ? ` [Materials: ${materialSummary}]`
    : '';
  const spellDraft = extractManualSpellDraft(action, { materialSummary });
  const draftSuffix = spellDraft?.summaryText
    ? ` [Draft: ${spellDraft.summaryText}]`
    : '';
  const materialLinks = materialDisplay.entries.map((entry) => {
    const link = {
      definitionId: entry.definitionId,
      name: entry.displayName,
      owned: entry.owned,
      ownedQuantity: entry.ownedQuantity,
      hasSameNameDecoy: entry.hasSameNameDecoy
    };
    if (entry.consumeOnCastExplicit) {
      link.mode = entry.mode;
      link.consumeOnCast = entry.consumeOnCast;
      link.quantityPerCast = entry.quantityPerCast;
    }
    return link;
  });
  const notice = {
    id: noticeId,
    type: 'combat',
    sender: playerName,
    timestamp: new Date().toISOString(),
    content: `${playerName} uses ${getSpellDisplayName(action) || 'an action'} — manual: resolved at the table; nothing applied by the VTT (${reason})${draftSuffix}${materialSuffix}`,
    manualNotice: {
      version: 1,
      noticeId,
      roomId,
      actionName,
      actionId: action.authoredDefinitionId || action.id || null,
      reason,
      casterRef: exactOwnerCasterRef(roomId),
      ...(spellDraft ? { spellDraft } : {}),
      ...(materialLinks.length > 0 ? { materialLinks } : {})
    }
  };
  if (typeof chat?.addCombatNotification === 'function') chat.addCombatNotification(notice);
  else chat?.addNotification?.('combat', notice);
  return true;
}
