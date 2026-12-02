/**
 * Effect Processing Service
 * Handles processing of buff/debuff effects including:
 * - Damage over time (DOT)
 * - Healing over time (HOT)
 * - Mana drain/regen
 * - Stat modifications
 */

import useConditionStore from '../store/conditionStore';
import useCreatureStore from '../store/creatureStore';
import useCharacterStore from '../store/characterStore';
import useChatStore from '../store/chatStore';
import { getStore } from '../store/storeRegistry';
import { getAssistanceDecisionForTarget } from './inquisitorAssistanceService';
import {
  applyIncomingDamageMitigation,
  resolveDamageMultiplierFromMap,
  resolveRacialPassiveEffects,
  resolveAmbientTraitContext
} from '../utils/racialDerivedStats';

/**
 * Simple dice roller for formulas like "1d6", "2d4 + 2", etc.
 */
const rollDice = (formula) => {
  if (!formula) return 0;
  
  // Handle simple number
  if (/^\d+$/.test(formula.trim())) {
    return parseInt(formula.trim());
  }
  
  let total = 0;
  const parts = formula.toLowerCase().replace(/\s/g, '').split(/([+-])/);
  let operator = '+';
  
  for (const part of parts) {
    if (part === '+' || part === '-') {
      operator = part;
      continue;
    }
    
    let value = 0;
    
    // Check for dice notation (e.g., 2d6)
    const diceMatch = part.match(/^(\d*)d(\d+)$/);
    if (diceMatch) {
      const count = parseInt(diceMatch[1]) || 1;
      const sides = parseInt(diceMatch[2]);
      for (let i = 0; i < count; i++) {
        value += Math.floor(Math.random() * sides) + 1;
      }
    } else {
      // Plain number
      value = parseInt(part) || 0;
    }
    
    if (operator === '+') {
      total += value;
    } else {
      total -= value;
    }
  }
  
  return Math.max(0, total);
};

const resolveTargetDefenses = (targetId, targetType, options = {}) => {
  const characterFromOption = options.character;
  let targetCharacter = characterFromOption || null;

  if (!targetCharacter && (targetType === 'player' || targetId === 'player')) {
    targetCharacter = useCharacterStore.getState();
  } else if (!targetCharacter && targetId) {
    const tokenStore = getStore('characterTokenStore');
    const matchedCharToken = tokenStore?.getState?.()?.characterTokens?.find(t => t.id === targetId);
    if (matchedCharToken?.character) {
      targetCharacter = matchedCharToken.character;
    } else if (matchedCharToken) {
      targetCharacter = useCharacterStore.getState();
    }
  }

  if (targetCharacter) {
    const mergedResistances = { ...(targetCharacter.resistances || {}) };
    let mergedImmunities = [...(targetCharacter.immunities || [])];
    let racialResolved = null;

    if (targetCharacter.race && targetCharacter.subrace) {
      const traitCtx = resolveAmbientTraitContext(targetCharacter, options.traitContext || null);
      racialResolved = resolveRacialPassiveEffects(
        targetCharacter.race,
        targetCharacter.subrace,
        targetCharacter.ancestry ?? null,
        traitCtx
      );
      for (const [key, val] of Object.entries(racialResolved.resistances || {})) {
        if (!mergedResistances[key] || mergedResistances[key].level === 100) {
          mergedResistances[key] = val;
        }
      }
      mergedImmunities = [...new Set([...mergedImmunities, ...(racialResolved.immunities || [])])];
    }

    const durability = Number.isFinite(targetCharacter.derivedStats?.durability)
      ? targetCharacter.derivedStats.durability
      : (Number.isFinite(targetCharacter.durability) ? targetCharacter.durability : (racialResolved?.flatBonuses?.durability || 0));
    const damageReduction = Number.isFinite(targetCharacter.derivedStats?.damageReduction)
      ? targetCharacter.derivedStats.damageReduction
      : (Number.isFinite(targetCharacter.damageReduction) ? targetCharacter.damageReduction : (racialResolved?.flatBonuses?.damageReduction || 0));

    return {
      resistances: mergedResistances,
      immunities: mergedImmunities,
      durability,
      damageReduction
    };
  }

  const creatureStore = useCreatureStore.getState();
  const token = (creatureStore.tokens || []).find(t => t.id === targetId);
  if (token) {
    const creature = (creatureStore.creatures || []).find(c => c.id === token.creatureId);
    if (creature) {
      return {
        resistances: creature.resistances || creature.stats?.resistances || {},
        immunities: creature.immunities || [],
        durability: creature.durability || creature.stats?.durability || 0,
        damageReduction: creature.damageReduction || creature.stats?.damageReduction || 0
      };
    }
  }

  return { resistances: {}, immunities: [], durability: 0, damageReduction: 0 };
};

/**
 * Get resistance multiplier for a damage type
 * Returns a multiplier (1.0 = normal, 0.5 = 50% resistance, 2.0 = +100% vulnerability, 0 = immune)
 */
export const getResistanceMultiplier = (targetId, targetType, damageElement, options = {}) => {
  if (!damageElement || damageElement === 'healing') return 1.0;
  const defenses = resolveTargetDefenses(targetId, targetType, options);
  return resolveDamageMultiplierFromMap({
    damageType: damageElement,
    resistances: defenses.resistances,
    immunities: defenses.immunities
  });
};

/**
 * Apply canonical physical Durability + DR, then resistance/immunity/vulnerability multiplier to incoming damage.
 */
export const resolveTargetDamageMitigation = (targetId, targetType, rawAmount, damageElement, options = {}) => {
  if (!damageElement || damageElement === 'healing') {
    const amount = Math.max(0, Number(rawAmount) || 0);
    return {
      rawAmount: amount,
      canonicalType: damageElement || 'healing',
      flatApplied: 0,
      afterFlat: amount,
      multiplier: 1.0,
      immune: false,
      finalAmount: amount
    };
  }
  const defenses = resolveTargetDefenses(targetId, targetType, options);
  return applyIncomingDamageMitigation({
    rawAmount,
    damageType: damageElement,
    resistances: defenses.resistances,
    immunities: defenses.immunities,
    durability: defenses.durability,
    damageReduction: defenses.damageReduction
  });
};

/**
 * Process a single over-time effect tick
 */
export const processEffectTick = (effect, targetId, targetType, options = {}) => {
  if (effect.sharedTiming === 'manual' || require('./actorConsequenceService').inSharedRoom()) return null;
  if (!effect.hasOverTimeEffect) return null;
  const assistance = getAssistanceDecisionForTarget({ ...effect, kind: effect.overTimeType }, targetId);
  if (assistance.suppressed) return { effectName: effect.name, targetId, targetType, amount: 0,
    type: effect.overTimeType, suppressed: true, reason: assistance.reason, message: `${effect.name}: foreign magical assistance suppressed by active null aura` };
  
  let amount = rollDice(effect.overTimeFormula);
  if (amount === 0) return null;
  
  // Apply Durability + DR + resistance/immunity/vulnerability for damage effects
  let resistanceMultiplier = 1.0;
  let resistanceText = '';
  if (effect.overTimeType === 'damage') {
    const mitigation = resolveTargetDamageMitigation(targetId, targetType, amount, effect.overTimeElement, options);
    resistanceMultiplier = mitigation.multiplier;
    if (mitigation.immune || resistanceMultiplier === 0) {
      // Target is immune
      const result = {
        effectName: effect.name,
        targetId,
        targetType,
        amount: 0,
        originalAmount: amount,
        flatApplied: mitigation.flatApplied,
        type: effect.overTimeType,
        element: effect.overTimeElement,
        immune: true,
        message: `${effect.name}: Target is immune to ${effect.overTimeElement} damage`
      };
      
      // Log immunity to combat chat
      const chatStore = useChatStore.getState();
      if (chatStore.addCombatNotification) {
        chatStore.addCombatNotification({
          type: 'immunity',
          content: result.message,
          effectName: effect.name,
          element: effect.overTimeElement,
          timestamp: new Date().toISOString()
        });
      }
      return result;
    }
    
    amount = mitigation.finalAmount;
    
    if (resistanceMultiplier < 1.0) {
      const resistancePercent = Math.round((1 - resistanceMultiplier) * 100);
      resistanceText = ` (${resistancePercent}% resisted)`;
    } else if (resistanceMultiplier > 1.0) {
      const vulnPercent = Math.round((resistanceMultiplier - 1) * 100);
      resistanceText = ` (+${vulnPercent}% vulnerable)`;
    }
    if (mitigation.flatApplied > 0) {
      resistanceText += ` (-${mitigation.flatApplied} flat DR)`;
    }
  }
  
  const result = {
    effectName: effect.name,
    targetId,
    targetType,
    amount,
    type: effect.overTimeType,
    element: effect.overTimeElement,
    resistanceMultiplier,
    resistanceText
  };
  
  // Apply the effect based on type
  if (targetType === 'player' || targetId === 'player') {
    // Apply to player character
    const characterStore = useCharacterStore.getState();
    
    switch (effect.overTimeType) {
      case 'damage': {
        const currentHp = characterStore.health?.current || 0;
        const newHp = Math.max(0, currentHp - amount);
        characterStore.updateHealth({ current: newHp });
        result.newValue = newHp;
        result.message = `${effect.name} deals ${amount} ${effect.overTimeElement} damage${resistanceText}`;
        break;
      }
      case 'healing': {
        const healCurrentHp = characterStore.health?.current || 0;
        const healMaxHp = characterStore.health?.max || 100;
        const healedHp = Math.min(healMaxHp, healCurrentHp + amount);
        characterStore.updateHealth({ current: healedHp });
        result.newValue = healedHp;
        result.message = `${effect.name} heals for ${amount}`;
        break;
      }
      case 'mana_drain': {
        const currentMana = characterStore.mana?.current || 0;
        const newMana = Math.max(0, currentMana - amount);
        characterStore.updateMana({ current: newMana });
        result.newValue = newMana;
        result.message = `${effect.name} drains ${amount} mana`;
        break;
      }
      case 'mana_regen': {
        const regenCurrentMana = characterStore.mana?.current || 0;
        const maxMana = characterStore.mana?.max || 100;
        const regenMana = Math.min(maxMana, regenCurrentMana + amount);
        characterStore.updateMana({ current: regenMana });
        result.newValue = regenMana;
        result.message = `${effect.name} restores ${amount} mana`;
        break;
      }
      default:
        break;
    }
  } else {
    // Apply to creature token
    const creatureStore = useCreatureStore.getState();
    const token = creatureStore.tokens.find(t => t.id === targetId);
    
    if (token) {
      const creature = creatureStore.creatures.find(c => c.id === token.creatureId);
      const creatureName = creature?.name || 'Creature';
      
      switch (effect.overTimeType) {
        case 'damage': {
          const currentHp = token.state?.currentHp || 0;
          const newHp = Math.max(0, currentHp - amount);
          creatureStore.updateTokenState(targetId, { currentHp: newHp });
          result.newValue = newHp;
          result.message = `${effect.name} deals ${amount} ${effect.overTimeElement} damage to ${creatureName}${resistanceText}`;
          break;
        }
        case 'healing': {
          const healCurrentHp = token.state?.currentHp || 0;
          const maxHp = creature?.stats?.maxHp || 100;
          const healedHp = Math.min(maxHp, healCurrentHp + amount);
          creatureStore.updateTokenState(targetId, { currentHp: healedHp });
          result.newValue = healedHp;
          result.message = `${effect.name} heals ${creatureName} for ${amount}`;
          break;
        }
        case 'mana_drain': {
          const currentMana = token.state?.currentMana || 0;
          const newMana = Math.max(0, currentMana - amount);
          creatureStore.updateTokenState(targetId, { currentMana: newMana });
          result.newValue = newMana;
          result.message = `${effect.name} drains ${amount} mana from ${creatureName}`;
          break;
        }
        case 'mana_regen': {
          const regenCurrentMana = token.state?.currentMana || 0;
          const creatureMaxMana = creature?.stats?.maxMana || 100;
          const regenMana = Math.min(creatureMaxMana, regenCurrentMana + amount);
          creatureStore.updateTokenState(targetId, { currentMana: regenMana });
          result.newValue = regenMana;
          result.message = `${effect.name} restores ${amount} mana to ${creatureName}`;
          break;
        }
        default:
          break;
      }
    }
  }
  
  // Log to combat chat
  if (result.message) {
    const chatStore = useChatStore.getState();
    if (chatStore.addCombatNotification) {
      chatStore.addCombatNotification({
        type: effect.overTimeType === 'damage' ? 'damage' : 'healing',
        content: result.message,
        effectName: effect.name,
        amount: amount,
        element: effect.overTimeElement,
        timestamp: new Date().toISOString()
      });
    }
  }
  
  return result;
};

/**
 * Process all over-time effects for a specific target
 * Called when it's that target's turn or on tick intervals
 */
export const processOverTimeEffectsForTarget = (targetId, tickTiming = 'turn') => {
  const conditionStore = useConditionStore.getState();
  
  const results = [];
  
  // Process buffs
  conditionStore.activeBuffs
    .filter(buff => buff.targetId === targetId && buff.hasOverTimeEffect)
    .filter(buff => buff.tickFrequency === tickTiming || buff.tickFrequency === 'realtime')
    .forEach(buff => {
      const result = processEffectTick(buff, targetId, buff.targetType);
      if (result) results.push(result);
    });
  
  // Process debuffs
  conditionStore.activeDebuffs
    .filter(debuff => debuff.targetId === targetId && debuff.hasOverTimeEffect)
    .filter(debuff => debuff.tickFrequency === tickTiming || debuff.tickFrequency === 'realtime')
    .forEach(debuff => {
      const result = processEffectTick(debuff, targetId, debuff.targetType);
      if (result) results.push(result);
    });
  
  return results;
};

/**
 * Process all real-time effects (called on interval timer)
 */
export const processRealtimeEffects = () => {
  const conditionStore = useConditionStore.getState();
  
  const results = [];
  
  // Get all unique target IDs with realtime effects
  const targets = new Set();
  
  conditionStore.activeBuffs
    .filter(buff => buff.hasOverTimeEffect && buff.tickFrequency === 'realtime')
    .forEach(buff => targets.add(buff.targetId));
  
  conditionStore.activeDebuffs
    .filter(debuff => debuff.hasOverTimeEffect && debuff.tickFrequency === 'realtime')
    .forEach(debuff => targets.add(debuff.targetId));
  
  // Process each target
  targets.forEach(targetId => {
    const targetResults = processOverTimeEffectsForTarget(targetId, 'realtime');
    results.push(...targetResults);
  });
  
  return results;
};

/**
 * Get total stat modifiers for a target from all active buffs/debuffs
 */
export const getStatModifiersForTarget = (targetId) => {
  const conditionStore = useConditionStore.getState();
  
  const modifiers = {};
  
  // Collect buff effects
  conditionStore.activeBuffs
    .filter(buff => buff.targetId === targetId)
    .filter(buff => !getAssistanceDecisionForTarget({ ...buff, kind: 'buff' }, targetId).suppressed)
    .forEach(buff => {
      if (buff.effects) {
        Object.entries(buff.effects).forEach(([stat, value]) => {
          modifiers[stat] = (modifiers[stat] || 0) + value;
        });
      }
    });
  
  // Collect debuff effects: use raw values; debuffs should already be stored as negative values
  // (getActiveEffects('debuff', ...) handles negation separately)
  conditionStore.activeDebuffs
    .filter(debuff => debuff.targetId === targetId)
    .forEach(debuff => {
      if (debuff.effects) {
        Object.entries(debuff.effects).forEach(([stat, value]) => {
          modifiers[stat] = (modifiers[stat] || 0) + value;
        });
      }
    });
  
  return modifiers;
};

/**
 * Apply stat modifiers to a creature's effective stats
 */
export const getCreatureEffectiveStats = (creature, tokenId) => {
  if (!creature?.stats) return creature?.stats || {};
  
  const modifiers = getStatModifiersForTarget(tokenId);
  const effectiveStats = { ...creature.stats };
  
  // Apply modifiers
  Object.entries(modifiers).forEach(([stat, modifier]) => {
    if (effectiveStats[stat] !== undefined) {
      effectiveStats[stat] = Math.max(0, effectiveStats[stat] + modifier);
    }
  });
  
  return effectiveStats;
};

// Real-time effect processing timer
let realtimeTimerId = null;
let lastTickTimes = new Map(); // Track when each effect last ticked

/**
 * Calculate tick interval in milliseconds based on frequency settings
 */
const getTickIntervalMs = (effect) => {
  const value = effect.tickFrequencyValue || 1;
  const unit = effect.tickFrequencyUnit || 'rounds';
  
  switch (unit) {
    case 'rounds':
      return value * 6000; // 1 round = 6 seconds
    case 'minutes':
      return value * 60000;
    case 'hours':
      return value * 3600000;
    default:
      return value * 6000;
  }
};

/**
 * Check if an effect should tick based on its interval
 */
const shouldEffectTick = (effect) => {
  const effectKey = effect.id;
  const now = Date.now();
  const lastTick = lastTickTimes.get(effectKey) || 0;
  const interval = getTickIntervalMs(effect);
  
  if (now - lastTick >= interval) {
    lastTickTimes.set(effectKey, now);
    return true;
  }
  return false;
};

/**
 * Process real-time effects with proper interval checking
 */
const processRealtimeEffectsWithInterval = () => {
  const conditionStore = useConditionStore.getState();
  
  const results = [];
  
  // Process buffs with realtime tick frequency
  conditionStore.activeBuffs
    .filter(buff => buff.hasOverTimeEffect && buff.tickFrequency === 'realtime')
    .filter(buff => shouldEffectTick(buff))
    .forEach(buff => {
      const result = processEffectTick(buff, buff.targetId, buff.targetType);
      if (result) results.push(result);
    });
  
  // Process debuffs with realtime tick frequency
  conditionStore.activeDebuffs
    .filter(debuff => debuff.hasOverTimeEffect && debuff.tickFrequency === 'realtime')
    .filter(debuff => shouldEffectTick(debuff))
    .forEach(debuff => {
      const result = processEffectTick(debuff, debuff.targetId, debuff.targetType);
      if (result) results.push(result);
    });

  // Prune tick-tracking for effects that no longer exist so the Map cannot grow
  // unbounded over a long session.
  const activeIds = new Set();
  conditionStore.activeBuffs.forEach(b => activeIds.add(b.id));
  conditionStore.activeDebuffs.forEach(d => activeIds.add(d.id));
  for (const key of Array.from(lastTickTimes.keys())) {
    if (!activeIds.has(key)) lastTickTimes.delete(key);
  }

  return results;
};

/**
 * Start real-time effect processing
 * Checks every second for effects that need to tick
 */
export const startRealtimeEffectProcessing = () => {
  if (realtimeTimerId) {
    console.log('[EffectProcessing] Real-time processing already running');
    return;
  }
  
  console.log('[EffectProcessing] Starting real-time effect processing');
  
  // Check every second for effects that need to tick
  realtimeTimerId = setInterval(() => {
    processRealtimeEffectsWithInterval();
  }, 1000);
};

/**
 * Stop real-time effect processing
 */
export const stopRealtimeEffectProcessing = () => {
  if (realtimeTimerId) {
    console.log('[EffectProcessing] Stopping real-time effect processing');
    clearInterval(realtimeTimerId);
    realtimeTimerId = null;
  }
};

/**
 * Check if real-time processing is active
 */
export const isRealtimeProcessingActive = () => {
  return realtimeTimerId !== null;
};

/**
 * Clean up tick tracking for removed effects
 */
export const cleanupEffectTracking = (effectId) => {
  lastTickTimes.delete(effectId);
};

const effectProcessingService = {
  processOverTimeEffectsForTarget,
  processRealtimeEffects,
  processEffectTick,
  getResistanceMultiplier,
  resolveTargetDamageMitigation,
  getStatModifiersForTarget,
  getCreatureEffectiveStats,
  rollDice,
  startRealtimeEffectProcessing,
  stopRealtimeEffectProcessing,
  isRealtimeProcessingActive,
  cleanupEffectTracking
};
export default effectProcessingService;
