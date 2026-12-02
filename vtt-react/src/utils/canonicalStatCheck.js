/**
 * Canonical Attribute, Skill Check & Proficiency Contract (A06)
 *
 * Single reusable source of truth for:
 *   1. Canonical primary attribute scores, modifiers, and transparent source breakdowns
 *      (base, heritage, passive heritage e.g. Desperate Will, origin, level-up,
 *       equipment, talents, active buffs/debuffs, optional encumbrance, and read-only form metadata).
 *   2. Ordinary skill checks and per-weapon proficiency checks (single/dual-stat modifiers,
 *      per-weapon rank resolution, exhaustion roll-mode cancellation, and roll evaluation).
 *   3. Reusable snapshot & formula evaluation API for B06 (forms/summons) and B07 (spells,
 *      talents, equipment) so every consumer reads the exact same canonical values.
 */

import { ATTRIBUTE_IDS } from './attributeProfile';
import { getAttributeBreakdown } from './statCalculationBreakdown';
import { calculateEquipmentBonuses, getEffectiveSkillRollMode } from './characterUtils';
import { SKILL_DEFINITIONS, SKILL_RANKS } from '../constants/skillDefinitions';
import { WEAPON_TYPE_META } from '../constants/weaponTypeMeta';
import { PROFICIENCY_DIE_BY_RANK } from '../constants/skillProgressionCopy';
import { resolveWeaponRank, WEAPON_MASTERY_SKILL_ID } from './weaponProficiency';
import { readFormula } from '../services/classEffect';
import { getStore } from '../store/storeRegistry';

export const CANONICAL_STAT_CHECK_VERSION = 'a06-stat-check:v1';

const QUANTITY_BY_MODE = Object.freeze({
    normal: 1,
    advantage: 2,
    disadvantage: 2,
    'double-advantage': 3,
    'double-disadvantage': 3
});

const STAT_SHORT_LABEL = Object.freeze({
    strength: 'STR',
    agility: 'AGI',
    constitution: 'CON',
    intelligence: 'INT',
    spirit: 'SPI',
    charisma: 'CHA'
});

const formatSigned = (value) => (value >= 0 ? `+${value}` : `${value}`);

/**
 * Extract read-only B06 form metadata without inventing unapproved primary-attribute overrides.
 */
export function extractFormMetadata(character = {}, options = {}) {
    const form = options.activeTransformation !== undefined
        ? options.activeTransformation
        : (character?.activeTransformation ?? null);
    if (!form || form.active !== true) return null;
    return {
        active: true,
        formId: form.formId || null,
        formName: form.formName || null,
        formCategory: form.formCategory || null,
        maintainsEquipment: form.maintainEquipment !== false,
        retainsAbilities: form.retainsAbilities !== false,
        statOverlay: form.statOverlay ? { ...form.statOverlay } : null,
        primaryAttributeOverride: null
    };
}

/**
 * Read live conditionStore buff/debuff effect maps when explicitly requested or for a live store character.
 */
export function readLiveConditionEffects(character = {}, options = {}) {
    if (options.buffEffects || options.debuffEffects) {
        return {
            buffEffects: options.buffEffects || null,
            debuffEffects: options.debuffEffects || null
        };
    }
    const shouldReadStore = options.includeLiveConditions === true ||
        (typeof character?.getTotalStatsWithEffects === 'function' && options.includeLiveConditions !== false);
    if (!shouldReadStore) {
        return { buffEffects: null, debuffEffects: null };
    }
    try {
        const conditionStore = getStore('conditionStore');
        const state = conditionStore?.getState?.();
        if (state && typeof state.getActiveEffects === 'function') {
            return {
                buffEffects: state.getActiveEffects('buff'),
                debuffEffects: state.getActiveEffects('debuff')
            };
        }
    } catch (_) {
        // Store unavailable in isolated module calls; fall back to character record.
    }
    return { buffEffects: null, debuffEffects: null };
}

/**
 * Format a deterministic human-readable explanation of every non-zero contributor to an attribute score.
 */
export function formatAttributeBreakdownSummary(breakdown) {
    if (!breakdown) return '';
    const parts = [`${Math.round(breakdown.base ?? 10)} base`];
    if (breakdown.racial) {
        parts.push(`${formatSigned(Math.round(breakdown.racial))} ${breakdown.racialName || 'racial'}`);
    }
    if (breakdown.racialPassiveBonus) {
        parts.push(`${formatSigned(Math.round(breakdown.racialPassiveBonus))} ${breakdown.racialPassiveLabel || 'racial passive'}`);
    }
    if (breakdown.origin) {
        parts.push(`${formatSigned(Math.round(breakdown.origin))} origin`);
    }
    if (breakdown.levelUp) {
        parts.push(`${formatSigned(Math.round(breakdown.levelUp))} level up`);
    }
    if (breakdown.equipment) {
        parts.push(`${formatSigned(Math.round(breakdown.equipment))} gear`);
    }
    if (breakdown.talents) {
        parts.push(`${formatSigned(Math.round(breakdown.talents))} talents`);
    }
    if (Array.isArray(breakdown.conditionSources) && breakdown.conditionSources.length > 0) {
        breakdown.conditionSources.forEach((src) => {
            if (src && src.value !== 0) {
                parts.push(`${formatSigned(Math.round(src.value))} ${src.name || src.polarity || 'effect'}`);
            }
        });
    } else {
        if (breakdown.buffs) parts.push(`${formatSigned(Math.round(breakdown.buffs))} buffs`);
        if (breakdown.debuffs) parts.push(`${formatSigned(Math.round(breakdown.debuffs))} debuffs`);
    }
    if (breakdown.encumbrance) {
        parts.push(`${formatSigned(Math.round(breakdown.encumbrance))} ${breakdown.encumbranceDescription || 'encumbrance'}`);
    }
    return `${parts.join(', ')} → ${breakdown.finalValue} (${formatSigned(breakdown.modifier)})`;
}

/**
 * Resolve one canonical primary attribute with its score, modifier, and structured change breakdown.
 */
export function resolveCanonicalAttribute(statKey, character = {}, options = {}) {
    const form = extractFormMetadata(character, options);
    const { buffEffects, debuffEffects } = readLiveConditionEffects(character, options);
    const input = {
        ...(character || {}),
        ...(buffEffects ? { buffEffects } : {}),
        ...(debuffEffects ? { debuffEffects } : {}),
        includeEncumbrance: options.includeEncumbrance ?? false,
        ...(form ? { activeTransformation: form } : {})
    };
    const breakdown = getAttributeBreakdown(statKey, input);
    const changes = [{ category: 'base', label: 'Base', value: breakdown.base }];
    if (breakdown.racial) {
        changes.push({ category: 'heritage', label: breakdown.racialName || 'Racial', value: breakdown.racial });
    }
    if (breakdown.racialPassiveBonus) {
        changes.push({ category: 'passiveHeritage', label: breakdown.racialPassiveLabel || 'Racial Passive', value: breakdown.racialPassiveBonus });
    }
    if (breakdown.origin) {
        changes.push({ category: 'origin', label: 'Origin', value: breakdown.origin });
    }
    if (breakdown.levelUp) {
        changes.push({ category: 'levelUp', label: 'Level Up', value: breakdown.levelUp });
    }
    if (Array.isArray(breakdown.equipmentSources) && breakdown.equipmentSources.length > 0) {
        breakdown.equipmentSources.forEach((src) => {
            if (src && src.value !== 0) {
                changes.push({
                    category: 'equipment',
                    label: src.name || 'Equipment',
                    slot: src.slot,
                    itemId: src.itemId || null,
                    value: src.value
                });
            }
        });
    } else if (breakdown.equipment) {
        changes.push({ category: 'equipment', label: 'Equipment', value: breakdown.equipment });
    }
    if (breakdown.talents) {
        changes.push({ category: 'talents', label: 'Talents', value: breakdown.talents });
    }
    if (Array.isArray(breakdown.conditionSources) && breakdown.conditionSources.length > 0) {
        breakdown.conditionSources.forEach((src) => {
            if (src && src.value !== 0) {
                changes.push({ category: src.polarity || 'effect', label: src.name || 'Effect', value: src.value });
            }
        });
    } else {
        if (breakdown.buffs) changes.push({ category: 'buff', label: 'Buffs', value: breakdown.buffs });
        if (breakdown.debuffs) changes.push({ category: 'debuff', label: 'Debuffs', value: breakdown.debuffs });
    }
    if (breakdown.encumbrance) {
        changes.push({ category: 'encumbrance', label: breakdown.encumbranceDescription || 'Encumbrance', value: breakdown.encumbrance });
    }

    return {
        stat: breakdown.stat,
        score: breakdown.finalValue,
        finalValue: breakdown.finalValue,
        modifier: breakdown.modifier,
        breakdown,
        changes,
        summary: formatAttributeBreakdownSummary(breakdown),
        form
    };
}

/**
 * Resolve all 6 canonical primary attributes for a character.
 */
export function resolveCanonicalAttributes(character = {}, options = {}) {
    const scores = {};
    const modifiers = {};
    const breakdowns = {};
    let form = null;
    ATTRIBUTE_IDS.forEach((id) => {
        const resolved = resolveCanonicalAttribute(id, character, options);
        scores[id] = resolved.score;
        modifiers[id] = resolved.modifier;
        breakdowns[id] = resolved;
        if (!form && resolved.form) form = resolved.form;
    });
    return {
        version: CANONICAL_STAT_CHECK_VERSION,
        scores,
        modifiers,
        breakdowns,
        form
    };
}

/**
 * Resolve the canonical proficiency rank and die size for any skill or weapon type.
 * Weapon Mastery always resolves per weapon type and never reads the legacy shared rank.
 */
export function resolveSkillRankForCheck({ skillId, weaponType = null, skillRanks = {}, skillProgress = {} } = {}) {
    if (skillId === WEAPON_MASTERY_SKILL_ID) {
        const resolved = resolveWeaponRank({ skillRanks, skillProgress, weaponType });
        return {
            key: resolved.key,
            ...SKILL_RANKS[resolved.key],
            dieSize: PROFICIENCY_DIE_BY_RANK[resolved.key] || 4,
            source: resolved.source
        };
    }

    if (skillRanks && typeof skillRanks[skillId] === 'string' && Object.prototype.hasOwnProperty.call(SKILL_RANKS, skillRanks[skillId])) {
        const key = skillRanks[skillId];
        return {
            key,
            ...SKILL_RANKS[key],
            dieSize: PROFICIENCY_DIE_BY_RANK[key] || 4,
            source: 'stored'
        };
    }

    const progress = skillProgress?.[skillId];
    const completedCount = Array.isArray(progress?.completedQuests) ? progress.completedQuests.length : 0;
    for (const [rankKey, rankData] of Object.entries(SKILL_RANKS).reverse()) {
        if (completedCount >= rankData.questsRequired) {
            return {
                key: rankKey,
                ...rankData,
                dieSize: PROFICIENCY_DIE_BY_RANK[rankKey] || 4,
                source: rankKey === 'UNTRAINED' ? 'default' : 'quests'
            };
        }
    }

    return {
        key: 'UNTRAINED',
        ...SKILL_RANKS.UNTRAINED,
        dieSize: PROFICIENCY_DIE_BY_RANK.UNTRAINED || 4,
        source: 'default'
    };
}

/**
 * Resolve an ordinary skill check or weapon proficiency check with a transparent breakdown
 * of every factor contributing to the modifier, die size, and effective roll mode.
 */
export function resolveSkillCheck({
    skillId,
    skillDef = null,
    weaponType = null,
    character = {},
    rollMode = 'normal',
    options = {}
} = {}) {
    const isWeaponMastery = skillId === WEAPON_MASTERY_SKILL_ID;
    const resolvedSkillDef = skillDef || SKILL_DEFINITIONS[skillId] || {};
    const weaponMeta = isWeaponMastery ? (WEAPON_TYPE_META[weaponType] || {}) : null;

    const primaryStat = isWeaponMastery
        ? (weaponMeta?.primaryStat || 'strength')
        : (resolvedSkillDef?.primaryStat || 'strength');
    const secondaryStat = isWeaponMastery
        ? (weaponMeta?.secondaryStat || null)
        : (resolvedSkillDef?.secondaryStat || null);

    const primary = resolveCanonicalAttribute(primaryStat, character, options);
    const secondary = secondaryStat ? resolveCanonicalAttribute(secondaryStat, character, options) : null;

    const statMod = secondary
        ? Math.floor((primary.modifier + secondary.modifier) / 2)
        : primary.modifier;

    const rank = resolveSkillRankForCheck({
        skillId,
        weaponType,
        skillRanks: character?.skillRanks,
        skillProgress: character?.skillProgress
    });
    const rankKeys = Object.keys(SKILL_RANKS);
    const rankIndex = Math.max(0, rankKeys.indexOf(rank.key));
    const rankBonus = Math.floor(rankIndex / 2);

    const hasEquippedItems = character?.equipment && typeof character.equipment === 'object' &&
        Object.values(character.equipment).some(item => item && typeof item === 'object' && !Array.isArray(item));
    const eqBonuses = hasEquippedItems
        ? calculateEquipmentBonuses(character.equipment)
        : (character?.equipmentBonuses || {});
    const equipmentSkillBonus = Number(eqBonuses?.skills?.[skillId] || 0) || 0;

    const totalMod = statMod + rankBonus + equipmentSkillBonus;

    const exhaustionLevel = character?.exhaustionLevel || 0;
    const rollModeInfo = getEffectiveSkillRollMode(rollMode, exhaustionLevel);
    const quantity = QUANTITY_BY_MODE[rollModeInfo.mode] || 1;
    const skillName = isWeaponMastery
        ? `${weaponMeta?.label || 'Weapon'} Mastery`
        : (resolvedSkillDef?.name || skillId || 'Skill');

    const changes = [
        {
            category: 'primaryAttribute',
            stat: primaryStat,
            label: `${STAT_SHORT_LABEL[primaryStat] || primaryStat.toUpperCase()} (${primary.summary})`,
            value: primary.modifier
        }
    ];
    if (secondary) {
        changes.push({
            category: 'secondaryAttribute',
            stat: secondaryStat,
            label: `${STAT_SHORT_LABEL[secondaryStat] || secondaryStat.toUpperCase()} (${secondary.summary})`,
            value: secondary.modifier
        });
        changes.push({
            category: 'dualStatAverage',
            label: `Averaged (${formatSigned(primary.modifier)} + ${formatSigned(secondary.modifier)}) / 2`,
            value: statMod
        });
    }
    changes.push({
        category: 'proficiencyRank',
        label: `Rank ${rank.name} (d${rank.dieSize}, ${rank.source}) [Open]`,
        value: rankBonus
    });
    if (equipmentSkillBonus !== 0) {
        changes.push({
            category: 'equipmentSkill',
            label: 'Gear skill bonus',
            value: equipmentSkillBonus
        });
    }

    const summaryParts = [];
    const primaryTag = STAT_SHORT_LABEL[primaryStat] || primaryStat.toUpperCase();
    if (secondary) {
        const secondaryTag = STAT_SHORT_LABEL[secondaryStat] || secondaryStat.toUpperCase();
        summaryParts.push(`${primaryTag} ${formatSigned(primary.modifier)} [${primary.summary}] + ${secondaryTag} ${formatSigned(secondary.modifier)} [${secondary.summary}] → Stats ${formatSigned(statMod)}`);
    } else {
        summaryParts.push(`${primaryTag} ${formatSigned(primary.modifier)} [${primary.summary}]`);
    }
    summaryParts.push(`Rank ${rank.name} (d${rank.dieSize}: ${formatSigned(rankBonus)})`);
    if (equipmentSkillBonus !== 0) {
        summaryParts.push(`Gear ${formatSigned(equipmentSkillBonus)}`);
    }
    if (rollModeInfo.forcedByExhaustion) {
        summaryParts.push(`Exhaustion Lvl ${exhaustionLevel} → ${rollModeInfo.mode}`);
    }
    if (primary.form) {
        summaryParts.push(`Form: ${primary.form.formName || primary.form.formId}`);
    }

    return {
        version: CANONICAL_STAT_CHECK_VERSION,
        skillId,
        skillName,
        weaponType: isWeaponMastery ? weaponType : null,
        primaryStat,
        primaryStatVal: primary.score,
        primaryMod: primary.modifier,
        primaryBreakdown: primary,
        secondaryStat,
        secondaryStatVal: secondary?.score || 0,
        secondaryMod: secondary?.modifier || 0,
        secondaryBreakdown: secondary,
        secondaryHalf: secondary ? Math.floor(secondary.modifier / 2) : 0,
        statMod,
        rank,
        dieSize: rank.dieSize,
        dieType: `d${rank.dieSize}`,
        rankBonus,
        rankBonusOpenRule: true,
        equipmentSkillBonus,
        totalMod,
        rollMode: {
            requested: rollMode,
            ...rollModeInfo,
            quantity
        },
        form: primary.form,
        changes,
        breakdownSummary: `${summaryParts.join(' + ')} = ${formatSigned(totalMod)}`
    };
}

/**
 * Pure deterministic evaluator for simple skill/proficiency rolls given a resolved check and raw die faces.
 */
export function evaluateSkillRoll({ check, rawRolls = [], explode = true, rng = Math.random } = {}) {
    if (!check || typeof check !== 'object') {
        throw new Error('A resolved skill check is required.');
    }
    const dieSize = check.dieSize || 4;
    const mode = check.rollMode?.mode || 'normal';
    const isAdv = mode === 'advantage' || mode === 'double-advantage';
    const isDis = mode === 'disadvantage' || mode === 'double-disadvantage';
    const isMulti = isAdv || isDis;

    const explodeOne = (initial) => {
        if (!explode || initial !== dieSize) {
            return { value: initial, rolls: [initial], exploded: false };
        }
        let last = initial;
        const rolls = [initial];
        let guard = 0;
        while (last === dieSize && guard++ < 20) {
            const next = Math.floor(rng() * dieSize) + 1;
            rolls.push(next);
            last = next;
        }
        return { value: rolls.reduce((s, r) => s + r, 0), rolls, exploded: rolls.length > 1 };
    };

    const faces = (Array.isArray(rawRolls) && rawRolls.length > 0 ? rawRolls : [1]).map(r => (typeof r === 'object' ? r.value : r));
    const explodedList = faces.map(explodeOne);

    let chosen;
    let discarded = [];
    if (!isMulti || explodedList.length === 1) {
        const summed = explodedList.reduce((s, e) => s + e.value, 0);
        const allRolls = explodedList.flatMap(e => e.rolls);
        chosen = {
            value: summed,
            rolls: allRolls,
            exploded: explodedList.some(e => e.exploded)
        };
    } else {
        const sorted = [...explodedList].sort((a, b) => a.value - b.value);
        const keepIdx = isAdv ? sorted.length - 1 : 0;
        chosen = sorted[keepIdx];
        discarded = sorted.filter((_, idx) => idx !== keepIdx);
    }

    const total = chosen.value + (check.totalMod || 0);
    const dieMath = chosen.exploded
        ? `d${dieSize} [${chosen.rolls.join(' + ')} (Exploded = ${chosen.value})]`
        : `d${dieSize} [${chosen.value}]`;
    const modMath = check.totalMod !== 0
        ? ` + Mod (${formatSigned(check.totalMod)}) = ${total}`
        : '';
    const fullFormulaText = `${dieMath}${modMath}`;
    const discardedNote = discarded.length > 0
        ? ` Kept ${chosen.value} over ${discarded.map(d => (d.rolls.length > 1 ? `(${d.rolls.join('+')}=${d.value})` : d.value)).join(', ')}.`
        : '';
    const sourceNote = check.breakdownSummary ? ` [${check.breakdownSummary}]` : '';
    const message = `Rolled ${total} • ${fullFormulaText}${sourceNote}${discardedNote}`;

    return {
        total,
        rawDieValue: chosen.value,
        keptRolls: chosen.rolls,
        exploded: chosen.exploded,
        discarded: discarded.map(d => d.value),
        dieMath,
        breakdownSummary: check.breakdownSummary,
        fullFormulaText,
        message
    };
}

/**
 * Reusable stat/check snapshot API for B06 (forms/summons) and B07 (spells, talents, equipment).
 */
export function resolveStatCheckSnapshot(character = {}, options = {}) {
    const resolved = resolveCanonicalAttributes(character, options);
    return {
        version: CANONICAL_STAT_CHECK_VERSION,
        scores: resolved.scores,
        modifiers: resolved.modifiers,
        breakdowns: resolved.breakdowns,
        form: resolved.form,
        evaluateFormula: (formula, formulaOpts = {}) => ({
            ...readFormula(formula, resolved.scores, formulaOpts),
            scores: { ...resolved.scores },
            form: resolved.form
        }),
        resolveSkillCheck: (skillId, checkOpts = {}) => resolveSkillCheck({
            skillId,
            character,
            ...checkOpts,
            options: { ...options, ...(checkOpts.options || {}) }
        })
    };
}
