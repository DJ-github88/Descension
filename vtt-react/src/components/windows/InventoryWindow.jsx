import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import ReactDOM from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import useInventoryStore from '../../store/inventoryStore';
import useItemStore from '../../store/itemStore';
import useCharacterStore from '../../store/characterStore';
import useConditionStore from '../../store/conditionStore';
import useCraftingStore from '../../store/craftingStore';
import usePartyStore from '../../store/partyStore';
import useGameStore from '../../store/gameStore';
import useNotificationStore from '../../store/notificationStore';
import { applyItemConditions, postInventoryNotice, consumableNotUsedText, consumeKey, withConsumeLock, settleEarlierUse, sendRemainingRecords, markUseCompleted, isHeld, markHeld, releaseHeld, findActor, preserveAcceptedForReconciliation, planConsumableResources } from '../../services/consumableCondition';
import ItemTooltip from '../item-generation/ItemTooltip';
import TooltipPortal from '../tooltips/TooltipPortal';
import { useTooltipPosition } from '../common/useTooltipPosition';
import ContainerWindow from '../item-generation/ContainerWindow';
import UnlockContainerModal from '../item-generation/UnlockContainerModal';
import UnifiedCurrencyWithdrawModal from './UnifiedCurrencyWithdrawModal';
import EquipmentContextMenu from '../equipment/EquipmentContextMenu';
import DurabilityAdjustModal from '../item-generation/DurabilityAdjustModal';
import { RARITY_COLORS } from '../../constants/itemConstants';
import { getCompatibleSlots, validateEquipment } from '../../utils/equipmentUtils';
import { getInventoryGridDimensions } from '../../utils/characterUtils';
import Button from '../common/Button';
import ResourceOverflowModal from '../common/ResourceOverflowModal';
import InventoryShareToggle from './InventoryShareToggle';
import UnifiedContextMenu from '../level-editor/UnifiedContextMenu';
import ItemAbilityAccess from '../item-generation/ItemAbilityAccess';
import { ownedAbilityItems } from '../../services/itemAuthoredAbility';
import { getIconUrl } from '../../utils/assetManager';
import { setOrbDragImage } from '../../utils/itemDragUtils';
import {
    collectBuffEffects,
    collectDebuffEffects,
    extractConsumableDuration,
    syncResourceToAll
} from '../../utils/consumableUtils';
import {
    getShapeBounds,
    isCellOccupied as isShapeCellOccupied,
    createRectangularShape,
    getOccupiedCells,
    rotateShape,
} from '../../utils/itemShapeUtils';

// Default grid size as fallback
const DEFAULT_GRID_SIZE = {
    WIDTH: 15,
    HEIGHT: 5,
    NORMAL_SECTION: 5,
    ENCUMBERED_SECTION: 5,
    OVERENCUMBERED_SECTION: 5
};

// Helper function to get quality color - WoW-style colors
const getQualityColor = (quality, rarity) => {
    // Check for both quality and rarity properties
    const itemQuality = quality || rarity || 'common';
    const qualityLower = itemQuality.toLowerCase();
    
    // WoW-style quality border colors
    const qualityBorderColors = {
        poor: '#9d9d9d',
        common: '#ffffff',
        uncommon: '#4a934a',
        rare: '#0070dd',
        epic: '#a335ee',
        legendary: '#ff8000',
        artifact: '#e6cc80'
    };
    return qualityBorderColors[qualityLower] || qualityBorderColors.common;
};

// Helper function to get display name (custom name or original name)
const getDisplayName = (item) => {
    return item.customName || item.name;
};

const ENCUMBRANCE_RULES = {
    normal: {
        title: 'Unburdened Load',
        tier: 'Standard Capacity',
        range: 'Columns I – IV (Slots 1–4)',
        icon: 'fas fa-feather-pointed',
        badge: 'Safe Capacity',
        summary: 'Your pack is balanced and comfortably stowed. You move with complete swiftness and agility.',
        rules: [
            { label: 'Movement Speed', value: '100% (No penalty)', positive: true, icon: 'fas fa-person-running' },
            { label: 'Combat & Attributes', value: 'Full effectiveness', positive: true, icon: 'fas fa-shield-halved' },
            { label: 'Ability Checks', value: 'Unimpeded rolls', positive: true, icon: 'fas fa-dice-d20' }
        ],
        mechanicNote: 'Items confined within columns 1–4 cause zero movement or stat penalties.'
    },
    encumbered: {
        title: 'Heavy Load',
        tier: 'Encumbered Tier',
        range: 'Columns V – VIII (Slots 5–8)',
        icon: 'fas fa-weight-hanging',
        badge: 'Cautionary Weight',
        summary: 'Carrying gear in this zone tests your endurance. Excess bulk begins to sap your quickness.',
        rules: [
            { label: 'Movement Speed', value: '-25% base speed', positive: false, icon: 'fas fa-person-running' },
            { label: 'General Attributes', value: '-5% to most stats', positive: false, icon: 'fas fa-arrow-trend-down' },
            { label: 'STR & CON', value: '+5% physical strain', positive: true, icon: 'fas fa-dumbbell' }
        ],
        mechanicNote: 'Triggered when any part of an item occupies columns 5 through 8.'
    },
    overencumbered: {
        title: 'Critical Burden',
        tier: 'Overencumbered Tier',
        range: 'Columns IX – XII (Slots 9–12)',
        icon: 'fas fa-triangle-exclamation',
        badge: 'Severe Hindrance',
        summary: 'Extreme gear overload severely hampers movement and battle readiness, making defense nearly impossible.',
        rules: [
            { label: 'Movement Speed', value: '-75% base speed', positive: false, icon: 'fas fa-person-running' },
            { label: 'General Attributes', value: '-15% to most stats', positive: false, icon: 'fas fa-arrow-trend-down' },
            { label: 'STR & CON', value: '+15% sheer resistance', positive: true, icon: 'fas fa-dumbbell' },
            { label: 'Physical Checks', value: 'Disadvantage on attacks & checks', positive: false, icon: 'fas fa-dice-d20' }
        ],
        mechanicNote: 'Triggered when any part of an item extends into columns 9 through 12.'
    }
};

const InventoryWindow = memo(() => {
    // Force refresh mechanism
    const [refreshKey, setRefreshKey] = useState(0);

    // Get character stats for dynamic grid sizing
    const { stats, derivedStats, equipmentBonuses } = useCharacterStore(useShallow((state) => ({
        stats: state.stats,
        derivedStats: state.derivedStats,
        equipmentBonuses: state.equipmentBonuses
    })));

    // Calculate current grid size based on carrying capacity - make it reactive
    const GRID_SIZE = useMemo(() => {
        if (derivedStats && derivedStats.carryingCapacity) {
            const gridDimensions = getInventoryGridDimensions(derivedStats.carryingCapacity);
            return gridDimensions;
        }
        // Using default grid size - no carrying capacity found (log removed for performance)
        return DEFAULT_GRID_SIZE;
    }, [derivedStats?.carryingCapacity, stats.strength, equipmentBonuses?.str]);

    // Force re-render when stats change
    useEffect(() => {
        // Character stats changed, updating inventory grid (log removed for performance)
        setRefreshKey(prev => prev + 1);
    }, [stats.strength, derivedStats?.carryingCapacity, equipmentBonuses?.str]);

    // Listen for inventory updates
    useEffect(() => {
        // Subscribe to inventory store changes
        const unsubscribe = useInventoryStore.subscribe(
            (state) => state.items,
            (items) => {
                setRefreshKey(prev => prev + 1);
            }
        );

        // Listen for custom inventory-updated events
        const handleInventoryUpdated = (event) => {
            setRefreshKey(prev => prev + 1);
        };

        window.addEventListener('inventory-updated', handleInventoryUpdated);

        return () => {
            unsubscribe();
            window.removeEventListener('inventory-updated', handleInventoryUpdated);
        };
    }, []);

    // Subscribe to inventory store with a selector function to ensure re-renders
    const {
        currency,
        items,
        encumbranceState,
        updateCurrency,
        addItem,
        addItemFromLibrary,
        removeItem,
        splitStack,
        rotateItem
    } = useInventoryStore(useShallow((state) => ({
        currency: state.currency,
        items: state.items,
        encumbranceState: state.encumbranceState,
        updateCurrency: state.updateCurrency,
        addItem: state.addItem,
        addItemFromLibrary: state.addItemFromLibrary,
        removeItem: state.removeItem,
        splitStack: state.splitStack,
        rotateItem: state.rotateItem
    })));

    const { items: itemStoreItems } = useItemStore(useShallow((state) => ({
        items: state.items
    })));

    // Character store for equipment management and resource updates
    const {
        equipItem,
        equipment: wornEquipment
    } = useCharacterStore(useShallow((state) => ({
        equipItem: state.equipItem,
        equipment: state.equipment,
        updateResource: state.updateResource,
        health: state.health,
        mana: state.mana,
        actionPoints: state.actionPoints,
        tempHealth: state.tempHealth || 0,
        tempMana: state.tempMana || 0,
        tempActionPoints: state.tempActionPoints || 0,
        updateTempResource: state.updateTempResource
    })));

    // Backpack plus worn instances carrying an item ability (equipping moves the same instance out of `items`)
    const abilityItems = ownedAbilityItems(items, wornEquipment);

    // Crafting store for learning recipes
    const { learnRecipe } = useCraftingStore(useShallow((state) => ({
        learnRecipe: state.learnRecipe
    })));

    // Condition store for consumable effects
    const { addCondition } = useConditionStore(useShallow((state) => ({
        addCondition: state.addCondition
    })));

    // Use local state for open containers instead of the item store
    const [localOpenContainers, setLocalOpenContainers] = useState(new Set());

    const [] = useState(false);
    const [contextMenu, setContextMenu] = useState({ visible: false, x: 0, y: 0, itemId: null });
    const [equipmentContextMenu, setEquipmentContextMenu] = useState({ visible: false, x: 0, y: 0, item: null });
    const [durabilityModalItem, setDurabilityModalItem] = useState(null);
    const [showItemTooltip, setShowItemTooltip] = useState({ visible: false, itemId: null });
    const [itemActionPanel, setItemActionPanel] = useState({ visible: false, itemId: null, anchorRect: null });
    const [mousePosition, setMousePosition] = useState({ x: 0, y: 0 });
    const { adjustedPosition, tooltipRef } = useTooltipPosition(mousePosition, showItemTooltip.visible, { estimateHeight: 460, estimateWidth: 340 });
    
    // Encumbrance section header tooltip state
    const [sectionHeaderTooltip, setSectionHeaderTooltip] = useState({ visible: false, type: null });
    const [sectionHeaderMousePos, setSectionHeaderMousePos] = useState({ x: 0, y: 0 });
    const { adjustedPosition: sectionTooltipAdjustedPos, tooltipRef: sectionTooltipRef } = useTooltipPosition(
        sectionHeaderMousePos,
        sectionHeaderTooltip.visible,
        { offsetX: 14, offsetY: 18, estimateWidth: 320, estimateHeight: 260 }
    );

    const [totalWeight, setTotalWeight] = useState({ normal: 0, encumbered: 0, overencumbered: 0, total: 0 });
    const [draggedItem, setDraggedItem] = useState(null);
    const [selectedItemId, setSelectedItemId] = useState(null);
    const [showUnlockModal, setShowUnlockModal] = useState(false);
    const [containerToUnlock, setContainerToUnlock] = useState(null);
    const [showCurrencyWithdrawModal, setShowCurrencyWithdrawModal] = useState(false);
    const [showRenameModal, setShowRenameModal] = useState(false);
    const [itemToRename, setItemToRename] = useState(null);
    const [showSplitStackModal, setShowSplitStackModal] = useState(false);
    const [itemToSplit, setItemToSplit] = useState(null);
    
    // Overheal modal state
    const [showOverhealModal, setShowOverhealModal] = useState(false);
    const [overhealData, setOverhealData] = useState(null); // { resourceType, amount, currentValue, maxValue, item }
    // The Cap / Temporary / Cancel choice is collected before any room submission.
    const overhealResumeRef = useRef(null);
    const overhealModesRef = useRef({});
    
    // Mobile detection
    const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
    
    useEffect(() => {
        const handleResize = () => {
            setIsMobile(window.innerWidth <= 768);
        };
        
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Touch-drag state for mobile (long-press to drag, quick tap to open popup)
    const [touchDragState, setTouchDragState] = useState({
        isDragging: false,
        pendingLongPress: false,
        item: null,
        currentX: 0,
        currentY: 0,
        startX: 0,
        startY: 0,
        highlightedCells: []
    });
    const longPressTimerRef = useRef(null);
    const touchHandledRef = useRef(false);
    const TOUCH_DRAG_LONG_PRESS_MS = 500;
    const TOUCH_DRAG_MOVE_THRESHOLD = 12;


    // Refs

    // Removed excessive re-rendering logic for better performance

    // Calculate item counts in each section
    useEffect(() => {
        let normalCount = 0;
        let encumberedCount = 0;
        let overencumberedCount = 0;

        items.forEach(item => {
            const col = item.position.col;
            if (col < GRID_SIZE.NORMAL_SECTION) {
                normalCount++;
            } else if (col < GRID_SIZE.NORMAL_SECTION + GRID_SIZE.ENCUMBERED_SECTION) {
                encumberedCount++;
            } else {
                overencumberedCount++;
            }
        });

        setTotalWeight({
            normal: normalCount,
            encumbered: encumberedCount,
            overencumbered: overencumberedCount,
            total: items.length
        });
    }, [items, GRID_SIZE.NORMAL_SECTION, GRID_SIZE.ENCUMBERED_SECTION]);

    // Monitor localOpenContainers changes
    useEffect(() => {
        // Container state changed - no debug logging needed
    }, [localOpenContainers]);


    // Add keyboard shortcut for Escape key to close context menu
    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setSelectedItemId(null);
                setContextMenu({ visible: false });
                setEquipmentContextMenu({ visible: false });
                setItemActionPanel({ visible: false, itemId: null, anchorRect: null });
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    // Show the click-to-open action panel for an item (mobile-friendly)
    const handleItemActionClick = (e, itemId) => {
        // Find the inventory cell this item lives in to position the panel
        const cellEl = e.currentTarget.closest('.inventory-cell');
        if (!cellEl) return;
        const rect = cellEl.getBoundingClientRect();
        setSelectedItemId(itemId);
        setItemActionPanel({ visible: true, itemId, anchorRect: rect });
    };

    // Open action panel for a specific item (used by touch quick-tap fallback)
    const openItemActionPanel = (item) => {
        if (!item || !item.position) return;
        const cellEl = document.querySelector(
            `.inventory-cell[data-row="${item.position.row}"][data-col="${item.position.col}"]`
        );
        if (!cellEl) return;
        const rect = cellEl.getBoundingClientRect();
        setSelectedItemId(item.id);
        setItemActionPanel({ visible: true, itemId: item.id, anchorRect: rect });
    };

    // Highlight inventory cells for a touch-dragged item
    const highlightTouchDragCells = (item, row, col) => {
        document.querySelectorAll('.inventory-cell').forEach(cell => {
            cell.classList.remove('drag-over', 'drag-invalid');
        });
        if (!item || isNaN(row) || isNaN(col)) return;
        const tempItem = { ...item, position: { row, col } };
        const occupiedCells = getItemOccupiedCells(tempItem);
        const isValid = isValidPosition(
            items.filter(i => i.id !== item.id),
            row,
            col,
            item,
            item.id
        );
        occupiedCells.forEach(cellId => {
            const cellElement = document.querySelector(
                `.inventory-cell[data-row="${cellId.split('-')[0]}"][data-col="${cellId.split('-')[1]}"]`
            );
            if (cellElement) {
                cellElement.classList.add(isValid ? 'drag-over' : 'drag-invalid');
            }
        });
    };

    const clearTouchDragHighlights = () => {
        document.querySelectorAll('.inventory-cell').forEach(cell => {
            cell.classList.remove('drag-over', 'drag-invalid');
        });
    };

    // Mobile touch handlers: drag items around naturally or tap to inspect
    const handleItemTouchStart = (e, item) => {
        const touch = e.touches[0];
        if (!touch) return;

        touchHandledRef.current = false;
        setTouchDragState({
            isDragging: false,
            pendingLongPress: true,
            item,
            startX: touch.clientX,
            startY: touch.clientY,
            currentX: touch.clientX,
            currentY: touch.clientY,
            highlightedCells: []
        });

        longPressTimerRef.current = setTimeout(() => {
            setTouchDragState(prev => ({
                ...prev,
                pendingLongPress: false,
                isDragging: true
            }));
            setDraggedItem(item);
            window.isDraggingItem = true;
            window.draggedItemInfo = {
                item,
                width: item.width || 1,
                height: item.height || 1,
                rotation: item.rotation || 0
            };
            if (navigator.vibrate) {
                try { navigator.vibrate(30); } catch (err) {}
            }
        }, 150);
    };

    const handleItemTouchMove = (e) => {
        if (!touchDragState.pendingLongPress && !touchDragState.isDragging) return;

        const touch = e.touches[0];
        if (!touch) return;

        const dx = touch.clientX - touchDragState.startX;
        const dy = touch.clientY - touchDragState.startY;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (touchDragState.pendingLongPress) {
            if (distance > TOUCH_DRAG_MOVE_THRESHOLD) {
                // If user starts moving finger, start dragging immediately!
                clearTimeout(longPressTimerRef.current);
                setTouchDragState(prev => ({
                    ...prev,
                    pendingLongPress: false,
                    isDragging: true,
                    currentX: touch.clientX,
                    currentY: touch.clientY
                }));
                setDraggedItem(touchDragState.item);
                window.isDraggingItem = true;
                window.draggedItemInfo = {
                    item: touchDragState.item,
                    width: touchDragState.item.width || 1,
                    height: touchDragState.item.height || 1,
                    rotation: touchDragState.item.rotation || 0
                };
                if (navigator.vibrate) {
                    try { navigator.vibrate(30); } catch (err) {}
                }
            }
            return;
        }

        if (touchDragState.isDragging) {
            e.preventDefault();
            setTouchDragState(prev => ({
                ...prev,
                currentX: touch.clientX,
                currentY: touch.clientY
            }));

            const element = document.elementFromPoint(touch.clientX, touch.clientY);
            const cellEl = element?.closest('.inventory-cell');
            if (cellEl) {
                const row = parseInt(cellEl.dataset.row);
                const col = parseInt(cellEl.dataset.col);
                highlightTouchDragCells(touchDragState.item, row, col);
            } else {
                clearTouchDragHighlights();
            }

            // Visual feedback when dragged over action bar slots
            const targetSlotEl = element?.closest('.spell-action-slot, .action-slot');
            document.querySelectorAll('.spell-action-slot.drag-over, .action-slot.drag-over').forEach(el => {
                if (el !== targetSlotEl) el.classList.remove('drag-over');
            });
            if (targetSlotEl) {
                targetSlotEl.classList.add('drag-over');
            }
        }
    };

    const handleItemTouchEnd = (e) => {
        if (touchDragState.pendingLongPress) {
            // Quick tap -> open popup
            clearTimeout(longPressTimerRef.current);
            touchHandledRef.current = true;
            setTouchDragState({
                isDragging: false,
                pendingLongPress: false,
                item: null,
                startX: 0,
                startY: 0,
                currentX: 0,
                currentY: 0,
                highlightedCells: []
            });
            if (touchDragState.item) {
                openItemActionPanel(touchDragState.item);
            }
            return;
        }

        if (touchDragState.isDragging && touchDragState.item) {
            const touch = e.changedTouches[0];
            const element = touch
                ? document.elementFromPoint(touch.clientX, touch.clientY)
                : null;

            // Clear any action bar drag-over highlights
            document.querySelectorAll('.spell-action-slot.drag-over, .action-slot.drag-over').forEach(el => {
                el.classList.remove('drag-over');
            });

            const spellSlotEl = element?.closest('.spell-action-slot');
            const actionSlotEl = element?.closest('.action-slot');
            const cellEl = element?.closest('.inventory-cell');

            if (spellSlotEl) {
                const slotIndex = parseInt(spellSlotEl.dataset.slotIndex);
                if (!isNaN(slotIndex) && (touchDragState.item.type === 'consumable' || touchDragState.item.isConsumable)) {
                    window.dispatchEvent(new CustomEvent('spell-action-bar-assign-item', {
                        detail: { slotIndex, item: touchDragState.item }
                    }));
                }
            } else if (actionSlotEl) {
                const slotIndex = parseInt(actionSlotEl.dataset.slotIndex);
                if (!isNaN(slotIndex) && (touchDragState.item.type === 'consumable' || touchDragState.item.isConsumable)) {
                    window.dispatchEvent(new CustomEvent('action-bar-assign-item', {
                        detail: { slotIndex, item: touchDragState.item }
                    }));
                }
            } else if (cellEl) {
                const row = parseInt(cellEl.dataset.row);
                const col = parseInt(cellEl.dataset.col);
                if (!isNaN(row) && !isNaN(col)) {
                    useInventoryStore.getState().moveItem(touchDragState.item.id, { row, col });
                }
            }
            clearTouchDragHighlights();
            setDraggedItem(null);
            window.isDraggingItem = false;
            window.draggedItemInfo = null;
        }

        clearTimeout(longPressTimerRef.current);
        setTouchDragState({
            isDragging: false,
            pendingLongPress: false,
            item: null,
            startX: 0,
            startY: 0,
            currentX: 0,
            currentY: 0,
            highlightedCells: []
        });
    };

    const handleItemTouchCancel = () => {
        clearTimeout(longPressTimerRef.current);
        document.querySelectorAll('.spell-action-slot.drag-over, .action-slot.drag-over').forEach(el => {
            el.classList.remove('drag-over');
        });
        clearTouchDragHighlights();
        setDraggedItem(null);
        window.isDraggingItem = false;
        window.draggedItemInfo = null;
        setTouchDragState({
            isDragging: false,
            pendingLongPress: false,
            item: null,
            startX: 0,
            startY: 0,
            currentX: 0,
            currentY: 0,
            highlightedCells: []
        });
    };

    // Handle context menu for items
    const handleItemContextMenu = (e, itemId) => {
        e.preventDefault();

        // Get mouse position
        const x = e.pageX || e.clientX;
        const y = e.pageY || e.clientY;

        // Get viewport dimensions
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // Estimate context menu dimensions
        const menuWidth = 200;
        const menuHeight = 150;

        // Calculate position to ensure context menu stays within viewport
        // Start by positioning directly at cursor
        let posX = x;
        let posY = y;

        // Adjust if menu would go off right edge
        if (posX + menuWidth > viewportWidth) {
            posX = Math.max(0, x - menuWidth);
        }

        // Adjust if menu would go off bottom edge
        if (posY + menuHeight > viewportHeight) {
            posY = Math.max(0, y - menuHeight);
        }

        // Position the context menu directly at the mouse cursor
        setContextMenu({
            visible: true,
            x: posX,
            y: posY,
            itemId
        });
    };

    // Handle item tooltip (simplified to match character sheet pattern)
    const handleItemMouseEnter = (e, itemId) => {
        // On mobile we only show the action popup, not the hover tooltip
        if (isMobile) return;
        setShowItemTooltip({ visible: true, itemId });
        setMousePosition({ x: e.clientX, y: e.clientY });
    };

    // Handle mouse move on item to update tooltip position
    const handleItemMouseMove = (e, itemId) => {
        if (showItemTooltip.visible && showItemTooltip.itemId === itemId) {
            setMousePosition({ x: e.clientX, y: e.clientY });
        }
    };

    const handleItemMouseLeave = () => {
        setShowItemTooltip({ visible: false });
    };

    // Handle equipment context menu
    const handleEquipmentContextMenu = (e, item) => {
        e.preventDefault();
        e.stopPropagation();

        // Check if item can be equipped
        const compatibleSlots = getCompatibleSlots(item);
        if (compatibleSlots.length === 0) {
            return; // Don't show menu for non-equippable items
        }

        // Calculate position to ensure menu stays within viewport
        const x = Math.min(e.clientX, window.innerWidth - 250);
        const y = Math.min(e.clientY, window.innerHeight - 200);

        setEquipmentContextMenu({
            visible: true,
            x,
            y,
            item
        });
    };

    // Handle equipping an item
    const handleEquipItem = (slotName, itemToEquip = null) => {
        const item = itemToEquip || equipmentContextMenu.item;
        if (!item) return;

        try {
            const currentEquipment = useCharacterStore.getState().equipment || {};
            const prevEquipmentSnapshot = { ...currentEquipment };
            const validation = validateEquipment(item, slotName, currentEquipment);
            if (!validation.isValid) {
                console.warn('Cannot equip item:', validation.reason);
                useNotificationStore.getState()?.showWarning?.(validation.reason || 'Cannot equip this item in that slot.', {
                    title: 'Cannot Equip',
                    duration: 4000
                });
                return;
            }

            // Equip the item to the character
            const result = equipItem(item, slotName);
            if (!result || result.blocked || result.success === false || !result.equipmentItem) {
                if (result?.reason) {
                    useNotificationStore.getState()?.showWarning?.(result.reason, {
                        title: 'Cannot Equip',
                        duration: 4000
                    });
                }
                return;
            }

            // Remove the item from inventory
            removeItem(item.id);

            // Handle items returned from two-handed weapon conflicts or swapped slots
            if (result && result.itemsToReturn && result.itemsToReturn.length > 0) {
                const addedReturned = [];
                for (const returnedItem of result.itemsToReturn) {
                    const added = addItem(returnedItem);
                    if (added === false || (added && typeof added === 'object' && added.success === false)) {
                        addedReturned.forEach(id => { if (id) removeItem(id); });
                        addItem(item);
                        const charState = useCharacterStore.getState();
                        if (typeof charState.updateEquipment === 'function') {
                            const restoreSlots = new Set([slotName, ...Object.keys(prevEquipmentSnapshot)]);
                            restoreSlots.forEach(slotKey => {
                                charState.updateEquipment(slotKey, prevEquipmentSnapshot[slotKey] || null);
                            });
                        }
                        useNotificationStore.getState()?.showWarning?.('Your inventory is full; replaced equipment could not be returned to your pack.', {
                            title: 'Inventory Full',
                            duration: 4000
                        });
                        return;
                    }
                    addedReturned.push(typeof added === 'string' ? added : (added?.itemId || returnedItem.id));
                }
            }
        } catch (error) {
            console.error('Error equipping item:', error);
        }
    };

    // Handle renaming an item
    const handleRenameItem = () => {
        const input = document.getElementById('rename-input');
        if (!input || !itemToRename) return;

        const newName = input.value.trim();
        if (!newName) return; // Don't allow empty names

        // Update the item in the inventory store
        useInventoryStore.getState().updateItem(itemToRename.id, {
            customName: newName
        });

        // Close the modal
        setShowRenameModal(false);
        setItemToRename(null);
    };

    // Handle splitting a stack
    const handleSplitStack = () => {
        const input = document.getElementById('split-quantity-input');
        if (!input || !itemToSplit) return;

        const quantity = parseInt(input.value, 10);
        if (isNaN(quantity) || quantity <= 0 || quantity >= itemToSplit.quantity) {
            return; // Invalid quantity
        }

        // Split the stack
        splitStack(itemToSplit.id, quantity);

        // Close the modal
        setShowSplitStackModal(false);
        setItemToSplit(null);
    };

    // Apply resource adjustment with overheal detection
    const applyResourceAdjustmentWithOverheal = useCallback((resourceType, amount, item, options = {}) => {
        const { overhealModes = null } = options;
        // Get FRESH values from store to avoid stale closure issues
        const charState = useCharacterStore.getState();
        const resourceMap = {
            'health': charState.health,
            'mana': charState.mana,
            'actionPoints': charState.actionPoints
        };
        
        const currentResource = resourceMap[resourceType];
        if (!currentResource) {
            console.warn(`[Consumable] No resource found for type: ${resourceType}`);
            return false;
        }
        
        const currentValue = currentResource.current || 0;
        const maxValue = currentResource.max || 0;
        const newValue = currentValue + amount;
        
        console.log(`[Consumable] ${resourceType}: current=${currentValue}, max=${maxValue}, restore=${amount}, new=${newValue}`);
        
        // Check for overheal (positive adjustment that would exceed max)
        if (amount > 0 && newValue > maxValue && maxValue > 0) {
            const overhealAmount = newValue - maxValue;
            const tempMap = {
                'health': charState.tempHealth || 0,
                'mana': charState.tempMana || 0,
                'actionPoints': charState.tempActionPoints || 0
            };
            const currentTemp = tempMap[resourceType] || 0;
            const mode = overhealModes?.[resourceType];
            if (mode) {
                // The player already chose before submission: apply exactly that approved overflow rule.
                const capped = Math.max(0, Math.min(maxValue, newValue));
                if (mode === 'temp') {
                    useCharacterStore.getState().updateResource(resourceType, capped, maxValue, undefined, true);
                    useCharacterStore.getState().updateTempResource(resourceType, (Number(currentTemp) || 0) + overhealAmount);
                } else {
                    useCharacterStore.getState().updateResource(resourceType, capped, maxValue);
                }
                syncResourceToAll({
                    resourceType,
                    characterStore: useCharacterStore,
                    partyStore: usePartyStore,
                    gameStore: useGameStore
                });
                return true;
            }
            console.log(`[Consumable] Overheal detected: ${overhealAmount} excess`);
            setOverhealData({
                resourceType,
                amount,
                overhealAmount,
                currentValue,
                maxValue,
                currentTemp: Number(currentTemp) || 0,
                item,
                initiatingCharacterId: charState.currentCharacterId || charState.id
            });
            setShowOverhealModal(true);
            return false; // Don't apply yet, wait for user confirmation
        }
        
        // Normal application (no overheal or negative adjustment)
        const finalValue = Math.max(0, Math.min(maxValue, newValue));
        console.log(`[Consumable] Applying: ${resourceType} = ${finalValue}`);
        useCharacterStore.getState().updateResource(resourceType, finalValue, maxValue);
        
        // Sync to all relevant stores
        syncResourceToAll({
            resourceType,
            characterStore: useCharacterStore,
            partyStore: usePartyStore,
            gameStore: useGameStore
        });
        
        return true;
    }, []);

    // Shared room: pack items whose stat conditions the room has already confirmed (waiting for the overheal choice).
    const confirmedConditionsRef = useRef(new Set());

    // The buff / debuff records of an item, exactly as they are sent to the condition store.
    const conditionRecordsFor = useCallback((item) => {
        const { effects: buffEffects, hasBuffs } = collectBuffEffects(item);
        const { effects: debuffEffects, hasDebuffs } = collectDebuffEffects(item);
        const duration = extractConsumableDuration(item);
        const charState = useCharacterStore.getState();
        const targetId = useGameStore.getState().currentPlayer?.id || charState.currentCharacterId || charState.id || 'player';
        const base = { name: item.name, icon: getIconUrl(item.iconId, 'items'), duration, source: 'consumable', stackable: false, targetId, targetType: 'character' };
        const records = [];
        if (hasBuffs) records.push({ polarity: 'buff', condition: { ...base, description: item.description || `Temporary enhancement from ${item.name}`, effects: buffEffects } });
        if (hasDebuffs) records.push({ polarity: 'debuff', condition: { ...base, description: item.description || `Temporary negative effect from ${item.name}`, effects: debuffEffects } });
        return records;
    }, []);

    // Apply remaining consumable effects (after overheal is handled)
    // MUST be defined before applyResourceWithTemporary to avoid circular dependency
    const applyRemainingConsumableEffects = useCallback((item, skipResourceType = null) => {
        if (!item) {
            console.warn('[Consumable] No item provided to applyRemainingConsumableEffects');
            return;
        }
        
        console.log('[Consumable] Applying remaining effects for:', item.name);
        console.log('[Consumable] Item combatStats:', item.combatStats);
        console.log('[Consumable] Item baseStats:', item.baseStats);
        console.log('[Consumable] Item utilityStats:', item.utilityStats);
        
        const { effects: buffEffects, hasBuffs } = collectBuffEffects(item);
        const { effects: debuffEffects, hasDebuffs } = collectDebuffEffects(item);
        const duration = extractConsumableDuration(item);
        
        console.log('[Consumable] Buff effects:', buffEffects, 'hasBuffs:', hasBuffs);
        console.log('[Consumable] Debuff effects:', debuffEffects, 'hasDebuffs:', hasDebuffs);
        console.log('[Consumable] Duration:', duration);

        const charState = useCharacterStore.getState();
        const gameStore = useGameStore.getState();
        const targetId = gameStore.currentPlayer?.id || charState.currentCharacterId || charState.id || 'player';
        // Shared room: the room already took this item's stat conditions before anything was used; never send them twice.
        const roomTookConditions = gameStore.isInMultiplayer === true && confirmedConditionsRef.current.delete(item.id);

        if (hasBuffs && !roomTookConditions) {
            console.log('[Consumable] Adding buff to store...');
            addCondition('buff', {
                name: item.name,
                icon: getIconUrl(item.iconId, 'items'),
                description: item.description || `Temporary enhancement from ${item.name}`,
                effects: buffEffects,
                duration: duration,
                source: 'consumable',
                stackable: false,
                targetId: targetId,
                targetType: 'character'
            });
            console.log('[Consumable] Buff added successfully');
        }

        if (hasDebuffs && !roomTookConditions) {
            console.log('[Consumable] Adding debuff to store...');
            addCondition('debuff', {
                name: item.name,
                icon: getIconUrl(item.iconId, 'items'),
                description: item.description || `Temporary negative effect from ${item.name}`,
                effects: debuffEffects,
                duration: duration,
                source: 'consumable',
                stackable: false,
                targetId: targetId,
                targetType: 'character'
            });
            console.log('[Consumable] Debuff added successfully');
        }
        
        // Sync to multiplayer if connected
        try {
            const gameStore = useGameStore.getState();
            const characterState = useCharacterStore.getState();
            
            if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
                const socketId = gameStore.multiplayerSocket.id;
                const roomId = gameStore.multiplayerRoom?.id;
                const characterId = characterState.currentCharacterId || characterState.id;
                
                if (roomId && characterId) {
                    gameStore.multiplayerSocket.emit('character_updated', {
                        roomId: roomId,
                        characterId,
                        character: {
                            playerId: socketId,
                            name: characterState.name,
                            health: characterState.health,
                            mana: characterState.mana,
                            actionPoints: characterState.actionPoints,
                            tempHealth: characterState.tempHealth || 0,
                            tempMana: characterState.tempMana || 0,
                            tempActionPoints: characterState.tempActionPoints || 0
                        },
                        senderSocketId: socketId,
                        syncSource: 'consumable'
                    });
                }
            }
        } catch (e) {
            console.warn('Failed to sync consumable usage to multiplayer:', e);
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
        const currentChar = useCharacterStore.getState()?.currentCharacterId || useCharacterStore.getState()?.id;
        const releaseAllHolds = () => {
            if (firstOverheal?.useKey) releaseHeld(firstOverheal.useKey);
            if (firstOverheal?.item) releaseHeld(consumeKey(firstOverheal.item));
        };
        if (initiatingChar && currentChar && initiatingChar !== currentChar) {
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
    }, [overhealData]);

    // The unchanged local part of using a consumable: instant effects with overheal detection, remaining effects, then the item.
    const applyItemLocally = useCallback((item, { skipResources = false, overhealModes = null, completion = null } = {}) => {
        try {
            // Apply consumable effects with overheal detection
            const combatStats = item.combatStats || {};
            let hasInstantEffects = false;
            let pendingOverheal = false;

            if (!skipResources) {
            // Apply instant healing effects with overheal detection
            if (combatStats.healthRestore) {
                const healAmount = combatStats.healthRestore.value || 0;
                if (healAmount > 0) {
                    const applied = applyResourceAdjustmentWithOverheal('health', healAmount, item, { overhealModes });
                    if (applied) {
                        hasInstantEffects = true;
                    } else {
                        pendingOverheal = true;
                    }
                } else if (healAmount < 0) {
                    hasInstantEffects = true;
                    applyResourceAdjustmentWithOverheal('health', healAmount, item, { overhealModes });
                }
            }

            // Apply instant mana restoration with overheal detection
            if (combatStats.manaRestore) {
                const manaAmount = combatStats.manaRestore.value || 0;
                if (manaAmount > 0) {
                    const applied = applyResourceAdjustmentWithOverheal('mana', manaAmount, item, { overhealModes });
                    if (applied) {
                        hasInstantEffects = true;
                    } else {
                        pendingOverheal = true;
                    }
                } else if (manaAmount < 0) {
                    hasInstantEffects = true;
                    applyResourceAdjustmentWithOverheal('mana', manaAmount, item, { overhealModes });
                }
            }

            // Apply action point restoration with overheal detection (if supported)
            if (combatStats.actionPointRestore || combatStats.apRestore) {
                const apAmount = (combatStats.actionPointRestore?.value || combatStats.apRestore?.value || 0);
                if (apAmount > 0) {
                    const applied = applyResourceAdjustmentWithOverheal('actionPoints', apAmount, item, { overhealModes });
                    if (applied) {
                        hasInstantEffects = true;
                    } else {
                        pendingOverheal = true;
                    }
                } else if (apAmount < 0) {
                    hasInstantEffects = true;
                    applyResourceAdjustmentWithOverheal('actionPoints', apAmount, item, { overhealModes });
                }
            }

            }

            // If there's a pending overheal, don't apply buffs yet (they'll be applied after modal)
            if (pendingOverheal) {
                return { pendingOverheal: true }; // Don't remove item yet, wait for user decision
            }

            // Apply remaining consumable effects (buffs/debuffs)
            applyRemainingConsumableEffects(item);

            // Remove the item from inventory
            removeItem(item.id, 1, completion);
            return { pendingOverheal: false };

        } catch (error) {
            console.error('Error using consumable:', error);
            return { pendingOverheal: false, error: true };
        }
    }, [applyResourceAdjustmentWithOverheal, applyRemainingConsumableEffects, removeItem]);

    // Handle using a consumable item
    const handleUseConsumable = useCallback(async (item) => {
        if (!item) return;

        try {
            // Handle recipe scrolls
            if (item.type === 'recipe' && item.recipeId) {
                // Learn the recipe
                if (typeof learnRecipe === 'function') {
                    learnRecipe(item.requiredProfession || 'alchemy', item.recipeId);
                } else {
                    // Fallback: directly update the store
                    const store = useCraftingStore.getState();
                    const professionId = item.requiredProfession || 'alchemy';
                    const currentRecipes = store.knownRecipes?.[professionId] || [];
                    if (!currentRecipes.includes(item.recipeId)) {
                        useCraftingStore.setState(state => ({
                            knownRecipes: {
                                ...state.knownRecipes,
                                [professionId]: [...currentRecipes, item.recipeId]
                            }
                        }));
                    }
                }

                // Remove the recipe scroll from inventory
                removeItem(item.id, 1);

                return;
            }

            // Handle regular consumables
            if (item.type !== 'consumable') return;

            // Shared room: the room takes the stat conditions first. A refusal (or no answer) leaves the pack and the sheet
            // untouched and tells the player; one use of an item at a time; an earlier unanswered use is settled by replaying
            // that same command, never by sending a new one.
            if (useGameStore.getState().isInMultiplayer === true) {
                const charState = useCharacterStore.getState();
                const initiatingCharacterId = charState.currentCharacterId || charState.id;
                const initiatingPrincipal = useGameStore.getState().currentPlayer?.id || charState?.playerId || null;
                const initiatingActor = findActor(initiatingCharacterId || 'player');
                const initiatingActorId = initiatingActor?.id || null;
                const key = consumeKey(item);
                if (confirmedConditionsRef.current.has(item.id) || isHeld(key)) { // the overheal choice for this use is still open
                    postInventoryNotice(`${item.name}: the room already took its effect and a healing choice is waiting; choose or cancel it first.`);
                    return;
                }
                const runSharedUse = async ({ overhealModes = null, skipPreflight = false } = {}) => {
                    const earlier = await settleEarlierUse(key, item.name, initiatingCharacterId, item.id);
                    if (!earlier.proceed) return;
                    if (earlier.alreadyDeducted) {
                        if (earlier.settledItemId) confirmedConditionsRef.current.delete(earlier.settledItemId);
                        confirmedConditionsRef.current.delete(item.id);
                        markUseCompleted(key, initiatingCharacterId, item.id);
                        releaseHeld(key);
                        postInventoryNotice(`${item.name}: the earlier use's item deduction was already saved with its completed command; no second deduction was made.`);
                        return;
                    }
                    let lastCommandId = earlier.settledCommandId || null;
                    let lastOutcome = null;
                    let resourcesApplied = !!earlier.resourcesApplied;
                    const targetItemId = (earlier.alreadyConfirmed && earlier.settledItemId) ? earlier.settledItemId : item.id;

                    // The Cap / Temporary choice is collected before any room traffic. Cancel never gets here.
                    if (!earlier.alreadyConfirmed && !skipPreflight) {
                        const plan = planConsumableResources(item);
                        if (plan.overheal) {
                            const resume = modes => withConsumeLock(key, () => runSharedUse({ overhealModes: modes, skipPreflight: true }));
                            const context = { item, useKey: key, initiatingItemId: item.id, initiatingCharacterId };
                            const data = (plan.overhealPools || []).map(pool => ({ ...pool, ...context, resume }));
                            overhealResumeRef.current = resume;
                            overhealModesRef.current = {};
                            markHeld(key);
                            setOverhealData(data.length === 1 ? data[0] : data);
                            setShowOverhealModal(true);
                            return;
                        }
                    }
                    // Legacy preserved entries were accepted before the choice was collected; keep the approved cap rule.
                    const effectiveModes = earlier.alreadyConfirmed && !overhealModes
                        ? { health: 'cap', mana: 'cap', actionPoints: 'cap' }
                        : overhealModes;

                    if (!earlier.alreadyConfirmed) {
                        const records = conditionRecordsFor(item);
                        const plannedResources = freshToken => planConsumableResources(item, { overhealModes: effectiveModes, sourceOverride: freshToken?.character });
                        const sent = await applyItemConditions(useConditionStore.getState().addCondition, key, records, initiatingCharacterId, plannedResources, item.id);
                        if (records.length && !sent.confirmed) {
                            const fresh = sent.refused?.code === 'overheal_choice_required' ? (sent.refused.overhealPools || []) : [];
                            if (fresh.length) {
                                const resume = modes => withConsumeLock(key, () => runSharedUse({ overhealModes: modes, skipPreflight: true }));
                                const context = { item, useKey: key, initiatingItemId: item.id, initiatingCharacterId };
                                const data = fresh.map(pool => ({ ...pool, ...context, resume }));
                                overhealResumeRef.current = resume;
                                overhealModesRef.current = {};
                                markHeld(key);
                                setOverhealData(data.length === 1 ? data[0] : data);
                                setShowOverhealModal(true);
                                return;
                            }
                            postInventoryNotice(consumableNotUsedText(item.name, sent.refused.message));
                            return;
                        }
                        lastCommandId = sent.commandId || lastCommandId;
                        lastOutcome = sent.outcome;
                        resourcesApplied = !!sent.resourcesApplied;
                        if (sent.partialRefusal) { markUseCompleted(key, initiatingCharacterId, item.id); postInventoryNotice(`${item.name} took effect, except one part. ${sent.partialRefusal.message}`); }
                        if (!records.length) confirmedConditionsRef.current.delete(targetItemId);
                        else confirmedConditionsRef.current.add(targetItemId);
                    } else {
                        await sendRemainingRecords(useConditionStore.getState().addCondition, key, item.name, earlier.rest);
                        confirmedConditionsRef.current.add(targetItemId);
                    }
                    markHeld(key);
                    // The pack may have changed while the room answered: nothing more is used if the exact item instance is gone.
                    const liveItem = (useInventoryStore.getState().items || []).find(invItem => invItem.id === targetItemId);
                    if (!liveItem) {
                        confirmedConditionsRef.current.delete(targetItemId);
                        confirmedConditionsRef.current.delete(item.id);
                        markUseCompleted(key, initiatingCharacterId, item.id);
                        releaseHeld(key);
                        postInventoryNotice(`${item.name} took effect in the room, but it is no longer in your pack, so nothing more was used.`);
                        return;
                    }

                    // Direct acceptance callback: verify character / principal / actor did not switch
                    const nowChar = useCharacterStore.getState();
                    const nowCharId = nowChar?.currentCharacterId || nowChar?.id;
                    const nowPrincipal = useGameStore.getState().currentPlayer?.id || nowChar?.playerId || null;
                    const nowActor = findActor(nowCharId || 'player');
                    const nowActorId = nowActor?.id || null;

                    const changed = nowCharId !== initiatingCharacterId ||
                        !!(initiatingPrincipal && nowPrincipal && nowPrincipal !== initiatingPrincipal) ||
                        !!(initiatingActorId && nowActorId && nowActorId !== initiatingActorId);

                    if (changed) {
                        if (lastCommandId || earlier.alreadyConfirmed) {
                            preserveAcceptedForReconciliation(key, {
                                commandId: lastCommandId || earlier.settledCommandId,
                                outcome: lastOutcome,
                                name: liveItem.name,
                                characterId: initiatingCharacterId,
                                itemId: targetItemId
                            });
                        }
                        confirmedConditionsRef.current.delete(targetItemId);
                        confirmedConditionsRef.current.delete(item.id);
                        releaseHeld(key);
                        return;
                    }

                    // Nothing waits for the overheal choice unless the modal opened: never leave a marker that blocks the item.
                    const completedCommandId = lastCommandId || earlier.settledCommandId || null;
                    const result = applyItemLocally(liveItem, {
                        skipResources: resourcesApplied,
                        overhealModes: effectiveModes,
                        completion: completedCommandId ? { commandId: completedCommandId, characterId: initiatingCharacterId } : null
                    });
                    if (!result?.pendingOverheal) {
                        confirmedConditionsRef.current.delete(targetItemId);
                        confirmedConditionsRef.current.delete(item.id);
                        markUseCompleted(key, initiatingCharacterId);
                        releaseHeld(key);
                    }
                };
                await withConsumeLock(key, runSharedUse);
                return;
            }
            await withConsumeLock(consumeKey(item), async () => { applyItemLocally(item); });
        } catch (error) {
            console.error('Error using consumable:', error);
        }
    }, [applyItemLocally, conditionRecordsFor, removeItem]);














    // Function to toggle container open state
    const toggleContainerOpen = (containerId) => {

        // Find the container in inventory items
        const container = items.find(item => item.id === containerId);

        // If not found in inventory, check item store
        let storeContainer = null;
        if (!container) {
            storeContainer = itemStoreItems.find(item => item.id === containerId);
        }

        // Get the actual container object to work with
        const containerToUse = container || storeContainer;

        // Check if container exists
        if (!containerToUse) {
            console.error('Container not found for ID:', containerId);
            return; // Exit if container not found
        }


        // CRITICAL: Force container type to be 'container' if it's not already
        if (containerToUse.type !== 'container') {
            containerToUse.type = 'container';

            // Update the type in the appropriate store
            if (container) {
                useInventoryStore.getState().updateItem(containerId, {
                    type: 'container'
                });
            } else if (storeContainer) {
                useItemStore.getState().updateItem(containerId, {
                    type: 'container'
                });
            }
        }

        // Check if container properties exist
        if (!containerToUse.containerProperties) {
            // Initialize container properties if missing
            const defaultContainerProperties = {
                gridSize: { rows: 4, cols: 6 },
                items: [],
                isLocked: false,
                lockType: 'none',
                lockDC: 0,
                lockCode: '',
                flavorText: '',
                maxAttempts: 3,
                failureAction: 'none',
                failureActionDetails: {
                    removeItems: false,
                    removePercentage: 50,
                    destroyContainer: false,
                    triggerTrap: false,
                    trapDetails: '',
                    transformIntoCreature: false,
                    creatureType: ''
                }
            };

            // Update the item in the store to persist the container properties
            if (container) {
                useInventoryStore.getState().updateItem(containerId, {
                    type: 'container',
                    containerProperties: defaultContainerProperties
                });
            } else if (storeContainer) {
                useItemStore.getState().updateItem(containerId, {
                    type: 'container',
                    containerProperties: defaultContainerProperties
                });
            }

            // Also update the local container object for immediate use
            containerToUse.containerProperties = defaultContainerProperties;
        }

        // Check if the container is already open
        const isCurrentlyOpen = localOpenContainers.has(containerId);

        // If it's already open, close it; otherwise, open it
        if (isCurrentlyOpen) {
            setLocalOpenContainers(prev => {
                const newOpenContainers = new Set(prev);
                newOpenContainers.delete(containerId);
                return newOpenContainers;
            });

            // Also update the item store's openContainers set
            try {
                const itemStoreOpenContainers = useItemStore.getState().openContainers;
                const newItemStoreOpenContainers = new Set(
                    itemStoreOpenContainers instanceof Set
                        ? itemStoreOpenContainers
                        : new Set(Array.isArray(itemStoreOpenContainers) ? itemStoreOpenContainers : [])
                );

                newItemStoreOpenContainers.delete(containerId);
                useItemStore.setState({ openContainers: newItemStoreOpenContainers });
            } catch (error) {
                console.error('Error updating itemStore openContainers:', error);
            }
        } else {
            // First update the container properties if needed
            if (container) {
                useInventoryStore.getState().updateItem(containerId, {
                    type: 'container',
                    containerProperties: containerToUse.containerProperties
                });
            } else if (storeContainer) {
                useItemStore.getState().updateItem(containerId, {
                    type: 'container',
                    containerProperties: containerToUse.containerProperties
                });
            }

            // Then open the container
            setLocalOpenContainers(prev => {
                const newOpenContainers = new Set(prev);
                newOpenContainers.add(containerId);
                return newOpenContainers;
            });

            // Also update the item store's openContainers set
            try {
                const itemStoreOpenContainers = useItemStore.getState().openContainers;
                const newItemStoreOpenContainers = new Set(
                    itemStoreOpenContainers instanceof Set
                        ? itemStoreOpenContainers
                        : new Set(Array.isArray(itemStoreOpenContainers) ? itemStoreOpenContainers : [])
                );

                newItemStoreOpenContainers.add(containerId);
                useItemStore.setState({ openContainers: newItemStoreOpenContainers });
            } catch (error) {
                console.error('Error updating itemStore openContainers:', error);
            }
        }
    };

    // Function to check if a container is open
    
    // Currency conversion functions
    
    // Helper functions for inventory management with shape support
    const isValidPosition = (items, row, col, itemToPlace, itemId = null) => {

        // Get the shape for the item to place
        let shape = itemToPlace.shape;
        if (!shape) {
            // Legacy item - convert to shape
            const width = itemToPlace.width || 1;
            const height = itemToPlace.height || 1;
            shape = createRectangularShape(width, height);
        }

        // Apply rotation if needed
        if (itemToPlace.rotation === 1) {
            // Use the rotateShape function for both rectangular and custom shapes
            shape = rotateShape(shape);
        }

        // Get all occupied cells for this shape
        const occupiedCells = getOccupiedCells(shape);

        // Check if any occupied cell would go out of bounds or collide
        for (const cell of occupiedCells) {
            const cellRow = row + cell.row;
            const cellCol = col + cell.col;

            // Check bounds
            if (cellRow < 0 || cellCol < 0 || cellRow >= GRID_SIZE.HEIGHT || cellCol >= GRID_SIZE.WIDTH) {
                return false;
            }

            // Check collision with other items
            const isOccupied = items.some(item => {
                // Skip checking against itself
                if (itemId && item.id === itemId) {
                    return false;
                }

                // Get the other item's shape
                let otherShape = item.shape;
                if (!otherShape) {
                    // Legacy item - convert to shape
                    const width = item.width || 1;
                    const height = item.height || 1;
                    otherShape = createRectangularShape(width, height);
                }

                // Apply rotation to other item if needed
                if (item.rotation === 1) {
                    otherShape = rotateShape(otherShape);
                }

                // Check if this cell collides with any cell of the other item
                const otherOccupiedCells = getOccupiedCells(otherShape);
                const collision = otherOccupiedCells.some(otherCell => {
                    const otherCellRow = item.position.row + otherCell.row;
                    const otherCellCol = item.position.col + otherCell.col;
                    return cellRow === otherCellRow && cellCol === otherCellCol;
                });

                if (collision) {
                    // Collision detected
                }

                return collision;
            });

            if (isOccupied) {
                return false;
            }
        }

        return true;
    };

    // Helper function to get all cells that would be occupied by an item with shape support
    const getItemOccupiedCells = (item) => {
        const cells = [];

        // Get the item's shape
        let shape = item.shape;
        if (!shape) {
            // Legacy item - convert to shape
            const width = item.width || 1;
            const height = item.height || 1;
            shape = createRectangularShape(width, height);
        }

        // Apply rotation if needed
        if (item.rotation === 1) {
            shape = rotateShape(shape);
        }

        // Get all occupied cells for this shape
        const occupiedCells = getOccupiedCells(shape);

        // Convert to absolute grid positions
        occupiedCells.forEach(cell => {
            const cellRow = item.position.row + cell.row;
            const cellCol = item.position.col + cell.col;
            cells.push(`${cellRow}-${cellCol}`);
        });

        return cells;
    };

    // Helper function to find which item occupies a specific cell (shape-aware)
    const findItemAtCell = (items, row, col, excludeItemId = null) => {
        return items.find(item => {
            // Skip excluded item
            if (excludeItemId && item.id === excludeItemId) {
                return false;
            }

            // Skip items without position
            if (!item.position) {
                return false;
            }

            // Get the item's shape
            let shape = item.shape;
            if (!shape) {
                // Legacy item - convert to shape
                const width = item.width || 1;
                const height = item.height || 1;
                shape = createRectangularShape(width, height);
            }

            // Apply rotation if needed
            if (item.rotation === 1) {
                shape = rotateShape(shape);
            }

            // Calculate relative position within the item's shape
            const relativeRow = row - item.position.row;
            const relativeCol = col - item.position.col;

            // Check if this cell is occupied by the item's shape
            return relativeRow >= 0 && relativeCol >= 0 &&
                   isShapeCellOccupied(shape, relativeRow, relativeCol);
        });
    };

    // Handle drag start for items
    const handleDragStart = (e, item) => {
        setDraggedItem(item);
        setItemActionPanel({ visible: false, itemId: null, anchorRect: null });

        // Create a deep copy of the item to ensure all properties are included
        const itemCopy = JSON.parse(JSON.stringify(item));

        // Ensure quality is set
        itemCopy.quality = itemCopy.quality || itemCopy.rarity || 'common';

        // Ensure currency properties are preserved
        if (item.isCurrency) {
            itemCopy.isCurrency = true;
            itemCopy.currencyType = item.currencyType || null;
            itemCopy.currencyValue = item.currencyValue || null;
            itemCopy.type = item.type || 'currency';


        }

        // Add originalItemStoreId to reference back to the item store if needed
        itemCopy.originalItemStoreId = item.originalItemId || item.originalItemStoreId || null;

        // Set data for both inventory movement and grid placement
        const dragData = {
            id: item.id,
            type: 'inventory-item',
            // Include the full item data for grid placement
            item: itemCopy
        };

        e.dataTransfer.setData('text/plain', JSON.stringify(dragData));

        // Set a global flag for Grid.jsx to detect item drags
        // This is needed because event bubbling might be blocked by window components
        window.isDraggingItem = true;

        // Store dragged item info globally for visual feedback in containers
        window.draggedItemInfo = {
            item: item,
            width: item.width || 1,
            height: item.height || 1,
            rotation: item.rotation || 0
        };

        // Immediately set custom orb drag image
        if (e.dataTransfer.setDragImage) {
            try {
                setOrbDragImage(e, item, {
                    sourceElement: e.currentTarget,
                    quantity: item.quantity
                });
            } catch (imgError) {
                console.warn('Failed to set custom drag image:', imgError);
            }
        }

        // Allow both move and copy operations
        e.dataTransfer.effectAllowed = 'copyMove';

    };

    // Handle drag over for cells
    const handleDragOver = (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';

        if (!draggedItem) return;

        // Get the cell coordinates
        const cell = e.currentTarget;
        const row = parseInt(cell.dataset.row);
        const col = parseInt(cell.dataset.col);


        // Get item dimensions
                        
        // Check if the position is valid
        const isValid = isValidPosition(
            items.filter(i => i.id !== draggedItem.id),
            row,
            col,
            draggedItem,
            draggedItem.id
        );


        // Get all cells that would be occupied
        const tempItem = { ...draggedItem, position: { row, col } };
        const occupiedCells = getItemOccupiedCells(tempItem);

        // Remove highlight from all cells
        document.querySelectorAll('.inventory-cell').forEach(cell => {
            cell.classList.remove('drag-over');
            cell.classList.remove('drag-invalid');
        });

        // Add appropriate highlight to occupied cells
        occupiedCells.forEach(cellId => {
            const cellElement = document.querySelector(`.inventory-cell[data-row="${cellId.split('-')[0]}"][data-col="${cellId.split('-')[1]}"]`);
            if (cellElement) {
                cellElement.classList.add(isValid ? 'drag-over' : 'drag-invalid');
            }
        });
    };

    // Handle drag leave for cells
    const handleDragLeave = (e) => {
        // We don't remove the highlight here as it would flicker
        // The highlight is managed in handleDragOver
    };

    // Handle drag end - optimized to reduce DOM queries
    const handleDragEnd = () => {
        // Clear all highlights using cached elements if available
        const cells = document.querySelectorAll('.inventory-cell');
        cells.forEach(cell => {
            cell.classList.remove('drag-over', 'drag-invalid'); // Combined for performance
        });
        setDraggedItem(null);

        // Clear global drag flags
        window.isDraggingItem = false;
        window.draggedItemInfo = null;
        
    };

    // Handle drop for cells
    const handleDrop = (e, row, col) => {
        e.preventDefault();

        // Clear all highlights - optimized
        const cells = document.querySelectorAll('.inventory-cell');
        cells.forEach(cell => {
            cell.classList.remove('drag-over', 'drag-invalid'); // Combined for performance
        });

        try {
            const data = JSON.parse(e.dataTransfer.getData('text/plain'));

            if (data.type === 'inventory-item') {
                const { id } = data;
                const item = items.find(item => item.id === id);

                if (item) {
                    // Find which item (if any) occupies the target cell (shape-aware)
                    const targetItem = findItemAtCell(items, row, col, id);

                    if (targetItem) {
                        // Check if we can merge stacks
                        const canStack = item.name === targetItem.name &&
                                        item.type === targetItem.type &&
                                        item.quality === targetItem.quality &&
                                        item.stackable !== false &&
                                        targetItem.stackable !== false;

                        if (canStack) {
                            // Attempt to merge stacks
                            useInventoryStore.getState().mergeStacks(id, targetItem.id);
                            return;
                        }
                        // If not stackable, don't allow placement on top of another item
                        return;
                    }

                    // Get item dimensions
                                                            
                    // Check if the position is valid
                    const isValid = isValidPosition(
                        items.filter(i => i.id !== id),
                        row,
                        col,
                        item,
                        id
                    );

                    if (isValid) {
                        useInventoryStore.getState().moveItem(id, { row, col });
                    }
                }
            } else if (data.type === 'container-item') {
                // Handle items dragged from containers
                const { item, containerId } = data;

                if (item) {
                    // Find which item (if any) occupies the target cell (shape-aware)
                    const targetItem = findItemAtCell(items, row, col);

                    if (targetItem) {
                        // Check if we can merge stacks
                        const canStack = item.name === targetItem.name &&
                                        item.type === targetItem.type &&
                                        item.quality === targetItem.quality &&
                                        item.stackable !== false &&
                                        targetItem.stackable !== false;

                        if (canStack) {
                            // Calculate merge amounts
                            const sourceQuantity = item.quantity || 1;
                            const targetQuantity = targetItem.quantity || 1;
                            const maxStackSize = targetItem.maxStackSize || 99;
                            const availableSpace = maxStackSize - targetQuantity;
                            const amountToMerge = Math.min(sourceQuantity, availableSpace);

                            if (amountToMerge > 0) {
                                // Update target item quantity
                                useInventoryStore.getState().updateItem(targetItem.id, {
                                    quantity: targetQuantity + amountToMerge
                                });

                                // Remove from container or update container item quantity
                                const container = items.find(i => i.id === containerId) ||
                                                 itemStoreItems.find(i => i.id === containerId);

                                if (container && container.containerProperties) {
                                    const containerItems = container.containerProperties.items;
                                    const itemIndex = containerItems.findIndex(i => i.id === item.id);

                                    if (itemIndex !== -1) {
                                        let updatedItems;

                                        if (sourceQuantity > amountToMerge) {
                                            // Update quantity in container
                                            updatedItems = [...containerItems];
                                            updatedItems[itemIndex] = {
                                                ...updatedItems[itemIndex],
                                                quantity: sourceQuantity - amountToMerge
                                            };
                                        } else {
                                            // Remove item completely from container
                                            updatedItems = containerItems.filter(i => i.id !== item.id);
                                        }

                                        // Update the container
                                        if (items.find(i => i.id === containerId)) {
                                            useInventoryStore.getState().updateItem(containerId, {
                                                containerProperties: {
                                                    ...container.containerProperties,
                                                    items: updatedItems
                                                }
                                            });
                                        } else {
                                            useItemStore.getState().updateItem(containerId, {
                                                containerProperties: {
                                                    ...container.containerProperties,
                                                    items: updatedItems
                                                }
                                            });
                                        }
                                    }
                                }
                                return;
                            }
                        }
                    }

                    // Get item dimensions
                                                            
                    // Check if the position is valid
                    const isValid = isValidPosition(
                        items,
                        row,
                        col,
                        item
                    );

                    if (isValid) {
                        // Add the item to inventory with the specified position
                        const itemWithPosition = {
                            ...item,
                            position: { row, col }
                        };

                        // Add to inventory
                        addItemFromLibrary(itemWithPosition);

                        // Remove from container
                        const container = items.find(i => i.id === containerId) ||
                                         itemStoreItems.find(i => i.id === containerId);

                        if (container && container.containerProperties) {
                            // Update the container by filtering out the removed item
                            const updatedItems = container.containerProperties.items.filter(i => i.id !== item.id);

                            // Update the container in the appropriate store
                            if (items.find(i => i.id === containerId)) {
                                // Container is in inventory
                                useInventoryStore.getState().updateItem(containerId, {
                                    containerProperties: {
                                        ...container.containerProperties,
                                        items: updatedItems
                                    }
                                });
                            } else {
                                // Container is in item store
                                useItemStore.getState().updateItem(containerId, {
                                    containerProperties: {
                                        ...container.containerProperties,
                                        items: updatedItems
                                    }
                                });
                            }
                        }
                    }
                }
            } else if (data.type === 'item') {
                // Handle items dragged from item library
                const { id } = data;
                const libraryItem = itemStoreItems.find(item => item.id === id);

                if (libraryItem) {
                    // Find which item (if any) occupies the target cell (shape-aware)
                    const targetItem = findItemAtCell(items, row, col);

                    if (targetItem) {
                        // Check if we can merge stacks
                        const canStack = libraryItem.name === targetItem.name &&
                                        libraryItem.type === targetItem.type &&
                                        libraryItem.quality === targetItem.quality &&
                                        libraryItem.stackable !== false &&
                                        targetItem.stackable !== false;

                        if (canStack) {
                            // Calculate merge amounts
                            const sourceQuantity = 1; // Library items are added with quantity 1
                            const targetQuantity = targetItem.quantity || 1;
                            const maxStackSize = targetItem.maxStackSize || 99;
                            const availableSpace = maxStackSize - targetQuantity;

                            if (availableSpace > 0) {
                                // Update target item quantity
                                useInventoryStore.getState().updateItem(targetItem.id, {
                                    quantity: targetQuantity + sourceQuantity
                                });
                                return;
                            }
                        }
                    }

                    // Get item dimensions
                    const width = libraryItem.width || 1;
                    const height = libraryItem.height || 1;
                    
                    // Check if the position is valid
                    const tempItem = { ...libraryItem, width, height, rotation: 0 };
                    const isValid = isValidPosition(
                        items,
                        row,
                        col,
                        tempItem
                    );

                    if (isValid) {
                        // Add the item to inventory with the specified position
                        const itemWithPosition = {
                            ...libraryItem,
                            position: { row, col }
                        };

                        // Add to inventory
                        addItemFromLibrary(itemWithPosition);
                    }
                }
            }
        } catch (error) {
            console.error('Error handling drop:', error);
        }

        setDraggedItem(null);
    };

    // Render grid with section headers
    const renderGrid = () => {


        // Create section headers - widths are driven by GRID_SIZE section columns
        const sectionHeaders = (
            <div
                className="inventory-section-headers"
                style={{
                    '--section-normal-cols': GRID_SIZE.NORMAL_SECTION,
                    '--section-encumbered-cols': GRID_SIZE.ENCUMBERED_SECTION,
                    '--section-overencumbered-cols': GRID_SIZE.OVERENCUMBERED_SECTION
                }}
            >
                <div
                    className="section-header normal"
                    title="Hover for Normal Load rules"
                    onMouseEnter={(e) => {
                        setSectionHeaderTooltip({ visible: true, type: 'normal' });
                        setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                    }}
                    onMouseMove={(e) => {
                        if (sectionHeaderTooltip.visible) {
                            setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                        }
                    }}
                    onMouseLeave={() => setSectionHeaderTooltip({ visible: false, type: null })}
                >
                    <i className="fas fa-feather-pointed" style={{ marginRight: '6px', opacity: 0.85 }}></i>
                    <span>Normal</span>
                </div>
                <div
                    className="section-header encumbered"
                    title="Hover for Encumbered rules"
                    onMouseEnter={(e) => {
                        setSectionHeaderTooltip({ visible: true, type: 'encumbered' });
                        setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                    }}
                    onMouseMove={(e) => {
                        if (sectionHeaderTooltip.visible) {
                            setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                        }
                    }}
                    onMouseLeave={() => setSectionHeaderTooltip({ visible: false, type: null })}
                >
                    <i className="fas fa-weight-hanging" style={{ marginRight: '6px', opacity: 0.85 }}></i>
                    <span>Encumbered</span>
                </div>
                <div
                    className="section-header overencumbered"
                    title="Hover for Overencumbered rules"
                    onMouseEnter={(e) => {
                        setSectionHeaderTooltip({ visible: true, type: 'overencumbered' });
                        setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                    }}
                    onMouseMove={(e) => {
                        if (sectionHeaderTooltip.visible) {
                            setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                        }
                    }}
                    onMouseLeave={() => setSectionHeaderTooltip({ visible: false, type: null })}
                >
                    <i className="fas fa-triangle-exclamation" style={{ marginRight: '6px', opacity: 0.85 }}></i>
                    <span>Overencumbered</span>
                </div>
            </div>
        );

        // Create grid
        const grid = [];
        for (let row = 0; row < GRID_SIZE.HEIGHT; row++) {
            const gridRow = [];
            for (let col = 0; col < GRID_SIZE.WIDTH; col++) {
                let cellType = 'normal';
                if (col >= GRID_SIZE.NORMAL_SECTION) {
                    cellType = 'encumbered';
                }
                if (col >= GRID_SIZE.NORMAL_SECTION + GRID_SIZE.ENCUMBERED_SECTION) {
                    cellType = 'overencumbered';
                }

                // Find an item that occupies this cell (with custom shape support)
                const item = items.find(item => {
                    // Get the item's shape
                    let shape = item.shape;
                    if (!shape) {
                        // Legacy item - convert to shape
                        const width = item.width || 1;
                        const height = item.height || 1;
                        shape = createRectangularShape(width, height);
                    }

                    // Apply rotation if needed
                    if (item.rotation === 1) {
                        shape = rotateShape(shape);
                    }

                    // Calculate relative position within the item's shape
                    const relativeRow = row - item.position.row;
                    const relativeCol = col - item.position.col;

                    // Check if this cell is occupied by the item's shape
                    return relativeRow >= 0 && relativeCol >= 0 &&
                           isShapeCellOccupied(shape, relativeRow, relativeCol);
                });

                // Find item whose bounding box origin is at this cell (for rendering the full item)
                const itemAtOrigin = items.find(i => i.position && i.position.row === row && i.position.col === col);
                const isItemOrigin = !!itemAtOrigin;

                gridRow.push(
                    <div
                        key={`${row}-${col}`}
                        className={`inventory-cell ${cellType} ${item ? 'occupied' : ''}`}
                        data-row={row}
                        data-col={col}
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => handleDrop(e, row, col)}
                        onClick={() => {
                            setSelectedItemId(null);
                            setItemActionPanel({ visible: false, itemId: null, anchorRect: null });
                        }}
                    >

                        {isItemOrigin && itemAtOrigin && (() => {
                            const renderitem = itemAtOrigin;
                            let shape = renderitem.shape;
                            if (!shape) {
                                const width = renderitem.width || 1;
                                const height = renderitem.height || 1;
                                shape = createRectangularShape(width, height);
                            }

                            if (renderitem.rotation === 1) {
                                shape = rotateShape(shape);
                            }

                            const bounds = getShapeBounds(shape);
                            const isMultiCell = bounds.width > 1 || bounds.height > 1;

                            const qualityColor = getQualityColor(renderitem.quality, renderitem.rarity);
                            const qualityLower = (renderitem.quality || renderitem.rarity || 'common').toLowerCase();

                            let isComplexCustom = false;
                            const occupiedCellsList = getOccupiedCells(shape);
                            if (shape.type === 'custom') {
                                const total = bounds.width * bounds.height;
                                let occupied = 0;
                                shape.cells.forEach(row => row.forEach(cell => { if (cell) occupied++; }));
                                isComplexCustom = occupied < total;
                            }
                            
                            // Heuristic for icon placement on custom shapes (closest to shape centroid)
                            let bestCellForIcon = { row: 0, col: 0 };
                            if (isComplexCustom && shape.cells && occupiedCellsList.length > 0) {
                                const avgR = occupiedCellsList.reduce((sum, c) => sum + c.row, 0) / occupiedCellsList.length;
                                const avgC = occupiedCellsList.reduce((sum, c) => sum + c.col, 0) / occupiedCellsList.length;
                                let minD = Infinity;
                                occupiedCellsList.forEach(c => {
                                    const d = Math.pow(c.row - avgR, 2) + Math.pow(c.col - avgC, 2);
                                    if (d < minD) { minD = d; bestCellForIcon = c; }
                                });
                            }

                            const hasNeighbor = (r, c) => {
                                if (r < 0 || r >= shape.cells.length || c < 0 || c >= shape.cells[0].length) return false;
                                return shape.cells[r][c];
                            };

                             const qualityBorderColors = {
                                 poor: '#8a8a8a',
                                 common: '#9b835e',
                                 uncommon: '#2e7d32',
                                 rare: '#21618c',
                                 epic: '#7d3c98',
                                 legendary: '#b9770e',
                                 artifact: '#c99e32'
                             };
                             const isSelected = selectedItemId === renderitem.id;
                             const baseBorderColor = qualityColor || qualityBorderColors[qualityLower] || '#9b835e';
                             const borderColor = isSelected ? 'var(--adventure-seal, #663c32)' : baseBorderColor;
                             const borderThickness = isSelected ? '2px' : '1.5px';
                             const itemTop = 1;
                             const itemLeft = 1;

                             return (
                                <div className={`item-wrapper ${isSelected ? 'selected' : ''} ${isComplexCustom ? 'complex-shape' : ''}`} style={{
                                    width: bounds.width > 1 ? `calc(${bounds.width * 100}% + ${(bounds.width - 1) * 1}px - 2px)` : `calc(${bounds.width * 100}% - 2px)`,
                                    height: bounds.height > 1 ? `calc(${bounds.height * 100}% + ${(bounds.height - 1) * 1}px - 2px)` : `calc(${bounds.height * 100}% - 2px)`,
                                    position: 'absolute',
                                    top: `${itemTop}px`,
                                    left: `${itemLeft}px`,
                                    overflow: 'visible',
                                    pointerEvents: 'none',
                                    filter: isSelected 
                                        ? 'drop-shadow(0 0 5px rgba(102, 60, 50, 0.45))' 
                                        : isComplexCustom ? 'none' : 'drop-shadow(0 1px 3px rgba(40, 28, 18, 0.16))',
                                    zIndex: isMultiCell ? 20 : 10
                                }}>
                                    {/* Render custom shape cells with clear outer-edge borders & tile fills */}
                                    {isComplexCustom ? (
                                        shape.cells.map((shapeRow, shapeRowIndex) =>
                                            shapeRow.map((isOccupied, shapeColIndex) => {
                                                if (!isOccupied) return null;

                                                const noTop = !hasNeighbor(shapeRowIndex - 1, shapeColIndex);
                                                const noBottom = !hasNeighbor(shapeRowIndex + 1, shapeColIndex);
                                                const noLeft = !hasNeighbor(shapeRowIndex, shapeColIndex - 1);
                                                const noRight = !hasNeighbor(shapeRowIndex, shapeColIndex + 1);

                                                return (
                                                    <div
                                                        key={`${shapeRowIndex}-${shapeColIndex}`}
                                                        className={`item-shape-cell ${isSelected ? 'selected' : ''}`}
                                                        data-quality={qualityLower}
                                                        style={{
                                                            position: 'absolute',
                                                            left: `${(shapeColIndex / bounds.width) * 100}%`,
                                                            top: `${(shapeRowIndex / bounds.height) * 100}%`,
                                                            width: `${(1 / bounds.width) * 100}%`,
                                                            height: `${(1 / bounds.height) * 100}%`,
                                                            borderTop: noTop ? `${borderThickness} solid ${borderColor}` : '1px dashed rgba(139, 115, 85, 0.3)',
                                                            borderBottom: noBottom ? `${borderThickness} solid ${borderColor}` : '1px dashed rgba(139, 115, 85, 0.3)',
                                                            borderLeft: noLeft ? `${borderThickness} solid ${borderColor}` : '1px dashed rgba(139, 115, 85, 0.3)',
                                                            borderRight: noRight ? `${borderThickness} solid ${borderColor}` : '1px dashed rgba(139, 115, 85, 0.3)',
                                                            borderRadius: `${noTop && noLeft ? 4 : 0}px ${noTop && noRight ? 4 : 0}px ${noBottom && noRight ? 4 : 0}px ${noBottom && noLeft ? 4 : 0}px`,
                                                            background: isSelected 
                                                                ? 'rgba(102, 60, 50, 0.12)' 
                                                                : 'linear-gradient(135deg, rgba(255, 255, 255, 0.72) 0%, rgba(246, 240, 228, 0.6) 100%)',
                                                            boxShadow: isSelected 
                                                                ? 'inset 0 0 6px rgba(102, 60, 50, 0.25), 0 0 6px rgba(102, 60, 50, 0.35)' 
                                                                : 'inset 0 0 4px rgba(139, 115, 85, 0.15)',
                                                            boxSizing: 'border-box',
                                                            cursor: 'move',
                                                            pointerEvents: 'auto',
                                                            zIndex: 10
                                                        }}
                                                        draggable
                                                        onDragStart={(e) => handleDragStart(e, renderitem)}
                                                        onDragEnd={handleDragEnd}
                                                        onContextMenu={(e) => {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            handleItemContextMenu(e, renderitem.id);
                                                        }}
                                                        onMouseEnter={(e) => handleItemMouseEnter(e, renderitem.id)}
                                                        onMouseMove={(e) => handleItemMouseMove(e, renderitem.id)}
                                                        onMouseLeave={handleItemMouseLeave}
                                                        onTouchStart={(e) => handleItemTouchStart(e, renderitem)}
                                                        onTouchMove={handleItemTouchMove}
                                                        onTouchEnd={(e) => {
                                                            e.preventDefault();
                                                            handleItemTouchEnd(e);
                                                        }}
                                                        onTouchCancel={handleItemTouchCancel}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (touchHandledRef.current) {
                                                                touchHandledRef.current = false;
                                                                return;
                                                            }
                                                            if (e.detail === 2) {
                                                                rotateItem(renderitem.id);
                                                            }
                                                            handleItemActionClick(e, renderitem.id);
                                                        }}
                                                    />
                                                );
                                            })
                                        )
                                    ) : (
                                        <div
                                            className={`item-border ${isSelected ? 'selected' : ''}`}
                                            style={{
                                                borderColor: borderColor,
                                                borderWidth: borderThickness,
                                                borderStyle: 'solid',
                                                borderRadius: '4px',
                                                background: isSelected 
                                                    ? 'rgba(102, 60, 50, 0.12)' 
                                                    : 'linear-gradient(135deg, rgba(255, 255, 255, 0.72) 0%, rgba(246, 240, 228, 0.6) 100%)',
                                                boxShadow: isSelected 
                                                    ? 'inset 0 0 6px rgba(102, 60, 50, 0.25), 0 0 8px rgba(102, 60, 50, 0.35)' 
                                                    : `0 1px 3px rgba(40, 28, 18, 0.15), inset 0 0 3px rgba(255, 255, 255, 0.5)`
                                            }}
                                            onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleItemContextMenu(e, renderitem.id);
                                            }}
                                            onTouchStart={(e) => handleItemTouchStart(e, renderitem)}
                                            onTouchMove={handleItemTouchMove}
                                            onTouchEnd={(e) => {
                                                e.preventDefault();
                                                handleItemTouchEnd(e);
                                            }}
                                            onTouchCancel={handleItemTouchCancel}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (touchHandledRef.current) {
                                                    touchHandledRef.current = false;
                                                    return;
                                                }
                                                if (e.detail === 2) {
                                                    rotateItem(renderitem.id);
                                                }
                                                handleItemActionClick(e, renderitem.id);
                                            }}
                                        />
                                    )}

                                    {!isComplexCustom && (
                                        <div
                                            className="item-interaction-overlay"
                                            style={{
                                                position: 'absolute',
                                                top: 0,
                                                left: 0,
                                                width: '100%',
                                                height: '100%',
                                                zIndex: 5,
                                                backgroundColor: 'transparent',
                                                cursor: 'move',
                                                pointerEvents: 'auto'
                                            }}
                                            draggable
                                            onDragStart={(e) => handleDragStart(e, renderitem)}
                                            onDragEnd={handleDragEnd}
                                            onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                handleItemContextMenu(e, renderitem.id);
                                            }}
                                            onMouseEnter={(e) => handleItemMouseEnter(e, renderitem.id)}
                                            onMouseMove={(e) => handleItemMouseMove(e, renderitem.id)}
                                            onMouseLeave={handleItemMouseLeave}
                                            onTouchStart={(e) => handleItemTouchStart(e, renderitem)}
                                            onTouchMove={handleItemTouchMove}
                                            onTouchEnd={(e) => {
                                                e.preventDefault();
                                                handleItemTouchEnd(e);
                                            }}
                                            onTouchCancel={handleItemTouchCancel}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (touchHandledRef.current) {
                                                    touchHandledRef.current = false;
                                                    return;
                                                }
                                                if (e.detail === 2) {
                                                    rotateItem(renderitem.id);
                                                }
                                                handleItemActionClick(e, renderitem.id);
                                            }}
                                        />
                                    )}

                                    {/* Render item icon filling the multi-tile bounding area */}
                                    <div
                                        className={`inventory-item ${isMultiCell ? 'multi-cell' : ''}`}
                                        style={{
                                            position: 'absolute',
                                            top: 0,
                                            left: 0,
                                            width: '100%',
                                            height: '100%',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            pointerEvents: 'none',
                                            background: 'transparent',
                                            boxShadow: 'none',
                                            border: 'none',
                                            zIndex: 20
                                        }}
                                    >
                                        <div
                                            className="item-content"
                                            data-quality={qualityLower}
                                            style={{
                                                width: '100%',
                                                height: '100%',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                padding: '4px',
                                                boxSizing: 'border-box',
                                                background: 'transparent',
                                                boxShadow: 'none',
                                                border: 'none'
                                            }}
                                        >
                                            {renderitem.iconId || renderitem.type === 'currency' ? (
                                                <img
                                                    src={getIconUrl(
                                                        renderitem.type === 'currency'
                                                            ? 'Container/Coins/golden-coin-single-isometric'
                                                            : renderitem.iconId,
                                                        'items'
                                                    )}
                                                    alt={getDisplayName(renderitem)}
                                                    className={`item-icon ${renderitem.type === 'currency' ? `coin-${renderitem.currencyType || 'gold'}` : ''}`}
                                                    style={{
                                                        width: '90%',
                                                        height: '90%',
                                                        objectFit: 'contain',
                                                        filter: 'drop-shadow(0 2px 5px rgba(0, 0, 0, 0.5))',
                                                        pointerEvents: 'none',
                                                        background: 'transparent',
                                                        boxShadow: 'none',
                                                        border: 'none'
                                                    }}
                                                    onError={(e) => {
                                                        e.target.onerror = null;
                                                        e.target.src = getIconUrl('Misc/Books/book-brown-teal-question-mark', 'items');
                                                    }}
                                                />
                                            ) : (
                                                <span className="item-name" style={{ color: qualityColor }}>{getDisplayName(renderitem)}</span>
                                            )}
                                            {renderitem.quantity > 1 && (
                                                <span className="item-quantity">{renderitem.quantity}</span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                        );
                        })()}
                    </div>
                );
            }
            grid.push(
                <div key={row} className="inventory-row">
                    {gridRow}
                </div>
            );
        }

        return (
            <>
                {sectionHeaders}
                {grid}
            </>
        );
    };

    const selectedItem = items.find(i => i.id === selectedItemId);

    return (
        <div className="window-content inventory-window-content">
            <InventoryShareToggle />
            <div className="inventory-container">
                <div className="inventory-layout-body">
                    <div className="inventory-grid-scroll-area">
                        <div className="inventory-grid">
                            {renderGrid()}
                        </div>
                    </div>

                    {/* Inventory Companion / Item Inspector Panel */}
                    <div className="inventory-companion-panel">
                        {selectedItem ? (
                            <div className="companion-item-card">
                                <div className="companion-card-header">
                                    <div className="companion-icon-box" style={{ borderColor: getQualityColor(selectedItem.quality, selectedItem.rarity) }}>
                                        <img 
                                            src={selectedItem.icon || (selectedItem.iconKey ? getIconUrl(selectedItem.iconKey, 'items') : 'https://wow.zamimg.com/images/wow/icons/large/inv_misc_questionmark.jpg')} 
                                            alt={getDisplayName(selectedItem)}
                                            onError={(e) => {
                                                e.target.onerror = null;
                                                e.target.src = 'https://wow.zamimg.com/images/wow/icons/large/inv_misc_questionmark.jpg';
                                            }}
                                        />
                                    </div>
                                    <div className="companion-title-group">
                                        <h4 className="companion-item-name" style={{ color: getQualityColor(selectedItem.quality, selectedItem.rarity) }}>
                                            {getDisplayName(selectedItem)}
                                        </h4>
                                        <div className="companion-tags">
                                            <span className="companion-tag quality-tag" style={{ color: getQualityColor(selectedItem.quality, selectedItem.rarity) }}>
                                                {selectedItem.quality || selectedItem.rarity || 'Common'}
                                            </span>
                                            {selectedItem.type && (
                                                <span className="companion-tag type-tag">{selectedItem.type}</span>
                                            )}
                                            {selectedItem.slot && (
                                                <span className="companion-tag slot-tag">{selectedItem.slot}</span>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="companion-card-body">
                                    {selectedItem.description && (
                                        <p className="companion-desc">{selectedItem.description}</p>
                                    )}

                                    <div className="companion-stats-grid">
                                        <div className="companion-stat-item">
                                            <span className="c-stat-label"><i className="fas fa-weight-hanging"></i> Total Weight</span>
                                            <span className="c-stat-val">{((selectedItem.weight ?? 1) * (selectedItem.quantity || 1)).toFixed(1)} lbs</span>
                                        </div>
                                        <div className="companion-stat-item">
                                            <span className="c-stat-label"><i className="fas fa-boxes-stacked"></i> Quantity</span>
                                            <span className="c-stat-val">{selectedItem.quantity || 1}</span>
                                        </div>
                                        <div className="companion-stat-item">
                                            <span className="c-stat-label"><i className="fas fa-coins"></i> Value</span>
                                            <span className="c-stat-val">{selectedItem.value !== undefined ? `${selectedItem.value} g` : 'â€”'}</span>
                                        </div>
                                        <div className="companion-stat-item">
                                            <span className="c-stat-label"><i className="fas fa-table-cells"></i> Grid Size</span>
                                            <span className="c-stat-val">{selectedItem.shape?.width || selectedItem.shape?.cols || 1} × {selectedItem.shape?.height || selectedItem.shape?.rows || 1}</span>
                                        </div>
                                    </div>

                                    <div className="companion-actions-bar">
                                        {(selectedItem.type === 'consumable' || selectedItem.isConsumable) && (
                                            <button 
                                                className="companion-btn assign-action-bar"
                                                onClick={() => {
                                                    window.dispatchEvent(new CustomEvent('spell-action-bar-assign-item', {
                                                        detail: { item: selectedItem, autoFindSlot: true }
                                                    }));
                                                }}
                                                title="Add consumable to Prepared Action Bar"
                                            >
                                                <i className="fas fa-wand-sparkles"></i> Action Bar
                                            </button>
                                        )}
                                        {getCompatibleSlots(selectedItem).length > 0 && (
                                            <button 
                                                className="companion-btn equip"
                                                onClick={() => {
                                                    const slots = getCompatibleSlots(selectedItem);
                                                    if (slots.length > 0) handleEquipItem(slots[0], selectedItem);
                                                }}
                                                title="Equip into character gear slot"
                                            >
                                                <i className="fas fa-shield-halved"></i> Equip
                                            </button>
                                        )}
                                        <button 
                                            className="companion-btn rotate"
                                            onClick={() => rotateItem(selectedItem.id)}
                                            title="Rotate shape (R key)"
                                        >
                                            <i className="fas fa-rotate-right"></i> Rotate
                                        </button>
                                        {selectedItem.quantity > 1 && (
                                            <button 
                                                className="companion-btn split"
                                                onClick={() => {
                                                    setItemToSplit(selectedItem);
                                                    setShowSplitStackModal(true);
                                                }}
                                                title="Split stack"
                                            >
                                                <i className="fas fa-scissors"></i> Split
                                            </button>
                                        )}
                                        <button 
                                            className="companion-btn discard"
                                            onClick={() => removeItem(selectedItem.id)}
                                            title="Discard this item"
                                        >
                                            <i className="fas fa-trash-can"></i> Discard
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="companion-empty-prompt">
                                <div className="companion-prompt-icon">
                                    <i className="fas fa-bag-shopping"></i>
                                </div>
                                <h4>Inventory Inspector</h4>
                                <p>Select any item in your bags to view detailed stats, rotate orientation, or equip gear.</p>
                            </div>
                        )}
                    </div>
                </div>

                <div className="inventory-bottom-bar">
                    <div className="currency-display-simple">
                        <div
                            className="currency-coin clickable-coin"
                            onClick={() => setShowCurrencyWithdrawModal(true)}
                            title="Click to withdraw platinum"
                        >
                            <img
                                src={getIconUrl('Container/Coins/golden-coin-single-isometric', 'items')}
                                alt="Platinum"
                                className="coin-icon coin-platinum"
                                onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="%23e5e4e2"/></svg>';
                                }}
                            />
                            <span className="currency-number">{currency.platinum}</span>
                        </div>
                        <div
                            className="currency-coin clickable-coin"
                            onClick={() => setShowCurrencyWithdrawModal(true)}
                            title="Click to withdraw gold"
                        >
                            <img
                                src={getIconUrl('Container/Coins/golden-coin-single-isometric', 'items')}
                                alt="Gold"
                                className="coin-icon coin-gold"
                                onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="%23ffd700"/></svg>';
                                }}
                            />
                            <span className="currency-number">{currency.gold}</span>
                        </div>
                        <div
                            className="currency-coin clickable-coin"
                            onClick={() => setShowCurrencyWithdrawModal(true)}
                            title="Click to withdraw silver"
                        >
                            <img
                                src={getIconUrl('Container/Coins/golden-coin-single-isometric', 'items')}
                                alt="Silver"
                                className="coin-icon coin-silver"
                                onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="%23c0c0c0"/></svg>';
                                }}
                            />
                            <span className="currency-number">{currency.silver}</span>
                        </div>
                        <div
                            className="currency-coin clickable-coin"
                            onClick={() => setShowCurrencyWithdrawModal(true)}
                            title="Click to withdraw copper"
                        >
                            <img
                                src={getIconUrl('Container/Coins/golden-coin-single-isometric', 'items')}
                                alt="Copper"
                                className="coin-icon coin-copper"
                                onError={(e) => {
                                    e.target.onerror = null;
                                    e.target.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="%23cd7f32"/></svg>';
                                }}
                            />
                            <span className="currency-number">{currency.copper}</span>
                        </div>
                    </div>

                    <div className="inventory-stats-inline">
                        <div className="inventory-stat-item">
                            <i className="fas fa-box-archive"></i>
                            <span>Bag:</span>
                            <strong>{items.length}</strong>
                        </div>
                        <div className="inventory-stat-item">
                            <i className="fas fa-weight-scale"></i>
                            <span>Weight:</span>
                            <strong>{(totalWeight?.total || 0).toFixed(1)} / {derivedStats?.carryingCapacity || 100} lbs</strong>
                        </div>
                        <div className="inventory-stat-item">
                            <i className="fas fa-gauge-high"></i>
                            <span>Encumbrance:</span>
                            <span
                                className={`encumbrance-pill ${encumbranceState}`}
                                style={{ cursor: 'help' }}
                                title="Hover to view encumbrance rules"
                                onMouseEnter={(e) => {
                                    setSectionHeaderTooltip({ visible: true, type: encumbranceState });
                                    setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                                }}
                                onMouseMove={(e) => {
                                    if (sectionHeaderTooltip.visible) {
                                        setSectionHeaderMousePos({ x: e.clientX, y: e.clientY });
                                    }
                                }}
                                onMouseLeave={() => setSectionHeaderTooltip({ visible: false, type: null })}
                            >
                                {encumbranceState.toUpperCase()}
                            </span>
                        </div>
                    </div>

                    {encumbranceState !== 'normal' && (
                        <div className={`encumbrance-text ${encumbranceState}`}>
                            <span className="encumbrance-penalty-text">
                                <i className="fas fa-triangle-exclamation" style={{ marginRight: '6px' }}></i>
                                {encumbranceState === 'encumbered' ? (
                                    'Encumbered: Speed -25%, Most Stats -5%, STR/CON +5%'
                                ) : (
                                    'Overencumbered: Speed -75%, Most Stats -15%, STR/CON +15%, Disadvantage'
                                )}
                            </span>
                        </div>
                    )}
                </div>
            </div>

            {/* Item Context Menu - Render at document level for proper positioning */}
            {abilityItems.length > 0 && <section aria-label="Inventory item abilities"><h3>Item abilities</h3>{abilityItems.map(item => <ItemAbilityAccess key={item.id} item={item} />)}</section>}
            {contextMenu.visible && ReactDOM.createPortal((() => {
                const item = items.find(i => i.id === contextMenu.itemId);
                const isContainer = item?.type === 'container';
                const isLocked = item?.containerProperties?.isLocked || false;

                if (!item) return null;

                const menuItems = [];

                // Rotate option
                menuItems.push({
                    icon: <i className="fas fa-redo"></i>,
                    label: 'Rotate',
                    onClick: () => {
                        rotateItem(contextMenu.itemId);
                        setContextMenu({ visible: false });
                    }
                });

                // Split Stack option
                if (item.quantity > 1) {
                    menuItems.push({
                        icon: <i className="fas fa-cut"></i>,
                        label: 'Split Stack',
                        onClick: () => {
                            setItemToSplit(item);
                            setShowSplitStackModal(true);
                            setContextMenu({ visible: false });
                        }
                    });
                }

                // Rename option
                menuItems.push({
                    icon: <i className="fas fa-edit"></i>,
                    label: 'Rename',
                    onClick: () => {
                        setItemToRename(item);
                        setShowRenameModal(true);
                        setContextMenu({ visible: false });
                    }
                });

                                // Equip/Use option - show based on item type
                // Show "Use" for consumable items and recipe scrolls
                if (item?.type === 'consumable' || item?.type === 'recipe') {
                    const actionText = item?.type === 'recipe' ? 'Learn' : 'Use';
                    menuItems.push({
                        icon: <i className="fas fa-hand-paper"></i>,
                        label: actionText,
                        onClick: () => {
                            handleUseConsumable(item);
                            setContextMenu({ visible: false });
                        }
                    });
                }

                // Show "Equip" for equippable items
                const compatibleSlots = getCompatibleSlots(item);
                if (compatibleSlots.length > 0) {

                                    // Auto-equip logic for items with obvious slots
                    const shouldAutoEquip = () => {
                        // Items with only one compatible slot should auto-equip
                        if (compatibleSlots.length === 1) {
                            return compatibleSlots[0];
                        }

                        // Check if this item should show expanded context menu
                        // These items have multiple slots and user should choose:
                        // - One-handed weapons (mainHand/offHand)
                        // - Rings (ring1/ring2)
                        // - Trinkets (trinket1/trinket2)
                        const itemType = item.type?.toLowerCase();
                        const subtype = item.subtype?.toLowerCase();
                        const weaponSlot = item.weaponSlot?.toLowerCase();

                        // One-handed weapons that can go in either hand
                        if (itemType === 'weapon' &&
                            (weaponSlot === 'one_handed' || weaponSlot === 'onehanded' || weaponSlot === 'one-handed') &&
                            compatibleSlots.includes('mainHand') && compatibleSlots.includes('offHand')) {
                            return null; // Show expanded context menu
                        }

                        // Rings - always show expanded menu
                        if ((itemType === 'accessory' && subtype?.includes('ring')) ||
                            (compatibleSlots.includes('ring1') && compatibleSlots.includes('ring2'))) {
                            return null; // Show expanded context menu
                        }

                        // Trinkets - always show expanded menu
                        if ((itemType === 'accessory' && (subtype?.includes('trinket') || subtype?.includes('charm'))) ||
                            (compatibleSlots.includes('trinket1') && compatibleSlots.includes('trinket2'))) {
                            return null; // Show expanded context menu
                        }

                        // For all other multi-slot items, auto-equip to first available slot
                        // This handles cases like armor that might fit multiple slots but has a preferred slot
                        if (compatibleSlots.length > 1) {
                            return compatibleSlots[0];
                        }

                        return null; // Fallback - show context menu
                    };

                    const autoEquipSlot = shouldAutoEquip();

                    if (autoEquipSlot) {
                        // Auto-equip directly
                        menuItems.push({
                            icon: <i className="fas fa-shield-alt"></i>,
                            label: 'Equip',
                            onClick: () => {
                                handleEquipItem(autoEquipSlot, item);
                                setContextMenu({ visible: false });
                            }
                        });
                    } else {
                        // Show equipment context menu for multi-slot items
                        menuItems.push({
                            icon: <i className="fas fa-shield-alt"></i>,
                            label: 'Equip',
                            onClick: () => {
                                // Create a mock event object for handleEquipmentContextMenu
                                const mockEvent = {
                                    preventDefault: () => {},
                                    stopPropagation: () => {},
                                    clientX: contextMenu.x,
                                    clientY: contextMenu.y
                                };
                                handleEquipmentContextMenu(mockEvent, item);
                                setContextMenu({ visible: false });
                            }
                        });
                    }
                }



                                // Container options
                if (isContainer) {
                    const containerOpenHandler = () => {
                        if (!isLocked) {
                            // Force container type to be 'container' if it's not already
                            if (item.type !== 'container') {
                                item.type = 'container';

                                // Update the type in the inventory store
                                useInventoryStore.getState().updateItem(item.id, {
                                    type: 'container'
                                });
                            }

                            // Check if container properties exist
                            if (!item.containerProperties) {
                                // Initialize container properties if missing
                                item.containerProperties = {
                                    gridSize: { rows: 4, cols: 6 },
                                    items: [],
                                    isLocked: false,
                                    lockType: 'none',
                                    lockDC: 0,
                                    lockCode: '',
                                    flavorText: '',
                                    maxAttempts: 3,
                                    failureAction: 'none',
                                    failureActionDetails: {
                                        removeItems: false,
                                        removePercentage: 50,
                                        destroyContainer: false,
                                        triggerTrap: false,
                                        trapDetails: '',
                                        transformIntoCreature: false,
                                        creatureType: ''
                                    }
                                };

                                // Update the container properties in the inventory store
                                useInventoryStore.getState().updateItem(item.id, {
                                    type: 'container',
                                    containerProperties: item.containerProperties
                                });
                            }

                            // Update the item store's openContainers set for consistency
                            try {
                                const itemStoreOpenContainers = useItemStore.getState().openContainers;
                                const newItemStoreOpenContainers = new Set(
                                    itemStoreOpenContainers instanceof Set
                                        ? itemStoreOpenContainers
                                        : new Set(Array.isArray(itemStoreOpenContainers) ? itemStoreOpenContainers : [])
                                );

                                newItemStoreOpenContainers.add(item.id);
                                useItemStore.setState({ openContainers: newItemStoreOpenContainers });
                            } catch (error) {
                                // Silent error handling
                            }

                            // Toggle the container open state in the local state
                            toggleContainerOpen(item.id);
                        } else {
                            // Show unlock modal for locked containers
                            setContainerToUnlock(item);
                            setShowUnlockModal(true);
                        }
                        setContextMenu({ visible: false });
                    };

                    menuItems.push({
                        icon: isLocked ? <i className="fas fa-unlock"></i> : <i className="fas fa-box-open"></i>,
                        label: isLocked ? 'Unlock Container' : 'Open Container',
                        onClick: containerOpenHandler
                    });

                                    // Debug container option
                    menuItems.push({
                        icon: <i className="fas fa-bug"></i>,
                        label: 'DEBUG: Force Open Container',
                        onClick: () => {
                            // Debug function to manually create a container window

                            // Force container type to be 'container'
                            item.type = 'container';

                            // Ensure container properties exist
                            if (!item.containerProperties) {
                                item.containerProperties = {
                                    gridSize: { rows: 4, cols: 6 },
                                    items: [],
                                    isLocked: false,
                                    lockType: 'none',
                                    lockDC: 0,
                                    lockCode: '',
                                    flavorText: '',
                                    maxAttempts: 3,
                                    failureAction: 'none',
                                    failureActionDetails: {
                                        removeItems: false,
                                        removePercentage: 50,
                                        destroyContainer: false,
                                        triggerTrap: false,
                                        trapDetails: '',
                                        transformIntoCreature: false,
                                        creatureType: ''
                                    }
                                };
                            }

                            // Update the container in the inventory store
                            useInventoryStore.getState().updateItem(item.id, {
                                type: 'container',
                                containerProperties: item.containerProperties
                            });

                            // Add to localOpenContainers
                            setLocalOpenContainers(prev => {
                                const newSet = new Set(prev);
                                newSet.add(item.id);
                                return newSet;
                            });

                            // Also update itemStore openContainers
                            const newItemStoreOpenContainers = new Set(
                                Array.from(useItemStore.getState().openContainers || [])
                            );
                            newItemStoreOpenContainers.add(item.id);
                            useItemStore.setState({ openContainers: newItemStoreOpenContainers });

                            setContextMenu({ visible: false });
                        },
                        className: 'debug'
                    });
                }

                // Delete option
                menuItems.push(
                    { type: 'separator' },
                    {
                        icon: <i className="fas fa-trash"></i>,
                        label: 'Delete',
                        onClick: () => {
                            removeItem(contextMenu.itemId);
                            setContextMenu({ visible: false });
                        },
                        className: 'danger'
                    }
                );

                return (
                    <UnifiedContextMenu
                        visible={true}
                        x={contextMenu.x}
                        y={contextMenu.y}
                        onClose={() => setContextMenu({ visible: false })}
                        items={menuItems}
                    />
                );
            })(),
                document.body
            )}

            {/* Equipment Context Menu - Render at document level for proper positioning */}
            {equipmentContextMenu.visible && ReactDOM.createPortal(
                <EquipmentContextMenu
                    x={equipmentContextMenu.x}
                    y={equipmentContextMenu.y}
                    item={equipmentContextMenu.item}
                    onClose={() => setEquipmentContextMenu({ visible: false })}
                    onEquip={handleEquipItem}
                    onOpenDurability={(item) => {
                        setEquipmentContextMenu({ visible: false });
                        setDurabilityModalItem(item);
                    }}
                />,
                document.body
            )}

            {/* Durability Adjust Modal */}
            {durabilityModalItem && (
                <DurabilityAdjustModal
                    visible={!!durabilityModalItem}
                    item={durabilityModalItem}
                    onClose={() => setDurabilityModalItem(null)}
                    onDurabilityChange={(itemId, newDurability) => {
                        useItemStore.getState().updateItemDurability(itemId, newDurability);
                    }}
                />
            )}

            {/* Resource Overflow / Overheal Confirmation Modal — Calm TTRPG Manuscript Theme */}
            <ResourceOverflowModal
                isOpen={showOverhealModal && !!overhealData}
                data={overhealData}
                itemName={overhealData?.item?.name}
                onCancel={() => {
                    // The choice is collected before any room submission, so Cancel leaves the conditions, the
                    // resources and the item quantity exactly as they were.
                    const firstOverheal = Array.isArray(overhealData) ? overhealData[0] : overhealData;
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

            {/* Item Tooltip - Using TooltipPortal for consistent positioning */}
            {showItemTooltip.visible && (
                <TooltipPortal>
                    <div
                        ref={tooltipRef}
                        style={{
                            position: 'fixed',
                            left: adjustedPosition.x,
                            top: adjustedPosition.y,
                            maxHeight: 'calc(100vh - 24px)',
                            overflowY: 'auto',
                            pointerEvents: 'none',
                            zIndex: 999999999
                        }}
                    >
                        {(() => {
                            const item = items.find(i => i.id === showItemTooltip.itemId);
                            if (!item) return null;

                            // Use the ItemTooltip component for consistent display
                            return <ItemTooltip item={item} />;
                        })()}
                    </div>
                </TooltipPortal>
            )}

            {/* Encumbrance Section Tooltip */}
            {sectionHeaderTooltip.visible && sectionHeaderTooltip.type && (
                <TooltipPortal>
                    <div
                        ref={sectionTooltipRef}
                        className="encumbrance-section-tooltip"
                        style={{
                            position: 'fixed',
                            left: sectionTooltipAdjustedPos.x,
                            top: sectionTooltipAdjustedPos.y,
                            pointerEvents: 'none',
                            zIndex: 999999999
                        }}
                    >
                        {(() => {
                            const data = ENCUMBRANCE_RULES[sectionHeaderTooltip.type];
                            if (!data) return null;
                            return (
                                <div className={`encumbrance-tooltip-box ${sectionHeaderTooltip.type}`}>
                                    <div className="encumbrance-tooltip-header">
                                        <div className="encumbrance-tooltip-icon-wrap">
                                            <i className={data.icon}></i>
                                        </div>
                                        <div className="encumbrance-tooltip-titles">
                                            <div className="encumbrance-tooltip-title">{data.title}</div>
                                            <div className="encumbrance-tooltip-tier">{data.tier}</div>
                                        </div>
                                        <span className="encumbrance-tooltip-badge">{data.badge}</span>
                                    </div>
                                    <div className="encumbrance-tooltip-range">
                                        <i className="fas fa-arrows-left-right" style={{ marginRight: '5px', opacity: 0.7 }}></i>
                                        {data.range}
                                    </div>
                                    <div className="encumbrance-tooltip-divider"></div>
                                    <p className="encumbrance-tooltip-summary">{data.summary}</p>
                                    <div className="encumbrance-tooltip-rules-heading">
                                        <i className="fas fa-scroll" style={{ marginRight: '6px', opacity: 0.85 }}></i>
                                        Rules &amp; Effects
                                    </div>
                                    <ul className="encumbrance-tooltip-rules-list">
                                        {data.rules.map((rule, idx) => (
                                            <li key={idx} className={`encumbrance-rule-item ${rule.positive ? 'positive' : 'negative'}`}>
                                                <span className="rule-icon"><i className={rule.icon}></i></span>
                                                <span className="rule-label">{rule.label}:</span>
                                                <span className="rule-value">{rule.value}</span>
                                            </li>
                                        ))}
                                    </ul>
                                    <div className="encumbrance-tooltip-footer">
                                        <i className="fas fa-circle-info" style={{ marginRight: '5px', opacity: 0.7 }}></i>
                                        {data.mechanicNote}
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                </TooltipPortal>
            )}

            {/* Item Action Panel - Mobile-friendly click-to-open tooltip with options */}
            {itemActionPanel.visible && itemActionPanel.anchorRect && (() => {
                const item = items.find(i => i.id === itemActionPanel.itemId);
                if (!item) return null;
                const isContainer = item?.type === 'container';
                const isLocked = item?.containerProperties?.isLocked || false;
                const qualityColor = getQualityColor(item.quality, item.rarity);
                                const compatibleSlots = getCompatibleSlots(item);
                const closePanel = () => setItemActionPanel({ visible: false, itemId: null, anchorRect: null });

                return ReactDOM.createPortal(
                    <>
                        <div className="item-action-backdrop" onClick={closePanel} />
                        <div
                            className="item-action-panel"
                            role="dialog"
                            aria-label={`Actions for ${getDisplayName(item)}`}
                            style={(() => {
                                const rect = itemActionPanel.anchorRect;
                                const panelWidth = 300;
                                const panelHeight = 560;
                                const margin = 8;
                                let left;
                                let top;
                                if (isMobile) {
                                    // Center the popup on screen in mobile view
                                    left = Math.max(margin, (window.innerWidth - panelWidth) / 2);
                                    top = Math.max(margin, (window.innerHeight - panelHeight) / 2);
                                } else {
                                    left = rect.left + rect.width / 2 - panelWidth / 2;
                                    top = rect.bottom + margin;
                                }
                                if (left < margin) left = margin;
                                if (left + panelWidth > window.innerWidth - margin) {
                                    left = window.innerWidth - panelWidth - margin;
                                }
                                if (top + panelHeight > window.innerHeight - margin) {
                                    top = isMobile
                                        ? Math.max(margin, window.innerHeight - panelHeight - margin)
                                        : rect.top - panelHeight - margin;
                                }
                                if (top < margin) top = margin;
                                return { left, top, borderColor: qualityColor };
                            })()}
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Inline item tooltip showing full details (header omitted; tooltip already identifies the item) */}
                            <div className="item-action-tooltip-embed">
                                <ItemTooltip item={item} />
                            </div>

                            <div className="item-action-buttons">
                                <button
                                    type="button"
                                    className="item-action-btn"
                                    onClick={() => {
                                        rotateItem(item.id);
                                        closePanel();
                                    }}
                                >
                                    <i className="fas fa-redo"></i>
                                    <span>Rotate</span>
                                </button>

                                {item.quantity > 1 && (
                                    <button
                                        type="button"
                                        className="item-action-btn"
                                        onClick={() => {
                                            setItemToSplit(item);
                                            setShowSplitStackModal(true);
                                            closePanel();
                                        }}
                                    >
                                        <i className="fas fa-cut"></i>
                                        <span>Split Stack</span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    className="item-action-btn"
                                    onClick={() => {
                                        setItemToRename(item);
                                        setShowRenameModal(true);
                                        closePanel();
                                    }}
                                >
                                    <i className="fas fa-edit"></i>
                                    <span>Rename</span>
                                </button>

                                {(item.type === 'consumable' || item.isConsumable) && (
                                    <button
                                        type="button"
                                        className="item-action-btn"
                                        onClick={() => {
                                            window.dispatchEvent(new CustomEvent('spell-action-bar-assign-item', {
                                                detail: { item, autoFindSlot: true }
                                            }));
                                            closePanel();
                                        }}
                                    >
                                        <i className="fas fa-wand-sparkles"></i>
                                        <span>Action Bar</span>
                                    </button>
                                )}

                                {(item.type === 'consumable' || item.type === 'recipe') && (
                                    <button
                                        type="button"
                                        className="item-action-btn primary"
                                        onClick={() => {
                                            handleUseConsumable(item);
                                            closePanel();
                                        }}
                                    >
                                        <i className="fas fa-hand-paper"></i>
                                        <span>{item.type === 'recipe' ? 'Learn' : 'Use'}</span>
                                    </button>
                                )}

                                {compatibleSlots.length > 0 && (
                                    <button
                                        type="button"
                                        className="item-action-btn primary"
                                        onClick={() => {
                                            if (compatibleSlots.length === 1) {
                                                handleEquipItem(compatibleSlots[0], item);
                                                closePanel();
                                            } else {
                                                // Open the slot picker (re-use the equipment context menu)
                                                const rect = itemActionPanel.anchorRect;
                                                const mockEvent = {
                                                    preventDefault: () => {},
                                                    stopPropagation: () => {},
                                                    clientX: rect.left + rect.width / 2,
                                                    clientY: rect.bottom
                                                };
                                                handleEquipmentContextMenu(mockEvent, item);
                                                closePanel();
                                            }
                                        }}
                                    >
                                        <i className="fas fa-shield-alt"></i>
                                        <span>Equip</span>
                                    </button>
                                )}

                                {isContainer && (
                                    <button
                                        type="button"
                                        className="item-action-btn primary"
                                        onClick={() => {
                                            if (!isLocked) {
                                                toggleContainerOpen(item.id);
                                            } else {
                                                setContainerToUnlock(item);
                                                setShowUnlockModal(true);
                                            }
                                            closePanel();
                                        }}
                                    >
                                        <i className={isLocked ? 'fas fa-unlock' : 'fas fa-box-open'}></i>
                                        <span>{isLocked ? 'Unlock Container' : 'Open Container'}</span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    className="item-action-btn danger"
                                    onClick={() => {
                                        removeItem(item.id);
                                        closePanel();
                                    }}
                                >
                                    <i className="fas fa-trash"></i>
                                    <span>Delete</span>
                                </button>
                            </div>
                        </div>
                    </>,
                    document.body
                );
            })()}

            {/* Unlock Container Modal */}
            {showUnlockModal && containerToUnlock && (
                <UnlockContainerModal
                    container={containerToUnlock}
                    onSuccess={() => {
                        // On successful unlock, open the container
                        toggleContainerOpen(containerToUnlock.id);
                        setShowUnlockModal(false);
                        setContainerToUnlock(null);
                    }}
                    onClose={() => {
                        setShowUnlockModal(false);
                        setContainerToUnlock(null);
                    }}
                />
            )}

            {/* Container Windows - Each ContainerWindow component uses its own React Portal */}
            {Array.from(localOpenContainers).map(containerId => {
                // First try to find the container in the inventory items
                let container = items.find(item => item.id === containerId);

                // If not found in inventory, try to find it in the item store
                if (!container) {
                    container = itemStoreItems.find(item => item.id === containerId);
                }

                if (!container) {
                    // Remove this container ID from the open containers set
                    setLocalOpenContainers(prev => {
                        const newSet = new Set(prev);
                        newSet.delete(containerId);
                        return newSet;
                    });
                    return null;
                }

                // Force container type to be 'container' if it's not already
                if (container.type !== 'container') {
                    container.type = 'container';
                }

                // Check if container properties exist
                if (!container.containerProperties) {
                    // Initialize container properties if missing
                    container.containerProperties = {
                        gridSize: { rows: 4, cols: 6 },
                        items: [],
                        isLocked: false,
                        lockType: 'none',
                        lockDC: 0,
                        lockCode: '',
                        flavorText: '',
                        maxAttempts: 3,
                        failureAction: 'none',
                        failureActionDetails: {
                            removeItems: false,
                            removePercentage: 50,
                            destroyContainer: false,
                            triggerTrap: false,
                            trapDetails: '',
                            transformIntoCreature: false,
                            creatureType: ''
                        }
                    };
                }

                // Return the ContainerWindow component
                return (
                    <ContainerWindow
                        key={containerId}
                        container={container}
                        onClose={() => toggleContainerOpen(containerId)}
                    />
                );
            })}

            {/* Currency Withdraw Modal */}
            {showCurrencyWithdrawModal && (
                <UnifiedCurrencyWithdrawModal
                    onClose={() => setShowCurrencyWithdrawModal(false)}
                />
            )}

            {/* Rename Item Modal */}
            {showRenameModal && itemToRename && ReactDOM.createPortal(
                <div className="modal-overlay" onClick={() => {
                    setShowRenameModal(false);
                    setItemToRename(null);
                }}>
                    <div className="modal-content rename-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>Rename Item</h3>
                            <button
                                className="close-button"
                                onClick={() => {
                                    setShowRenameModal(false);
                                    setItemToRename(null);
                                }}
                            >
                                ×</button>
                        </div>
                        <div className="modal-body">
                            <div className="rename-item-info">
                                <img
                                    src={getIconUrl(itemToRename.iconId || 'inv_misc_questionmark', 'items')}
                                    alt={itemToRename.name}
                                    className="item-icon-small"
                                    onError={(e) => {
                                        e.target.src = getIconUrl('Misc/Books/book-brown-teal-question-mark', 'items');
                                    }}
                                />
                                <div className="item-details">
                                    <div className="item-name">{itemToRename.name}</div>
                                    <div className="item-quantity">
                                        {itemToRename.quantity > 1 ? `Quantity: ${itemToRename.quantity}` : ''}
                                    </div>
                                </div>
                            </div>
                            <div className="rename-input-group">
                                <label htmlFor="rename-input">New Name:</label>
                                <input
                                    id="rename-input"
                                    type="text"
                                    defaultValue={itemToRename.customName || itemToRename.name}
                                    placeholder="Enter new name..."
                                    autoFocus
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            handleRenameItem();
                                        } else if (e.key === 'Escape') {
                                            setShowRenameModal(false);
                                            setItemToRename(null);
                                        }
                                    }}
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button
                                className="modal-button cancel"
                                onClick={() => {
                                    setShowRenameModal(false);
                                    setItemToRename(null);
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                className="modal-button confirm"
                                onClick={handleRenameItem}
                            >
                                Rename
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Split Stack Modal */}
            {showSplitStackModal && itemToSplit && ReactDOM.createPortal(
                <div className="modal-overlay" onClick={() => {
                    setShowSplitStackModal(false);
                    setItemToSplit(null);
                }}>
                    <div className="modal-content rename-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>Split Stack</h3>
                            <button
                                className="close-button"
                                onClick={() => {
                                    setShowSplitStackModal(false);
                                    setItemToSplit(null);
                                }}
                            >
                                ×</button>
                        </div>
                        <div className="modal-body">
                            <div className="rename-item-info">
                                <img
                                    src={getIconUrl(itemToSplit.iconId || 'inv_misc_questionmark', 'items')}
                                    alt={itemToSplit.name}
                                    className="item-icon-small"
                                    onError={(e) => {
                                        e.target.src = getIconUrl('Misc/Books/book-brown-teal-question-mark', 'items');
                                    }}
                                />
                                <div className="item-details">
                                    <div className="item-name">{getDisplayName(itemToSplit)}</div>
                                    <div className="item-quantity">
                                        Current Quantity: {itemToSplit.quantity}
                                    </div>
                                </div>
                            </div>
                            <div className="rename-input-group">
                                <label htmlFor="split-quantity-input">
                                    Amount to Split (Stack: {itemToSplit.quantity}):
                                </label>
                                <input
                                    id="split-quantity-input"
                                    type="number"
                                    min="1"
                                    max={itemToSplit.quantity - 1}
                                    defaultValue={Math.floor(itemToSplit.quantity / 2)}
                                    placeholder={`Enter amount (1-${itemToSplit.quantity - 1})...`}
                                    autoFocus
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            handleSplitStack();
                                        } else if (e.key === 'Escape') {
                                            setShowSplitStackModal(false);
                                            setItemToSplit(null);
                                        }
                                    }}
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button
                                className="modal-button cancel"
                                onClick={() => {
                                    setShowSplitStackModal(false);
                                    setItemToSplit(null);
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                className="modal-button confirm"
                                onClick={handleSplitStack}
                            >
                                Split
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}


            {/* Mobile touch-drag ghost - follows the finger while dragging an item */}
            {touchDragState.isDragging && touchDragState.item && ReactDOM.createPortal(
                <div
                    style={{
                        position: 'fixed',
                        left: touchDragState.currentX - 30,
                        top: touchDragState.currentY - 30,
                        width: 60,
                        height: 60,
                        pointerEvents: 'none',
                        zIndex: 999999999,
                        opacity: 0.9,
                        transform: 'scale(1.05)',
                        transition: 'none'
                    }}
                >
                    <img
                        src={touchDragState.item.iconId
                            ? getIconUrl(touchDragState.item.iconId, 'items')
                            : getIconUrl('Misc/Books/book-brown-teal-question-mark', 'items')
                        }
                        alt={getDisplayName(touchDragState.item)}
                        style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.5))'
                        }}
                        onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = getIconUrl('Misc/Books/book-brown-teal-question-mark', 'items');
                        }}
                    />
                </div>,
                document.body
            )}

        </div>
    );
});

InventoryWindow.displayName = 'InventoryWindow';

export default InventoryWindow;
