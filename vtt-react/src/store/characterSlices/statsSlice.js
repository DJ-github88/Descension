import { getStore } from '../storeRegistry';
import { calculateEquipmentBonuses, calculateDerivedStats, flattenEffects } from '../../utils/characterUtils';
import { isTwoHandedWeapon, getSlotsToCleanForTwoHanded, isItemBroken } from '../../utils/equipmentUtils';
import { updateClassResourceMax } from '../../data/classResources';
import { getEffectiveAttributes } from '../../utils/attributeProfile';
import { resolveAmbientTraitContext, resolveRacialPassiveEffects } from '../../utils/racialDerivedStats';
import useGameStore from '../gameStore';
import { getEncumbranceState } from '../characterHelpers';
import { projectEquipmentItemForSync, projectEquipmentForSync } from '../../services/itemAbilityEligibility';

// Stored HP/mana/AP derivation must not follow shared room attribute modifiers (approved only for the effective score).
const STORED_POOL_EFFECTS = { excludeRoomAttributeModifiers: true };

const toResistanceEntry = (value) => {
    if (value && typeof value === 'object' && value.level !== undefined) {
        const level = value.level;
        const multiplier = value.multiplier !== undefined ? value.multiplier : (level === 0 ? 0 : level / 100);
        return { level, multiplier };
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (value >= 100) return { level: 0, multiplier: 0 };
        if (value > 0) {
            const multiplier = Math.max(0, 1 - value / 100);
            return { level: Math.round(multiplier * 100), multiplier };
        }
        if (value < 0) {
            const multiplier = 1 + Math.abs(value) / 100;
            return { level: Math.round(multiplier * 100), multiplier };
        }
        return { level: 100, multiplier: 1.0 };
    }
    return null;
};

const reconcileEquipmentResistances = (stateResistances = {}, prevApplied = {}, equipmentResistances = {}, racialResistances = {}) => {
    const newResistances = { ...stateResistances };
    Object.entries(prevApplied || {}).forEach(([type, record]) => {
        const current = newResistances[type];
        const stillMatchesApplied = current && record?.applied &&
            current.level === record.applied.level &&
            current.multiplier === record.applied.multiplier;
        if (!stillMatchesApplied) return;
        const racial = racialResistances?.[type];
        if (racial && (!record.prevBase || record.prevBase.level === 100)) {
            newResistances[type] = { ...racial };
        } else if (record.prevBase !== undefined) {
            newResistances[type] = { ...record.prevBase };
        } else {
            delete newResistances[type];
        }
    });

    Object.entries(newResistances).forEach(([type, entry]) => {
        if (entry && typeof entry === 'object' && typeof entry.level === 'string') {
            const racial = racialResistances?.[type];
            newResistances[type] = racial ? { ...racial } : { ...entry, level: 100, multiplier: 1.0 };
        }
    });

    const nextApplied = {};
    if (equipmentResistances && typeof equipmentResistances === 'object') {
        Object.entries(equipmentResistances).forEach(([resistanceType, rawValue]) => {
            const eqEntry = toResistanceEntry(rawValue);
            if (!eqEntry) return;
            const base = newResistances[resistanceType];
            const prevBase = base ? { ...base } : undefined;
            let applied = null;
            if (!base || base.level === undefined || base.level === 100) {
                applied = base ? { ...base, ...eqEntry } : { ...eqEntry };
            } else {
                const baseMult = base.multiplier ?? 1.0;
                if (eqEntry.multiplier < baseMult || (eqEntry.multiplier > 1 && eqEntry.multiplier > baseMult)) {
                    applied = { ...base, ...eqEntry };
                }
            }
            if (applied) {
                newResistances[resistanceType] = applied;
                nextApplied[resistanceType] = { prevBase, applied };
            }
        });
    }

    return { resistances: newResistances, _equipmentResistanceApplied: nextApplied };
};

// Stats Slice: Stats, equipment, derived calculations, resistances, spell power.
// State properties and action bodies are copied verbatim from characterStore.js.

export const createStatsSlice = (set, get) => ({
    // Attribute provenance marker (see utils/attributeProfile.js); null = legacy record
    statsModel: null,

    // Base Stats
    stats: {
        constitution: 10,
        strength: 10, // Default strength = 10 (0 modifier)
        agility: 10,
        intelligence: 10,
        spirit: 10,
        charisma: 10
    },

    // Resistances - New system: level (0=immune, 50=resistant, 100=normal, 150=exposed, 200=vulnerable) and multiplier
    resistances: {
        fire: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_fire_fire.jpg'
        },
        frost: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_frost_frostbolt02.jpg'
        },
        lightning: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_nature_lightning.jpg'
        },
        force: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_arcane_blast.jpg'
        },
        necrotic: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_shadow_shadowbolt.jpg'
        },
        radiant: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_holy_holybolt.jpg'
        },
        poison: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/ability_rogue_dualweild.jpg'
        },
        psychic: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_shadow_mindtwisting.jpg'
        },
        // Add missing damage types to match creature system
        bludgeoning: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/ability_warrior_punishingblow.jpg'
        },
        piercing: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/ability_impalingbolt.jpg'
        },
        slashing: {
            level: 100,
            multiplier: 1.0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/ability_warrior_riposte.jpg'
        }
    },

    // Spell Power
    spellPower: {
        fire: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_fire_fire.jpg'
        },
        frost: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_frost_frostbolt02.jpg'
        },
        lightning: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_nature_lightning.jpg'
        },
        force: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_arcane_blast.jpg'
        },
        necrotic: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_shadow_shadowbolt.jpg'
        },
        radiant: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_holy_holybolt.jpg'
        },
        poison: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/ability_rogue_dualweild.jpg'
        },
        psychic: {
            value: 0,
            icon: 'https://wow.zamimg.com/images/wow/icons/large/spell_shadow_mindtwisting.jpg'
        }
    },

    // Equipment slots
    equipment: {
        head: null,
        neck: null,
        shoulders: null,
        back: null,
        chest: null,
        shirt: null,
        tabard: null,
        wrists: null,
        mainHand: null,
        offHand: null,
        ranged: null,
        trinket1: null,
        trinket2: null,
        ring1: null,
        ring2: null,
        feet: null,
        legs: null,
        waist: null,
        gloves: null
    },

    // Equipment bonuses (calculated)
    equipmentBonuses: {
        stats: {},
        skills: {},
        resistances: {}
    },

    // Derived stats (calculated)
    // CRITICAL FIX: Use moveSpeed (not movementSpeed) to match characterUtils.js
    derivedStats: {
        moveSpeed: 30,
        swimSpeed: 15,
        climbSpeed: 15,
        carryingCapacity: 0,
        visionRange: 0
    },

    // Helper function to get effective stats (base + heritage + origin, shared helper)
    getEffectiveStats: () => getEffectiveAttributes(get()),

    // Actions
    updateStat: (statName, value) => {
        set(state => {
            const newStats = { ...state.stats, [statName]: value };
            // Apply racial modifiers to get effective stats for calculations
            const effectiveStats = getEffectiveAttributes({ ...state, stats: newStats });
            const equipmentBonuses = calculateEquipmentBonuses(state.equipment);

            // Fetch buff/debuff effects for derived stats
            const useConditionStore = getStore('conditionStore');
            const conditionState = useConditionStore.getState();
            const buffModifiersRaw = conditionState.getActiveEffects('buff', 'player', STORED_POOL_EFFECTS);
            const debuffModifiersRaw = conditionState.getActiveEffects('debuff', 'player', STORED_POOL_EFFECTS);
            
            // Flatten effects from array format to simple numeric values
            const buffModifiers = flattenEffects(buffModifiersRaw);
            const debuffModifiers = flattenEffects(debuffModifiersRaw);

            // Merge modifiers (debuffs should already be negative)
            const combinedModifiers = { ...buffModifiers };
            Object.entries(debuffModifiers).forEach(([stat, value]) => {
                combinedModifiers[stat] = (combinedModifiers[stat] || 0) + value;
            });

            // Apply equipment bonuses to stats before calculating derived stats
            const totalStats = { ...effectiveStats };
            const statMapping = {
                str: 'strength',
                con: 'constitution',
                agi: 'agility',
                int: 'intelligence',
                spir: 'spirit',
                cha: 'charisma'
            };

            Object.entries(statMapping).forEach(([shortName, fullName]) => {
                if (equipmentBonuses[shortName]) {
                    totalStats[fullName] = (totalStats[fullName] || 0) + equipmentBonuses[shortName];
                }
            });
            
            // Apply buff/debuff modifiers to base stats as well
            ['strength', 'constitution', 'agility', 'intelligence', 'spirit', 'charisma'].forEach(stat => {
                if (combinedModifiers[stat]) {
                    totalStats[stat] = (totalStats[stat] || 0) + combinedModifiers[stat];
                }
            });

            const encumbranceState = getEncumbranceState();
            const derivedStats = calculateDerivedStats(totalStats, equipmentBonuses, {}, encumbranceState, state.exhaustionLevel || 0, state.health, state.race, state.subrace, combinedModifiers, state.ancestry, resolveAmbientTraitContext(state));

            // Update health and mana max values from derivedStats
            let newHealth = { ...state.health };
            let newMana = { ...state.mana };

            // ALWAYS update health and mana max values from derivedStats to ensure 
            // buffs and equipment changes are reflected immediately
            const newMaxHealth = Math.round(derivedStats.maxHealth);
            newHealth.max = newMaxHealth;
            // Ensure current health doesn't exceed new max
            newHealth.current = Math.min(newHealth.current, newMaxHealth);

            const newMaxMana = Math.round(derivedStats.maxMana);
            newMana.max = newMaxMana;
            // Ensure current mana doesn't exceed new max
            newMana.current = Math.min(newMana.current, newMaxMana);

            let newActionPoints = { ...state.actionPoints };
            const newMaxAP = Math.round(derivedStats.actionPoints);
            newActionPoints.max = newMaxAP;
            newActionPoints.current = Math.min(newActionPoints.current, newMaxAP);

            // Update class resource max if it depends on stats
            let newClassResource = state.classResource;
            if (state.classResource && state.class) {
                newClassResource = updateClassResourceMax(
                    state.classResource,
                    state.class,
                    { ...effectiveStats, level: state.level }
                );
            }

            return {
                stats: newStats,
                equipmentBonuses,
                derivedStats,
                health: newHealth,
                mana: newMana,
                actionPoints: newActionPoints,
                classResource: newClassResource
            };
        });

        // Sync with multiplayer
        get().syncWithMultiplayer();

        // Record character change for persistence
        const state = get();
        if (state.currentCharacterId && statName !== 'level') {
            get().recordCharacterChange(state.currentCharacterId, 'stat_change', {
                stat: statName,
                value: value,
                timestamp: new Date()
            });
        }
    },

    updateEquipment: (slot, item) => {
        set(state => {
            const newEquipment = { ...state.equipment, [slot]: item };
            const equipmentBonuses = calculateEquipmentBonuses(newEquipment);

            // Fetch buff/debuff effects for derived stats
            const useConditionStore = getStore('conditionStore');
            const conditionState = useConditionStore.getState();
            const buffModifiersRaw = conditionState.getActiveEffects('buff', 'player', STORED_POOL_EFFECTS);
            const debuffModifiersRaw = conditionState.getActiveEffects('debuff', 'player', STORED_POOL_EFFECTS);
            
            // Flatten effects from array format to simple numeric values
            const buffModifiers = flattenEffects(buffModifiersRaw);
            const debuffModifiers = flattenEffects(debuffModifiersRaw);

            // Merge modifiers (debuffs should already be negative)
            const combinedModifiers = { ...buffModifiers };
            Object.entries(debuffModifiers).forEach(([stat, value]) => {
                combinedModifiers[stat] = (combinedModifiers[stat] || 0) + value;
            });
            // Apply racial modifiers to get effective stats for calculations
            const effectiveStats = getEffectiveAttributes(state);

            // Apply equipment bonuses to stats before calculating derived stats
            const totalStats = { ...effectiveStats };
            const statMapping = {
                str: 'strength',
                con: 'constitution',
                agi: 'agility',
                int: 'intelligence',
                spir: 'spirit',
                cha: 'charisma'
            };

            Object.entries(statMapping).forEach(([shortName, fullName]) => {
                if (equipmentBonuses[shortName]) {
                    totalStats[fullName] = (totalStats[fullName] || 0) + equipmentBonuses[shortName];
                }
            });
            
            // Apply buff/debuff modifiers to base stats as well
            ['strength', 'constitution', 'agility', 'intelligence', 'spirit', 'charisma'].forEach(stat => {
                if (combinedModifiers[stat]) {
                    totalStats[stat] = (totalStats[stat] || 0) + combinedModifiers[stat];
                }
            });

            const encumbranceState = getEncumbranceState();
            const derivedStats = calculateDerivedStats(totalStats, equipmentBonuses, {}, encumbranceState, state.exhaustionLevel || 0, state.health, state.race, state.subrace, combinedModifiers, state.ancestry, resolveAmbientTraitContext(state));

            let newHealth = { ...state.health };
            let newMana = { ...state.mana };

            // Update health and mana max values from derivedStats to ensure 
            // equipment changes are reflected immediately regardless of which slot changed
            const newMaxHealth = Math.round(derivedStats.maxHealth);
            newHealth.max = newMaxHealth;
            newHealth.current = Math.min(newHealth.current, newMaxHealth);

            const newMaxMana = Math.round(derivedStats.maxMana);
            newMana.max = newMaxMana;
            newMana.current = Math.min(newMana.current, newMaxMana);

            let newActionPoints = { ...state.actionPoints };
            const newMaxAP = Math.round(derivedStats.actionPoints);
            newActionPoints.max = newMaxAP;
            newActionPoints.current = Math.min(newActionPoints.current, newMaxAP);

            // Send equipment update to multiplayer if connected
            const gameStore = useGameStore.getState();
            if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
                gameStore.multiplayerSocket.emit('character_equipment_updated', {
                    roomId: gameStore.multiplayerRoom?.id,
                    characterId: state.id || 'player-character',
                    slot: slot,
                    item: projectEquipmentItemForSync(item),
                    equipment: projectEquipmentForSync(newEquipment),
                    stats: {
                        equipmentBonuses,
                        derivedStats,
                        health: newHealth,
                        mana: newMana,
                        actionPoints: newActionPoints,
                        classResource: state.classResource
                    }
                });
            }

            // Update resistances from equipment (cleanly resetting prior equipment-driven entries on unequip)
            const { resistances: newResistances, _equipmentResistanceApplied } = reconcileEquipmentResistances(
                state.resistances,
                state._equipmentResistanceApplied,
                equipmentBonuses.resistances,
                derivedStats.racialResistances
            );

            return {
                equipment: newEquipment,
                equipmentBonuses,
                derivedStats,
                health: newHealth,
                mana: newMana,
                actionPoints: newActionPoints,
                resistances: newResistances,
                _equipmentResistanceApplied
            };
        });

        // CRITICAL: Sync with multiplayer after state is fully updated
        get().syncWithMultiplayer();
        get().syncResourcesWithMultiplayer({ health: 0, mana: 0, actionPoints: 0 });
    },

    // Equip an item from inventory to a specific slot
    equipItem: (item, slotName) => {
        const { updateEquipment } = get();
        const state = get();

        if (isItemBroken(item)) {
            return {
                success: false,
                blocked: true,
                reason: `${item.name || 'This item'} is broken and cannot be re-equipped until mended to at least d4`,
                equipmentItem: null,
                itemsToReturn: []
            };
        }

        // Use imported utility functions

        // Create equipment-ready version of the item
        const equipmentItem = {
            ...item,
            // Preserve original dimensions for when item is unequipped
            originalWidth: item.width,
            originalHeight: item.height,
            originalRotation: item.rotation,
            // Set equipment display size to 1x1
            width: 1,
            height: 1,
            rotation: 0,
            // Mark as equipped
            isEquipped: true,
            // Preserve inventory position for potential return
            inventoryPosition: item.position
        };

        // Handle existing item in target slot and two-handed weapon logic
        const itemsToReturn = [];

        // First, handle existing item in the target slot
        const existingItem = state.equipment[slotName];
        if (existingItem) {
            // Create inventory-ready version of existing item
            const inventoryItem = {
                ...existingItem,
                // Restore original dimensions
                width: existingItem.originalWidth || existingItem.width || 1,
                height: existingItem.originalHeight || existingItem.height || 1,
                rotation: existingItem.originalRotation || existingItem.rotation || 0,
                // Remove equipment-specific properties
                isEquipped: false,
                originalWidth: undefined,
                originalHeight: undefined,
                originalRotation: undefined,
                inventoryPosition: undefined
            };

            itemsToReturn.push(inventoryItem);
        }

        // Handle two-handed weapon logic (clear off-hand if equipping to main hand)
        if (isTwoHandedWeapon(item)) {
            const slotsToClean = getSlotsToCleanForTwoHanded(slotName);

            // Unequip items from conflicting slots and prepare them for return to inventory
            slotsToClean.forEach(conflictSlot => {
                const conflictItem = state.equipment[conflictSlot];
                if (conflictItem) {
                    // Create inventory-ready version
                    const inventoryItem = {
                        ...conflictItem,
                        // Restore original dimensions
                        width: conflictItem.originalWidth || conflictItem.width || 1,
                        height: conflictItem.originalHeight || conflictItem.height || 1,
                        rotation: conflictItem.originalRotation || conflictItem.rotation || 0,
                        // Remove equipment-specific properties
                        isEquipped: false,
                        originalWidth: undefined,
                        originalHeight: undefined,
                        originalRotation: undefined,
                        inventoryPosition: undefined
                    };

                    itemsToReturn.push(inventoryItem);

                    // Clear the conflicting slot
                    updateEquipment(conflictSlot, null);
                }
            });
        }

        // Update the equipment slot
        updateEquipment(slotName, equipmentItem);

        // Record character change for persistence
        if (state.currentCharacterId) {
            get().recordCharacterChange(state.currentCharacterId, 'equipment_equip', {
                slot: slotName,
                itemId: equipmentItem.id,
                itemName: equipmentItem.name,
                timestamp: new Date()
            });

            // Save the character with updated equipment
            setTimeout(() => {
                get().saveCurrentCharacter();
            }, 100); // Small delay to ensure state is updated
        }

        return { success: true, equipmentItem, itemsToReturn };
    },

    // Unequip an item from a slot and prepare it for inventory
    unequipItem: (slotName) => {
        const state = get();
        const item = state.equipment[slotName];

        if (!item) return null;

        // Create inventory-ready version of the item
        const inventoryItem = {
            ...item,
            // Restore original dimensions
            width: item.originalWidth || item.width || 1,
            height: item.originalHeight || item.height || 1,
            rotation: item.originalRotation || item.rotation || 0,
            // Remove equipment-specific properties
            isEquipped: false,
            originalWidth: undefined,
            originalHeight: undefined,
            originalRotation: undefined,
            inventoryPosition: undefined
        };

        // Clear the equipment slot
        const { updateEquipment } = get();
        updateEquipment(slotName, null);

        // Record character change for persistence
        if (state.currentCharacterId) {
            get().recordCharacterChange(state.currentCharacterId, 'equipment_unequip', {
                slot: slotName,
                itemId: item.id,
                timestamp: new Date()
            });

            // Save the character with updated equipment
            setTimeout(() => {
                get().saveCurrentCharacter();
            }, 100); // Small delay to ensure state is updated
        }

        return inventoryItem;
    },

    // Check if a slot is currently occupied
    isSlotOccupied: (slotName) => {
        const state = get();
        return !!state.equipment[slotName];
    },

    // Get the item currently equipped in a slot
    getEquippedItem: (slotName) => {
        const state = get();
        return state.equipment[slotName];
    },

    // Update the durability of an equipped item
    updateEquippedItemDurability: (itemId, newDurability, isBroken) => {
        const state = get();
        const { equipment, updateEquipment } = state;
        if (!equipment) return;

        for (const [slot, eqItem] of Object.entries(equipment)) {
            if (eqItem && eqItem.id === itemId) {
                const updatedItem = {
                    ...eqItem,
                    durability: newDurability,
                    broken: !!isBroken
                };
                updateEquipment(slot, updatedItem);

                if (state.currentCharacterId) {
                    setTimeout(() => {
                        get().saveCurrentCharacter?.();
                    }, 100);
                }
                break;
            }
        }
    },

    // Unequip an item by its ID (used when item breaks or is modified)
    unequipItemByItemId: (itemId) => {
        const state = get();
        const { equipment, unequipItem } = state;
        if (!equipment) return null;

        for (const [slot, eqItem] of Object.entries(equipment)) {
            if (eqItem && eqItem.id === itemId) {
                return unequipItem(slot);
            }
        }
        return null;
    },

    updateResistance: (type, level) => {
        set(state => ({
            resistances: {
                ...state.resistances,
                [type]: {
                    ...state.resistances[type],
                    level
                }
            }
        }));
    },

    updateSpellPower: (type, value) => {
        set(state => ({
            spellPower: {
                ...state.spellPower,
                [type]: {
                    ...state.spellPower[type],
                    value
                }
            }
        }));
    },

    // Calculate total stats including equipment, buffs, and debuffs
    getTotalStatsWithEffects: (buffEffects = {}, debuffEffects = {}) => {
        const state = get();
        const equipmentBonuses = calculateEquipmentBonuses(state.equipment);
        // Start with effective stats (base + racial modifiers)
        const totalStats = { ...getEffectiveAttributes(state) };

        // Apply equipment bonuses
        if (equipmentBonuses) {
            // Add equipment bonuses to base stats
            const statMapping = {
                str: 'strength',
                con: 'constitution',
                agi: 'agility',
                int: 'intelligence',
                spir: 'spirit',
                cha: 'charisma'
            };

            Object.entries(statMapping).forEach(([shortName, fullName]) => {
                if (equipmentBonuses[shortName]) {
                    totalStats[fullName] = (totalStats[fullName] || 0) + equipmentBonuses[shortName];
                }
            });

            // Add other equipment bonuses
            Object.keys(equipmentBonuses).forEach(stat => {
                if (!statMapping[stat] && equipmentBonuses[stat]) {
                    totalStats[stat] = (totalStats[stat] || 0) + equipmentBonuses[stat];
                }
            });
        }

        // Initialize spell power types if they don't exist (needed for buff effects)
        const spellDamageTypes = ['ember', 'rime', 'storm', 'arcane', 'primal', 'blight', 'wyrd', 'sacred'];
        spellDamageTypes.forEach(type => {
            const spellPowerKey = `${type}SpellPower`;
            if (!totalStats.hasOwnProperty(spellPowerKey)) {
                totalStats[spellPowerKey] = 0;
            }
        });

        // Apply buff effects (positive)
        Object.entries(buffEffects).forEach(([effectType, effects]) => {
            effects.forEach(effect => {
                // Initialize stat if it doesn't exist (for spell power types and other stats)
                if (!totalStats.hasOwnProperty(effectType)) {
                    totalStats[effectType] = 0;
                }
                totalStats[effectType] = (totalStats[effectType] || 0) + effect.value;
            });
        });

        // Apply debuff effects (negative)
        Object.entries(debuffEffects).forEach(([effectType, effects]) => {
            effects.forEach(effect => {
                // Initialize stat if it doesn't exist (for spell power types and other stats)
                if (!totalStats.hasOwnProperty(effectType)) {
                    totalStats[effectType] = 0;
                }
                totalStats[effectType] = (totalStats[effectType] || 0) + effect.value;
            });
        });

        // Calculate derived stats with all effects
        const encumbranceState = getEncumbranceState();
        const derivedStats = calculateDerivedStats(totalStats, equipmentBonuses, {}, encumbranceState, state.exhaustionLevel || 0, state.health, state.race, state.subrace, undefined, state.ancestry, resolveAmbientTraitContext(state));

        // Add derived stats to total stats
        totalStats.maxHealth = Math.round(derivedStats.maxHealth || state.health.max);
        totalStats.maxMana = Math.round(derivedStats.maxMana || state.mana.max);
        totalStats.healthRegen = Math.round(derivedStats.healthRegen || 0);
        totalStats.manaRegen = Math.round(derivedStats.manaRegen || 0);
        totalStats.movementSpeed = Number.isFinite(derivedStats.moveSpeed) ? Math.round(derivedStats.moveSpeed) : 30;
        totalStats.durability = Math.round(derivedStats.durability || 0);
        totalStats.damageReduction = Math.round((derivedStats.damageReduction || 0) + (totalStats.damageReduction || 0));
        totalStats.initiative = Math.round(derivedStats.initiative ?? 0);
        totalStats.initiativeRollMode = derivedStats.initiativeRollMode || 'normal';
        totalStats.swimSpeed = Math.round(derivedStats.swimSpeed || 0);
        totalStats.climbSpeed = Math.round(derivedStats.climbSpeed || 0);
        totalStats.carryingCapacity = Math.round(derivedStats.carryingCapacity || 0);
        totalStats.damage = Math.round(derivedStats.damage || 0);
        totalStats.spellDamage = Math.round(derivedStats.spellDamage || 0);
        totalStats.healingPower = Math.round(derivedStats.healingPower || 0);
        totalStats.rangedDamage = Math.round(derivedStats.rangedDamage || 0);
        totalStats.slashingDamage = Math.round(derivedStats.slashingDamage || 0);
        totalStats.bludgeoningDamage = Math.round(derivedStats.bludgeoningDamage || 0);
        totalStats.piercingDamage = Math.round(derivedStats.piercingDamage || 0);

        // Add resistances from equipment
        if (equipmentBonuses.resistances) {
            Object.entries(equipmentBonuses.resistances).forEach(([resistanceType, value]) => {
                const resistanceKey = `${resistanceType}Resistance`;
                totalStats[resistanceKey] = Math.round((totalStats[resistanceKey] || 0) + value);
            });
        }

        // Add spell damage types from equipment (base spell power is 0)
        if (equipmentBonuses.spellDamageTypes) {
            Object.entries(equipmentBonuses.spellDamageTypes).forEach(([spellType, value]) => {
                const spellPowerKey = `${spellType}SpellPower`;
                // Base spell power is 0, only equipment bonuses
                totalStats[spellPowerKey] = Math.round(0 + value);
            });
        }

        // Add immunities from equipment
        if (equipmentBonuses.immunities && equipmentBonuses.immunities.length > 0) {
            totalStats.immunities = [...(totalStats.immunities || []), ...equipmentBonuses.immunities];
            // Remove duplicates
            totalStats.immunities = [...new Set(totalStats.immunities)];
        }

        return totalStats;
    },

    // Recalculate stats when encumbrance changes
    recalculateStatsWithEncumbrance: () => {
        const state = get();
        const equipmentBonuses = calculateEquipmentBonuses(state.equipment);
        const encumbranceState = getEncumbranceState();
        // Apply racial modifiers to get effective stats for calculations
        const effectiveStats = getEffectiveAttributes(state);

        // Apply equipment bonuses to stats before calculating derived stats
        const totalStats = { ...effectiveStats };
        const statMapping = {
            str: 'strength',
            con: 'constitution',
            agi: 'agility',
            int: 'intelligence',
            spir: 'spirit',
            cha: 'charisma'
        };

        Object.entries(statMapping).forEach(([shortName, fullName]) => {
            if (equipmentBonuses[shortName]) {
                totalStats[fullName] = (totalStats[fullName] || 0) + equipmentBonuses[shortName];
            }
        });

        const derivedStats = calculateDerivedStats(totalStats, equipmentBonuses, {}, encumbranceState, state.exhaustionLevel || 0, state.health, state.race, state.subrace, undefined, state.ancestry, resolveAmbientTraitContext(state));

        // Update health and mana max values based on new derived stats
        const newMaxHealth = Math.round(derivedStats.maxHealth);
        const newMaxMana = Math.round(derivedStats.maxMana);

        const newHealth = {
            current: Math.min(state.health.current, newMaxHealth),
            max: newMaxHealth
        };

        const newMana = {
            current: Math.min(state.mana.current, newMaxMana),
            max: newMaxMana
        };

        set({
            equipmentBonuses,
            derivedStats,
            health: newHealth,
            mana: newMana
        });
    },

    // Resource management with character persistence
    // Recalculate resistances based on current health and passive conditions
    recalculateResistancesFromPassives: () => {
        const state = get();
        if (!state.race || !state.subrace) return;
        const racialEffects = resolveRacialPassiveEffects(
            state.race,
            state.subrace,
            state.ancestry,
            resolveAmbientTraitContext(state, { health: state.health })
        );

        const updatedResistances = { ...state.resistances };
        Object.entries(racialEffects.resistances).forEach(([damageType, entry]) => {
            updatedResistances[damageType] = { ...entry };
        });

        set({
            resistances: updatedResistances,
            immunities: [...racialEffects.immunities]
        });
    },
});
