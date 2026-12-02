/**
 * Shared Racial & Ancestral Derived-Stat Resolution
 *
 * Single source of truth for translating selected racial/ancestral passive traits
 * (`statModifier`, `additionalStatModifier`, `statusEffect`) into:
 * - flat derived-stat bonuses (`moveSpeed`, `initiative`, `durability`, `damageReduction`,
 *   `swimSpeed`, `climbSpeed`, `darkvision`, damage/save stats)
 * - roll modifiers (`advantage` / `disadvantage`, never adding sentinel magnitudes like -99)
 * - conditional modifier evaluation (`conditions` and `magnitudeType === 'conditional'`)
 * - canonical damage resistances, immunities, and vulnerabilities
 * - incoming damage mitigation (flat Durability + DR, then resistance/vulnerability tier)
 */

import { getRacialStatModifiers } from './raceDisciplineSpellUtils';
import { getStore } from '../store/storeRegistry';

export const DAMAGE_TYPES = Object.freeze([
    'smashing', 'stabbing', 'slicing', 'ember', 'rime',
    'storm', 'arcane', 'primal', 'blight', 'wyrd', 'sacred'
]);

export const PHYSICAL_DAMAGE_TYPES = new Set(['smashing', 'stabbing', 'slicing']);

const RESISTANCE_ALIASES = Object.freeze({
    smashing: 'smashing',
    bludgeoning: 'smashing',
    physical: 'smashing',
    stabbing: 'stabbing',
    piercing: 'stabbing',
    ranged: 'stabbing',
    arrow: 'stabbing',
    slicing: 'slicing',
    slashing: 'slicing',
    ember: 'ember',
    fire: 'ember',
    rime: 'rime',
    frost: 'rime',
    cold: 'rime',
    ice: 'rime',
    storm: 'storm',
    lightning: 'storm',
    thunder: 'storm',
    electric: 'storm',
    arcane: 'arcane',
    force: 'arcane',
    primal: 'primal',
    nature: 'primal',
    viscera: 'primal',
    blight: 'blight',
    necrotic: 'blight',
    shadow: 'blight',
    void: 'blight',
    silence: 'blight',
    poison: 'blight',
    acid: 'blight',
    wyrd: 'wyrd',
    psychic: 'wyrd',
    chaos: 'wyrd',
    sacred: 'sacred',
    radiant: 'sacred',
    holy: 'sacred',
    divine: 'sacred'
});

const STORM_WEATHER_TYPES = new Set(['storm', 'rain', 'thunderstorm', 'gale', 'heavy_sea']);

const IMMUNITY_MAP = Object.freeze({
    smashing: 'smashing',
    bludgeoning: 'smashing',
    physical: 'smashing',
    stabbing: 'stabbing',
    piercing: 'stabbing',
    ranged: 'stabbing',
    arrow: 'stabbing',
    slicing: 'slicing',
    slashing: 'slicing',
    ember: 'ember',
    fire: 'ember',
    rime: 'rime',
    frost: 'rime',
    cold: 'rime',
    ice: 'rime',
    storm: 'storm',
    lightning: 'storm',
    thunder: 'storm',
    electric: 'storm',
    arcane: 'arcane',
    force: 'arcane',
    primal: 'primal',
    nature: 'primal',
    viscera: 'primal',
    blight: 'blight',
    necrotic: 'blight',
    shadow: 'blight',
    void: 'blight',
    silence: 'blight',
    poison: 'blight',
    acid: 'blight',
    wyrd: 'wyrd',
    psychic: 'wyrd',
    chaos: 'wyrd',
    sacred: 'sacred',
    radiant: 'sacred',
    holy: 'sacred',
    divine: 'sacred',
    disease: 'disease',
    exhaustion: 'exhaustion'
});

const CONDITION_LABELS = Object.freeze({
    first_combat_after_long_rest: 'first combat after long rest',
    clean_surface_air: 'clean surface air',
    notWearingMask: 'without lineage mask',
    environmentDensity: 'crowded social situation (>10 people)',
    storm_conditions: 'during storm conditions',
    river_or_stream: 'along rivers or streams'
});

/**
 * Normalize a resistance/vulnerability/damage stat key (bare or `*_resistance`)
 * to a canonical Mythrill damage type, or null if not a damage type key.
 */
export function normalizeResistanceDamageType(rawKey) {
    if (typeof rawKey !== 'string' || !rawKey.trim()) return null;
    const normalized = rawKey.trim().toLowerCase().replace(/_resistance$/, '');
    return RESISTANCE_ALIASES[normalized] || null;
}

/**
 * Create a fresh default resistance table covering all 11 canonical Mythrill damage types.
 */
export function createDefaultResistances() {
    const out = {};
    for (const type of DAMAGE_TYPES) {
        out[type] = { level: 100, multiplier: 1.0 };
    }
    return out;
}

function isPlainRecord(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasActiveFlag(ctx, key) {
    if (!ctx || !key) return false;
    if (ctx[key] === true) return true;
    if (isPlainRecord(ctx.activeConditions) && ctx.activeConditions[key] === true) return true;
    if (Array.isArray(ctx.activeConditions) && ctx.activeConditions.includes(key)) return true;
    if (isPlainRecord(ctx.traitConditions) && ctx.traitConditions[key] === true) return true;
    return false;
}

function isStormWeather(weatherEffects) {
    if (!isPlainRecord(weatherEffects)) return false;
    if (weatherEffects.enabled === false) return false;
    const type = String(weatherEffects.type || '').toLowerCase();
    return STORM_WEATHER_TYPES.has(type);
}

/**
 * Merge ambient environment/weather state with character trait flags and explicit overrides.
 * Precedence: explicitContext > character.traitContext > character.traitConditions > live levelEditorStore.
 */
export function resolveAmbientTraitContext(character = null, explicitContext = null) {
    const merged = {};

    try {
        const levelEditor = getStore('levelEditorStore');
        const weatherEffects = levelEditor?.getState?.()?.weatherEffects;
        if (weatherEffects !== undefined) {
            merged.weatherEffects = weatherEffects;
        }
    } catch (_) {
        // Store unavailable in isolated module tests; ignore cleanly.
    }

    if (isPlainRecord(character)) {
        if (character.health) merged.health = character.health;
        if (isPlainRecord(character.traitConditions)) {
            Object.assign(merged, character.traitConditions);
        }
        if (isPlainRecord(character.traitContext)) {
            Object.assign(merged, character.traitContext);
        }
    }

    if (isPlainRecord(explicitContext)) {
        if (isPlainRecord(explicitContext.traitConditions)) {
            Object.assign(merged, explicitContext.traitConditions);
        }
        Object.assign(merged, explicitContext);
    }

    return merged;
}

function evaluateHealthThreshold(passive, traitContext) {
    const triggers = passive?.triggerConfig?.global?.compoundTriggers;
    if (!Array.isArray(triggers)) return null;
    const healthTrigger = triggers.find(t => t?.id === 'health_threshold');
    if (!healthTrigger?.parameters) return null;

    const threshold = healthTrigger.parameters.percentage;
    const comparison = healthTrigger.parameters.comparison;
    if (!threshold || !comparison) return null;

    const health = traitContext?.health;
    if (!health || !Number.isFinite(health.current) || !Number.isFinite(health.max) || health.max <= 0) {
        return {
            isConditional: true,
            met: false,
            conditionKey: 'health_threshold',
            label: `HP ${comparison.replace(/_/g, ' ')} ${threshold}%`
        };
    }

    const pct = (health.current / health.max) * 100;
    let met = false;
    if (comparison === 'less_than' || comparison === 'below') {
        met = pct <= threshold;
    } else if (comparison === 'greater_than' || comparison === 'above') {
        met = pct >= threshold;
    } else if (comparison === 'equal' || comparison === 'exactly') {
        met = Math.abs(pct - threshold) < 1;
    }

    return {
        isConditional: true,
        met,
        conditionKey: 'health_threshold',
        label: `at ${pct.toFixed(0)}% HP`
    };
}

/**
 * Evaluate whether a passive effect's condition holds in `traitContext`.
 * Conditional modifiers fail closed (`met: false`) when their context is absent or unmet.
 */
export function evaluateTraitModifierCondition(effect, passive, traitContext = {}, statModifier = null) {
    const sm = statModifier || effect?.statModifier;

    // 1. Compound trigger (e.g. health_threshold)
    const healthEval = evaluateHealthThreshold(passive, traitContext);
    if (healthEval) return healthEval;

    // 2. Explicit structured `statModifier.conditions` or non-rest `effect.conditions`
    const rawEffectConds = isPlainRecord(effect?.conditions) &&
        effect.conditions.usesPerRest === undefined &&
        effect.conditions.divinationUsesPerRest === undefined
        ? effect.conditions
        : null;
    const conds = sm?.conditions || rawEffectConds;
    if (Array.isArray(conds) && conds.length > 0) {
        const key = String(conds[0]);
        if (key === 'clean_surface_air') {
            const met = traitContext.cleanSurfaceAir === true || hasActiveFlag(traitContext, 'clean_surface_air');
            return { isConditional: true, met, conditionKey: 'clean_surface_air', label: CONDITION_LABELS.clean_surface_air };
        }
        const met = conds.every(flag => hasActiveFlag(traitContext, String(flag)));
        return { isConditional: true, met, conditionKey: key, label: CONDITION_LABELS[key] || key.replace(/_/g, ' ') };
    }

    if (isPlainRecord(conds) && Object.keys(conds).length > 0) {
        if (conds.first_combat_after_long_rest === true) {
            const met = traitContext.firstCombatAfterLongRest === true || hasActiveFlag(traitContext, 'first_combat_after_long_rest');
            return { isConditional: true, met, conditionKey: 'first_combat_after_long_rest', label: CONDITION_LABELS.first_combat_after_long_rest };
        }
        if (conds.notWearingMask === true) {
            const met = traitContext.notWearingMask === true || hasActiveFlag(traitContext, 'notWearingMask');
            return { isConditional: true, met, conditionKey: 'notWearingMask', label: CONDITION_LABELS.notWearingMask };
        }
        if (conds.environmentDensity !== undefined) {
            const expected = conds.environmentDensity;
            const met = traitContext.environmentDensity === expected || hasActiveFlag(traitContext, String(expected));
            return { isConditional: true, met, conditionKey: 'environmentDensity', label: CONDITION_LABELS.environmentDensity };
        }
        if (conds.npcRaceNot !== undefined) {
            const met = traitContext.npcRace !== undefined && traitContext.npcRace !== conds.npcRaceNot;
            return { isConditional: true, met, conditionKey: 'npcRaceNot', label: `against non-${conds.npcRaceNot}` };
        }
        // Fail closed for other contextual/situational predicates unless explicitly satisfied
        const entries = Object.entries(conds);
        const met = entries.every(([k, expected]) => {
            if (expected === true) return hasActiveFlag(traitContext, k);
            if (Array.isArray(expected)) return expected.includes(traitContext[k]);
            return traitContext[k] === expected;
        });
        const firstKey = entries[0][0];
        return { isConditional: true, met, conditionKey: firstKey, label: CONDITION_LABELS[firstKey] || firstKey.replace(/_/g, ' ') };
    }

    // 3. `magnitudeType === 'conditional'` without a structured `conditions` field
    if (sm?.magnitudeType === 'conditional') {
        if (effect?.id === 'storm_initiative' || passive?.id === 'storm_blood_shore') {
            const met = traitContext.stormConditions === true ||
                hasActiveFlag(traitContext, 'storm_conditions') ||
                isStormWeather(traitContext.weatherEffects);
            return { isConditional: true, met, conditionKey: 'storm_conditions', label: CONDITION_LABELS.storm_conditions };
        }
        if (effect?.id === 'river_swim' || passive?.id === 'brackish_heritage_brook') {
            const met = traitContext.alongRiverOrStream === true ||
                hasActiveFlag(traitContext, 'river_or_stream') ||
                /(river|stream|brook|estuary|creek|shallow_water|water)/i.test(String(traitContext.terrainType || ''));
            return { isConditional: true, met, conditionKey: 'river_or_stream', label: CONDITION_LABELS.river_or_stream };
        }
        const fallbackKey = effect?.id || passive?.id || 'conditional';
        return {
            isConditional: true,
            met: hasActiveFlag(traitContext, fallbackKey),
            conditionKey: fallbackKey,
            label: CONDITION_LABELS[fallbackKey] || fallbackKey.replace(/_/g, ' ')
        };
    }

    return { isConditional: false, met: true, conditionKey: null, label: '' };
}

function mapFlatStatKey(rawStat) {
    switch (rawStat) {
        case 'strength':
        case 'agility':
        case 'constitution':
        case 'intelligence':
        case 'spirit':
        case 'charisma':
            return rawStat;
        case 'movement_speed':
        case 'moveSpeed':
        case 'speed':
            return 'movementSpeed';
        case 'initiative':
            return 'initiative';
        case 'durability':
            return 'durability';
        case 'damage_reduction':
        case 'dr':
        case 'damageReduction':
            return 'damageReduction';
        case 'swim_speed':
        case 'swimSpeed':
            return 'swimSpeed';
        case 'climb_speed':
        case 'climbSpeed':
            return 'climbSpeed';
        case 'darkvision':
            return 'darkvision';
        case 'reach':
            return 'reach';
        case 'maxHealth':
        case 'max_health':
        case 'hp':
            return 'maxHealth';
        case 'damage':
            return 'damage';
        case 'spell_damage':
        case 'spellDamage':
            return 'spellDamage';
        case 'slashing_damage':
            return 'slashingDamage';
        case 'bludgeoning_damage':
            return 'bludgeoningDamage';
        case 'piercing_damage':
            return 'piercingDamage';
        case 'ranged_damage':
            return 'rangedDamage';
        case 'saving_throws':
        case 'savingThrowPenalty':
            return 'savingThrowPenalty';
        default:
            return null;
    }
}

function applyResistancePercentage(resistances, immunities, resistanceSources, damageType, magnitude, passive, evalInfo) {
    if (!resistances[damageType]) {
        resistances[damageType] = { level: 100, multiplier: 1.0 };
    }
    const multiplier = Math.max(0, 1 - (magnitude / 100));
    let level = 100;
    if (magnitude >= 100) {
        level = 0;
        if (!immunities.includes(damageType)) immunities.push(damageType);
    } else if (magnitude >= 50) {
        level = 50;
    } else if (magnitude >= 25) {
        level = 75;
    } else if (magnitude <= -50) {
        level = 200;
    } else if (magnitude <= -25) {
        level = 150;
    }

    const existing = resistances[damageType];
    // Combine multiplicatively when distinct traits resist/expose the same type, or replace baseline 1.0
    if (existing.multiplier === 1.0 && existing.level === 100) {
        resistances[damageType] = { level, multiplier };
    } else if (multiplier < existing.multiplier) {
        resistances[damageType] = { level, multiplier };
    }

    if (!resistanceSources[damageType]) resistanceSources[damageType] = [];
    resistanceSources[damageType].push({
        name: `${passive.name || 'Racial Passive'} (Racial Passive)`,
        traitId: passive.id,
        value: magnitude,
        type: magnitude >= 100 ? 'immunity' : 'resistance',
        condition: evalInfo.isConditional ? ` (${evalInfo.label})` : ''
    });
}

function applyVulnerabilityEntry(resistances, resistanceSources, rawType, percent, passive, evalInfo) {
    const damageType = normalizeResistanceDamageType(rawType);
    if (!damageType || !Number.isFinite(percent) || percent <= 0) return;

    if (!resistances[damageType]) {
        resistances[damageType] = { level: 100, multiplier: 1.0 };
    }

    const multiplier = 1 + (percent / 100);
    const level = percent >= 100 ? 200 : percent >= 50 ? 150 : percent >= 25 ? 125 : 100;

    // Never allow a milder vulnerability (e.g. +25%) to downgrade a stronger one (+100%)
    if (multiplier > (resistances[damageType].multiplier || 1.0)) {
        resistances[damageType] = { level, multiplier };
    }

    if (!resistanceSources[damageType]) resistanceSources[damageType] = [];
    resistanceSources[damageType].push({
        name: `${passive.name || 'Racial Passive'} (Racial Passive)`,
        traitId: passive.id,
        value: percent,
        type: 'vulnerability',
        condition: evalInfo.isConditional ? ` (${evalInfo.label})` : ''
    });
}

function recordRollModifier(rollModifiers, statKey, mode, passive, effect, evalInfo) {
    if (!rollModifiers[statKey]) {
        rollModifiers[statKey] = {
            mode: 'normal',
            advantageCount: 0,
            disadvantageCount: 0,
            sources: []
        };
    }
    const bucket = rollModifiers[statKey];
    if (mode === 'advantage') bucket.advantageCount += 1;
    if (mode === 'disadvantage') bucket.disadvantageCount += 1;

    if (bucket.advantageCount > 0 && bucket.disadvantageCount > 0) {
        bucket.mode = 'normal';
    } else if (bucket.disadvantageCount > 0) {
        bucket.mode = 'disadvantage';
    } else if (bucket.advantageCount > 0) {
        bucket.mode = 'advantage';
    } else {
        bucket.mode = 'normal';
    }

    bucket.sources.push({
        traitId: passive.id,
        traitName: passive.name,
        effectId: effect.id,
        mode,
        conditional: evalInfo.isConditional,
        conditionLabel: evalInfo.label
    });
}

/**
 * Evaluate all passive racial/ancestral modifiers for a heritage & loadout under `traitContext`.
 */
export function resolveRacialPassiveEffects(race, subrace, ancestry = null, traitContext = {}) {
    const flatBonuses = {
        strength: 0,
        agility: 0,
        constitution: 0,
        intelligence: 0,
        spirit: 0,
        charisma: 0,
        movementSpeed: 0,
        initiative: 0,
        durability: 0,
        damageReduction: 0,
        swimSpeed: 0,
        climbSpeed: 0,
        darkvision: 0,
        reach: 0,
        maxHealth: 0,
        damage: 0,
        spellDamage: 0,
        slashingDamage: 0,
        bludgeoningDamage: 0,
        piercingDamage: 0,
        rangedDamage: 0,
        savingThrowPenalty: 0
    };
    const flatSources = {};
    const rollModifiers = {};
    const inactiveModifiers = [];
    const resistances = createDefaultResistances();
    const immunities = [];
    const resistanceSources = {};
    let darkvisionCap = null;
    let swimSpeedOverride = null;
    let waterBreathing = false;
    let maxHpReductionPct = 0;

    if (!race || !subrace) {
        return {
            flatBonuses,
            flatSources,
            rollModifiers,
            inactiveModifiers,
            resistances,
            immunities,
            resistanceSources,
            darkvisionCap,
            swimSpeedOverride,
            waterBreathing,
            maxHpReductionPct
        };
    }

    const passiveModifiers = getRacialStatModifiers(race, subrace, ancestry);
    const resolvedCtx = isPlainRecord(traitContext) ? traitContext : {};

    for (const passive of passiveModifiers) {
        const processStatModifier = (sm, effect, isDebuffBag) => {
            if (!sm || typeof sm !== 'object') return;
            const evalInfo = evaluateTraitModifierCondition(effect, passive, resolvedCtx, sm);
            const rawStat = sm.stat;
            const magType = sm.magnitudeType || 'flat';
            const magnitude = Number(sm.magnitude) || 0;

            // Inline durability field (e.g. morgh_stone_scales: { durability: 1, stat: 'smashing', magnitude: 25, magnitudeType: 'percentage' })
            if (Number.isFinite(sm.durability) && sm.durability !== 0) {
                if (evalInfo.met) {
                    flatBonuses.durability += sm.durability;
                    if (!flatSources.durability) flatSources.durability = [];
                    flatSources.durability.push({
                        traitId: passive.id,
                        traitName: passive.name,
                        effectId: effect.id,
                        magnitude: sm.durability,
                        conditional: evalInfo.isConditional,
                        conditionLabel: evalInfo.label
                    });
                } else {
                    inactiveModifiers.push({
                        stat: 'durability',
                        traitId: passive.id,
                        traitName: passive.name,
                        effectId: effect.id,
                        magnitude: sm.durability,
                        magnitudeType: 'flat',
                        conditionKey: evalInfo.conditionKey,
                        conditionLabel: evalInfo.label
                    });
                }
            }

            // 1. Disadvantage / Advantage are roll-mode modifiers, NEVER numeric flat bonuses
            if (magType === 'disadvantage' || magType === 'advantage') {
                const statKey = mapFlatStatKey(rawStat) || String(rawStat || '').toLowerCase();
                if (evalInfo.met) {
                    recordRollModifier(rollModifiers, statKey, magType, passive, effect, evalInfo);
                } else {
                    inactiveModifiers.push({
                        stat: statKey,
                        traitId: passive.id,
                        traitName: passive.name,
                        effectId: effect.id,
                        magnitude: 0,
                        magnitudeType: magType,
                        conditionKey: evalInfo.conditionKey,
                        conditionLabel: evalInfo.label
                    });
                }
                return;
            }

            // 2. Boolean traits (e.g. water_breathing)
            if (magType === 'boolean') {
                if (rawStat === 'water_breathing' && magnitude > 0 && evalInfo.met) {
                    waterBreathing = true;
                }
                return;
            }

            // 3. Percentage resistances (handles both `*_resistance` and bare `sacred` / `smashing`)
            if (magType === 'percentage') {
                const canonicalType = normalizeResistanceDamageType(rawStat);
                if (canonicalType) {
                    if (evalInfo.met) {
                        applyResistancePercentage(resistances, immunities, resistanceSources, canonicalType, magnitude, passive, evalInfo);
                    } else {
                        inactiveModifiers.push({
                            stat: `${canonicalType}_resistance`,
                            traitId: passive.id,
                            traitName: passive.name,
                            effectId: effect.id,
                            magnitude,
                            magnitudeType: 'percentage',
                            conditionKey: evalInfo.conditionKey,
                            conditionLabel: evalInfo.label
                        });
                    }
                    return;
                }
            }

            // 4. Non-numeric or special dice/step types belong to active/event systems, not flat derived stats
            if (magType === 'dice' || magType === 'step') {
                return;
            }

            // 5. Flat or conditional numeric modifiers
            const targetKey = mapFlatStatKey(rawStat);
            if (!targetKey) return;

            if (!evalInfo.met) {
                inactiveModifiers.push({
                    stat: targetKey,
                    traitId: passive.id,
                    traitName: passive.name,
                    effectId: effect.id,
                    magnitude,
                    magnitudeType: magType,
                    conditionKey: evalInfo.conditionKey,
                    conditionLabel: evalInfo.label
                });
                return;
            }

            // Debuff `darkvision` with positive limit (e.g. deep_glow_blood_clean: "darkvision limited to 30 ft")
            // caps darkvision instead of adding +30 on top of racial base darkvision.
            if (isDebuffBag && targetKey === 'darkvision' && magnitude > 0) {
                darkvisionCap = darkvisionCap === null ? magnitude : Math.min(darkvisionCap, magnitude);
                if (!flatSources.darkvisionCap) flatSources.darkvisionCap = [];
                flatSources.darkvisionCap.push({
                    traitId: passive.id,
                    traitName: passive.name,
                    effectId: effect.id,
                    magnitude,
                    conditional: evalInfo.isConditional,
                    conditionLabel: evalInfo.label
                });
                return;
            }

            flatBonuses[targetKey] = (flatBonuses[targetKey] || 0) + magnitude;
            if (!flatSources[targetKey]) flatSources[targetKey] = [];
            flatSources[targetKey].push({
                traitId: passive.id,
                traitName: passive.name,
                effectId: effect.id,
                magnitude,
                conditional: evalInfo.isConditional,
                conditionLabel: evalInfo.label
            });
        };

        // Buff bag
        for (const effect of (passive.buffConfig?.effects || [])) {
            if (!effect) continue;
            if (effect.statModifier) processStatModifier(effect.statModifier, effect, false);
            if (effect.additionalStatModifier) processStatModifier(effect.additionalStatModifier, effect, false);

            // Explicit damage-type immunity declaration (extreme immunity OR explicit "Immune to <type> damage")
            if (effect.statusEffect || effect.description) {
                const evalInfo = evaluateTraitModifierCondition(effect, passive, resolvedCtx);
                if (evalInfo.met) {
                    const grantedDamageImmunities = [];
                    if (effect.statusEffect && effect.statusEffect.level === 'extreme') {
                        const effectName = (effect.name || '').toLowerCase();
                        const effectDesc = (effect.description || '').toLowerCase();
                        if (effectName.includes('immunity') || effectName.includes('immune') ||
                            effectDesc.includes('immune') || effectDesc.includes('immunity')) {
                            let immunityType = null;
                            for (const [key, value] of Object.entries(IMMUNITY_MAP)) {
                                if (effectName.includes(key) || effectDesc.includes(key)) {
                                    immunityType = value;
                                    break;
                                }
                            }
                            if (immunityType) {
                                grantedDamageImmunities.push(immunityType);
                            }
                        }
                    }

                    const combinedDesc = `${effect.description || ''} ${effect.statusEffect?.description || ''}`;
                    const damageImmunityRegex = /\b(?:immune|immunity)\s+to\s+([a-z]+)\s+damage\b/gi;
                    let match;
                    while ((match = damageImmunityRegex.exec(combinedDesc)) !== null) {
                        const mapped = normalizeResistanceDamageType(match[1]);
                        if (mapped) {
                            grantedDamageImmunities.push(mapped);
                        }
                    }

                    for (const immunityType of grantedDamageImmunities) {
                        if (DAMAGE_TYPES.includes(immunityType)) {
                            resistances[immunityType] = { level: 0, multiplier: 0.0 };
                            if (!immunities.includes(immunityType)) immunities.push(immunityType);
                            if (!resistanceSources[immunityType]) resistanceSources[immunityType] = [];
                            if (!resistanceSources[immunityType].some(s => s.traitId === passive.id && s.type === 'immunity')) {
                                resistanceSources[immunityType].push({
                                    name: `${passive.name || 'Racial Passive'} (Racial Passive)`,
                                    traitId: passive.id,
                                    value: 100,
                                    type: 'immunity',
                                    condition: evalInfo.isConditional ? ` (${evalInfo.label})` : ''
                                });
                            }
                        } else if (immunityType && !immunities.includes(immunityType)) {
                            immunities.push(immunityType);
                        }
                    }
                }
            }
        }

        // Debuff bag
        for (const effect of (passive.debuffConfig?.effects || [])) {
            if (!effect) continue;
            const evalInfo = evaluateTraitModifierCondition(effect, passive, resolvedCtx);

            if (effect.statusEffect?.penaltyType === 'max_hp_reduction' && evalInfo.met) {
                maxHpReductionPct += Number(effect.statusEffect.magnitude) || 0;
            }

            if (effect.id === 'deep_sink' || /swim speed is 0/i.test(effect.statusEffect?.description || '')) {
                if (evalInfo.met) {
                    swimSpeedOverride = 0;
                    if (!flatSources.swimSpeedOverride) flatSources.swimSpeedOverride = [];
                    flatSources.swimSpeedOverride.push({
                        traitId: passive.id,
                        traitName: passive.name,
                        effectId: effect.id,
                        magnitude: 0,
                        conditional: evalInfo.isConditional,
                        conditionLabel: evalInfo.label
                    });
                }
            }

            if (effect.statusEffect?.vulnerabilityType && evalInfo.met) {
                applyVulnerabilityEntry(
                    resistances,
                    resistanceSources,
                    effect.statusEffect.vulnerabilityType,
                    effect.statusEffect.vulnerabilityPercent || 0,
                    passive,
                    evalInfo
                );
                if (effect.statusEffect.additionalVulnerability?.type) {
                    applyVulnerabilityEntry(
                        resistances,
                        resistanceSources,
                        effect.statusEffect.additionalVulnerability.type,
                        effect.statusEffect.additionalVulnerability.percent || 0,
                        passive,
                        evalInfo
                    );
                }
            }

            if (effect.statModifier) processStatModifier(effect.statModifier, effect, true);
            if (effect.additionalStatModifier) processStatModifier(effect.additionalStatModifier, effect, true);
        }
    }

    return {
        flatBonuses,
        flatSources,
        rollModifiers,
        inactiveModifiers,
        resistances,
        immunities: [...new Set(immunities)],
        resistanceSources,
        darkvisionCap,
        swimSpeedOverride,
        waterBreathing,
        maxHpReductionPct
    };
}

/**
 * Extract the effective damage multiplier (1.0 = normal, 0.5 = 50% resist, 2.0 = +100% vuln, 0 = immune)
 * from either a canonical `{ level, multiplier }` resistance map or legacy numeric percentage map.
 */
export function resolveDamageMultiplierFromMap({ damageType, resistances = {}, immunities = [] }) {
    const canonicalType = normalizeResistanceDamageType(damageType) || String(damageType || '').toLowerCase();
    if (!canonicalType) return 1.0;

    if (Array.isArray(immunities) && immunities.some(im => (normalizeResistanceDamageType(im) || String(im).toLowerCase()) === canonicalType)) {
        return 0.0;
    }

    // Look up canonical key or any alias present on the resistances map
    let entry = resistances?.[canonicalType];
    if (entry === undefined && resistances && typeof resistances === 'object') {
        for (const [key, val] of Object.entries(resistances)) {
            if (normalizeResistanceDamageType(key) === canonicalType) {
                entry = val;
                break;
            }
        }
    }

    if (entry === undefined || entry === null) return 1.0;
    if (typeof entry === 'string') {
        switch (entry.trim().toLowerCase()) {
            case 'immune': return 0.0;
            case 'resistant': return 0.5;
            case 'guarded': return 0.75;
            case 'susceptible': return 1.25;
            case 'exposed': return 1.5;
            case 'vulnerable': return 2.0;
            default: return 1.0;
        }
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) {
        return Math.max(0, 1 - (entry / 100));
    }
    if (typeof entry === 'object') {
        if (Number.isFinite(entry.multiplier)) {
            return Math.max(0, entry.multiplier);
        }
        if (Number.isFinite(entry.level)) {
            return Math.max(0, entry.level / 100);
        }
        if (Number.isFinite(entry.value)) {
            return Math.max(0, 1 - (entry.value / 100));
        }
    }
    return 1.0;
}

/**
 * Apply Mythrill defense order to incoming damage:
 *   1. Flat physical Durability (for smashing/stabbing/slicing only) + generic Damage Reduction
 *   2. Resistance (floor) / Immunity (0) / Vulnerability (ceil)
 */
export function applyIncomingDamageMitigation({
    rawAmount,
    damageType,
    resistances = {},
    immunities = [],
    durability = 0,
    damageReduction = 0
}) {
    const amount = Math.max(0, Number(rawAmount) || 0);
    const canonicalType = normalizeResistanceDamageType(damageType) || String(damageType || '').toLowerCase();
    const isPhysical = PHYSICAL_DAMAGE_TYPES.has(canonicalType);
    const flatDurability = isPhysical ? Math.max(0, Number(durability) || 0) : 0;
    const flatDR = Math.max(0, Number(damageReduction) || 0);
    const flatApplied = amount > 0 ? Math.min(amount, flatDurability + flatDR) : 0;
    const afterFlat = Math.max(0, amount - flatApplied);

    const multiplier = resolveDamageMultiplierFromMap({ damageType: canonicalType, resistances, immunities });
    if (multiplier === 0) {
        return {
            rawAmount: amount,
            canonicalType,
            flatApplied,
            afterFlat,
            multiplier: 0,
            immune: true,
            finalAmount: 0
        };
    }

    let finalAmount = afterFlat;
    if (multiplier < 1.0) {
        finalAmount = Math.floor(afterFlat * multiplier);
    } else if (multiplier > 1.0) {
        finalAmount = Math.ceil(afterFlat * multiplier);
    }

    return {
        rawAmount: amount,
        canonicalType,
        flatApplied,
        afterFlat,
        multiplier,
        immune: false,
        finalAmount
    };
}

/**
 * Roll 1d20 (normal) or 2d20 keep lowest/highest (disadvantage/advantage) and add `initiativeMod`.
 */
export function rollInitiativeWithMode(initiativeMod = 0, rollMode = 'normal', rng = Math.random) {
    const mod = Number.isFinite(Number(initiativeMod)) ? Number(initiativeMod) : 0;
    const rollOne = () => Math.floor(rng() * 20) + 1;
    const mode = rollMode === 'disadvantage' || rollMode === 'advantage' ? rollMode : 'normal';

    if (mode === 'normal') {
        const d20Roll = rollOne();
        return { d20Roll, d20Rolls: [d20Roll], rollMode: 'normal', initiative: d20Roll + mod };
    }

    const r1 = rollOne();
    const r2 = rollOne();
    const d20Roll = mode === 'disadvantage' ? Math.min(r1, r2) : Math.max(r1, r2);
    return { d20Roll, d20Rolls: [r1, r2], rollMode: mode, initiative: d20Roll + mod };
}

/**
 * Sum active numeric racial/ancestral bonuses matching any of `statNames`,
 * honoring `magnitudeType` (never summing disadvantage sentinels) and `conditions`.
 */
export function getAlwaysOnRacialStatBonus(raceId, subraceId, ancestry = null, statNames = [], traitContext = null) {
    if (!raceId || !subraceId) return { bonus: 0, sources: [] };
    const ctx = traitContext !== null ? traitContext : resolveAmbientTraitContext();
    const resolved = resolveRacialPassiveEffects(raceId, subraceId, ancestry, ctx);
    const targets = new Set(Array.isArray(statNames) ? statNames : [statNames]);
    const matchedKeys = new Set();
    for (const name of targets) {
        const mapped = mapFlatStatKey(name);
        if (mapped) matchedKeys.add(mapped);
    }

    let bonus = 0;
    const sources = [];
    for (const key of matchedKeys) {
        bonus += resolved.flatBonuses[key] || 0;
        for (const src of (resolved.flatSources[key] || [])) {
            if (src.traitName && !sources.includes(src.traitName)) {
                sources.push(src.traitName);
            }
        }
    }
    return { bonus, sources };
}

const PRIMARY_ATTRIBUTE_KEYS = Object.freeze(['strength', 'agility', 'constitution', 'intelligence', 'spirit', 'charisma']);

/**
 * Resolve permanent/active flat racial-passive primary attribute bonuses (e.g. Human Desperate Will +2 Spirit)
 * under `traitContext`, never applying roll-mode (`advantage`/`disadvantage`) modifiers numerically.
 */
export function getRacialPassiveAttributeBonuses(race, subrace, ancestry = null, traitContext = {}) {
    const bonuses = {
        strength: 0,
        agility: 0,
        constitution: 0,
        intelligence: 0,
        spirit: 0,
        charisma: 0
    };
    const sources = {};
    if (!race || !subrace) {
        return { bonuses, sources };
    }
    const resolved = resolveRacialPassiveEffects(race, subrace, ancestry, traitContext);
    for (const attr of PRIMARY_ATTRIBUTE_KEYS) {
        bonuses[attr] = resolved.flatBonuses[attr] || 0;
        if (Array.isArray(resolved.flatSources[attr]) && resolved.flatSources[attr].length > 0) {
            sources[attr] = resolved.flatSources[attr];
        }
    }
    return { bonuses, sources };
}
