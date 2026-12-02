/**
 * Stat Calculation Breakdown Utility
 * Computes transparent math component breakdowns for all Attributes and Derived Stats
 * used in hover tooltips across the Character Sheet and Info Panels.
 */

import { getFullRaceData, getRacialBaseStats } from '../data/raceData';
import { calculateEquipmentBonuses } from './characterUtils';
import { collectEquippedAttributeModifiers } from '../services/equipmentEffectAdapter';
import { resolveAttributeProfile } from './attributeProfile';
import { getRacialPassiveAttributeBonuses, resolveAmbientTraitContext, resolveRacialPassiveEffects } from './racialDerivedStats';
import { calculateEffectiveMovementSpeed } from './conditionUtils';
import { damageReductionBreakdown } from '../services/sharedConditionProfile';

const STAT_MAPPING = {
    str: 'strength',
    strength: 'strength',
    agi: 'agility',
    agility: 'agility',
    con: 'constitution',
    constitution: 'constitution',
    int: 'intelligence',
    intelligence: 'intelligence',
    spi: 'spirit',
    spir: 'spirit',
    spirit: 'spirit',
    cha: 'charisma',
    charisma: 'charisma'
};

const SHORT_TO_FULL = {
    str: 'strength',
    agi: 'agility',
    con: 'constitution',
    int: 'intelligence',
    spir: 'spirit',
    cha: 'charisma'
};

const FULL_TO_SHORT = {
    strength: 'str',
    agility: 'agi',
    constitution: 'con',
    intelligence: 'int',
    spirit: 'spir',
    charisma: 'cha'
};

/**
 * Computes the breakdown components for a primary attribute (STR, AGI, CON, INT, SPI, CHA)
 */
export function getAttributeBreakdown(statKey, character = {}) {
    const fullName = STAT_MAPPING[statKey.toLowerCase()] || statKey.toLowerCase();
    const shortName = FULL_TO_SHORT[fullName] || 'str';

    const {
        stats = {},
        equipment = {},
        equipmentBonuses: providedEquipmentBonuses = null,
        race = null,
        subrace = null,
        ancestry = null,
        levelUpHistory = {},
        activeEffects = {},
        buffEffects = null,
        debuffEffects = null,
        encumbranceState = 'normal',
        includeEncumbrance = true,
        exhaustionLevel = 0,
        talents = [],
        conditions = [],
        activeTransformation = null
    } = character;

    // One shared composition (utils/attributeProfile.js): heritage and origin are applied
    // once, and earned level-up gains - already inside `stats` - are shown, not re-added.
    const profile = resolveAttributeProfile(character);

    // 1. Racial (heritage) modifiers + flat passive heritage traits (e.g. Desperate Will +2 Spirit)
    const racialBonus = profile.heritage[fullName] || 0;
    const racialPassiveBonus = profile.passiveHeritage?.[fullName] || 0;
    let racialName = '';
    let racialPassiveLabel = '';
    if (race && subrace) {
        try {
            const raceData = getFullRaceData(race, subrace);
            if (raceData) {
                racialName = raceData.subrace?.name || raceData.race?.name || 'Racial';
            }
            if (racialPassiveBonus !== 0) {
                const passiveAttrInfo = getRacialPassiveAttributeBonuses(
                    race,
                    subrace,
                    ancestry,
                    character?.traitContext || character?.traitConditions || {}
                );
                const traitNames = (passiveAttrInfo.sources[fullName] || [])
                    .map(src => src.traitName)
                    .filter(Boolean);
                if (traitNames.length > 0) {
                    racialPassiveLabel = [...new Set(traitNames)].join(', ');
                }
            }
        } catch (e) {
            console.warn('Error fetching racial modifiers for', race, subrace, e);
        }
    }

    // 1b. Origin (background) modifiers - applied for explicit-base records only
    const originBonus = profile.origin[fullName] || 0;

    // 2. Level-up gains. `earnedInStats` is already part of `stats` (display split only);
    // the older statChoice form was never folded into `stats`, so it stays additive.
    const earnedInStats = profile.earned[fullName] || 0;
    let legacyChoiceBonus = 0;
    if (levelUpHistory && typeof levelUpHistory === 'object') {
        Object.values(levelUpHistory).forEach(entry => {
            if (entry?.statChoice === fullName || entry?.statChoice === shortName) {
                legacyChoiceBonus += (entry.statIncrease || 1);
            }
        });
    }
    const levelUpBonus = earnedInStats + legacyChoiceBonus;

    // 3. Equipment Bonuses (route primary attributes through equipmentEffectAdapter; fall back to precomputed equipmentBonuses when equipment slots are empty)
    const hasEquippedItems = equipment && typeof equipment === 'object' &&
        Object.values(equipment).some(item => item && typeof item === 'object' && !Array.isArray(item));
    const eqAttr = hasEquippedItems
        ? collectEquippedAttributeModifiers(equipment, { allowMinimalMock: true })
        : null;
    const eqBonuses = hasEquippedItems
        ? calculateEquipmentBonuses(equipment)
        : (providedEquipmentBonuses || calculateEquipmentBonuses(equipment));
    const equipmentSources = eqAttr ? (eqAttr.sources[fullName] || []) : [];
    const legacyEffectAttr = hasEquippedItems && eqBonuses ? (eqBonuses[fullName] || 0) : 0;
    const equipmentBonus = eqAttr
        ? ((eqAttr.totals[fullName] || 0) + legacyEffectAttr)
        : ((eqBonuses && (eqBonuses[shortName] || eqBonuses[fullName])) || 0);

    // 4. Talents / Passives
    let talentBonus = 0;
    if (Array.isArray(talents)) {
        talents.forEach(t => {
            if (t?.statModifiers?.[fullName]) talentBonus += t.statModifiers[fullName];
            if (t?.statModifiers?.[shortName]) talentBonus += t.statModifiers[shortName];
        });
    }

    // 5. Active Buffs & Debuffs (normalized from buffEffects/debuffEffects, condition records, or legacy activeEffects; never double-counted)
    let buffBonus = 0;
    let debuffDelta = 0;
    const conditionSources = [];
    const hasStoreMaps = (buffEffects && typeof buffEffects === 'object') || (debuffEffects && typeof debuffEffects === 'object');
    const hasConditionRecords = Array.isArray(conditions) && conditions.length > 0;

    if (hasStoreMaps) {
        const readStoreList = (map) => {
            if (!map || typeof map !== 'object') return [];
            const fullList = Array.isArray(map[fullName]) ? map[fullName] : [];
            const shortList = fullName !== shortName && Array.isArray(map[shortName]) ? map[shortName] : [];
            return [...fullList, ...shortList];
        };
        readStoreList(buffEffects).forEach(entry => {
            const val = Number(typeof entry === 'object' ? (entry.value ?? entry.amount ?? 0) : entry) || 0;
            if (val !== 0) {
                buffBonus += val;
                conditionSources.push({ name: entry?.source || entry?.name || 'Buff', value: val, polarity: 'buff' });
            }
        });
        readStoreList(debuffEffects).forEach(entry => {
            const rawVal = Number(typeof entry === 'object' ? (entry.value ?? entry.amount ?? 0) : entry) || 0;
            const signedVal = rawVal > 0 ? -rawVal : rawVal;
            if (signedVal !== 0) {
                debuffDelta += signedVal;
                conditionSources.push({ name: entry?.source || entry?.name || 'Debuff', value: signedVal, polarity: 'debuff' });
            }
        });
    } else if (hasConditionRecords) {
        conditions.forEach(record => {
            if (!record?.effects || typeof record.effects !== 'object') return;
            const rawVal = typeof record.effects[fullName] === 'number'
                ? record.effects[fullName]
                : (typeof record.effects[shortName] === 'number' ? record.effects[shortName] : 0);
            if (!rawVal) return;
            if (record.type === 'debuff' || rawVal < 0) {
                const signedVal = rawVal > 0 ? -rawVal : rawVal;
                debuffDelta += signedVal;
                conditionSources.push({ name: record.name || 'Debuff', value: signedVal, polarity: 'debuff' });
            } else {
                buffBonus += rawVal;
                conditionSources.push({ name: record.name || 'Buff', value: rawVal, polarity: 'buff' });
            }
        });
    } else if (activeEffects) {
        const buffs = activeEffects.buffs || activeEffects.buff || [];
        const debuffs = activeEffects.debuffs || activeEffects.debuff || [];

        if (Array.isArray(buffs)) {
            buffs.forEach(b => {
                let val = 0;
                if (b?.stat === fullName || b?.stat === shortName || b?.type === fullName) {
                    val = Number(b.value ?? b.amount ?? 0) || 0;
                } else if (b?.effects && typeof b.effects === 'object') {
                    val = Number(b.effects[fullName] ?? b.effects[shortName] ?? 0) || 0;
                }
                if (val !== 0) {
                    buffBonus += val;
                    conditionSources.push({ name: b?.name || b?.source || 'Buff', value: val, polarity: 'buff' });
                }
            });
        }
        if (Array.isArray(debuffs)) {
            debuffs.forEach(d => {
                let mag = 0;
                if (d?.stat === fullName || d?.stat === shortName || d?.type === fullName) {
                    mag = Math.abs(Number(d.value ?? d.amount ?? 0) || 0);
                } else if (d?.effects && typeof d.effects === 'object') {
                    mag = Math.abs(Number(d.effects[fullName] ?? d.effects[shortName] ?? 0) || 0);
                }
                if (mag !== 0) {
                    debuffDelta -= mag;
                    conditionSources.push({ name: d?.name || d?.source || 'Debuff', value: -mag, polarity: 'debuff' });
                }
            });
        }
    }

    // 6. Base creation stat
    const rawStoredStat = stats[fullName] ?? stats[shortName] ?? 10;
    const computedBase = Math.max(1, rawStoredStat - earnedInStats);

    // 7. Encumbrance Effect
    let encumbranceMultiplier = 1.0;
    let encumbranceDesc = '';
    if (includeEncumbrance) {
        if (encumbranceState === 'encumbered') {
            if (fullName === 'strength' || fullName === 'constitution') {
                encumbranceMultiplier = 1.05;
                encumbranceDesc = 'Encumbered (+5%)';
            } else {
                encumbranceMultiplier = 0.95;
                encumbranceDesc = 'Encumbered (-5%)';
            }
        } else if (encumbranceState === 'overencumbered') {
            if (fullName === 'strength' || fullName === 'constitution') {
                encumbranceMultiplier = 1.15;
                encumbranceDesc = 'Overencumbered (+15%)';
            } else {
                encumbranceMultiplier = 0.85;
                encumbranceDesc = 'Overencumbered (-15%)';
            }
        }
    }

    const preEncumbrance = computedBase + racialBonus + racialPassiveBonus + originBonus + levelUpBonus + equipmentBonus + talentBonus + buffBonus + debuffDelta;
    const encumbranceEffect = includeEncumbrance ? (Math.round(preEncumbrance * encumbranceMultiplier) - preEncumbrance) : 0;

    const finalValue = Math.max(1, preEncumbrance + encumbranceEffect);
    const modifier = Math.floor((finalValue - 10) / 2);

    const formOverlay = activeTransformation?.active === true
        ? {
            formId: activeTransformation.formId || null,
            formName: activeTransformation.formName || null,
            formCategory: activeTransformation.formCategory || null,
            statOverlay: activeTransformation.statOverlay ? { ...activeTransformation.statOverlay } : null,
            primaryAttributeOverride: null
        }
        : null;

    return {
        stat: fullName,
        base: computedBase,
        racial: racialBonus,
        racialName: racialName,
        racialPassiveBonus,
        racialPassiveLabel,
        origin: originBonus,
        levelUp: levelUpBonus,
        equipment: equipmentBonus,
        equipmentSources,
        talents: talentBonus,
        buffs: buffBonus,
        debuffs: debuffDelta,
        conditionSources,
        encumbrance: encumbranceEffect,
        encumbranceDescription: encumbranceDesc,
        exhaustionLevel: exhaustionLevel,
        formOverlay,
        finalValue,
        modifier
    };
}

/**
 * Computes the breakdown components for Derived and Combat Stats
 */
export function getDerivedStatBreakdown(statName, character = {}) {
    const {
        stats = {},
        equipment = {},
        race = null,
        subrace = null,
        ancestry = null,
        levelUpHistory = {},
        activeEffects = {},
        encumbranceState = 'normal',
        exhaustionLevel = 0,
        talents = [],
        conditions = [],
        traitContext = null
    } = character;

    const strBreakdown = getAttributeBreakdown('strength', character);
    const agiBreakdown = getAttributeBreakdown('agility', character);
    const conBreakdown = getAttributeBreakdown('constitution', character);
    const intBreakdown = getAttributeBreakdown('intelligence', character);
    const spiBreakdown = getAttributeBreakdown('spirit', character);

    const eqBonuses = calculateEquipmentBonuses(equipment);

    let racialBase = {
        speed: 30,
        hp: 0,
        mana: 0,
        passivePerception: 10,
        swimSpeed: 0,
        climbSpeed: 0,
        initiative: 0
    };

    if (race && subrace) {
        try {
            racialBase = { ...racialBase, ...getRacialBaseStats(race, subrace) };
        } catch (e) {
            console.warn('Could not load racial base stats for derived breakdown:', e);
        }
    }

    const resolvedTraitCtx = resolveAmbientTraitContext(character, traitContext);
    const racialEffects = (race && subrace)
        ? resolveRacialPassiveEffects(race, subrace, ancestry, { ...resolvedTraitCtx, health: character.health })
        : null;

    switch (statName.toLowerCase()) {
        case 'max health':
        case 'maxhealth':
        case 'health': {
            const fromCon = conBreakdown.finalValue * 5;
            let levelUpHP = 0;
            if (levelUpHistory) {
                Object.values(levelUpHistory).forEach(e => {
                    levelUpHP += (e.healthIncrease || 0);
                });
            }
            const eqHP = eqBonuses.maxHealth || 0;
            let buffHP = 0;
            if (activeEffects?.buffs) {
                activeEffects.buffs.forEach(b => {
                    if (b?.stat === 'maxHealth' || b?.type === 'maxHealth') buffHP += (b.value || 0);
                });
            }

            let calculated = fromCon + racialBase.hp + levelUpHP + eqHP + buffHP;
            let exhaustionHalved = false;
            let exhHpDesc = null;
            if (exhaustionLevel >= 6) {
                calculated = 0;
                exhHpDesc = 'Instant Death (Exhaustion Lvl 6)';
            } else if (exhaustionLevel >= 4) {
                exhaustionHalved = true;
                calculated = Math.floor(calculated / 2);
                exhHpDesc = 'HP Halved (Exhaustion Lvl 4+)';
            }

            return {
                stat: 'Max Health',
                description: 'Calculated from Constitution (CON × 5), racial resilience, level gains, and equipment.',
                baseValue: fromCon,
                baseLabel: `CON (${conBreakdown.finalValue}) × 5`,
                racial: racialBase.hp,
                racialLabel: 'Racial base',
                levelUp: levelUpHP,
                equipment: eqHP,
                buffs: buffHP,
                exhaustionEffect: exhHpDesc,
                finalValue: calculated
            };
        }

        case 'max mana':
        case 'maxmana':
        case 'mana': {
            const fromInt = intBreakdown.finalValue * 5;
            let levelUpMana = 0;
            if (levelUpHistory) {
                Object.values(levelUpHistory).forEach(e => {
                    levelUpMana += (e.manaIncrease || 0);
                });
            }
            const eqMana = eqBonuses.maxMana || 0;
            let buffMana = 0;
            if (activeEffects?.buffs) {
                activeEffects.buffs.forEach(b => {
                    if (b?.stat === 'maxMana' || b?.type === 'maxMana') buffMana += (b.value || 0);
                });
            }

            let calculated = fromInt + racialBase.mana + levelUpMana + eqMana + buffMana;

            return {
                stat: 'Max Mana',
                description: 'Calculated from Intelligence (INT × 5), ancestral mana affinity, level gains, and equipment.',
                baseValue: fromInt,
                baseLabel: `INT (${intBreakdown.finalValue}) × 5`,
                racial: racialBase.mana,
                racialLabel: 'Racial base',
                levelUp: levelUpMana,
                equipment: eqMana,
                buffs: buffMana,
                finalValue: calculated
            };
        }

        case 'initiative': {
            const fromAgi = agiBreakdown.modifier;
            const eqInit = eqBonuses.initiative || 0;
            const racialFlat = racialEffects?.flatBonuses?.initiative || 0;
            const racialInit = (racialBase.initiative || 0) + racialFlat;
            const racialSources = (racialEffects?.flatSources?.initiative || []).map(src =>
                src.conditional && src.conditionLabel ? `${src.traitName} (${src.conditionLabel})` : src.traitName
            );
            const rollModInfo = racialEffects?.rollModifiers?.initiative || null;
            const rollMode = rollModInfo?.mode || 'normal';
            const rollModeSources = rollModInfo?.sources || [];
            const inactiveInit = (racialEffects?.inactiveModifiers || []).filter(m => m.stat === 'initiative');
            const finalInit = fromAgi + racialInit + eqInit;

            const details = [
                `Agility modifier: ${fromAgi >= 0 ? `+${fromAgi}` : fromAgi}`
            ];
            (racialEffects?.flatSources?.initiative || []).forEach(src => {
                details.push(`${src.traitName}: ${src.magnitude >= 0 ? `+${src.magnitude}` : src.magnitude}${src.conditional && src.conditionLabel ? ` (${src.conditionLabel})` : ''}`);
            });
            if (eqInit !== 0) details.push(`Equipment: ${eqInit >= 0 ? `+${eqInit}` : eqInit}`);
            if (rollMode !== 'normal') {
                const modeNames = rollModeSources.map(s => `${s.traitName}${s.conditional && s.conditionLabel ? ` (${s.conditionLabel})` : ''}`).join(', ');
                details.push(`Roll mode: ${rollMode === 'disadvantage' ? 'Disadvantage (2d20 keep lowest)' : 'Advantage (2d20 keep highest)'}${modeNames ? ` — ${modeNames}` : ''}`);
            }
            inactiveInit.forEach(inactive => {
                const effectText = inactive.magnitudeType === 'disadvantage'
                    ? 'Disadvantage'
                    : inactive.magnitudeType === 'advantage'
                        ? 'Advantage'
                        : `${inactive.magnitude >= 0 ? `+${inactive.magnitude}` : inactive.magnitude}`;
                details.push(`Inactive (${inactive.conditionLabel || 'condition unmet'}): ${inactive.traitName} (${effectText})`);
            });

            return {
                stat: 'Initiative',
                description: 'Determines turn order in combat. Driven primarily by Agility modifier and active heritage traits.',
                baseValue: fromAgi,
                baseLabel: `AGI Modifier (${fromAgi >= 0 ? `+${fromAgi}` : `-${Math.abs(fromAgi)}`})`,
                racial: racialInit,
                racialLabel: racialSources.join(', ') || 'Racial trait',
                equipment: eqInit,
                rollMode,
                rollModeSources,
                inactiveModifiers: inactiveInit,
                details,
                finalValue: finalInit
            };
        }

        case 'movement':
        case 'movement speed':
        case 'movementspeed':
        case 'speed': {
            const baseSpeed = racialBase.speed || 30;
            const racialSpeedBonus = racialEffects?.flatBonuses?.movementSpeed || 0;
            const racialSources = (racialEffects?.flatSources?.movementSpeed || []).map(src =>
                src.conditional && src.conditionLabel ? `${src.traitName} (${src.conditionLabel})` : src.traitName
            );
            const inactiveMove = (racialEffects?.inactiveModifiers || []).filter(m => m.stat === 'movementSpeed');
            const eqSpeed = (eqBonuses.moveSpeed || 0) + (eqBonuses.movementSpeed || 0);

            const speedKeys = new Set(['moveSpeed', 'movementSpeed', 'speed']);
            let buffSpeed = 0;
            let debuffSpeed = 0;
            if (Array.isArray(activeEffects?.buffs)) {
                activeEffects.buffs.forEach(b => {
                    if (speedKeys.has(b?.stat) || speedKeys.has(b?.type)) buffSpeed += (b.value || b.amount || 0);
                });
            }
            if (Array.isArray(activeEffects?.debuffs)) {
                activeEffects.debuffs.forEach(d => {
                    if (speedKeys.has(d?.stat) || speedKeys.has(d?.type)) debuffSpeed += (d.value || d.amount || 0);
                });
            }

            const preEncumbrance = Math.max(0, baseSpeed + racialSpeedBonus + eqSpeed + buffSpeed + debuffSpeed);
            let afterEncumbrance = preEncumbrance;
            let encDesc = null;
            if (encumbranceState === 'encumbered') {
                afterEncumbrance = Math.floor(preEncumbrance * 0.75);
                encDesc = 'Encumbered (-25%)';
            } else if (encumbranceState === 'overencumbered') {
                afterEncumbrance = Math.floor(preEncumbrance * 0.25);
                encDesc = 'Overencumbered (-75%)';
            }
            const encPenalty = afterEncumbrance - preEncumbrance;

            let currentSpeed = afterEncumbrance;
            let exhDesc = null;
            if (exhaustionLevel >= 5) {
                currentSpeed = 0;
                exhDesc = exhaustionLevel >= 6 ? 'Speed 0 (Exhaustion Lvl 6 - Death)' : 'Speed 0 (Exhaustion Lvl 5)';
            } else if (exhaustionLevel >= 2) {
                currentSpeed = Math.floor(currentSpeed * 0.5);
                exhDesc = 'Speed Halved (Exhaustion Lvl 2+)';
            }

            let conditionDelta = 0;
            if (Array.isArray(conditions) && conditions.length > 0 && exhaustionLevel < 5) {
                const afterConditions = calculateEffectiveMovementSpeed(currentSpeed, conditions);
                conditionDelta = afterConditions - currentSpeed;
                currentSpeed = afterConditions;
            }

            const finalSpeed = Math.round(currentSpeed);
            const racialLabel = racialSources.join(', ') || 'Racial trait';
            const details = inactiveMove.length > 0
                ? inactiveMove.map(m => `Inactive (${m.conditionLabel || 'condition unmet'}): ${m.traitName} (${m.magnitude >= 0 ? `+${m.magnitude}` : m.magnitude} ft)`)
                : undefined;

            let customCalculation;
            if (racialSpeedBonus < 0 || debuffSpeed < 0 || conditionDelta !== 0) {
                const calcParts = [`${baseSpeed} (base)`];
                if (racialSpeedBonus) calcParts.push(`${racialSpeedBonus > 0 ? '+' : ''}${Math.round(racialSpeedBonus)} (${racialLabel})`);
                if (eqSpeed) calcParts.push(`${eqSpeed > 0 ? '+' : ''}${Math.round(eqSpeed)} (equipment)`);
                if (buffSpeed) calcParts.push(`+${Math.round(buffSpeed)} (buffs)`);
                if (debuffSpeed) calcParts.push(`${Math.round(debuffSpeed)} (debuffs)`);
                if (encPenalty) calcParts.push(`${encPenalty} (${encDesc})`);
                if (exhDesc) calcParts.push(`[${exhDesc}]`);
                if (conditionDelta) calcParts.push(`${conditionDelta > 0 ? '+' : ''}${Math.round(conditionDelta)} (conditions)`);
                customCalculation = `${calcParts.join(' ')} = ${finalSpeed} ft`;
            }

            return {
                stat: 'Movement Speed',
                description: 'Distance your character can travel per round in tactical grid combat.',
                baseValue: baseSpeed,
                racial: racialSpeedBonus,
                racialLabel,
                equipment: eqSpeed,
                buffs: buffSpeed,
                encumbrance: encPenalty,
                encumbranceDescription: encDesc,
                exhaustionEffect: exhDesc,
                ...(details ? { details } : {}),
                ...(customCalculation ? { customCalculation } : {}),
                finalValue: `${finalSpeed} ft`
            };
        }

        case 'swim speed':
        case 'swimspeed': {
            const movement = getDerivedStatBreakdown('movement', character);
            const moveFeet = parseInt(movement?.finalValue, 10) || 30;
            const racialGrant = racialEffects?.flatBonuses?.swimSpeed || 0;
            const swimOverride = racialEffects?.swimSpeedOverride;
            const eqSwim = eqBonuses.swimSpeed || 0;
            let finalSwim = racialBase.swimSpeed > 0
                ? racialBase.swimSpeed + racialGrant + eqSwim
                : racialGrant > 0
                    ? racialGrant + eqSwim
                    : Math.floor(moveFeet / 3) + eqSwim;
            if (swimOverride !== null && swimOverride !== undefined) {
                finalSwim = swimOverride;
            }
            if (exhaustionLevel >= 5) finalSwim = 0;

            const racialLabel = (racialEffects?.flatSources?.swimSpeed || []).map(s => s.traitName).join(', ')
                || (swimOverride === 0 ? 'Deep-Curse (Cannot swim)' : 'Racial trait');
            return {
                stat: 'Swim Speed',
                description: 'Swimming speed in feet per turn.',
                baseValue: racialBase.swimSpeed > 0 || racialGrant > 0 || swimOverride !== null ? 0 : Math.floor(moveFeet / 3),
                baseLabel: racialBase.swimSpeed > 0 || racialGrant > 0 || swimOverride !== null ? '0' : `${Math.floor(moveFeet / 3)} (1/3 Move Speed)`,
                racial: swimOverride === 0 ? 0 : racialBase.swimSpeed + racialGrant,
                racialLabel,
                equipment: eqSwim,
                ...(swimOverride === 0 ? { details: ['Cannot swim: sinks in water (Deep-Curse).'] } : {}),
                finalValue: `${Math.max(0, Math.round(finalSwim))} ft`
            };
        }

        case 'climb speed':
        case 'climbspeed': {
            const movement = getDerivedStatBreakdown('movement', character);
            const moveFeet = parseInt(movement?.finalValue, 10) || 30;
            const racialGrant = racialEffects?.flatBonuses?.climbSpeed || 0;
            const eqClimb = eqBonuses.climbSpeed || 0;
            let finalClimb = racialBase.climbSpeed > 0
                ? racialBase.climbSpeed + racialGrant + eqClimb
                : racialGrant > 0
                    ? racialGrant + eqClimb
                    : Math.floor(moveFeet / 2) + eqClimb;
            if (exhaustionLevel >= 5) finalClimb = 0;

            const racialLabel = (racialEffects?.flatSources?.climbSpeed || []).map(s => s.traitName).join(', ') || 'Racial trait';
            return {
                stat: 'Climb Speed',
                description: 'Climbing speed in feet per turn.',
                baseValue: racialBase.climbSpeed > 0 || racialGrant > 0 ? 0 : Math.floor(moveFeet / 2),
                baseLabel: racialBase.climbSpeed > 0 || racialGrant > 0 ? '0' : `${Math.floor(moveFeet / 2)} (1/2 Move Speed)`,
                racial: racialBase.climbSpeed + racialGrant,
                racialLabel,
                equipment: eqClimb,
                finalValue: `${Math.max(0, Math.round(finalClimb))} ft`
            };
        }

        case 'durability': {
            const racialDur = racialEffects?.flatBonuses?.durability || 0;
            const eqDur = eqBonuses.durability || 0;
            const racialLabel = (racialEffects?.flatSources?.durability || []).map(s => s.traitName).join(', ') || 'Racial trait';
            const totalDur = Math.round(racialDur + eqDur);
            return {
                stat: 'Durability',
                description: 'Flat physical damage reduction subtracted before resistance/vulnerability tiers.',
                baseValue: 0,
                racial: racialDur,
                racialLabel,
                equipment: eqDur,
                finalValue: totalDur
            };
        }

        case 'damage reduction':
        case 'damage reduction (dr)':
        case 'damagereduction': {
            const racialDR = racialEffects?.flatBonuses?.damageReduction || 0;
            const eqDR = eqBonuses.damageReduction || 0;
            const racialLabel = (racialEffects?.flatSources?.damageReduction || []).map(s => s.traitName).join(', ') || 'Racial trait';
            const conditionList = Array.isArray(conditions) ? conditions : [];
            const drBreakdown = damageReductionBreakdown(0, conditionList);
            let conditionDR = drBreakdown.total || 0;
            const details = drBreakdown.effects.map((eff) => `Active flat DR: ${eff.name} (+${eff.amount})`);

            // Fall back to local activeEffects flat DR buffs only when validated condition records did not already contribute DR
            if (conditionDR === 0 && activeEffects && Array.isArray(activeEffects.buffs)) {
                activeEffects.buffs.forEach((b) => {
                    const statKey = b?.stat || b?.type;
                    const rawVal = statKey === 'damageReduction' || statKey === 'damage_reduction'
                        ? (Number(b.value ?? b.amount ?? 0) || 0)
                        : (Number(b?.effects?.damageReduction ?? 0) || 0);
                    if (rawVal > 0) {
                        conditionDR += rawVal;
                        details.push(`Active flat DR: ${b.name || b.source || 'Buff'} (+${rawVal})`);
                    }
                });
            }

            const totalDR = Math.round(racialDR + eqDR + conditionDR);
            return {
                stat: 'Damage Reduction (DR)',
                description: 'Flat DR from gear and active protection effects, subtracted once per incoming hit (never auto-subtracted inside equipment afterBlock).',
                baseValue: 0,
                racial: racialDR,
                racialLabel,
                equipment: eqDR,
                buffs: conditionDR,
                details: details.length > 0 ? details : undefined,
                finalValue: totalDR
            };
        }

        case 'healing power':
        case 'healingpower': {
            const sMod = Math.max(0, spiBreakdown.modifier);
            const baseHealing = sMod * 2;
            const eqHealing = eqBonuses.healingPower || 0;

            return {
                stat: 'Healing Power',
                description: 'Bonus points restored by healing spells and abilities (Spirit Mod × 2).',
                baseValue: baseHealing,
                baseLabel: `Spirit (${sMod}) × 2`,
                equipment: eqHealing,
                finalValue: baseHealing + eqHealing
            };
        }

        case 'mana regen':
        case 'manaregen': {
            const sMod = Math.max(0, spiBreakdown.modifier);
            const iMod = Math.max(0, Math.floor(intBreakdown.modifier / 2));
            const baseRegen = sMod > 0 ? (sMod * 2) + iMod : 0;
            const eqRegen = eqBonuses.manaRegen || 0;

            return {
                stat: 'Mana Regen',
                description: 'Mana points recovered at the start of each turn. Gates on Spirit (Spirit × 2 + INT / 2).',
                baseValue: baseRegen,
                baseLabel: `Spirit (${sMod}×2) + INT (${iMod})`,
                equipment: eqRegen,
                finalValue: `${baseRegen + eqRegen}/turn`
            };
        }

        case 'health regen':
        case 'healthregen': {
            const sMod = Math.max(0, spiBreakdown.modifier);
            const cMod = Math.max(0, Math.floor(conBreakdown.modifier / 2));
            const baseRegen = sMod > 0 ? (sMod * 2) + cMod : 0;
            const eqRegen = eqBonuses.healthRegen || 0;

            return {
                stat: 'Health Regen',
                description: 'Health points recovered at the start of each turn. Gates on Spirit (Spirit × 2 + CON / 2).',
                baseValue: baseRegen,
                baseLabel: `Spirit (${sMod}×2) + CON (${cMod})`,
                equipment: eqRegen,
                finalValue: `${baseRegen + eqRegen}/turn`
            };
        }

        case 'passive perception':
        case 'passiveperception': {
            const sMod = spiBreakdown.modifier;
            const racialBonus = racialBase.passivePerception > 10 ? (racialBase.passivePerception - 10) : 0;
            const eqPerc = eqBonuses.passivePerception || 0;
            const finalVal = 10 + sMod + racialBonus + eqPerc;

            const details = [
                'Base: 10',
                `Spirit modifier (${sMod >= 0 ? `+${sMod}` : sMod}): ${sMod >= 0 ? `+${sMod}` : sMod}`
            ];
            if (racialBonus > 0) details.push(`Racial bonus: +${racialBonus}`);
            if (eqPerc !== 0) details.push(`Equipment: ${eqPerc > 0 ? `+${eqPerc}` : eqPerc}`);

            const calcParts = ['Base 10 (base)'];
            if (sMod !== 0) calcParts.push(`${sMod >= 0 ? `+${sMod}` : sMod} (Spirit mod)`);
            if (racialBonus > 0) calcParts.push(`+${racialBonus} (racial)`);
            if (eqPerc !== 0) calcParts.push(`${eqPerc > 0 ? `+${eqPerc}` : eqPerc} (gear)`);

            return {
                stat: 'Passive Perception',
                description: 'Base awareness for detecting hidden traps, stealthy creatures, and ambushes without an active check.',
                baseValue: 10,
                baseLabel: 'Base 10',
                racial: racialBonus,
                modifier: sMod,
                modifierLabel: `Spirit (${sMod >= 0 ? `+${sMod}` : sMod})`,
                equipment: eqPerc,
                details,
                customCalculation: `${calcParts.join(' ')} = ${finalVal}`,
                finalValue: finalVal
            };
        }

        case 'melee damage':
        case 'meleedamage': {
            const mainHand = equipment?.mainHand;
            const strMod = strBreakdown.modifier;
            const agiMod = agiBreakdown.modifier;

            let diceCount = 1;
            let diceType = 4;
            let damageType = 'smashing';
            let weaponBonus = 0;

            if (mainHand?.weaponStats?.baseDamage) {
                diceCount = mainHand.weaponStats.baseDamage.diceCount || 1;
                diceType = mainHand.weaponStats.baseDamage.diceType || 4;
                damageType = (mainHand.weaponStats.baseDamage.damageType || 'smashing').toLowerCase();
                weaponBonus = Number(mainHand.weaponStats.baseDamage.bonusDamage || 0);
            }

            const cleanDice = String(diceType).replace(/^d+/i, '');
            const diceFormula = `${diceCount}d${cleanDice}`;

            let statMod = 0;
            let scalingLabel = '';
            // Damage scaling rules: single-stat types add that stat's modifier (x1);
            // dual-stat Slicing averages the two mods so it never out-scales a
            // single-stat type ((STR + AGI) / 2, floored).
            switch (damageType) {
                case 'stabbing':
                case 'piercing':
                    statMod = agiMod;
                    scalingLabel = `Agility modifier (${agiMod >= 0 ? `+${agiMod}` : agiMod})`;
                    break;
                case 'slicing':
                case 'slashing':
                    statMod = Math.floor((strMod + agiMod) / 2);
                    scalingLabel = `(STR (${strMod >= 0 ? `+${strMod}` : strMod}) + AGI (${agiMod >= 0 ? `+${agiMod}` : agiMod})) / 2 = ${statMod >= 0 ? `+${statMod}` : statMod}`;
                    break;
                case 'smashing':
                case 'bludgeoning':
                default:
                    statMod = strMod;
                    scalingLabel = `Strength modifier (${strMod >= 0 ? `+${strMod}` : strMod})`;
                    break;
            }

            const otherEqDamage = Math.max(0, (eqBonuses.damage || 0) - weaponBonus) + (eqBonuses[`${damageType}Damage`] || 0);
            const totalMod = statMod + weaponBonus + otherEqDamage;
            const modSign = totalMod >= 0 ? `+ ${totalMod}` : `- ${Math.abs(totalMod)}`;
            const finalString = `${diceFormula} ${modSign}`;

            const details = [
                `Weapon: ${mainHand?.name || 'Unarmed'} (${diceFormula} ${damageType.charAt(0).toUpperCase() + damageType.slice(1)} Damage)`,
                `Attribute Scaling: ${scalingLabel}`
            ];
            if (weaponBonus !== 0) {
                details.push(`Weapon Bonus: ${weaponBonus > 0 ? `+${weaponBonus}` : weaponBonus} (${mainHand?.name || 'Weapon'} enchantment/stat bonus)`);
            }
            if (otherEqDamage !== 0) {
                details.push(`Other Equipment: ${otherEqDamage > 0 ? `+${otherEqDamage}` : otherEqDamage}`);
            }

            const calcParts = [`${diceFormula} (base dice)`, `${statMod >= 0 ? `+${statMod}` : statMod} (${scalingLabel.split('=')[0].trim()})`];
            if (weaponBonus !== 0) calcParts.push(`${weaponBonus > 0 ? `+${weaponBonus}` : weaponBonus} (weapon bonus)`);
            if (otherEqDamage !== 0) calcParts.push(`${otherEqDamage > 0 ? `+${otherEqDamage}` : otherEqDamage} (gear)`);

            return {
                stat: 'Melee Damage',
                description: 'Physical weapon attack power. Derived from weapon dice + physical attribute modifier (STR for Smashing, AGI for Stabbing, averaged STR/AGI for Slicing) + weapon and gear bonuses.',
                baseValue: 0,
                baseLabel: diceFormula,
                finalValue: finalString,
                details,
                customCalculation: `${calcParts.join(' ')} = ${finalString}`
            };
        }

        case 'ranged damage':
        case 'rangeddamage': {
            const ranged = equipment?.ranged;
            const agiMod = agiBreakdown.modifier;

            if (!ranged) {
                return {
                    stat: 'Ranged Damage',
                    description: 'Ranged weapon attack power. Derived from ranged weapon base dice + Agility modifier.',
                    finalValue: '—',
                    details: ['No ranged weapon equipped']
                };
            }

            let diceCount = 1;
            let diceType = 4;
            let damageType = 'stabbing';
            let weaponBonus = 0;

            if (ranged?.weaponStats?.baseDamage) {
                diceCount = ranged.weaponStats.baseDamage.diceCount || 1;
                diceType = ranged.weaponStats.baseDamage.diceType || 4;
                damageType = (ranged.weaponStats.baseDamage.damageType || 'stabbing').toLowerCase();
                weaponBonus = Number(ranged.weaponStats.baseDamage.bonusDamage || 0);
            }

            const cleanDice = String(diceType).replace(/^d+/i, '');
            const diceFormula = `${diceCount}d${cleanDice}`;
            const statMod = agiMod;
            const scalingLabel = `Agility modifier (${agiMod >= 0 ? `+${agiMod}` : agiMod})`;

            const otherEqDamage = Math.max(0, (eqBonuses.damage || 0) - weaponBonus) + (eqBonuses.rangedDamage || 0) + (eqBonuses[`${damageType}Damage`] || 0);
            const totalMod = statMod + weaponBonus + otherEqDamage;
            const modSign = totalMod >= 0 ? `+ ${totalMod}` : `- ${Math.abs(totalMod)}`;
            const finalString = `${diceFormula} ${modSign}`;

            const details = [
                `Weapon: ${ranged?.name || 'Ranged Weapon'} (${diceFormula} ${damageType.charAt(0).toUpperCase() + damageType.slice(1)} Damage)`,
                `Attribute Scaling: ${scalingLabel}`
            ];
            if (weaponBonus !== 0) {
                details.push(`Weapon Bonus: ${weaponBonus > 0 ? `+${weaponBonus}` : weaponBonus} (${ranged?.name || 'Weapon'} bonus)`);
            }
            if (otherEqDamage !== 0) {
                details.push(`Other Equipment: ${otherEqDamage > 0 ? `+${otherEqDamage}` : otherEqDamage}`);
            }

            const calcParts = [`${diceFormula} (base dice)`, `${statMod >= 0 ? `+${statMod}` : statMod} (Agility modifier)`];
            if (weaponBonus !== 0) calcParts.push(`${weaponBonus > 0 ? `+${weaponBonus}` : weaponBonus} (weapon bonus)`);
            if (otherEqDamage !== 0) calcParts.push(`${otherEqDamage > 0 ? `+${otherEqDamage}` : otherEqDamage} (gear)`);

            return {
                stat: 'Ranged Damage',
                description: 'Ranged weapon attack power. Derived from ranged weapon base dice + Agility modifier + weapon and gear bonuses.',
                baseValue: 0,
                baseLabel: diceFormula,
                finalValue: finalString,
                details,
                customCalculation: `${calcParts.join(' ')} = ${finalString}`
            };
        }

        default:
            return null;
    }
}
