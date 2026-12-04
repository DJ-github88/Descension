import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import ReactDOM from 'react-dom';
import useInventoryStore from '../../store/inventoryStore';
import useConditionStore from '../../store/conditionStore';
import useCharacterStore from '../../store/characterStore';
import useCombatStore from '../../store/combatStore';
import useGameStore from '../../store/gameStore';
import { RARITY_COLORS } from '../../constants/itemConstants';
import Button from '../common/Button';
import ResourceOverflowModal from '../common/ResourceOverflowModal';
import ItemTooltip from '../item-generation/ItemTooltip';
import TooltipPortal from '../tooltips/TooltipPortal';
import { useTooltipPosition } from '../common/useTooltipPosition';
import SpellTooltip from '../spellcrafting-wizard/components/common/SpellTooltip';
import { useSpellLibrary } from '../spellcrafting-wizard/context/SpellLibraryContext';
import { useActionBarPersistence } from '../../hooks/useActionBarPersistence';
import { useActionBarAsset } from '../../hooks/useActionBarAsset';
import { useRoomContext } from '../../contexts/RoomContext';
import HotkeyAssignmentPopup from './HotkeyAssignmentPopup';
import SpellCastConfirmation from './SpellCastConfirmation';
import CooldownAdjustmentMenu from './CooldownAdjustmentMenu';
import actionBarPersistenceService from '../../services/actionBarPersistenceService';
import ExperienceBar from './ExperienceBar';
import { getIconUrl, getCustomIconUrl, getAbilityIconUrl } from '../../utils/assetManager';
import EquipmentActionSlot from './EquipmentActionSlot';
import { getActionsForSlot } from '../../data/weaponActionSpells';
import { normalizeEquipment, isOffHandDisabled as checkOffHandDisabled, getSlotDisplayName } from '../../utils/equipmentUtils';
import { getSpellDisplayName } from '../../utils/spellDisplayNames';
import { normalizeManagedClassResource, getManagedSpellResourcePlan } from '../../data/classResourceContracts';
import { migrateBlockId } from '../../utils/arcanoneerMigration';
import { routeSpellCast, isP9Routed, useSpellConsequenceStore } from '../../services/spellConsequenceService';
import { actionBarAdmissionState, admissionAttentionText, slotWithAdmission } from '../../services/actionBarAdmission';
import { EQUIPMENT_SLOT_KEYS, buildItemGrantForEquipped, evaluateEquippedItemEligibility, isItemBroken } from '../../services/itemAbilityEligibility';
import { itemAbilitySupport, projectedItemAbility, matchingItemVersions } from '../../services/itemAuthoredAbility';
import { actionId } from '../../services/authoredAbility';
import useNotificationStore from '../../store/notificationStore';
import { applyItemConditions, postInventoryNotice, consumableNotUsedText, consumeKey, withConsumeLock, settleEarlierUse, sendRemainingRecords, markUseCompleted, isHeld, markHeld, releaseHeld, findActor, preserveAcceptedForReconciliation, planConsumableResources } from '../../services/consumableCondition';
import { routeWeaponStrike } from '../../services/weaponStrikeService';
import { postManualNotice } from '../../services/manualActionGate';
import { isSignedGrantId } from '../../services/grantAbilityRuntime';
import { useCharacterSpells } from '../../hooks/useCharacterSpells';
import UnifiedSpellCard from '../spellcrafting-wizard/components/common/UnifiedSpellCard';
import WeaponSkillTable from '../character-sheet/WeaponSkillTable';
import './ActionBar.css';

// Spell damage types constant - used for consumable effects
const SPELL_DAMAGE_TYPES = ['smashing', 'stabbing', 'slicing', 'ember', 'rime', 'storm', 'arcane', 'primal', 'blight', 'wyrd', 'sacred'];
const useSafeSpellConsequenceStore = typeof useSpellConsequenceStore === 'function' ? useSpellConsequenceStore : (() => null);

const ActionBar = () => {
    // Get current room context for persistence
    const { currentRoomId: roomContextId } = useRoomContext();
    const multiplayerRoomId = useGameStore(state =>
        state.isInMultiplayer ? (state.multiplayerRoom?.persistentRoomId || state.multiplayerRoom?.id || null) : null
    );
    const currentRoomId = multiplayerRoomId || roomContextId || 'global';

    // Process Actionbar.PNG through chroma key for background
    const actionBarBg = useActionBarAsset();

    // Use the persistence hook instead of local state
    const {
        actionSlots,
        updateSlot,
        clearSlot,
        updateActionSlots,
        isLoading
    } = useActionBarPersistence(currentRoomId);
        const [dragOverSlot, setDragOverSlot] = useState(null);
    const actionBarContainerRef = useRef(null);

    // Tooltip state for consumables
    const [showTooltip, setShowTooltip] = useState(false);
    const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });
    const [tooltipItem, setTooltipItem] = useState(null);
    const consumableHoverTimeoutRef = useRef(null);
    const consumableHideTimeoutRef = useRef(null);
    const confirmedConditionsRef = useRef(new Set()); // shared room: pack items whose stat conditions the room has already confirmed

    // Spell tooltip state
    const [showSpellTooltip, setShowSpellTooltip] = useState(false);
    const [spellTooltipPosition, setSpellTooltipPosition] = useState({ x: 0, y: 0 });
    const [tooltipSpell, setTooltipSpell] = useState(null);
    const [isEquipmentActionTooltip, setIsEquipmentActionTooltip] = useState(false);
    const spellHoverTimeoutRef = useRef(null);
    const spellHideTimeoutRef = useRef(null);

    // Floating equipment slot tooltip state (no modal / no screen dimming)
    const [equipmentTooltipItem, setEquipmentTooltipItem] = useState(null);
    const [equipmentMousePos, setEquipmentMousePos] = useState({ x: 0, y: 0 });
    const { adjustedPosition: equipmentTooltipPos, tooltipRef: equipmentTooltipRef } = useTooltipPosition(
        equipmentMousePos,
        !!equipmentTooltipItem,
        { estimateHeight: 450, estimateWidth: 380, offsetX: 16, anchor: 'above' }
    );

    // Character skill ranks and progress for weapon tables
    const skillRanks = useCharacterStore(state => state.skillRanks) || {};
    const skillProgress = useCharacterStore(state => state.skillProgress) || {};

    // Floating fan companion state (UnifiedSpellCard + WeaponSkillTable)
    const [fanCompanion, setFanCompanion] = useState(null);
    const [fanCompanionPos, setFanCompanionPos] = useState({ x: 0, y: 0 });
    const fanCloseTimerRef = useRef(null);
    const { adjustedPosition: fanCompanionAdjPos, tooltipRef: fanCompanionRef } = useTooltipPosition(
        fanCompanionPos,
        !!fanCompanion,
        { estimateHeight: 520, estimateWidth: fanCompanion ? 780 : 380, offsetX: 16, anchor: 'above' }
    );

    // Hotkey assignment state
    const [showHotkeyPopup, setShowHotkeyPopup] = useState(false);
    const [hotkeySlotIndex, setHotkeySlotIndex] = useState(null);
    const [hotkeys, setHotkeys] = useState({});
    
    // Overheal modal state
    const [showOverhealModal, setShowOverhealModal] = useState(false);
    const [overhealData, setOverhealData] = useState(null); // { resourceType, amount, currentValue, maxValue, item } or array of these
    // The choice is collected before any room command; the resume runs the single atomic submission with those modes.
    const overhealResumeRef = useRef(null);
    const overhealModesRef = useRef({});

    // Spell cast confirmation state
    const [showSpellConfirmation, setShowSpellConfirmation] = useState(false);
    const [spellToCast, setSpellToCast] = useState(null);
    const [spellSlotIndex, setSpellSlotIndex] = useState(null);

    // Cooldown adjustment menu state
    const [showCooldownMenu, setShowCooldownMenu] = useState(false);
    const [cooldownMenuSlotIndex, setCooldownMenuSlotIndex] = useState(null);

    // Get spell library for spell tooltips (hooks must be called unconditionally)
    const spellLibrary = useSpellLibrary();
    const characterSpellsData = useCharacterSpells();

    // Get inventory items to track quantities
    const inventoryItems = useInventoryStore(state => state.items);
    const removeItem = useInventoryStore(state => state.removeItem);

    // Get condition store functions
    const addCondition = useConditionStore(state => state.addCondition);

    // Get character store functions for applying effects
    const updateResource = useCharacterStore(state => state.updateResource);
    const updateClassResource = useCharacterStore(state => state.updateClassResource);
    const gainClassResource = useCharacterStore(state => state.gainClassResource);
    const consumeClassResource = useCharacterStore(state => state.consumeClassResource);
    const health = useCharacterStore(state => state.health);
    const mana = useCharacterStore(state => state.mana);
    const actionPoints = useCharacterStore(state => state.actionPoints);
    const tempHealth = useCharacterStore(state => state.tempHealth || 0);
    const tempMana = useCharacterStore(state => state.tempMana || 0);
    const tempActionPoints = useCharacterStore(state => state.tempActionPoints || 0);
    const experience = useCharacterStore(state => state.experience || 0);
    const updateTempResource = useCharacterStore(state => state.updateTempResource);

    // Get combat store for turn restrictions and cooldown progression
    const { isInCombat, getCurrentCombatant, round, currentTurnIndex, turnOrder } = useCombatStore();
    const currentCharacterId = useCharacterStore(state => state.currentCharacterId);
    const characterClass = useCharacterStore(state => state.class);
    const rawEquipment = useCharacterStore(state => state.equipment) || {};
    const equipment = useMemo(() => normalizeEquipment(rawEquipment), [rawEquipment]);

    // Elevated equipment slot popout state
    const [openEquipmentSlot, setOpenEquipmentSlot] = useState(null);

    // Compute dynamic actions for elevated slots
    const mhActions = useMemo(() => getActionsForSlot('mainHand', equipment), [equipment]);
    const ohActions = useMemo(() => getActionsForSlot('offHand', equipment), [equipment]);
    const rangedActions = useMemo(() => getActionsForSlot('ranged', equipment), [equipment]);
    const isOffHandDisabled = useMemo(() => checkOffHandDisabled(equipment), [equipment]);
    const gameRoomId = useGameStore(state => state.multiplayerRoom?.id) || null;
    const authoredRoomId = useSafeSpellConsequenceStore(state => state.authoredRoomId) || null;
    const authoredEntries = useSafeSpellConsequenceStore(state => state.authoredEntries) || [];

    const equippedItemAbilities = useMemo(() => {
        const effectiveRoomId = gameRoomId || (currentRoomId !== 'global' ? currentRoomId : null);
        const roomEntries = effectiveRoomId && authoredRoomId === effectiveRoomId && Array.isArray(authoredEntries)
            ? authoredEntries
            : [];
        const abilities = [];
        for (const slotName of EQUIPMENT_SLOT_KEYS) {
            const item = equipment?.[slotName];
            if (!item || item.isEquipped === false || isItemBroken(item) || !item.authoredAbility) continue;
            if (slotName === 'offHand' && isOffHandDisabled) continue;
            const support = itemAbilitySupport(item.authoredAbility);
            const projected = !support?.ok ? projectedItemAbility(item.authoredAbility) : null;
            if (!support?.ok && !projected) continue;
            const itemGrant = buildItemGrantForEquipped(item, slotName);
            if (!itemGrant) continue;
            const matches = roomEntries.length > 0 ? matchingItemVersions(item.authoredAbility, roomEntries, effectiveRoomId) : [];
            const activeEntry = matches.find(e => !e.revoked) || null;
            const allRevoked = matches.length > 0 && !activeEntry;
            const spellId = activeEntry ? actionId(activeEntry.definitionRef) : itemGrant.definitionId;
            const canonical = activeEntry?.canonicalDefinition || matches[0]?.canonicalDefinition || null;
            const rec = item.authoredAbility.record || {};
            abilities.push({
                id: spellId,
                name: rec.name || canonical?.name || projected?.abilityName || item.authoredAbility.abilityName || item.authoredAbility.label || itemGrant.itemName || 'Item Ability',
                description: rec.description || canonical?.description || item.authoredAbility.description || '',
                icon: rec.icon || item.icon || 'Arcane/Spellcasting Aura',
                slotName,
                slotLabel: getSlotDisplayName(slotName),
                itemId: item.id,
                itemName: item.customName || item.name || itemGrant.itemName,
                itemGrant,
                revoked: allRevoked
            });
        }
        return abilities;
    }, [equipment, isOffHandDisabled, gameRoomId, currentRoomId, authoredRoomId, authoredEntries]);

    useEffect(() => {
        const handleAssignActionSlot = (event) => {
            const detail = event?.detail;
            if (!detail || typeof detail !== 'object') return;
            const targetIndex = Number.isInteger(detail.slotIndex)
                ? detail.slotIndex
                : actionSlots.findIndex(slot => !slot);
            if (targetIndex < 0 || targetIndex >= actionSlots.length) {
                useNotificationStore.getState()?.showWarning?.('No empty Action Bar slot available.', {
                    title: 'Action Bar Full',
                    duration: 3500
                });
                return;
            }
            const nextSlot = {
                type: 'spell',
                id: detail.id || detail.itemGrant?.definitionId,
                name: detail.name || detail.itemGrant?.itemName || 'Item Ability',
                icon: detail.icon || null,
                description: detail.description || '',
                ...(detail.itemId ? { itemId: detail.itemId } : {}),
                ...(detail.itemGrant ? { itemGrant: detail.itemGrant } : {}),
                ...(detail.source ? { source: detail.source } : {}),
                ...(detail.slotName ? { slotName: detail.slotName } : {})
            };
            const effectiveRoomId = gameRoomId || (currentRoomId !== 'global' ? currentRoomId : null);
            const admission = actionBarAdmissionState(nextSlot, authoredEntries, effectiveRoomId, { className: characterClass });
            updateSlot(targetIndex, admission?.current ? slotWithAdmission(nextSlot, admission.current) : nextSlot);
        };
        window.addEventListener('mythrill:assign-action-slot', handleAssignActionSlot);
        return () => window.removeEventListener('mythrill:assign-action-slot', handleAssignActionSlot);
    }, [actionSlots, updateSlot, gameRoomId, currentRoomId, authoredEntries, characterClass]);

    // Close fan on click outside
    useEffect(() => {
        if (!openEquipmentSlot) return;
        const handleOutsideClick = () => {
            setOpenEquipmentSlot(null);
        };
        window.addEventListener('click', handleOutsideClick);
        return () => window.removeEventListener('click', handleOutsideClick);
    }, [openEquipmentSlot]);
    
    // Track cooldown timers and types
    const cooldownTimersRef = useRef({});
    const cooldownTypesRef = useRef({});
    const lastProcessedRoundRef = useRef(0);
    const lastProcessedTurnRef = useRef(-1);

    const setCooldownStore = useGameStore(state => state.setCooldown);
    const clearCooldownStore = useGameStore(state => state.clearCooldown);
    const clearAllCooldownsStore = useGameStore(state => state.clearAllCooldowns);
    const restoreCooldownsStore = useGameStore(state => state.restoreCooldowns);
    const activeCooldowns = useGameStore(state => state.activeCooldowns);

    const restoredRef = useRef(false);

    useEffect(() => {
        restoredRef.current = false;
    }, [currentRoomId, currentCharacterId]);

    useEffect(() => {
        if (isLoading) return;
        if (restoredRef.current) return;
        restoredRef.current = true;

        const restored = restoreCooldownsStore();

        updateActionSlots(currentSlots => {
            const updatedSlots = [...currentSlots];
            let hasChanges = false;

            Object.entries(restored).forEach(([slotIndex, data]) => {
                const idx = parseInt(slotIndex);
                const item = updatedSlots[idx];
                if (!item || item.type !== 'spell') return;

                if (data.cooldownType === 'real_time' && data.expiresAt) {
                    const remaining = Math.max(0, Math.ceil((data.expiresAt - Date.now()) / 1000));
                    if (remaining > 0) {
                        updatedSlots[idx] = {
                            ...item,
                            cooldown: remaining,
                            maxCooldown: data.maxCooldown,
                            cooldownType: 'real_time',
                            cooldownEndTime: data.expiresAt
                        };
                        hasChanges = true;

                        const timer = setInterval(() => {
                            updateActionSlots(slots => {
                                const s = [...slots];
                                const slotItem = s[idx];
                                if (slotItem && slotItem.cooldownEndTime) {
                                    const rem = Math.max(0, Math.ceil((slotItem.cooldownEndTime - Date.now()) / 1000));
                                    if (rem > 0) {
                                        s[idx] = { ...slotItem, cooldown: rem };
                                    } else {
                                        s[idx] = { ...slotItem, cooldown: 0, cooldownEndTime: undefined };
                                        clearInterval(timer);
                                        delete cooldownTimersRef.current[idx];
                                        clearCooldownStore(idx);
                                    }
                                }
                                return s;
                            });
                        }, 1000);
                        cooldownTimersRef.current[idx] = timer;
                    } else {
                        updatedSlots[idx] = { ...item, cooldown: 0, cooldownEndTime: undefined };
                        clearCooldownStore(idx);
                        hasChanges = true;
                    }
                } else if (data.cooldownType === 'turn_based') {
                    updatedSlots[idx] = {
                        ...item,
                        cooldown: data.maxCooldown,
                        maxCooldown: data.maxCooldown,
                        cooldownType: 'turn_based'
                    };
                    hasChanges = true;
                }
            });

            return hasChanges ? updatedSlots : currentSlots;
        });
    }, [isLoading, updateActionSlots, restoreCooldownsStore, clearCooldownStore]);

    // Load hotkeys on mount and when character/room changes
    useEffect(() => {
        if (currentCharacterId) {
            const loadedHotkeys = actionBarPersistenceService.loadHotkeys(currentCharacterId, currentRoomId);
            if (loadedHotkeys) {
                setHotkeys(loadedHotkeys);
            } else {
                // Set default hotkeys (1-9, 0)
                const defaultHotkeys = {};
                for (let i = 0; i < 10; i++) {
                    defaultHotkeys[i] = i === 9 ? '0' : `${i + 1}`;
                }
                setHotkeys(defaultHotkeys);
            }
        }
    }, [currentCharacterId, currentRoomId]);

    useEffect(() => {
        const handleAssignEvent = (e) => {
            const { slotIndex, item } = e.detail || {};
            if (slotIndex !== undefined && slotIndex >= 0 && slotIndex < 10 && item) {
                const iconId = item.iconId || item.icon || 'inv_potion_51';
                const newConsumableSlot = {
                    id: item.id,
                    name: item.name,
                    icon: iconId,
                    cooldown: 0,
                    maxCooldown: 0,
                    type: 'consumable',
                    originalItemId: item.originalItemId || item.id,
                    quality: item.quality || item.rarity || 'common',
                    rarity: item.rarity || item.quality || 'common'
                };
                updateSlot(slotIndex, newConsumableSlot);
            }
        };
        window.addEventListener('action-bar-assign-item', handleAssignEvent);
        return () => window.removeEventListener('action-bar-assign-item', handleAssignEvent);
    }, [updateSlot]);

    // Handle turn-based cooldown progression in combat
    useEffect(() => {
        if (!isInCombat || !turnOrder || turnOrder.length === 0) {
            // Outside combat: time-based cooldowns still progress via their timers
            // Turn-based cooldowns pause (don't decrement)
            lastProcessedTurnRef.current = -1;
            return;
        }
        
        // Check if it's a new turn (track by round + turn index combination)
        const turnKey = `${round}-${currentTurnIndex}`;
        const lastTurnKey = `${lastProcessedRoundRef.current}-${lastProcessedTurnRef.current}`;
        const isNewTurn = turnKey !== lastTurnKey;
        
        // Process turn-based cooldowns when it's a new turn
        if (isNewTurn) {
            lastProcessedRoundRef.current = round;
            lastProcessedTurnRef.current = currentTurnIndex;
            
            updateActionSlots(currentSlots => {
                const updatedSlots = [...currentSlots];
                let hasChanges = false;
                
                currentSlots.forEach((item, index) => {
                    if (item && item.type === 'spell' && item.cooldown > 0 && item.cooldownType === 'turn_based') {
                        const newCooldown = Math.max(0, item.cooldown - 1);
                        if (newCooldown !== item.cooldown) {
                            updatedSlots[index] = {
                                ...item,
                                cooldown: newCooldown
                            };
                            hasChanges = true;
                            if (newCooldown === 0) {
                                clearCooldownStore(index);
                            }
                        }
                    }
                });
                
                return hasChanges ? updatedSlots : currentSlots;
            });
        }
    }, [round, isInCombat, currentTurnIndex, turnOrder, updateActionSlots]);

    // Cleanup timers on unmount
    useEffect(() => {
        const timers = cooldownTimersRef.current;
        return () => {
            Object.values(timers).forEach(timer => {
                if (timer) clearInterval(timer);
            });
        };
    }, []);

    // Helper function to get current quantity of a consumable item
    const getItemQuantity = useCallback((itemId) => {
        const item = inventoryItems.find(invItem =>
            invItem.originalItemId === itemId || invItem.id === itemId
        );
        return item ? (item.quantity || 1) : 0;
    }, [inventoryItems]);

    // Apply resource adjustment with optional temporary resource
    // Returns: { applied: boolean, pendingOverheal: object|null }
    const applyResourceAdjustmentWithOverheal = useCallback((resourceType, amount, item, options = {}) => {
        const { detectOnly = false, overhealContext = null, overhealModes = null } = options;
        const charState = useCharacterStore.getState();
        const resourceMap = {
            'health': charState.health,
            'mana': charState.mana,
            'actionPoints': charState.actionPoints
        };
        const tempMap = {
            'health': charState.tempHealth || 0,
            'mana': charState.tempMana || 0,
            'actionPoints': charState.tempActionPoints || 0
        };
        
        const currentResource = resourceMap[resourceType];
        const currentTemp = tempMap[resourceType];
        
        if (!currentResource) return { applied: false, pendingOverheal: null };
        
        const currentValue = currentResource.current || 0;
        const maxValue = currentResource.max || 0;
        const newValue = currentValue + amount;
        
        // Check for overheal (positive adjustment that would exceed max)
        // Also check if already at max and trying to add more
        if (amount > 0 && (newValue > maxValue || (currentValue >= maxValue && amount > 0))) {
            const mode = overhealModes?.[resourceType];
            if (mode) {
                // The player already chose before submission: apply exactly that approved overflow rule.
                const capped = Math.max(0, Math.min(maxValue, newValue));
                if (mode === 'temp') {
                    updateResource(resourceType, capped, maxValue, undefined, true);
                    updateTempResource(resourceType, (Number(currentTemp) || 0) + Math.max(0, newValue - maxValue));
                } else {
                    updateResource(resourceType, capped, maxValue);
                }
                return { applied: true, pendingOverheal: null };
            }
            const overhealAmount = newValue - maxValue;
            return {
                applied: false,
                pendingOverheal: {
                    resourceType,
                    amount,
                    overhealAmount,
                    currentValue,
                    maxValue,
                    currentTemp: Number(currentTemp) || 0,
                    item,
                    initiatingCharacterId: charState.currentCharacterId || charState.id,
                    ...(overhealContext || {})
                }
            };
        }
        
        if (detectOnly) {
            return { applied: false, pendingOverheal: null };
        }

        // Normal application (no overheal or negative adjustment)
        const finalValue = Math.max(0, Math.min(maxValue, newValue));
        updateResource(resourceType, finalValue, maxValue);
        return { applied: true, pendingOverheal: null };
    }, [health, mana, actionPoints, tempHealth, tempMana, tempActionPoints, updateResource]);

    // Apply remaining consumable effects (after overheal is handled)
    const applyRemainingConsumableEffects = useCallback((inventoryItem, skipResourceType = null) => {
        // Shared room: the room confirmed this item's stat conditions before the healing choice; do not send them twice.
        if (useGameStore.getState().isInMultiplayer && confirmedConditionsRef.current.delete(inventoryItem.id)) return;
        const combatStats = inventoryItem.combatStats || {};
        const buffEffects = {};
        const debuffEffects = {};
        let hasBuffEffects = false;
        let hasDebuffEffects = false;

        // Collect stat effects from combatStats (both positive and negative)
        ['strength', 'agility', 'intelligence', 'constitution', 'spirit', 'charisma'].forEach(stat => {
            if (combatStats[stat] && combatStats[stat].value !== 0) {
                const value = combatStats[stat].value;
                if (value > 0) {
                    buffEffects[stat] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[stat] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Collect other combat stat effects
        ['damage', 'spellDamage', 'healingPower', 'healthRegen', 'manaRegen', 'moveSpeed'].forEach(stat => {
            if (combatStats[stat] && combatStats[stat].value !== 0) {
                const value = combatStats[stat].value;
                if (value > 0) {
                    buffEffects[stat] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[stat] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Collect maxHealth from combatStats
        if (combatStats.maxHealth && combatStats.maxHealth.value !== 0) {
            const value = combatStats.maxHealth.value;
            if (value > 0) {
                buffEffects.maxHealth = value;
                hasBuffEffects = true;
            } else if (value < 0) {
                debuffEffects.maxHealth = Math.abs(value);
                hasDebuffEffects = true;
            }
        }

        // Collect effects from utilityStats (movementSpeed, etc.)
        const utilStats = inventoryItem.utilityStats || {};
        Object.keys(utilStats).forEach(statName => {
            if (statName === 'duration') return;
            const statData = utilStats[statName];
            if (statData) {
                const value = typeof statData === 'object' ? statData.value : statData;
                if (value !== 0) {
                    const statMap = { movementSpeed: 'moveSpeed', carryingCapacity: 'carryingCapacity' };
                    const mappedStat = statMap[statName] || statName;
                    if (value > 0) {
                        buffEffects[mappedStat] = value;
                        hasBuffEffects = true;
                    } else if (value < 0) {
                        debuffEffects[mappedStat] = Math.abs(value);
                        hasDebuffEffects = true;
                    }
                }
            }
        });

        // Handle spell damage types
        if (combatStats.spellDamage && combatStats.spellDamage.types) {
            Object.entries(combatStats.spellDamage.types).forEach(([spellType, spellData]) => {
                const value = typeof spellData === 'object' ? spellData.value : spellData;
                if (value > 0) {
                    buffEffects[`${spellType}SpellPower`] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[`${spellType}SpellPower`] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            });
        }

        // Handle individual spell damage types
        SPELL_DAMAGE_TYPES.forEach(type => {
            const typeKey = `${type}Damage`;
            const spellPowerKey = `${type}SpellPower`;

            if (combatStats[typeKey] && combatStats[typeKey].value !== 0) {
                const value = combatStats[typeKey].value;
                if (value > 0) {
                    buffEffects[spellPowerKey] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[spellPowerKey] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }

            if (combatStats[spellPowerKey] && combatStats[spellPowerKey].value !== 0) {
                const value = combatStats[spellPowerKey].value;
                if (value > 0) {
                    buffEffects[spellPowerKey] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[spellPowerKey] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Also check baseStats for buff/debuff effects
        const baseStats = inventoryItem.baseStats || {};
        let foundDuration = null;
        Object.keys(baseStats).forEach(statName => {
            const statData = baseStats[statName];
            if (statData) {
                const value = typeof statData === 'object' ? statData.value : statData;
                if (value > 0) {
                    buffEffects[statName] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[statName] = Math.abs(value);
                    hasDebuffEffects = true;
                }
                // Extract duration from stat data if present
                if (typeof statData === 'object' && statData.duration && !foundDuration) {
                    foundDuration = statData.duration;
                }
            }
        });

        // Check combatStats for duration (e.g., maxHealth.duration)
        if (!foundDuration && combatStats.maxHealth && combatStats.maxHealth.duration) {
            foundDuration = combatStats.maxHealth.duration;
        }

        // Check utilityStats for duration (e.g., movementSpeed.duration)
        const utilityStats = inventoryItem.utilityStats || {};
        if (!foundDuration && utilityStats.movementSpeed && utilityStats.movementSpeed.duration) {
            foundDuration = utilityStats.movementSpeed.duration;
        }

        // Check utilityStats.duration (the main duration field for consumables)
        if (!foundDuration && utilityStats.duration) {
            const durationValue = utilityStats.duration.value || 1;
            const durationType = utilityStats.duration.type || 'MINUTES';
            // Convert to seconds: ROUNDS = value * 6, MINUTES = value * 60
            foundDuration = durationType === 'ROUNDS' ? durationValue * 6 : durationValue * 60;
        }

        // Use found duration or default to 60 seconds (1 minute)
        const buffDuration = foundDuration || 60;
        const debuffDuration = foundDuration || 60;

        // Apply buff effects if any exist
        if (hasBuffEffects) {
            const gameStore = require('../../store/gameStore').default.getState();
            addCondition('buff', {
                name: inventoryItem.name,
                icon: getIconUrl(inventoryItem.iconId, 'items'),
                description: inventoryItem.description || `Temporary enhancement from ${inventoryItem.name}`,
                effects: buffEffects,
                duration: buffDuration,
                source: 'consumable',
                stackable: false,
                targetId: gameStore.currentPlayer?.id || useCharacterStore.getState().currentCharacterId || useCharacterStore.getState().id || 'player',
                targetType: 'player'
            });
        }

        // Apply debuff effects if any exist
        if (hasDebuffEffects) {
            const gameStore = require('../../store/gameStore').default.getState();
            addCondition('debuff', {
                name: inventoryItem.name,
                icon: getIconUrl(inventoryItem.iconId, 'items'),
                description: inventoryItem.description || `Temporary negative effect from ${inventoryItem.name}`,
                effects: debuffEffects,
                duration: debuffDuration,
                source: 'consumable',
                stackable: false,
                targetId: gameStore.currentPlayer?.id || useCharacterStore.getState().currentCharacterId || useCharacterStore.getState().id || 'player',
                targetType: 'player'
            });
        }
    }, [addCondition]);

    // Collect the Cap / Temporary choice without touching conditions, resources or the pack; only the resume (after
    // every pool has a choice) submits the single combined command.
    const applyResourceWithTemporary = useCallback((asTemporary, resourceType = null) => {
        if (!overhealData) return;
        const overheals = Array.isArray(overhealData)
            ? overhealData.filter(oh => oh != null)
            : (overhealData && typeof overhealData === 'object' ? [overhealData] : []);
        if (!overheals.length) return;

        const firstOverheal = overheals[0];
        const initiatingChar = firstOverheal?.initiatingCharacterId;
        const initiatingPrincipal = firstOverheal?.initiatingPrincipal;
        const initiatingActorId = firstOverheal?.initiatingActorId;
        const nowCharState = useCharacterStore.getState();
        const currentChar = nowCharState?.currentCharacterId || nowCharState?.id;
        const currentPrincipal = useGameStore.getState().currentPlayer?.id || nowCharState?.playerId || null;
        const currentActor = findActor(currentChar || 'player');
        const currentActorId = currentActor?.id || null;
        const releaseAllHolds = () => {
            if (firstOverheal?.useKey) releaseHeld(firstOverheal.useKey);
            if (firstOverheal?.item) releaseHeld(consumeKey(firstOverheal.item));
        };
        if ((initiatingChar && currentChar && initiatingChar !== currentChar) ||
            (initiatingPrincipal && currentPrincipal && initiatingPrincipal !== currentPrincipal) ||
            (initiatingActorId && currentActorId && initiatingActorId !== currentActorId)) {
            setShowOverhealModal(false);
            setOverhealData(null);
            overhealResumeRef.current = null;
            overhealModesRef.current = {};
            releaseAllHolds();
            return;
        }

        const targets = resourceType ? overheals.filter(oh => oh.resourceType === resourceType) : overheals;
        const remaining = resourceType ? overheals.filter(oh => oh.resourceType !== resourceType) : [];
        const modes = { ...overhealModesRef.current };
        targets.forEach(overheal => { if (overheal?.resourceType) modes[overheal.resourceType] = asTemporary ? 'temp' : 'cap'; });
        overhealModesRef.current = modes;
        if (remaining.length) {
            setOverhealData(remaining.length === 1 ? remaining[0] : remaining);
            return;
        }

        const resume = overhealResumeRef.current || firstOverheal?.resume || null;
        setShowOverhealModal(false);
        setOverhealData(null);
        overhealResumeRef.current = null;
        if (resume) resume(modes);
        else { overhealModesRef.current = {}; releaseAllHolds(); }
    }, [overhealData, currentCharacterId]);

    // Helper function to apply consumable effects.
    // Shared room: pass 1 ({ conditionsOnly: true }) asks the room to take the stat conditions and does nothing else; the
    // caller then runs pass 2 ({ skipConditions: true }) for the instant effects. Offline: one pass, order unchanged.
    const applyConsumableEffects = useCallback(async (item, { conditionsOnly = false, skipConditions = false, skipResources = false, overhealModes = null, overhealContext = null, targetItemId = null } = {}) => {
        // Get the full item data from inventory to access combat stats
        const liveItems = useInventoryStore.getState().items || inventoryItems;
        const inventoryItem = (targetItemId ? liveItems.find(invItem => invItem.id === targetItemId) : null)
            || liveItems.find(invItem =>
                invItem.originalItemId === item.originalItemId || invItem.id === item.originalItemId || invItem.id === item.id
            );

        if (!inventoryItem) return;

        const combatStats = inventoryItem.combatStats || {};
        const buffEffects = {};
        const debuffEffects = {};
        let hasInstantEffects = false;
        let hasBuffEffects = false;
        let hasDebuffEffects = false;
        const pendingOverheals = []; // Array to collect all pending overheals

        if (!conditionsOnly && !skipResources) {
        const adjustOpts = { overhealContext: { initiatingItemId: inventoryItem.id, ...(overhealContext || {}) }, overhealModes };
        // Apply instant healing effects with overheal detection
        // IMPORTANT: Check ALL resources first before applying any, to catch all overheals
        if (combatStats.healthRestore) {
            const healAmount = combatStats.healthRestore.value || 0;
            if (healAmount > 0) {
                const result = applyResourceAdjustmentWithOverheal('health', healAmount, item, adjustOpts);
                if (result.applied) {
                    hasInstantEffects = true;
                } else if (result.pendingOverheal) {
                    pendingOverheals.push(result.pendingOverheal);
                }
            } else if (healAmount < 0) {
                hasInstantEffects = true;
                applyResourceAdjustmentWithOverheal('health', healAmount, item, adjustOpts);
            }
        }

        // Apply instant mana restoration with overheal detection
        if (combatStats.manaRestore) {
            const manaAmount = combatStats.manaRestore.value || 0;
            if (manaAmount > 0) {
                const result = applyResourceAdjustmentWithOverheal('mana', manaAmount, item, adjustOpts);
                if (result.applied) {
                    hasInstantEffects = true;
                } else if (result.pendingOverheal) {
                    pendingOverheals.push(result.pendingOverheal);
                }
            } else if (manaAmount < 0) {
                hasInstantEffects = true;
                applyResourceAdjustmentWithOverheal('mana', manaAmount, item, adjustOpts);
            }
        }

        // Apply action point restoration with overheal detection (if supported)
        if (combatStats.actionPointRestore || combatStats.apRestore) {
            const apAmount = (combatStats.actionPointRestore?.value || combatStats.apRestore?.value || 0);
            if (apAmount > 0) {
                const result = applyResourceAdjustmentWithOverheal('actionPoints', apAmount, item, adjustOpts);
                if (result.applied) {
                    hasInstantEffects = true;
                } else if (result.pendingOverheal) {
                    pendingOverheals.push(result.pendingOverheal);
                }
            } else if (apAmount < 0) {
                hasInstantEffects = true;
                applyResourceAdjustmentWithOverheal('actionPoints', apAmount, item, adjustOpts);
            }
        }

        // If there are pending overheals, show modal with all of them
        if (pendingOverheals.length > 0) {
            // Set overheal data - use array if multiple, single object if one
            setOverhealData(pendingOverheals.length === 1 ? pendingOverheals[0] : pendingOverheals);
            setShowOverhealModal(true);
            return { hasInstantEffects: false, hasBuffEffects: false, pendingOverheal: true };
        }
        }

        // Collect stat effects from combatStats (both positive and negative)
        ['strength', 'agility', 'intelligence', 'constitution', 'spirit', 'charisma'].forEach(stat => {
            if (combatStats[stat] && combatStats[stat].value !== 0) {
                const value = combatStats[stat].value;
                if (value > 0) {
                    buffEffects[stat] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[stat] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Collect other combat stat effects
        ['damage', 'spellDamage', 'healingPower', 'healthRegen', 'manaRegen', 'moveSpeed'].forEach(stat => {
            if (combatStats[stat] && combatStats[stat].value !== 0) {
                const value = combatStats[stat].value;
                if (value > 0) {
                    buffEffects[stat] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[stat] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Handle spell damage types
        if (combatStats.spellDamage && combatStats.spellDamage.types) {
            Object.entries(combatStats.spellDamage.types).forEach(([spellType, spellData]) => {
                const value = typeof spellData === 'object' ? spellData.value : spellData;
                if (value > 0) {
                    buffEffects[`${spellType}SpellPower`] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[`${spellType}SpellPower`] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            });
        }

        // Handle individual spell damage types
        SPELL_DAMAGE_TYPES.forEach(type => {
            const typeKey = `${type}Damage`;
            const spellPowerKey = `${type}SpellPower`;

            if (combatStats[typeKey] && combatStats[typeKey].value !== 0) {
                const value = combatStats[typeKey].value;
                if (value > 0) {
                    buffEffects[spellPowerKey] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[spellPowerKey] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }

            if (combatStats[spellPowerKey] && combatStats[spellPowerKey].value !== 0) {
                const value = combatStats[spellPowerKey].value;
                if (value > 0) {
                    buffEffects[spellPowerKey] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[spellPowerKey] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Collect other combat stat effects
        ['damage', 'spellDamage', 'healingPower', 'healthRegen', 'manaRegen', 'moveSpeed'].forEach(stat => {
            if (combatStats[stat] && combatStats[stat].value !== 0) {
                const value = combatStats[stat].value;
                if (value > 0) {
                    buffEffects[stat] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[stat] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Handle spell damage types
        if (combatStats.spellDamage && combatStats.spellDamage.types) {
            Object.entries(combatStats.spellDamage.types).forEach(([spellType, spellData]) => {
                const value = typeof spellData === 'object' ? spellData.value : spellData;
                if (value > 0) {
                    buffEffects[`${spellType}SpellPower`] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[`${spellType}SpellPower`] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            });
        }

        // Handle individual spell damage types
        SPELL_DAMAGE_TYPES.forEach(type => {
            const typeKey = `${type}Damage`;
            const spellPowerKey = `${type}SpellPower`;

            if (combatStats[typeKey] && combatStats[typeKey].value !== 0) {
                const value = combatStats[typeKey].value;
                if (value > 0) {
                    buffEffects[spellPowerKey] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[spellPowerKey] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }

            if (combatStats[spellPowerKey] && combatStats[spellPowerKey].value !== 0) {
                const value = combatStats[spellPowerKey].value;
                if (value > 0) {
                    buffEffects[spellPowerKey] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[spellPowerKey] = Math.abs(value);
                    hasDebuffEffects = true;
                }
            }
        });

        // Also check baseStats for buff/debuff effects (this is where elixirs store their stat bonuses/penalties)
        const baseStats = inventoryItem.baseStats || {};
        let foundDuration = null;
        Object.keys(baseStats).forEach(statName => {
            const statData = baseStats[statName];
            if (statData) {
                const value = typeof statData === 'object' ? statData.value : statData;
                if (value > 0) {
                    buffEffects[statName] = value;
                    hasBuffEffects = true;
                } else if (value < 0) {
                    debuffEffects[statName] = Math.abs(value);
                    hasDebuffEffects = true;
                }
                // Extract duration from stat data if present
                if (typeof statData === 'object' && statData.duration && !foundDuration) {
                    foundDuration = statData.duration;
                }
            }
        });

        // Collect maxHealth from combatStats
        if (combatStats.maxHealth && combatStats.maxHealth.value !== 0) {
            const value = combatStats.maxHealth.value;
            if (value > 0) {
                buffEffects.maxHealth = value;
                hasBuffEffects = true;
            } else if (value < 0) {
                debuffEffects.maxHealth = Math.abs(value);
                hasDebuffEffects = true;
            }
        }

        // Check combatStats for duration (e.g., maxHealth.duration)
        if (!foundDuration && combatStats.maxHealth && combatStats.maxHealth.duration) {
            foundDuration = combatStats.maxHealth.duration;
        }

        // Check utilityStats for duration (e.g., movementSpeed.duration)
        const utilityStats = inventoryItem.utilityStats || {};
        if (!foundDuration && utilityStats.movementSpeed && utilityStats.movementSpeed.duration) {
            foundDuration = utilityStats.movementSpeed.duration;
        }

        // Check utilityStats.duration (the main duration field for consumables)
        if (!foundDuration && utilityStats.duration) {
            const durationValue = utilityStats.duration.value || 1;
            const durationType = utilityStats.duration.type || 'MINUTES';
            // Convert to seconds: ROUNDS = value * 6, MINUTES = value * 60
            foundDuration = durationType === 'ROUNDS' ? durationValue * 6 : durationValue * 60;
        }

        // Collect utilityStats effects (movementSpeed, carryingCapacity, etc.)
        Object.keys(utilityStats).forEach(statName => {
            if (statName === 'duration') return;
            const statData = utilityStats[statName];
            if (statData) {
                const value = typeof statData === 'object' ? statData.value : statData;
                if (value !== 0) {
                    const statMap = { movementSpeed: 'moveSpeed', carryingCapacity: 'carryingCapacity' };
                    const mappedStat = statMap[statName] || statName;
                    if (value > 0) {
                        buffEffects[mappedStat] = value;
                        hasBuffEffects = true;
                    } else if (value < 0) {
                        debuffEffects[mappedStat] = Math.abs(value);
                        hasDebuffEffects = true;
                    }
                }
            }
        });

        // Use found duration or default to 60 seconds (1 minute)
        const buffDuration = foundDuration || 60;
        const debuffDuration = foundDuration || 60;

        // Stat conditions. In a shared room the room must take them before anything else of this item is used; the buff goes
        // first so a refused buff is never followed by an accepted penalty. A refusal returns before any effect is applied.
        const refusedResult = refusal => ({ hasInstantEffects, hasBuffEffects: false, pendingOverheal: false, refused: refusal, itemId: inventoryItem.id, name: inventoryItem.name });
        const targetOf = () => {
            const gameStore = require('../../store/gameStore').default.getState();
            return gameStore.currentPlayer?.id || useCharacterStore.getState().currentCharacterId || useCharacterStore.getState().id || 'player';
        };
        let conditionsConfirmed = false;
        let partialRefusal = null;
        let sent = null;
        if (!skipConditions && (hasBuffEffects || hasDebuffEffects)) {
            const records = [];
            if (hasBuffEffects) records.push({ polarity: 'buff', condition: {
                name: inventoryItem.name,
                icon: getIconUrl(inventoryItem.iconId, 'items'),
                description: inventoryItem.description || `Temporary enhancement from ${inventoryItem.name}`,
                effects: buffEffects,
                duration: buffDuration,
                source: 'consumable',
                stackable: false,
                targetId: targetOf(),
                targetType: 'player'
            } });
            if (hasDebuffEffects) records.push({ polarity: 'debuff', condition: {
                name: inventoryItem.name,
                icon: getIconUrl(inventoryItem.iconId, 'items'),
                description: inventoryItem.description || `Temporary negative effect from ${inventoryItem.name}`,
                effects: debuffEffects,
                duration: debuffDuration,
                source: 'consumable',
                stackable: false,
                targetId: targetOf(),
                targetType: 'player'
            } });
            // One command for the whole item: a refused part applies nothing and leaves the item untouched.
            const charId = useCharacterStore.getState().currentCharacterId || useCharacterStore.getState().id || currentCharacterId;
            const plannedResources = freshToken => planConsumableResources(inventoryItem, { overhealModes, sourceOverride: freshToken?.character });
            sent = await applyItemConditions(addCondition, consumeKey(inventoryItem), records, charId, plannedResources, inventoryItem.id);
            if (!sent.confirmed) return refusedResult(sent.refused);
            conditionsConfirmed = true;
        }

        return { hasInstantEffects: hasInstantEffects || !!sent?.resourcesApplied, hasBuffEffects, pendingOverheal: false, conditionsConfirmed, partialRefusal, commandId: sent?.commandId, outcome: sent?.outcome, resourcesApplied: !!sent?.resourcesApplied, itemId: inventoryItem.id, name: inventoryItem.name };
    }, [inventoryItems, applyResourceAdjustmentWithOverheal, addCondition]);

    const handleEquipmentActionClick = useCallback((action, e) => {
        setFanCompanion(null);
        setOpenEquipmentSlot(null);

        if (isInCombat) {
            const currentCombatant = getCurrentCombatant();
            if (!currentCombatant || currentCombatant.name !== useCharacterStore.getState().name) {
                return;
            }
        }

        if (action?.itemGrant) {
            const liveEquipment = normalizeEquipment(useCharacterStore.getState().equipment || rawEquipment);
            const itemCheck = evaluateEquippedItemEligibility({
                equipment: liveEquipment,
                grant: action.itemGrant
            });
            if (!itemCheck.eligible) {
                useNotificationStore.getState()?.showWarning?.(itemCheck.reason, {
                    title: 'Item Ability Unavailable',
                    duration: 4000
                });
                return;
            }
            if (routeSpellCast(action, {
                producer: 'hud-equipment',
                itemId: action.itemId || action.itemGrant.itemId,
                itemGrant: action.itemGrant
            })) return;
            if (useGameStore.getState()?.isInMultiplayer) {
                useNotificationStore.getState()?.showWarning?.('Item ability unavailable: verify room admission and primary character attachment.', {
                    title: 'Item Ability Unavailable',
                    duration: 4000
                });
                return;
            }
        }

        if (routeWeaponStrike(action, { producer: 'hud-equipment' })) return;
        if (routeSpellCast(action, { producer: 'hud-equipment' })) return;
        setSpellToCast(action);
        setSpellSlotIndex('equipment-action');
        setShowSpellConfirmation(true);
    }, [isInCombat, getCurrentCombatant]);

    const handleSlotClick = useCallback(async (slotIndex, e) => {
        const item = actionSlots[slotIndex];
        if (!item) return;
        
        // If spell is on cooldown and user left-clicks, show cooldown menu instead of casting
        if (item.type === 'spell' && item.cooldown > 0 && (!e || e.button === 0)) {
            setCooldownMenuSlotIndex(slotIndex);
            setShowCooldownMenu(true);
            return;
        }
        
        // Don't allow casting if on cooldown
        if (item.cooldown > 0) return;

        // Check combat restrictions
        if (isInCombat) {
            const currentCombatant = getCurrentCombatant();
            // For now, we'll check if the current character is the active combatant
            // This might need adjustment based on how character IDs are handled
            if (!currentCombatant || currentCombatant.name !== useCharacterStore.getState().name) {
                // Cannot use action - not your turn in combat
                return;
            }
        }

        if (item.type === 'spell') {
            // Try to find the live grant spell or library spell first for the most up-to-date data
            const liveGrantSpell = isSignedGrantId(item.id)
                ? characterSpellsData?.allSpells?.find(s => s.id === item.id)
                : null;
            const librarySpell = spellLibrary?.spells?.find(s => s.id === item.id);
            const spellToDisplay = liveGrantSpell || librarySpell || item;
            const itemGrant = item.itemGrant || spellToDisplay?.itemGrant || null;

            if (itemGrant) {
                const liveEquipment = normalizeEquipment(useCharacterStore.getState().equipment || rawEquipment);
                const itemCheck = evaluateEquippedItemEligibility({
                    equipment: liveEquipment,
                    grant: itemGrant
                });
                if (!itemCheck.eligible) {
                    useNotificationStore.getState()?.showWarning?.(itemCheck.reason, {
                        title: 'Item Ability Unavailable',
                        duration: 4000
                    });
                    return;
                }
                if (routeSpellCast(spellToDisplay, {
                    producer: 'hud',
                    slotIndex,
                    itemId: item.itemId || itemGrant.itemId,
                    itemGrant
                })) return;
                if (useGameStore.getState()?.isInMultiplayer) {
                    useNotificationStore.getState()?.showWarning?.('Item ability unavailable: verify room admission and primary character attachment.', {
                        title: 'Item Ability Unavailable',
                        duration: 4000
                    });
                    return;
                }
            }

            // P9: supported spells in a shared room go to the owner approval panel.
            if (routeWeaponStrike(spellToDisplay, { producer: 'hud', slotIndex })) return;
            if (routeSpellCast(spellToDisplay, { producer: 'hud', slotIndex })) return;
            if (isSignedGrantId(spellToDisplay?.id) && postManualNotice(spellToDisplay, useCharacterStore.getState().name || 'Player')) return;

            // Show confirmation popup
            setSpellToCast(spellToDisplay);
            setSpellSlotIndex(slotIndex);
            setShowSpellConfirmation(true);
        } else if (item.type === 'consumable') {
            // Use the consumable item
            const currentQuantity = getItemQuantity(item.originalItemId);

            if (currentQuantity > 0) {
                // Shared room: the room takes the stat conditions first. A refusal leaves the pack, the sheet and the
                // condition store untouched and tells the player; only a confirmation lets the item be used.
                const sharedRoom = useGameStore.getState().isInMultiplayer === true;
                const liveInventoryItems = useInventoryStore.getState().items || inventoryItems || [];
                const heldItem = liveInventoryItems.find(invItem =>
                    invItem.originalItemId === item.originalItemId || invItem.id === item.originalItemId
                );
                // The room already took this item's conditions and the player is choosing about overhealing: a repeat
                // click (in this or another window) must not send them again.
                const useKey = consumeKey(heldItem || item);
                if (sharedRoom && heldItem && (confirmedConditionsRef.current.has(heldItem.id) || isHeld(useKey))) {
                    postInventoryNotice(`${item.name}: the room already took its effect and a healing choice is waiting; choose or cancel it first.`);
                    return;
                }

                const runUse = async ({ overhealModes = null, skipPreflight = false } = {}) => {
                    let overhealOpen = false;   // the overheal modal now holds the rest of this use
                    try {
                        const initiatingCharState = useCharacterStore.getState();
                        const initiatingCharacterId = initiatingCharState?.currentCharacterId || initiatingCharState?.id || currentCharacterId;
                        const initiatingPrincipal = useGameStore.getState().currentPlayer?.id || initiatingCharState?.playerId || null;
                        const initiatingActor = findActor(initiatingCharacterId || 'player');
                        const initiatingActorId = initiatingActor?.id || null;
                        const initiatingItem = heldItem || item;
                        let targetItemId = initiatingItem?.id || null;
                        const initiatingItemOriginalId = initiatingItem?.originalItemId;

                        let alreadyConfirmed = false;
                        let settledCommandId = null;
                        let lastCommandId = null;
                        let lastOutcome = null;
                        let resourcesApplied = false;
                        if (sharedRoom) {
                            // An earlier use whose outcome the room never reported is settled by replaying that same command.
                            const earlier = await settleEarlierUse(useKey, item.name, initiatingCharacterId, initiatingItem?.id || null);
                            if (!earlier.proceed) return;
                            if (earlier.alreadyDeducted) {
                                if (earlier.settledItemId) confirmedConditionsRef.current.delete(earlier.settledItemId);
                                if (heldItem) confirmedConditionsRef.current.delete(heldItem.id);
                                markUseCompleted(useKey, initiatingCharacterId, targetItemId);
                                releaseHeld(useKey);
                                postInventoryNotice(`${item.name}: the earlier use's item deduction was already saved with its completed command; no second deduction was made.`);
                                return;
                            }
                            alreadyConfirmed = earlier.alreadyConfirmed;
                            settledCommandId = earlier.settledCommandId || null;
                            resourcesApplied = !!earlier.resourcesApplied;
                            if (alreadyConfirmed && earlier.settledItemId) {
                                targetItemId = earlier.settledItemId;
                            }

                            // The Cap / Temporary choice is collected before any room traffic. Cancel never gets here.
                            if (!alreadyConfirmed && !skipPreflight) {
                                const plan = planConsumableResources(initiatingItem);
                                if (plan.overheal) {
                                    const context = {
                                        item: initiatingItem,
                                        useKey,
                                        initiatingItemId: initiatingItem?.id || null,
                                        initiatingCharacterId,
                                        initiatingPrincipal,
                                        initiatingActorId
                                    };
                                    const resume = modes => withConsumeLock(useKey, () => runUse({ overhealModes: modes, skipPreflight: true }));
                                    const data = (plan.overhealPools || []).map(pool => ({ ...pool, ...context, resume }));
                                    overhealResumeRef.current = resume;
                                    overhealModesRef.current = {};
                                    markHeld(useKey);
                                    setOverhealData(data.length === 1 ? data[0] : data);
                                    setShowOverhealModal(true);
                                    overhealOpen = true;
                                    return;
                                }
                            }

                            if (alreadyConfirmed) {
                                await sendRemainingRecords(addCondition, useKey, item.name, earlier.rest);
                                if (targetItemId) confirmedConditionsRef.current.add(targetItemId);
                                else if (heldItem) confirmedConditionsRef.current.add(heldItem.id);
                                markHeld(useKey);
                                // Legacy preserved entries were accepted before the choice was collected; keep the
                                // approved cap rule rather than opening a choice that can no longer be undo-safe.
                                if (!overhealModes) overhealModes = { health: 'cap', mana: 'cap', actionPoints: 'cap' };
                            } else {
                                const gate = await applyConsumableEffects(item, { conditionsOnly: true, targetItemId, overhealModes });
                                if (gate?.refused) {
                                    const fresh = gate.refused.code === 'overheal_choice_required' ? (gate.refused.overhealPools || []) : [];
                                    if (fresh.length) {
                                        const context = {
                                            item: initiatingItem,
                                            useKey,
                                            initiatingItemId: initiatingItem?.id || null,
                                            initiatingCharacterId,
                                            initiatingPrincipal,
                                            initiatingActorId
                                        };
                                        const resume = modes => withConsumeLock(useKey, () => runUse({ overhealModes: modes, skipPreflight: true }));
                                        const data = fresh.map(pool => ({ ...pool, ...context, resume }));
                                        overhealResumeRef.current = resume;
                                        overhealModesRef.current = {};
                                        markHeld(useKey);
                                        setOverhealData(data.length === 1 ? data[0] : data);
                                        setShowOverhealModal(true);
                                        overhealOpen = true;
                                        return;
                                    }
                                    postInventoryNotice(consumableNotUsedText(gate.name, gate.refused.message));
                                    return;
                                }
                                lastCommandId = gate?.commandId;
                                lastOutcome = gate?.outcome;
                                resourcesApplied = !!gate?.resourcesApplied;
                                if (gate?.itemId) {
                                    targetItemId = gate.itemId;
                                    if (gate.conditionsConfirmed) confirmedConditionsRef.current.add(gate.itemId);
                                    else confirmedConditionsRef.current.delete(gate.itemId);
                                }
                                markHeld(useKey);
                                if (gate?.partialRefusal) { markUseCompleted(useKey, initiatingCharacterId, targetItemId); postInventoryNotice(`${gate.name} took effect, except one part. ${gate.partialRefusal.message}`); }
                            }
                            // The pack may have changed while the room answered: nothing more is used if the exact item instance is gone.
                            const stillThere = (useInventoryStore.getState().items || []).some(invItem =>
                                targetItemId
                                    ? invItem.id === targetItemId
                                    : (invItem.originalItemId === initiatingItemOriginalId || (initiatingItemOriginalId && invItem.id === initiatingItemOriginalId))
                            );
                            if (!stillThere) {
                                if (targetItemId) confirmedConditionsRef.current.delete(targetItemId);
                                if (heldItem) confirmedConditionsRef.current.delete(heldItem.id);
                                markUseCompleted(useKey, initiatingCharacterId);
                                releaseHeld(useKey);
                                postInventoryNotice(`${item.name} took effect in the room, but it is no longer in your pack, so nothing more was used.`);
                                return;
                            }

                            // Direct acceptance callback: verify character / principal / actor did not switch
                            const currentCharState = useCharacterStore.getState();
                            const currentCharId = currentCharState?.currentCharacterId || currentCharState?.id;
                            const currentPrincipal = useGameStore.getState().currentPlayer?.id || currentCharState?.playerId || null;
                            const currentActor = findActor(currentCharId || 'player');
                            const currentActorId = currentActor?.id || null;

                            const characterChanged = currentCharId !== initiatingCharacterId;
                            const principalChanged = !!(initiatingPrincipal && currentPrincipal && currentPrincipal !== initiatingPrincipal);
                            const actorChanged = !!(initiatingActorId && currentActorId && currentActorId !== initiatingActorId);

                            if (characterChanged || principalChanged || actorChanged) {
                                if (lastCommandId || alreadyConfirmed) {
                                    preserveAcceptedForReconciliation(useKey, {
                                        commandId: lastCommandId || settledCommandId,
                                        outcome: lastOutcome,
                                        name: item.name,
                                        characterId: initiatingCharacterId,
                                        ...(targetItemId ? { itemId: targetItemId } : {})
                                    });
                                }
                                if (targetItemId) confirmedConditionsRef.current.delete(targetItemId);
                                if (heldItem) confirmedConditionsRef.current.delete(heldItem.id);
                                releaseHeld(useKey);
                                return;
                            }
                        }

                        // Apply consumable effects
                        const result = await applyConsumableEffects(
                            item,
                            sharedRoom ? { skipConditions: true, skipResources: resourcesApplied, targetItemId, overhealModes } : { targetItemId, overhealModes }
                        );

                        overhealOpen = !!result?.pendingOverheal;
                        // Only remove item if there's no pending overheal (user will decide in modal)
                        if (result && !result.pendingOverheal) {
                            // Re-read the live pack: the copy captured before the await may be stale.
                            const liveList = useInventoryStore.getState().items || inventoryItems || [];
                            const inventoryItem = targetItemId ? liveList.find(invItem => invItem.id === targetItemId) : null;
                            const completedCommandId = lastCommandId || settledCommandId;
                            if (inventoryItem) {
                                removeItem(inventoryItem.id, 1, completedCommandId
                                    ? { commandId: completedCommandId, characterId: initiatingCharacterId }
                                    : null);
                            }
                            markUseCompleted(useKey, initiatingCharacterId, targetItemId);
                        }
                    } finally {
                        // Nothing is waiting for the overheal choice unless the modal is open: never leave a marker that blocks the item.
                        if (!overhealOpen) {
                            if (heldItem) confirmedConditionsRef.current.delete(heldItem.id);
                            releaseHeld(useKey);
                        }
                    }
                };
                await withConsumeLock(useKey, runUse);

                // Log effect application
                // Effects applied (instant and buff effects handled internally)
            }
        }
    }, [actionSlots, isInCombat, getCurrentCombatant, characterSpellsData, spellLibrary, getItemQuantity, applyConsumableEffects, inventoryItems, removeItem]);

    // Keyboard event listener for hotkey activation
    useEffect(() => {
        const handleKeyDown = (e) => {
            // Don't handle if already handled or user is typing in an input field
            if (e.defaultPrevented || e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA' || e.target?.tagName === 'SELECT' || e.target?.isContentEditable) {
                return;
            }

            // Don't handle if hotkey popup is open
            if (showHotkeyPopup) {
                return;
            }

            // Build the pressed key combination
            let pressedKey = '';
            if (e.ctrlKey) pressedKey += 'Ctrl+';
            if (e.altKey) pressedKey += 'Alt+';
            if (e.shiftKey) pressedKey += 'Shift+';

            let keyName = e.key.toUpperCase();
            if (e.key === ' ') keyName = 'Space';
            else if (e.key.length === 1) keyName = e.key.toUpperCase();
            else keyName = e.key;

            pressedKey += keyName;

            // Find the slot with this hotkey
            const slotIndex = Object.keys(hotkeys).find(index => hotkeys[index] === pressedKey);

            if (slotIndex !== undefined) {
                e.preventDefault();
                handleSlotClick(parseInt(slotIndex));
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [hotkeys, showHotkeyPopup, handleSlotClick]);

    const handleDragOver = (e, slotIndex) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDragOverSlot(slotIndex);
    };

    const handleDragLeave = (e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
            setDragOverSlot(null);
        }
    };

    const handleDrop = (e, slotIndex) => {
        e.preventDefault();
        setDragOverSlot(null);

        try {
            // Try to get spell data from drag event
            const spellData = e.dataTransfer.getData('application/json');

            if (spellData) {
                const spell = JSON.parse(spellData);

                // Extract cooldown from cooldownConfig
                const cooldownConfig = spell.cooldownConfig || {};
                const cooldownValue = cooldownConfig.value || 0;
                const cooldownType = cooldownConfig.type || 'none';
                
                // Extract icon from various possible locations to ensure it's preserved
                const iconId = spell?.typeConfig?.icon ||
                               spell?.icon ||
                               spell?.damageConfig?.icon ||
                               spell?.healingConfig?.icon ||
                               null;
                
                // Update the action slot with the complete spell data
                const newSpellSlot = {
                    // Store complete spell data for rich tooltip display
                    ...spell,
                    // Ensure icon is explicitly set from extracted value
                    icon: iconId || spell.icon || 'inv_misc_questionmark',
                    // Ensure action bar specific fields are set correctly
                    cooldown: 0, // Current cooldown (starts at 0)
                    maxCooldown: cooldownValue, // Max cooldown from cooldownConfig
                    cooldownType: cooldownType !== 'none' ? cooldownType : undefined, // Store cooldown type
                    type: 'spell' // Ensure action bar identifies this as a spell
                };
                const effectiveRoomId = gameRoomId || (currentRoomId !== 'global' ? currentRoomId : null);
                const admission = actionBarAdmissionState(newSpellSlot, authoredEntries, effectiveRoomId, { className: characterClass });
                updateSlot(slotIndex, admission?.current ? slotWithAdmission(newSpellSlot, admission.current) : newSpellSlot);
                return;
            }

            // Try to get inventory item data
            const itemData = e.dataTransfer.getData('text/plain');
            if (itemData) {
                const data = JSON.parse(itemData);

                // Check if it's an inventory item and if it's consumable
                if (data.type === 'inventory-item' && data.item && data.item.type === 'consumable') {
                    const item = data.item;

                    // Extract icon from various possible locations
                    const iconId = item.iconId || item.icon || 'inv_potion_51';

                    // Update the action slot with the consumable item
                    const newConsumableSlot = {
                        id: item.id,
                        name: item.name,
                        icon: iconId, // Ensure icon is explicitly set
                        cooldown: 0,
                        maxCooldown: 0,
                        type: 'consumable',
                        originalItemId: item.originalItemId || item.id,
                        quality: item.quality || item.rarity || 'common',
                        rarity: item.rarity || item.quality || 'common'
                    };
                    updateSlot(slotIndex, newConsumableSlot);
                }
            }
        } catch (error) {
            console.error('Error handling drop:', error);
        }
    };

    const handleRightClick = (e, slotIndex) => {
        e.preventDefault();

        const item = actionSlots[slotIndex];
        
        // Shift + Right Click = Open hotkey assignment popup
        if (e.shiftKey) {
            setHotkeySlotIndex(slotIndex);
            setShowHotkeyPopup(true);
        } else if (item && item.type === 'spell') {
            // Check if spell has cooldown configuration
            const hasCooldown = item.cooldown > 0 || 
                               item.maxCooldown > 0 || 
                               (item.cooldownConfig && item.cooldownConfig.type !== 'none' && item.cooldownConfig.value > 0);
            
            if (hasCooldown) {
                // Right Click on spell with cooldown = Open cooldown adjustment menu
                setCooldownMenuSlotIndex(slotIndex);
                setShowCooldownMenu(true);
            } else {
                // Regular Right Click = Remove spell/consumable from action bar
                clearSlot(slotIndex);
            }
        } else {
            // Regular Right Click = Remove spell/consumable from action bar
            clearSlot(slotIndex);
        }
    };

    const handleHotkeyAssign = (newHotkey) => {
        if (hotkeySlotIndex === null) return;

        // Update hotkeys state
        const updatedHotkeys = { ...hotkeys, [hotkeySlotIndex]: newHotkey };
        setHotkeys(updatedHotkeys);

        // Save to localStorage
        if (currentCharacterId) {
            actionBarPersistenceService.saveHotkeys(currentCharacterId, currentRoomId, updatedHotkeys);
        }

        // Close popup
        setShowHotkeyPopup(false);
        setHotkeySlotIndex(null);
    };

    const handleHotkeyPopupClose = () => {
        setShowHotkeyPopup(false);
        setHotkeySlotIndex(null);
    };

    // Helper function to extract spell icon from various possible locations
    const extractSpellIcon = (spell) => {
        if (!spell) return null;
        
        // Extract icon from various possible locations (same logic as SpellLibrary)
        const iconId = spell?.typeConfig?.icon ||
                       spell?.icon ||
                       spell?.damageConfig?.icon ||
                       spell?.healingConfig?.icon ||
                       null;

        return iconId;
    };

    // Helper function to map WoW icon IDs to local ability icons for spells
    const mapSpellIcon = (wowIconId) => {
  // Use getAbilityIconUrl from assetManager for proper icon resolution
  // This handles WoW icon IDs including talent tree icons like ability_warrior_savageblow
  if (!wowIconId) {
    return getCustomIconUrl('Utility/Utility', 'abilities');
  }

  // If it already has a path format (e.g., "Utility/Icon Name"), use directly
  if (wowIconId.includes('/') && !wowIconId.startsWith('http')) {
    return getAbilityIconUrl(wowIconId);
  }

  // For WoW icon IDs (inv_, spell_, ability_, achievement_), use getAbilityIconUrl
  if (wowIconId.startsWith('inv_') || wowIconId.startsWith('spell_') || 
      wowIconId.startsWith('ability_') || wowIconId.startsWith('achievement_')) {
    return getAbilityIconUrl(wowIconId);
  }

  // Default fallback
  return getCustomIconUrl('Utility/Utility', 'abilities');
};

    // Helper function to get spell icon URL using local ability icons
    const getSpellIconUrl = (spell) => {
        // Extract icon from various possible locations
        const iconId = extractSpellIcon(spell);

        // If no icon is set, use default
        if (!iconId) {
            return getCustomIconUrl('Utility/Utility', 'abilities');
        }

        // If it's already a full URL (ability icon), return as-is
        if (typeof iconId === 'string' && iconId.startsWith('/assets/')) {
            return iconId;
        }

        // Resolve via mapSpellIcon (handles path-style icons AND WoW icon IDs,
        // returns a fully resolved URL via getAbilityIconUrl)
        return mapSpellIcon(iconId);
    };

    const getSlotIcon = (item) => {
        if (!item) return null;

        // Handle different icon formats for spells vs consumables
        if (item.type === 'consumable') {
            // Use item icon URL for consumables
            return getIconUrl(item.icon, 'items');
        } else if (item.type === 'spell') {
            // Use spell icon URL helper for spells
            return getSpellIconUrl(item);
        } else {
            // Fallback for other types
            return getIconUrl(item.icon, 'items');
        }
    };

    // Helper function to get rarity border color for consumables
    const getRarityBorderColor = (item) => {
        if (!item || item.type !== 'consumable') return null;

        const quality = item.quality || item.rarity || 'common';
        const qualityLower = quality.toLowerCase();
        return RARITY_COLORS[qualityLower]?.border || RARITY_COLORS.common.border;
    };

    // Enhanced tooltip handlers for consumables with bottom-aligned positioning
    const calculateConsumableTooltipPosition = (e, item) => {
        const mouseX = e.clientX;
        const mouseY = e.clientY;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // Tooltip dimensions (based on CSS)
        const tooltipWidth = 300; // max-width from CSS
        const baseTooltipHeight = 200; // Base height estimate

        // Estimate tooltip height based on item content
        let estimatedHeight = baseTooltipHeight;
        if (item) {
            // Add height for various item properties
            if (item.description) estimatedHeight += 40;
            if (item.baseStats && Object.keys(item.baseStats).length > 0) {
                estimatedHeight += Object.keys(item.baseStats).length * 20;
            }
            if (item.type === 'consumable' && item.effects) {
                estimatedHeight += 60; // For consumable effects section
            }
            if (item.requirements) estimatedHeight += 30;
            if (item.value) estimatedHeight += 20;

            // Cap the estimated height to reasonable bounds
            estimatedHeight = Math.min(estimatedHeight, 500);
            estimatedHeight = Math.max(estimatedHeight, 150);
        }

        // Calculate initial position with tooltip bottom at mouse cursor
        let x = mouseX + 15;
        let y = mouseY - estimatedHeight;

        // Check if we're near the bottom of the screen (action bar area)
        const isNearBottom = mouseY > viewportHeight - 150; // 150px from bottom

        if (isNearBottom) {
            // Position tooltip so its bottom aligns with mouse cursor
            y = mouseY - estimatedHeight;
        } else {
            // Use standard positioning for other areas
            y = mouseY - 10;
        }

        // Adjust horizontal position if tooltip would go off screen
        if (x + tooltipWidth > viewportWidth - 20) {
            x = mouseX - tooltipWidth - 15; // Position to the left of cursor
        }

        // Ensure tooltip doesn't go off the left edge
        if (x < 20) {
            x = 20;
        }

        // Ensure tooltip doesn't go off the top
        if (y < 20) {
            y = 20;
        }

        // Final check: if tooltip would still go off bottom, position it above cursor
        if (y + estimatedHeight > viewportHeight - 20) {
            y = mouseY - estimatedHeight - 10;
        }

        return { x, y };
    };

    const handleConsumableMouseEnter = (e, item) => {
        if (!item || item.type !== 'consumable') return;

        // Clear any existing timeouts
        if (consumableHoverTimeoutRef.current) {
            clearTimeout(consumableHoverTimeoutRef.current);
        }
        if (consumableHideTimeoutRef.current) {
            clearTimeout(consumableHideTimeoutRef.current);
            consumableHideTimeoutRef.current = null;
        }

        // Get the full item data from inventory
        const inventoryItem = inventoryItems.find(invItem =>
            invItem.originalItemId === item.originalItemId || invItem.id === item.originalItemId
        );

        if (!inventoryItem) {
            return;
        }

        // Store the element reference to avoid null reference errors
        const targetElement = e.currentTarget;
        if (!targetElement) return;

        // Store the current mouse position for initial tooltip placement
        const currentMouseX = e.clientX;
        const currentMouseY = e.clientY;

        // Set hover timeout
        consumableHoverTimeoutRef.current = setTimeout(() => {
            // Check if element still exists
            if (!targetElement || !document.contains(targetElement)) return;

            // Use mouse position for tooltip placement
            const tooltipX = currentMouseX;
            const tooltipY = currentMouseY;

            setTooltipPosition({ x: tooltipX, y: tooltipY });
            setTooltipItem(inventoryItem);
            setShowTooltip(true);
        }, 300); // 300ms delay before showing tooltip
    };

    const handleConsumableMouseMove = (e, item) => {
        if (!item || item.type !== 'consumable') return;

        // Update tooltip position to follow the mouse cursor
        const mouseX = e.clientX;
        const mouseY = e.clientY;

        // Position tooltip relative to mouse cursor
        const tooltipX = mouseX;
        const tooltipY = mouseY;

        // Update position whether tooltip is showing or not (for smooth appearance at current position)
        setTooltipPosition({ x: tooltipX, y: tooltipY });
    };

    const handleConsumableMouseLeave = () => {
        // Clear hover timeout
        if (consumableHoverTimeoutRef.current) {
            clearTimeout(consumableHoverTimeoutRef.current);
            consumableHoverTimeoutRef.current = null;
        }

        // Hide tooltip immediately when leaving the action slot
        if (consumableHideTimeoutRef.current) {
            clearTimeout(consumableHideTimeoutRef.current);
        }
        setShowTooltip(false);
        setTooltipItem(null);
    };

    const handleConsumableTooltipMouseEnter = () => {
        // Keep tooltip visible when hovering over it
        if (consumableHideTimeoutRef.current) {
            clearTimeout(consumableHideTimeoutRef.current);
            consumableHideTimeoutRef.current = null;
        }
    };

    const handleConsumableTooltipMouseLeave = () => {
        // Hide tooltip immediately when leaving the tooltip
        setShowTooltip(false);
        setTooltipItem(null);
    };

    // Equipment slot floating tooltip handlers (no full-screen modal / no cloudy overlay)
    const handleEquipmentSlotMouseEnter = (e, item, slotName) => {
        // Dismiss any open spell or consumable tooltip immediately
        if (spellHoverTimeoutRef.current) {
            clearTimeout(spellHoverTimeoutRef.current);
            spellHoverTimeoutRef.current = null;
        }
        setShowSpellTooltip(false);
        setTooltipSpell(null);
        setShowTooltip(false);
        setTooltipItem(null);

        const itemToDisplay = item || {
            isPlaceholder: true,
            name: slotName === 'mainHand' ? 'Main Hand Slot' : slotName === 'offHand' ? 'Off Hand Slot' : 'Ranged Slot',
            description: slotName === 'offHand' && isOffHandDisabled
                ? 'Off-hand is disabled while wielding a two-handed weapon.'
                : slotName === 'mainHand'
                ? 'Your primary weapon used for attacking. Click to view attack and combat options.'
                : slotName === 'offHand'
                ? 'Secondary weapons, shields, or magical focuses. Click to view defensive and off-hand options.'
                : 'Bows, crossbows, wands, or thrown weapons. Click to view ranged attack options.'
        };

        const rect = e?.currentTarget?.getBoundingClientRect?.() || {
            left: (e?.clientX || 100) - 24,
            width: 48,
            top: (e?.clientY || window.innerHeight - 80) - 24
        };
        const posX = (e?.clientX && e.clientX > 0) ? e.clientX : (rect.left + rect.width / 2);
        const posY = rect.top;

        setEquipmentMousePos({ x: posX, y: posY });
        setEquipmentTooltipItem(itemToDisplay);
    };

    const handleEquipmentSlotMouseMove = (e) => {
        if (e?.clientX && e?.clientY) {
            setEquipmentMousePos(prev => ({ x: e.clientX, y: prev.y }));
        }
    };

    const handleEquipmentSlotMouseLeave = () => {
        setEquipmentTooltipItem(null);
    };

    // Fanned action hover handlers for companion spellcard + weapon table
    const handleFanActionMouseEnter = (e, action, slotName) => {
        if (fanCloseTimerRef.current) {
            clearTimeout(fanCloseTimerRef.current);
            fanCloseTimerRef.current = null;
        }
        if (spellHoverTimeoutRef.current) {
            clearTimeout(spellHoverTimeoutRef.current);
            spellHoverTimeoutRef.current = null;
        }
        setShowSpellTooltip(false);
        setTooltipSpell(null);
        setEquipmentTooltipItem(null);

        const rect = e?.currentTarget?.getBoundingClientRect?.() || {
            left: (e?.clientX || 100) - 24,
            width: 48,
            top: (e?.clientY || window.innerHeight - 80) - 24
        };
        const posX = (e?.clientX && e.clientX > 0) ? e.clientX : (rect.left + rect.width / 2);
        const posY = rect.top;
        setFanCompanionPos({ x: posX, y: posY });
        setFanCompanion(prev => {
            if (prev?.isPinned && prev?.action?.id === action?.id) return prev;
            return {
                action,
                slotName,
                isPinned: false
            };
        });
    };

    // Explicit touch/keyboard access to the weapon table; never activates an ability.
    const handleViewWeaponTable = (e, slotName) => {
      const rect = e?.currentTarget?.getBoundingClientRect?.();
      if (fanCloseTimerRef.current) {
        clearTimeout(fanCloseTimerRef.current);
        fanCloseTimerRef.current = null;
      }
      if (rect) setFanCompanionPos({ x: rect.left + rect.width / 2, y: rect.top });
      setFanCompanion(prev => (prev && !prev.action && prev.slotName === slotName && prev.isPinned)
        ? null
        : { action: null, slotName, isPinned: true });
    };

    const scheduleCloseFanCompanion = () => {
        if (fanCloseTimerRef.current) {
            clearTimeout(fanCloseTimerRef.current);
        }
        fanCloseTimerRef.current = setTimeout(() => {
            setFanCompanion(prev => (prev?.isPinned ? prev : null));
        }, 220);
    };

    const cancelCloseFanCompanion = () => {
        if (fanCloseTimerRef.current) {
            clearTimeout(fanCloseTimerRef.current);
            fanCloseTimerRef.current = null;
        }
    };

    // The table always reflects what is equipped in the chosen hand right now (never a hover-time copy).
    const fanCompanionItem = fanCompanion ? (equipment?.[fanCompanion.slotName] || null) : null;

    // A different character must not inherit the previous character's open companion.
    useEffect(() => {
        setFanCompanion(null);
    }, [currentCharacterId]);

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                setFanCompanion(null);
                return;
            }
            // Keyboard route into the table: from a focused fan bubble, ArrowRight pins the companion and focuses the table.
            if (e.key === 'ArrowRight' && e.target?.closest?.('.action-fan-bubble')) {
                const table = document.querySelector('.fan-companion-weapontable .wst-body');
                if (table) {
                    e.preventDefault();
                    setFanCompanion(prev => prev ? ({ ...prev, isPinned: true }) : prev);
                    table.focus();
                }
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    // Spell tooltip handlers
    const handleSpellMouseEnter = (e, item) => {
        if (!item || item.type === 'consumable') {
            return;
        }

        // Dismiss any floating equipment tooltip when hovering an action bubble or slot
        setEquipmentTooltipItem(null);

        // Clear any existing timeouts
        if (spellHoverTimeoutRef.current) {
            clearTimeout(spellHoverTimeoutRef.current);
            spellHoverTimeoutRef.current = null;
        }
        if (spellHideTimeoutRef.current) {
            clearTimeout(spellHideTimeoutRef.current);
            spellHideTimeoutRef.current = null;
        }

        // Try to find the live grant spell or library spell first for the most up-to-date data
        const liveGrantSpell = isSignedGrantId(item.id)
            ? characterSpellsData?.allSpells?.find(s => s.id === item.id)
            : null;
        const librarySpell = spellLibrary?.spells?.find(s => s.id === item.id);

        // Use live grant / library spell if found, otherwise use the complete spell data stored in the action slot
        const spellToDisplay = liveGrantSpell || librarySpell || item;

        // Ensure we have valid spell data
        if (!spellToDisplay || !spellToDisplay.id) {
            return;
        }

        // Check if this action is from equipment fanout / weapon action
        const isWeaponAction = Boolean(
            item.source === 'weapon_discipline' ||
            item.source === 'weapon_quirk' ||
            item.id?.startsWith('mh_') ||
            item.id?.startsWith('oh_') ||
            item.id?.startsWith('ranged_') ||
            item.id?.startsWith('spec_') ||
            item.tags?.includes('weapon') ||
            item.tags?.includes('shield') ||
            item.tags?.includes('reaction')
        );

        const rect = e.currentTarget?.getBoundingClientRect?.() || {
            left: (e.clientX || 100) - 19,
            width: 38,
            top: (e.clientY || window.innerHeight - 80) - 19
        };
        const targetX = isWeaponAction ? (rect.left + rect.width / 2) : (e.clientX || rect.left + rect.width / 2);
        const targetY = isWeaponAction ? rect.top : (e.clientY || rect.top);

        // Set hover timeout: snappy 60ms for weapon bubbles, standard for action bar slots
        spellHoverTimeoutRef.current = setTimeout(() => {
            setIsEquipmentActionTooltip(isWeaponAction);
            setSpellTooltipPosition({ x: targetX, y: targetY });
            setTooltipSpell(health ? { ...spellToDisplay, casterHealth: { current: health.current, max: health.max } } : spellToDisplay);
            setShowSpellTooltip(true);
            spellHoverTimeoutRef.current = null;
        }, isWeaponAction ? 60 : 200);
    };

    const handleSpellMouseMove = (e, item) => {
        if (!item) return;

        // Weapon actions remain anchored to the bubble without mouse jitter
        if (item.source === 'weapon_discipline' || item.source === 'weapon_quirk' || item.id?.startsWith('spec_') || item.id?.startsWith('mh_') || item.id?.startsWith('oh_') || item.id?.startsWith('ranged_')) {
            return;
        }

        if (item.type !== 'spell') return;

        // Update tooltip position to follow the mouse cursor for regular action slots
        const mouseX = e.clientX;
        const mouseY = e.clientY;

        setSpellTooltipPosition({ x: mouseX, y: mouseY });
    };

    const handleSpellMouseLeave = () => {
        // Clear hover timeout
        if (spellHoverTimeoutRef.current) {
            clearTimeout(spellHoverTimeoutRef.current);
            spellHoverTimeoutRef.current = null;
        }

        if (spellHideTimeoutRef.current) {
            clearTimeout(spellHideTimeoutRef.current);
        }

        // 120ms hide delay prevents tooltip from glitching out when mouse transitions between bubble and card
        spellHideTimeoutRef.current = setTimeout(() => {
            setShowSpellTooltip(false);
            setTooltipSpell(null);
            setIsEquipmentActionTooltip(false);
            spellHideTimeoutRef.current = null;
        }, 120);
    };

    const handleSpellTooltipMouseEnter = () => {
        // Keep tooltip visible when hovering over it
        if (spellHideTimeoutRef.current) {
            clearTimeout(spellHideTimeoutRef.current);
            spellHideTimeoutRef.current = null;
        }
    };

    const handleSpellTooltipMouseLeave = () => {
        // Hide tooltip when leaving the tooltip card
        if (spellHideTimeoutRef.current) {
            clearTimeout(spellHideTimeoutRef.current);
            spellHideTimeoutRef.current = null;
        }
        setShowSpellTooltip(false);
        setTooltipSpell(null);
        setIsEquipmentActionTooltip(false);
    };

    // Shared slot cooldown start: the local manual path and, for P9 supported
    // spells, only the accepted receipt (never a pending approval).
    const startSlotCooldown = (slotIndex, item, cooldownType, cooldownValue, spellId) => {
        if (cooldownValue > 0 && cooldownType !== 'none' && typeof slotIndex === 'number') {
            cooldownTypesRef.current[slotIndex] = {
                type: cooldownType,
                value: cooldownValue,
                startTime: Date.now(),
                startRound: isInCombat ? round : null
            };
            
            if (cooldownType === 'turn_based') {
                const itemWithCooldown = { 
                    ...item, 
                    cooldown: cooldownValue,
                    maxCooldown: cooldownValue,
                    cooldownType: 'turn_based',
                    cooldownStartRound: isInCombat ? round : null
                };
                updateSlot(slotIndex, itemWithCooldown);
                setCooldownStore(slotIndex, {
                    expiresAt: null,
                    maxCooldown: cooldownValue,
                    cooldownType: 'turn_based',
                    spellId: item.id || spellId
                });
            } else if (cooldownType === 'real_time') {
                const endTime = Date.now() + (cooldownValue * 1000);
                const itemWithCooldown = { 
                    ...item, 
                    cooldown: cooldownValue,
                    maxCooldown: cooldownValue,
                    cooldownType: 'real_time',
                    cooldownEndTime: endTime
                };
                updateSlot(slotIndex, itemWithCooldown);
                setCooldownStore(slotIndex, {
                    expiresAt: endTime,
                    maxCooldown: cooldownValue,
                    cooldownType: 'real_time',
                    spellId: item.id || spellId
                });
                
                const timer = setInterval(() => {
                    updateActionSlots(currentSlots => {
                        const updatedSlots = [...currentSlots];
                        const slotItem = updatedSlots[slotIndex];
                        if (slotItem && slotItem.cooldownEndTime) {
                            const remaining = Math.max(0, Math.ceil((slotItem.cooldownEndTime - Date.now()) / 1000));
                            if (remaining > 0) {
                                updatedSlots[slotIndex] = {
                                    ...slotItem,
                                    cooldown: remaining
                                };
                            } else {
                                updatedSlots[slotIndex] = {
                                    ...slotItem,
                                    cooldown: 0,
                                    cooldownEndTime: undefined
                                };
                                clearInterval(timer);
                                delete cooldownTimersRef.current[slotIndex];
                                clearCooldownStore(slotIndex);
                            }
                        }
                        return updatedSlots;
                    });
                }, 1000);
                cooldownTimersRef.current[slotIndex] = timer;
            } else {
                const itemWithCooldown = { 
                    ...item, 
                    cooldown: cooldownValue,
                    maxCooldown: cooldownValue,
                    cooldownType 
                };
                updateSlot(slotIndex, itemWithCooldown);
            }
        }

    };

    // P9: cooldowns for supported spells start only from the accepted receipt.
    const p9CooldownRef = useRef(null);
    p9CooldownRef.current = (detail) => {
        const item = actionSlots[detail?.slotIndex];
        if (!item || item.id !== detail.spellId) return;
        startSlotCooldown(detail.slotIndex, item, detail.cooldown?.type, detail.cooldown?.value, detail.spellId);
    };
    useEffect(() => {
        const onAccepted = event => p9CooldownRef.current?.(event.detail);
        window.addEventListener('mythrill:p9-spell-accepted', onAccepted);
        return () => window.removeEventListener('mythrill:p9-spell-accepted', onAccepted);
    }, []);

    // Handle confirmed spell cast
    const handleSpellCastConfirm = () => {
        // P9: a supported spell in a shared room is never spent locally.
        if (spellToCast && isP9Routed(spellToCast)) {
            setShowSpellConfirmation(false);
            setSpellToCast(null);
            setSpellSlotIndex(null);
            return;
        }
        // P12C-B1 §3: an unsupported action in a shared room is manual — nothing is spent locally.
        if (spellToCast && postManualNotice(spellToCast, useCharacterStore.getState().name || 'Player')) {
            setShowSpellConfirmation(false);
            setSpellToCast(null);
            setSpellSlotIndex(null);
            return;
        }
        if (!spellToCast || spellSlotIndex === null) {
            setShowSpellConfirmation(false);
            setSpellToCast(null);
            setSpellSlotIndex(null);
            return;
        }

        const isEquipmentAction = spellSlotIndex === 'equipment-action';
        const item = isEquipmentAction ? spellToCast : actionSlots[spellSlotIndex];
        if (!item) {
            setShowSpellConfirmation(false);
            setSpellToCast(null);
            setSpellSlotIndex(null);
            return;
        }

        // Extract resource costs
        const resourceCost = spellToCast.resourceCost || {};
        const resourceValues = resourceCost.resourceValues || {};
        const manaCost = resourceValues.mana || resourceCost.mana || 0;
        const apCost = resourceCost.actionPoints || 0;
        
        // Managed Pyrofiend plans validate the pre-cast minimum independently
        // of ascension and apply the complete latched transition once.
        const infernoAscend = spellToCast.infernoAscend ?? resourceValues.inferno_ascend ?? 0;
        const infernoDescend = spellToCast.infernoDescend ?? resourceValues.inferno_descend ?? 0;
        const infernoRequired = spellToCast.infernoRequired ?? resourceValues.inferno_required ?? 0;

        // Generic class resource costs (Tension, Authority, Ancestral Resonance, …).
        // Chronarch Time Shards keep their dedicated time_shard_* fields.
        const genericCr = resourceCost.classResource || {};
        const genericCrType = genericCr.type;
        const genericCrCost = Number(genericCr.cost || 0);

        // Get fresh resource state
        const currentMana = useCharacterStore.getState().mana;
        const currentAP = useCharacterStore.getState().actionPoints;
        const currentClass = useCharacterStore.getState().class;
        const currentClassResource = normalizeManagedClassResource(useCharacterStore.getState().classResource, currentClass);
        const managedPlan = getManagedSpellResourcePlan(spellToCast, currentClassResource, currentClass);
        const usesGenericCr = !managedPlan.handled && genericCrCost !== 0 && !!genericCrType && genericCrType !== 'time_shards';
        if (managedPlan.handled && !managedPlan.affordable) return;

        // Check if player has enough resources (validation is now done in the popup, but double-check here)
        // Note: infernoAscend is NOT checked - it's a gain, not a requirement
        if (manaCost > 0 && currentMana.current < manaCost) {
            // Not enough mana to cast spell
            // Don't close popup - let it show the error
            return;
        }

        if (apCost > 0 && currentAP.current < apCost) {
            // Not enough action points to cast spell
            // Don't close popup - let it show the error
            return;
        }

        // Only check inferno_required - inferno_ascend does NOT block casting
        if (!managedPlan.handled && infernoRequired > 0 && (!currentClassResource || currentClassResource.current < infernoRequired)) {
            // Not enough Inferno required to cast spell
            // Don't close popup - let it show the error
            return;
        }

        // Generic class resource affordability (positive cost = spend, negative = gain)
        if (usesGenericCr && genericCrCost > 0 && (!currentClassResource || (currentClassResource.current || 0) < genericCrCost)) {
            // Not enough class resource to cast spell
            // Don't close popup - let it show the error
            return;
        }

        // Check Arcanoneer Elemental Spheres
        const isArcanoneer = !managedPlan.bank && currentClassResource && (currentClassResource.type === 'elementalSpheres' || Array.isArray(currentClassResource.spheres));
        const requiredSpheres = [];
        if (isArcanoneer) {
            if (Array.isArray(spellToCast._arcanoneerElements)) {
                spellToCast._arcanoneerElements.forEach(el => requiredSpheres.push(migrateBlockId(el)));
            } else if (Array.isArray(spellToCast.elements)) {
                spellToCast.elements.forEach(el => requiredSpheres.push(migrateBlockId(el)));
            } else if (Array.isArray(resourceCost.spheres)) {
                resourceCost.spheres.forEach(el => requiredSpheres.push(migrateBlockId(el)));
            } else if (resourceValues) {
                Object.entries(resourceValues).forEach(([k, v]) => {
                    if (k.endsWith('_sphere')) {
                        const elem = migrateBlockId(k.replace('_sphere', ''));
                        const cnt = Number(v) || 0;
                        for (let i = 0; i < cnt; i++) requiredSpheres.push(elem);
                    }
                });
            }

            if (requiredSpheres.length > 0) {
                const currentSpheres = Array.isArray(currentClassResource.spheres)
                    ? currentClassResource.spheres.map(migrateBlockId)
                    : [];
                const sphereBankCopy = [...currentSpheres];
                for (const req of requiredSpheres) {
                    const idx = sphereBankCopy.indexOf(req);
                    if (idx === -1) {
                        // Not enough spheres
                        return;
                    }
                    sphereBankCopy.splice(idx, 1);
                }
            }
        }

        // Apply resource costs - use updateResource with proper parameters
        if (manaCost > 0) {
            const newMana = Math.max(0, currentMana.current - manaCost);
            
            // Use updateResource - pass undefined for max to keep it unchanged
            updateResource('mana', newMana, undefined);
            
            // Sync to party store for HUD updates
            try {
                const usePartyStore = require('../../store/partyStore').default;
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            mana: {
                                current: newMana,
                                max: currentMana.max
                            }
                        }
                    });
                }
            } catch (error) {
                console.warn('Failed to sync mana to party store:', error);
            }
        }

        if (apCost > 0) {
            const newAP = Math.max(0, currentAP.current - apCost);
            
            // Use updateResource - pass undefined for max to keep it unchanged
            updateResource('actionPoints', newAP, undefined);
            
            // Sync to party store for HUD updates
            try {
                const usePartyStore = require('../../store/partyStore').default;
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            actionPoints: {
                                current: newAP,
                                max: currentAP.max
                            }
                        }
                    });
                }
            } catch (error) {
                console.warn('Failed to sync AP to party store:', error);
            }
        }

        // Apply class resource changes (Inferno)
        if (!managedPlan.handled && infernoAscend > 0 && currentClassResource) {
            const beforeInferno = currentClassResource.current;
            gainClassResource(infernoAscend);
            const afterInferno = Math.min(currentClassResource.max, beforeInferno + infernoAscend);
            
            // Sync to party store for HUD updates
            try {
                const usePartyStore = require('../../store/partyStore').default;
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember && currentMember.character?.classResource) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            classResource: {
                                ...currentMember.character.classResource,
                                current: afterInferno
                            }
                        }
                    });
                }
            } catch (error) {
                console.warn('Failed to sync Inferno to party store:', error);
            }
        }
        if (!managedPlan.handled && infernoDescend > 0 && currentClassResource) {
            const beforeInferno = currentClassResource.current;
            consumeClassResource(infernoDescend);
            const afterInferno = Math.max(0, beforeInferno - infernoDescend);
            
            // Sync to party store for HUD updates
            try {
                const usePartyStore = require('../../store/partyStore').default;
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember && currentMember.character?.classResource) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            classResource: {
                                ...currentMember.character.classResource,
                                current: afterInferno
                            }
                        }
                    });
                }
            } catch (error) {
                console.warn('Failed to sync Inferno to party store:', error);
            }
        }

        if (managedPlan.handled && currentClassResource) {
            if (managedPlan.transition === 'infernoVeil') {
                updateClassResource('debtCall', managedPlan.nextResource.debtCall);
                updateClassResource('current', managedPlan.nextResource.current);
            } else if (managedPlan.transition === 'shaper') {
                updateClassResource('current', managedPlan.nextResource.current);
                updateClassResource('bodyToll', managedPlan.nextResource.bodyToll);
                if (managedPlan.targetForm) updateClassResource('stance', managedPlan.targetForm);
            } else if (managedPlan.bank) updateClassResource(managedPlan.bank, managedPlan.nextResource[managedPlan.bank]);
            else {
                if (managedPlan.cost > 0) consumeClassResource(managedPlan.cost, managedPlan.resourceKey);
                if (managedPlan.gain > 0) gainClassResource(managedPlan.gain, managedPlan.resourceKey);
            }
            try {
                const usePartyStore = require('../../store/partyStore').default;
                const member = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (member) usePartyStore.getState().updatePartyMember('current-player', {
                    character: { ...member.character, classResource: useCharacterStore.getState().classResource }
                });
            } catch (error) {
                console.warn('Failed to sync managed class resource to party store:', error);
            }
        }

        // Apply generic class resource spend/gain (Tension, Authority, Resonance, …)
        if (usesGenericCr && currentClassResource) {
            const beforeCr = currentClassResource.current || 0;
            const maxCr = currentClassResource.max || beforeCr;
            if (genericCrCost > 0) {
                consumeClassResource(genericCrCost);
            } else {
                gainClassResource(-genericCrCost);
            }
            const afterCr = genericCrCost > 0
                ? Math.max(0, beforeCr - genericCrCost)
                : Math.min(maxCr, beforeCr - genericCrCost);

            // Sync to party store for HUD updates
            try {
                const usePartyStore = require('../../store/partyStore').default;
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember && currentMember.character?.classResource) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            classResource: {
                                ...currentMember.character.classResource,
                                current: afterCr
                            }
                        }
                    });
                }
            } catch (error) {
                console.warn('Failed to sync class resource to party store:', error);
            }
        }

        // Deduct Arcanoneer Elemental Spheres if applicable
        if (isArcanoneer && requiredSpheres.length > 0 && Array.isArray(currentClassResource.spheres)) {
            const nextSpheres = [...currentClassResource.spheres];
            requiredSpheres.forEach(req => {
                const idx = nextSpheres.indexOf(req);
                if (idx !== -1) nextSpheres.splice(idx, 1);
            });
            updateClassResource('spheres', nextSpheres);

            try {
                const usePartyStore = require('../../store/partyStore').default;
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember && currentMember.character?.classResource) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            classResource: {
                                ...currentMember.character.classResource,
                                spheres: nextSpheres
                            }
                        }
                    });
                }
            } catch (error) {
                console.warn('Failed to sync spheres to party store:', error);
            }
        }

        try {
            const gameStore = require('../../store/gameStore').default;
            const gameState = gameStore.getState();
            const characterStore = require('../../store/characterStore').default;
            const characterState = characterStore.getState();
            
            if (gameState.isInMultiplayer && gameState.multiplayerSocket && gameState.multiplayerSocket.connected) {
                const spellData = spellToCast;
                const spellId = spellData.id || item.id;
                const spellName = spellData.name || item.name || 'Unknown Spell';
                const casterId = characterState.currentCharacterId || characterState.id;
                
                gameState.multiplayerSocket.emit('spell_cast', {
                    spellId: spellId,
                    spellName: spellName,
                    casterId: casterId,
                    targetIds: [],
                    targetPositions: [],
                    effects: spellData.effects || [],
                    damage: spellData.damage || 0,
                    healing: spellData.healing || 0,
                    timestamp: Date.now()
                });
            }

            const cooldownConfig = spellToCast.cooldownConfig || {};
            const cooldownType = cooldownConfig.type || item.cooldownType || 'none';
            const cooldownValue = cooldownConfig.value || item.maxCooldown || 0;
            startSlotCooldown(spellSlotIndex, item, cooldownType, cooldownValue, spellToCast.id);

            setShowSpellConfirmation(false);
            setSpellToCast(null);
            setSpellSlotIndex(null);
        } catch (effectError) {
            console.error('Spell effect application failed, rolling back resource costs:', effectError);

            if (manaCost > 0) {
                updateResource('mana', currentMana.current, undefined);
                try {
                    const usePartyStore = require('../../store/partyStore').default;
                    const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                    if (currentMember) {
                        usePartyStore.getState().updatePartyMember('current-player', {
                            character: {
                                ...currentMember.character,
                                mana: { current: currentMana.current, max: currentMana.max }
                            }
                        });
                    }
                } catch (rollbackError) {
                    console.warn('Failed to rollback mana sync:', rollbackError);
                }
            }

            if (apCost > 0) {
                updateResource('actionPoints', currentAP.current, undefined);
                try {
                    const usePartyStore = require('../../store/partyStore').default;
                    const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                    if (currentMember) {
                        usePartyStore.getState().updatePartyMember('current-player', {
                            character: {
                                ...currentMember.character,
                                actionPoints: { current: currentAP.current, max: currentAP.max }
                            }
                        });
                    }
                } catch (rollbackError) {
                    console.warn('Failed to rollback AP sync:', rollbackError);
                }
            }

            if ((infernoAscend > 0 || infernoDescend > 0 || usesGenericCr) && currentClassResource) {
                updateResource('classResource', currentClassResource.current, currentClassResource.max);
                try {
                    const usePartyStore = require('../../store/partyStore').default;
                    const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                    if (currentMember && currentMember.character?.classResource) {
                        usePartyStore.getState().updatePartyMember('current-player', {
                            character: {
                                ...currentMember.character,
                                classResource: {
                                    ...currentMember.character.classResource,
                                    current: currentClassResource.current
                                }
                            }
                        });
                    }
                } catch (rollbackError) {
                    console.warn('Failed to rollback class resource sync:', rollbackError);
                }
            }
        }
    };

    // Handle cancelled spell cast
    const handleSpellCastCancel = () => {
        setShowSpellConfirmation(false);
        setSpellToCast(null);
        setSpellSlotIndex(null);
    };

    // Handle cooldown adjustment
    const handleCooldownAdjust = (newValue) => {
        if (cooldownMenuSlotIndex === null) return;

        const item = actionSlots[cooldownMenuSlotIndex];
        if (!item) return;

        const cooldownType = item.cooldownType || item.cooldownConfig?.type || 'none';
        
        const updatedItem = {
            ...item,
            cooldown: newValue,
            maxCooldown: newValue
        };

        if (cooldownType === 'real_time' && newValue > 0) {
            const endTime = Date.now() + (newValue * 1000);
            updatedItem.cooldownEndTime = endTime;
            setCooldownStore(cooldownMenuSlotIndex, {
                expiresAt: endTime,
                maxCooldown: newValue,
                cooldownType: 'real_time',
                spellId: item.id
            });
        } else if (cooldownType === 'turn_based' && newValue > 0) {
            setCooldownStore(cooldownMenuSlotIndex, {
                expiresAt: null,
                maxCooldown: newValue,
                cooldownType: 'turn_based',
                spellId: item.id
            });
        } else {
            clearCooldownStore(cooldownMenuSlotIndex);
        }

        updateSlot(cooldownMenuSlotIndex, updatedItem);
    };

    // Handle cooldown menu close
    const handleCooldownMenuClose = () => {
        setShowCooldownMenu(false);
        setCooldownMenuSlotIndex(null);
    };

    return (
        <>
            <div className="action-bar-assembly">
                {/* Left Elevated Wing: Main Hand */}
                <div className="action-bar-wing action-bar-wing-left">
                    <EquipmentActionSlot
                        slotName="mainHand"
                        item={equipment?.mainHand}
                        actions={mhActions}
                        isOpen={openEquipmentSlot === 'mainHand'}
                        isDisabled={false}
                        onToggleOpen={(slot) => {
                            setFanCompanion(null);
                            setOpenEquipmentSlot(prev => prev === slot ? null : slot);
                        }}
                        onActionClick={handleEquipmentActionClick}
                        onActionMouseEnter={(e, action) => handleFanActionMouseEnter(e, action, 'mainHand')}
                        onActionMouseLeave={scheduleCloseFanCompanion}
                        onActionFocus={(e, action) => handleFanActionMouseEnter(e, action, 'mainHand')}
                        onActionBlur={scheduleCloseFanCompanion}
                        onViewWeaponTable={handleViewWeaponTable}
                        onSlotMouseEnter={(e, item, slotName) => handleEquipmentSlotMouseEnter(e, item, slotName)}
                        onSlotMouseLeave={handleEquipmentSlotMouseLeave}
                        onSlotMouseMove={handleEquipmentSlotMouseMove}
                    />
                </div>

                <div className={`action-bar-container ${actionBarBg ? 'action-bar-has-asset' : ''}`} ref={actionBarContainerRef} style={actionBarBg ? {
                    backgroundImage: `url(${actionBarBg})`,
                    backgroundSize: '100% 100%',
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'center',
                } : undefined}>
                {equippedItemAbilities.length > 0 && (
                    <div className="action-bar-item-abilities" role="region" aria-label="Equipped item abilities">
                        {equippedItemAbilities.map(ability => (
                            <button
                                key={`${ability.slotName}:${ability.itemId}:${ability.id}`}
                                type="button"
                                className={`action-bar-item-ability-btn ${ability.revoked ? 'revoked' : ''}`}
                                disabled={ability.revoked}
                                title={`${ability.name} — ${ability.itemName} (${ability.slotLabel})`}
                                onClick={() => {
                                    const liveEquipment = normalizeEquipment(useCharacterStore.getState().equipment || rawEquipment);
                                    const itemCheck = evaluateEquippedItemEligibility({
                                        equipment: liveEquipment,
                                        grant: ability.itemGrant
                                    });
                                    if (!itemCheck.eligible) {
                                        useNotificationStore.getState()?.showWarning?.(itemCheck.reason, {
                                            title: 'Item Ability Unavailable',
                                            duration: 4000
                                        });
                                        return;
                                    }
                                    if (!routeSpellCast({ id: ability.id, name: ability.name }, {
                                        producer: 'hud-item',
                                        itemId: ability.itemId,
                                        itemGrant: ability.itemGrant
                                    })) {
                                        useNotificationStore.getState()?.showWarning?.(`${ability.name} is unavailable (check room admission and primary character attachment).`, {
                                            title: 'Item Ability Unavailable',
                                            duration: 4000
                                        });
                                    }
                                }}
                            >
                                <span className="item-ability-name">{ability.name}</span>
                                <span className="item-ability-source">{ability.slotLabel}: {ability.itemName}</span>
                            </button>
                        ))}
                    </div>
                )}
                <div className="action-bar">
                {actionSlots.map((item, index) => {
                    const isConsumable = item && item.type === 'consumable';
                    const quantity = isConsumable ? getItemQuantity(item.originalItemId) : 0;
                    const isOutOfStock = isConsumable && quantity === 0;
                    const rarityBorderColor = getRarityBorderColor(item);
                    const itemGrantCheck = item?.itemGrant
                        ? evaluateEquippedItemEligibility({ equipment, grant: item.itemGrant })
                        : null;
                    const isItemGrantIneligible = Boolean(itemGrantCheck && !itemGrantCheck.eligible);
                    const effectiveRoomId = gameRoomId || (currentRoomId !== 'global' ? currentRoomId : null);
                    const admission = item?.type === 'spell'
                        ? actionBarAdmissionState(item, authoredEntries, effectiveRoomId, { className: characterClass })
                        : null;
                    const admissionText = admissionAttentionText(admission);
                    const displayItemName = item ? (item.type === 'spell' ? getSpellDisplayName(item) : item.name) : null;

                    // Check if action is restricted due to combat
                    const isRestricted = isInCombat && item && (() => {
                        const currentCombatant = getCurrentCombatant();
                        return !currentCombatant || currentCombatant.name !== useCharacterStore.getState().name;
                    })();

                    return (
                        <div
                            key={index}
                            data-slot-index={index}
                            role="button"
                            tabIndex={0}
                            aria-label={displayItemName || `Empty action slot ${index + 1}`}
                            data-item-grant-ineligible={isItemGrantIneligible ? 'true' : undefined}
                            className={`action-slot ${item ? 'filled' : 'empty'} ${
                                item && item.cooldown > 0 ? 'on-cooldown' : ''
                            } ${isOutOfStock ? 'out-of-stock' : ''} ${
                                isRestricted ? 'combat-restricted' : ''
                            } ${isItemGrantIneligible ? 'item-grant-ineligible' : ''} ${
                                admission?.needsAttention ? 'needs-admission' : ''
                            } ${
                                dragOverSlot === index ? 'drag-over' : ''
                            }`}
                            style={{
                                ...(rarityBorderColor ? { borderColor: rarityBorderColor } : {}),
                                userSelect: 'none',
                                WebkitUserSelect: 'none',
                                MozUserSelect: 'none',
                                msUserSelect: 'none'
                            }}
                            onDragOver={(e) => handleDragOver(e, index)}
                            onDragLeave={handleDragLeave}
                            onDrop={(e) => handleDrop(e, index)}
                            onClick={(e) => { e.currentTarget.focus(); handleSlotClick(index, e); }}
                            onKeyDown={(e) => {
                                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                                    e.preventDefault(); e.stopPropagation(); handleSlotClick(index, e);
                                }
                            }}
                            onContextMenu={(e) => handleRightClick(e, index)}
                            onMouseEnter={(e) => {
                                if (item && item.type === 'consumable') {
                                    handleConsumableMouseEnter(e, item);
                                } else if (item && item.type === 'spell') {
                                    handleSpellMouseEnter(e, item);
                                }
                            }}
                            onMouseMove={(e) => {
                                if (item && item.type === 'consumable') {
                                    handleConsumableMouseMove(e, item);
                                } else if (item && item.type === 'spell') {
                                    handleSpellMouseMove(e, item);
                                }
                            }}
                            onMouseLeave={() => {
                                if (item && item.type === 'consumable') {
                                    handleConsumableMouseLeave();
                                } else if (item && item.type === 'spell') {
                                    handleSpellMouseLeave();
                                }
                            }}
                        >
                            {item && (
                                <>
                                    <div className="action-bar-icon">
                                        <img
                                            src={getSlotIcon(item)}
                                            alt={displayItemName || 'Action Item'}
                                            onLoad={() => {}}
                                            onError={(e) => {
                                                // Fallback to a default icon if the icon fails to load
                                                if (item.type === 'spell') {
                                                    e.target.src = getCustomIconUrl('Utility/Utility', 'abilities');
                                                } else {
                                                    e.target.src = getIconUrl('inv_potion_51', 'items');
                                                }
                                            }}
                                        />
                                </div>

                                {/* Cooldown overlay for spells */}
                                {item.cooldown > 0 && (
                                    <div className="cooldown-overlay">
                                        <div className="cooldown-text">
                                            {item.cooldownType === 'turn_based' 
                                                ? `${item.cooldown} turn${item.cooldown > 1 ? 's' : ''}`
                                                : item.cooldownType === 'real_time'
                                                ? (() => {
                                                    const seconds = item.cooldown;
                                                    const minutes = Math.floor(seconds / 60);
                                                    const remainingSeconds = seconds % 60;
                                                    return minutes > 0 
                                                        ? `${minutes}m ${remainingSeconds}s`
                                                        : `${seconds}s`;
                                                })()
                                                : item.cooldown
                                            }
                                        </div>
                                    </div>
                                )}

                                {/* Quantity display for consumables */}
                                {isConsumable && (
                                    <div className="quantity-display">
                                        {quantity}
                                    </div>
                                )}

                                {/* Saved admitted revision vs. the room's current one */}
                                {admission?.needsAttention && (
                                    <div
                                        className="action-slot-admission-attention"
                                        role="status"
                                        title={admissionText}
                                        aria-label={admissionText}
                                        data-admission-state={admission.reason || 'unavailable'}
                                    >
                                        <span className="action-slot-admission-sr">{admissionText}</span>
                                        <span className="action-slot-admission-mark" aria-hidden="true">!</span>
                                        {admission.current ? (
                                            <button
                                                type="button"
                                                className="action-slot-admission-select"
                                                aria-label={`Select currently admitted version ${admission.latestVersion} of ${displayItemName}`}
                                                onClick={(event) => {
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    updateSlot(index, slotWithAdmission(item, admission.current));
                                                }}
                                            >
                                                v{admission.latestVersion}
                                            </button>
                                        ) : (
                                            <span className="action-slot-admission-withdrawn">Withdrawn</span>
                                        )}
                                    </div>
                                )}

                                {/* Stale / Ineligible item-grant indicator */}
                                {isItemGrantIneligible && (
                                    <div
                                        className="item-grant-ineligible-badge"
                                        title={itemGrantCheck?.reason || 'Item unavailable'}
                                        aria-label="Item unavailable"
                                    >
                                        !
                                    </div>
                                )}
                            </>
                        )}
                        <div className="slot-number">{hotkeys[index] || (index + 1)}</div>
                    </div>
                    );
                })}
                </div>
            </div>

            {/* Right Elevated Wing: Off Hand & Ranged */}
            <div className="action-bar-wing action-bar-wing-right">
                <EquipmentActionSlot
                    slotName="offHand"
                    item={equipment?.offHand}
                    actions={ohActions}
                    isOpen={openEquipmentSlot === 'offHand'}
                    isDisabled={isOffHandDisabled}
                    onToggleOpen={(slot) => {
                        setFanCompanion(null);
                        setOpenEquipmentSlot(prev => prev === slot ? null : slot);
                    }}
                    onActionClick={handleEquipmentActionClick}
                    onActionMouseEnter={(e, action) => handleFanActionMouseEnter(e, action, 'offHand')}
                    onActionMouseLeave={scheduleCloseFanCompanion}
                    onActionFocus={(e, action) => handleFanActionMouseEnter(e, action, 'offHand')}
                    onActionBlur={scheduleCloseFanCompanion}
                    onViewWeaponTable={handleViewWeaponTable}
                    onSlotMouseEnter={(e, item, slotName) => handleEquipmentSlotMouseEnter(e, item, slotName)}
                    onSlotMouseLeave={handleEquipmentSlotMouseLeave}
                    onSlotMouseMove={handleEquipmentSlotMouseMove}
                />
                <EquipmentActionSlot
                    slotName="ranged"
                    item={equipment?.ranged}
                    actions={rangedActions}
                    isOpen={openEquipmentSlot === 'ranged'}
                    isDisabled={false}
                    onToggleOpen={(slot) => {
                        setFanCompanion(null);
                        setOpenEquipmentSlot(prev => prev === slot ? null : slot);
                    }}
                    onActionClick={handleEquipmentActionClick}
                    onActionMouseEnter={(e, action) => handleFanActionMouseEnter(e, action, 'ranged')}
                    onActionMouseLeave={scheduleCloseFanCompanion}
                    onActionFocus={(e, action) => handleFanActionMouseEnter(e, action, 'ranged')}
                    onActionBlur={scheduleCloseFanCompanion}
                    onViewWeaponTable={handleViewWeaponTable}
                    onSlotMouseEnter={(e, item, slotName) => handleEquipmentSlotMouseEnter(e, item, slotName)}
                    onSlotMouseLeave={handleEquipmentSlotMouseLeave}
                    onSlotMouseMove={handleEquipmentSlotMouseMove}
                />
            </div>
        </div>

            {/* Hotkey Assignment Popup */}
            {showHotkeyPopup && hotkeySlotIndex !== null && (
                <HotkeyAssignmentPopup
                    slotIndex={hotkeySlotIndex}
                    currentHotkey={hotkeys[hotkeySlotIndex]}
                    onAssign={handleHotkeyAssign}
                    onClose={handleHotkeyPopupClose}
                    actionBarRef={actionBarContainerRef}
                />
            )}

            {/* Floating Equipment Slot Tooltip - No Screen Dimming */}
            {equipmentTooltipItem && (
                <TooltipPortal>
                    <div
                        ref={equipmentTooltipRef}
                        className="equipment-slot-floating-tooltip"
                        style={{
                            position: 'fixed',
                            left: `${equipmentTooltipPos.x}px`,
                            top: `${equipmentTooltipPos.y}px`,
                            maxHeight: 'calc(100vh - 36px)',
                            overflowY: 'auto',
                            pointerEvents: 'none',
                            zIndex: 999999999
                        }}
                    >
                        {equipmentTooltipItem.isPlaceholder ? (
                            <div className="equipment-slot-helper-card">
                                <div className="helper-card-title">{equipmentTooltipItem.name}</div>
                                <div className="helper-card-desc">{equipmentTooltipItem.description}</div>
                            </div>
                        ) : (
                            <ItemTooltip item={equipmentTooltipItem} />
                        )}
                    </div>
                </TooltipPortal>
            )}

            {/* Consumable Tooltip - Fullscreen Modal Mode */}
            {showTooltip && tooltipItem && (
                ReactDOM.createPortal(
                    <div
                        className="spellbook-popup-overlay action-bar-consumable-tooltip"
                        onMouseEnter={handleConsumableTooltipMouseEnter}
                        onMouseLeave={handleConsumableTooltipMouseLeave}
                        style={{
                            position: 'fixed',
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            width: '100vw',
                            height: '100vh',
                            background: 'radial-gradient(circle at center, rgba(100, 100, 150, 0.4) 0%, rgba(0, 0, 0, 0.8) 100%)',
                            backdropFilter: 'blur(10px)',
                            WebkitBackdropFilter: 'blur(10px)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            zIndex: 9999, // Lower than action bar to keep it visible
                            cursor: 'default',
                            margin: 0,
                            padding: 0,
                            pointerEvents: 'none' // Allow clicks to pass through to action bar
                        }}
                    >
                        <div
                            className="spellbook-popup-content action-bar-consumable-content"
                            onMouseEnter={handleConsumableTooltipMouseEnter}
                            onMouseLeave={handleConsumableTooltipMouseLeave}
                            style={{
                                padding: '20px',
                                maxWidth: '600px',
                                width: '100%',
                                maxHeight: '90vh',
                                overflow: 'auto',
                                cursor: 'default',
                                pointerEvents: 'auto' // Re-enable pointer events for the item tooltip
                            }}
                        >
                            <div className="action-bar-item-tooltip-wrapper">
                                <ItemTooltip item={tooltipItem} />
                            </div>
                        </div>
                    </div>,
                    document.body
                )
            )}

            {/* Floating companion spellcard + weapon table shown when hovering/focusing fanned equipment actions */}
            {fanCompanion && (
                <TooltipPortal>
                    <div
                        ref={fanCompanionRef}
                        className="action-bar-fan-companion-overlay spell-tooltip-overlay"
                        style={{
                            position: 'fixed',
                            left: `${fanCompanionAdjPos.x}px`,
                            top: `${fanCompanionAdjPos.y}px`,
                            maxHeight: 'calc(100vh - 36px)',
                            overflowY: 'auto',
                            pointerEvents: 'auto',
                            zIndex: 2147483647
                        }}
                        onMouseEnter={cancelCloseFanCompanion}
                        onMouseLeave={scheduleCloseFanCompanion}
                        onFocus={cancelCloseFanCompanion}
                        onBlur={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget)) scheduleCloseFanCompanion();
                        }}
                        data-testid="fan-action-companion"
                    >
                        <div className="fan-companion-layout">
                            {fanCompanion.action && (
                            <div className="fan-companion-spellcard">
                                <UnifiedSpellCard
                                    spell={fanCompanion.action}
                                    variant="wizard"
                                    showActions={false}
                                    showDescription={true}
                                    showStats={true}
                                    showTags={true}
                                />
                            </div>
                            )}
                            {Boolean(fanCompanionItem) && (
                                <div className="fan-companion-weapontable">
                                    <WeaponSkillTable
                                        item={fanCompanionItem}
                                        slotName={fanCompanion.slotName}
                                        skillRanks={skillRanks}
                                        skillProgress={skillProgress}
                                        isPinned={fanCompanion.isPinned}
                                        onTogglePin={() => setFanCompanion(prev => prev ? ({ ...prev, isPinned: !prev.isPinned }) : null)}
                                        onClose={() => setFanCompanion(null)}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </TooltipPortal>
            )}

            {/* Spell Tooltip */}
            {showSpellTooltip && tooltipSpell && (
                <SpellTooltip
                    spell={tooltipSpell}
                    position={spellTooltipPosition}
                    onMouseEnter={handleSpellTooltipMouseEnter}
                    onMouseLeave={handleSpellTooltipMouseLeave}
                    fullscreenMode={!isEquipmentActionTooltip}
                    smartPositioning={true}
                />
            )}

            {/* Spell Cast Confirmation */}
            {showSpellConfirmation && spellToCast && (
                <SpellCastConfirmation
                    spell={spellToCast}
                    onConfirm={handleSpellCastConfirm}
                    onCancel={handleSpellCastCancel}
                />
            )}

            {/* Cooldown Adjustment Menu */}
            {showCooldownMenu && cooldownMenuSlotIndex !== null && actionSlots[cooldownMenuSlotIndex] && (
                <CooldownAdjustmentMenu
                    slotIndex={cooldownMenuSlotIndex}
                    item={actionSlots[cooldownMenuSlotIndex]}
                    onAdjust={handleCooldownAdjust}
                    onClose={handleCooldownMenuClose}
                    actionBarRef={actionBarContainerRef}
                />
            )}

            {/* Resource Overflow / Overheal Confirmation Modal — Calm TTRPG Manuscript Theme */}
            <ResourceOverflowModal
                isOpen={showOverhealModal && !!overhealData}
                data={overhealData}
                itemName={(() => {
                    const firstOverheal = Array.isArray(overhealData) ? overhealData[0] : overhealData;
                    const item = firstOverheal?.item;
                    if (!item) return null;
                    const inventoryItem = inventoryItems.find(invItem =>
                        invItem.originalItemId === item.originalItemId || 
                        invItem.id === item.originalItemId
                    );
                    return inventoryItem?.name || item?.name || null;
                })()}
                onCancel={() => {
                    const firstOverheal = Array.isArray(overhealData) ? overhealData[0] : overhealData;
                    // The Cap / Temporary / Cancel choice is collected before any room submission, so Cancel leaves
                    // the conditions, the resources and the item quantity exactly as they were.
                    overhealResumeRef.current = null;
                    overhealModesRef.current = {};
                    if (firstOverheal?.useKey) releaseHeld(firstOverheal.useKey);
                    if (firstOverheal?.item) releaseHeld(consumeKey(firstOverheal.item));
                    setShowOverhealModal(false);
                    setOverhealData(null);
                }}
                onCap={(resourceType) => applyResourceWithTemporary(false, resourceType)}
                onAddTemporary={(resourceType) => applyResourceWithTemporary(true, resourceType)}
                onCapAll={() => applyResourceWithTemporary(false, null)}
                onAddTemporaryAll={() => applyResourceWithTemporary(true, null)}
            />

            {/* Experience Bar - Below Action Bar */}
            <ExperienceBar currentXP={experience} />
        </>
    );
};

export default ActionBar;
