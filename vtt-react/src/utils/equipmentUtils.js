// Equipment utility functions for determining slot compatibility and managing equipment

/**
 * Checks if an item is a two-handed weapon
 * @param {Object} item - The item to check
 * @returns {boolean} True if the item is a two-handed weapon
 */
export function isTwoHandedWeapon(item) {
    if (!item || item.type?.toLowerCase() !== 'weapon') return false;

    const weaponSlot = item.weaponSlot;
    const weaponSlotLower = weaponSlot?.toLowerCase();
    const subtype = item.subtype?.toLowerCase();
    const name = item.name?.toLowerCase() || '';

    // Ranged weapons should NOT be treated as two-handed weapons
    // They go in the ranged slot instead
    if (weaponSlot === 'RANGED' || weaponSlotLower === 'ranged') {
        return false;
    }

    // Check if it's a ranged weapon by subtype or name BEFORE checking for two-handed
    if (subtype?.includes('bow') || subtype?.includes('crossbow') ||
        subtype?.includes('wand') || subtype?.includes('thrown') ||
        name.includes('bow') || name.includes('crossbow') ||
        name.includes('wand') || name.includes('thrown')) {
        return false; // Ranged weapons are not two-handed
    }

    // Check explicit two-handed designation (handle both uppercase and lowercase)
    if (weaponSlot === 'TWO_HANDED' || weaponSlotLower === 'two_handed' ||
        weaponSlotLower === 'twohanded' || weaponSlotLower === 'two-handed') {
        return true;
    }

    // Check subtype for two-handed indicators (excluding ranged weapons already checked above)
    if (subtype?.includes('two') || subtype?.includes('great') ||
        subtype?.includes('staff') || subtype?.includes('polearm') ||
        subtype?.includes('halberd') || subtype?.includes('pike') ||
        subtype?.includes('glaive') || subtype?.includes('scythe')) {
        return true;
    }

    // Check name for two-handed indicators (excluding ranged weapons already checked above)
    if (name.includes('two-handed') || name.includes('greatsword') ||
        name.includes('greataxe') || name.includes('staff') ||
        name.includes('polearm') || name.includes('halberd')) {
        return true;
    }

    return false;
}

/**
 * Determines which equipment slots an item can be equipped to
 * @param {Object} item - The item to check
 * @returns {Array} Array of compatible slot names
 */
export function getCompatibleSlots(item) {
    if (!item) return [];

    // First, check if the item has an explicit slots array - this takes highest priority
    if (item.slots && Array.isArray(item.slots) && item.slots.length > 0) {
        return item.slots.flatMap(slot => {
            if (slot === 'off_hand') return ['offHand'];
            if (slot === 'main_hand') return ['mainHand'];
            if (slot === 'ring1' || slot === 'ring2') return [slot];
            if (slot === 'trinket1' || slot === 'trinket2') return [slot];
            if (slot === 'trinket') return ['trinket1', 'trinket2'];
            if (slot === 'ring' || slot === 'finger') return ['ring1', 'ring2'];
            if (slot === 'hands' || slot === 'hand') return ['gloves'];
            return [slot];
        });
    }

    const itemType = item.type?.toLowerCase();
    const subtype = item.subtype?.toLowerCase();
    const weaponSlot = item.weaponSlot; // Don't convert to lowercase - keep original case
    const hand = item.hand; // Don't convert to lowercase - keep original case

    // Normalization helper for hand/slot strings
    const normalize = (str) => str?.toUpperCase().replace(/[\s_-]/g, '') || '';

    // Handle weapons
    if (itemType === 'weapon') {
        const normSlot = normalize(weaponSlot);
        const normHand = normalize(hand);

        // First check if it's a two-handed weapon - this takes priority
        if (isTwoHandedWeapon(item)) {
            return ['mainHand'];
        }

        // Handle TWO_HANDED weapons
        if (normSlot === 'TWOHANDED') {
            return ['mainHand'];
        }

        // Handle RANGED weapons
        if (normSlot === 'RANGED') {
            return ['ranged'];
        }

        // Handle MAIN_HAND weapons (new direct slot type)
        if (normSlot === 'MAINHAND') {
            return ['mainHand'];
        }

        // Handle OFF_HAND weapons (new direct slot type)
        if (normSlot === 'OFFHAND') {
            return ['offHand'];
        }

        // Handle ONE_HANDED weapons - check hand preference
        if (normSlot === 'ONEHANDED') {
            // Check hand preference for one-handed weapons
            if (normHand === 'MAINHAND') {
                return ['mainHand'];
            } else if (normHand === 'OFFHAND') {
                return ['offHand'];
            } else if (normHand === 'ONEHAND') {
                // Can go in either hand
                return ['mainHand', 'offHand'];
            } else {
                // Default for one-handed weapons without specific hand preference
                return ['mainHand', 'offHand'];
            }
        }

        // Default weapon slot logic based on subtype
        if (subtype?.includes('bow') || subtype?.includes('crossbow') ||
            subtype?.includes('wand') || subtype?.includes('thrown')) {
            return ['ranged'];
        } else if (subtype?.includes('shield')) {
            return ['offHand'];
        } else if (subtype?.includes('staff') || subtype?.includes('polearm') ||
            subtype?.includes('greatsword') || subtype?.includes('greataxe') ||
            subtype?.includes('maul') || subtype?.includes('halberd')) {
            return ['mainHand']; // Two-handed weapons
        } else {
            // One-handed weapons can go in either hand by default
            return ['mainHand', 'offHand'];
        }
    }

    // Handle armor
    else if (itemType === 'armor') {
        // Check for shield FIRST - shields go to offHand slot, not armor slots
        if (subtype === 'SHIELD' || subtype?.toLowerCase() === 'shield' ||
            item.slots?.includes('offHand') || item.slots?.includes('off_hand')) {
            return ['offHand'];
        } else if (subtype?.includes('helmet') || subtype?.includes('head') || subtype?.includes('hat')) {
            return ['head'];
        } else if (subtype?.includes('shoulder') || subtype?.includes('pauldron')) {
            return ['shoulders'];
        } else if (subtype?.includes('chest') || subtype?.includes('breastplate') ||
            subtype?.includes('robe') || subtype?.includes('tunic') || subtype?.includes('vest')) {
            return ['chest'];
        } else if (subtype?.includes('leg') || subtype?.includes('pants') ||
            subtype?.includes('greaves') || subtype?.includes('leggings')) {
            return ['legs'];
        } else if (subtype?.includes('boot') || subtype?.includes('feet') ||
            subtype?.includes('shoes') || subtype?.includes('sandals')) {
            return ['feet'];
        } else if (subtype?.includes('glove') || subtype?.includes('gauntlet') ||
            subtype?.includes('hand')) {
            return ['gloves'];
        } else if (subtype?.includes('belt') || subtype?.includes('waist') || subtype?.includes('girdle')) {
            return ['waist'];
        } else if (subtype?.includes('bracer') || subtype?.includes('wrist') || subtype?.includes('bracelet')) {
            return ['wrists'];
        } else if (subtype?.includes('cloak') || subtype?.includes('cape') ||
            subtype?.includes('back') || subtype?.includes('mantle')) {
            return ['back'];
        } else if (subtype?.includes('neck') || subtype?.includes('necklace') || subtype?.includes('amulet')) {
            return ['neck'];
        } else if (subtype?.includes('ring')) {
            return ['ring1', 'ring2'];
        } else {
            // Default armor slot based on name
            const name = item.name?.toLowerCase() || '';
            if (name.includes('helmet') || name.includes('hat') || name.includes('crown')) {
                return ['head'];
            } else if (name.includes('chest') || name.includes('armor') || name.includes('breastplate')) {
                return ['chest'];
            } else if (name.includes('cloak') || name.includes('cape')) {
                return ['back'];
            } else if (name.includes('belt') || name.includes('waist')) {
                return ['waist'];
            } else if (name.includes('boot') || name.includes('shoes')) {
                return ['feet'];
            } else if (name.includes('glove') || name.includes('gauntlet')) {
                return ['gloves'];
            } else if (name.includes('ring')) {
                return ['ring1', 'ring2'];
            } else if (name.includes('necklace') || name.includes('amulet')) {
                return ['neck'];
            }
        }
    }

    // Handle accessories
    else if (itemType === 'accessory') {
        if (subtype?.includes('ring')) {
            return ['ring1', 'ring2'];
        } else if (subtype?.includes('necklace') || subtype?.includes('amulet') ||
            subtype?.includes('neck')) {
            return ['neck'];
        } else if (subtype?.includes('trinket') || subtype?.includes('charm')) {
            return ['trinket1', 'trinket2'];
        } else {
            // Default accessory logic based on name
            const name = item.name?.toLowerCase() || '';
            if (name.includes('ring')) {
                return ['ring1', 'ring2'];
            } else if (name.includes('necklace') || name.includes('amulet')) {
                return ['neck'];
            } else {
                return ['trinket1', 'trinket2'];
            }
        }
    }

    // Handle clothing
    else if (itemType === 'clothing') {
        if (subtype?.includes('shirt')) {
            return ['shirt'];
        } else if (subtype?.includes('tabard')) {
            return ['tabard'];
        }
    }

    // Handle items with explicit slot specification
    if (item.slot) {
        return [item.slot.toLowerCase()];
    }

    // Handle items with slots array
    if (Array.isArray(item.slots)) {
        return item.slots.map(slot => slot.toLowerCase());
    }

    // Default fallback
    return [];
}

/**
 * Checks if an item can be equipped to a specific slot
 * @param {Object} item - The item to check
 * @param {string} slotName - The slot to check
 * @returns {boolean} True if the item can be equipped to the slot
 */
export function canEquipToSlot(item, slotName) {
    const compatibleSlots = getCompatibleSlots(item);
    return compatibleSlots.includes(slotName);
}

/**
 * Gets the display name for an equipment slot
 * @param {string} slotName - The slot name
 * @returns {string} Human-readable slot name
 */
export function getSlotDisplayName(slotName) {
    const slotNames = {
        head: 'Head',
        neck: 'Neck',
        shoulders: 'Shoulders',
        back: 'Back',
        chest: 'Chest',
        shirt: 'Shirt',
        tabard: 'Tabard',
        wrists: 'Wrists',
        gloves: 'Hands',
        hands: 'Hands',
        waist: 'Waist',
        legs: 'Legs',
        feet: 'Feet',
        ring1: 'Ring 1',
        ring2: 'Ring 2',
        trinket1: 'Trinket 1',
        trinket2: 'Trinket 2',
        mainHand: 'Main Hand',
        offHand: 'Off Hand',
        ranged: 'Ranged'
    };

    return slotNames[slotName] || slotName;
}

/**
 * Gets the display name for an equipment slot when equipping a specific item
 * For two-handed weapons going to main hand, shows "Two-Handed" instead of "Main Hand"
 * @param {string} slotName - The slot name
 * @param {Object} item - The item being equipped
 * @returns {string} Human-readable slot name
 */
export function getEquipSlotDisplayName(slotName, item) {
    // For two-handed weapons going to main hand, show "Two-Handed"
    if (slotName === 'mainHand' && item && isTwoHandedWeapon(item)) {
        return 'Two-Handed';
    }

    // For all other cases, use the standard slot display name
    return getSlotDisplayName(slotName);
}

/**
 * Creates an equipment-ready version of an inventory item
 * This normalizes the item for display in equipment slots (1x1 size)
 * @param {Object} item - The inventory item
 * @returns {Object} Equipment-ready item
 */
export function createEquipmentItem(item) {
    if (!item) return null;

    return {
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
}

/**
 * Creates an inventory-ready version of an equipped item
 * This restores the item's original dimensions for inventory placement
 * @param {Object} item - The equipped item
 * @returns {Object} Inventory-ready item
 */
export function createInventoryItem(item) {
    if (!item) return null;

    return {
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
}



/**
 * Gets slots that should be cleared when equipping a two-handed weapon
 * @param {string} slotName - The slot being equipped to
 * @returns {Array} Array of slot names to clear
 */
export function getSlotsToCleanForTwoHanded(slotName) {
    if (slotName === 'mainHand') {
        return ['offHand']; // Clear off-hand when equipping two-handed to main hand
    }
    return [];
}

/**
 * Returns true if an item is broken (either flagged broken or at 'broken'/0 durability)
 * and therefore cannot be re-equipped or grant bonuses until mended to at least d4.
 */
export function isItemBroken(item) {
    if (!item || typeof item !== 'object') return false;
    if (item.broken === true) return true;
    if (item.durability === 0) return true;
    if (typeof item.durability === 'string' && item.durability.trim().toLowerCase() === 'broken') return true;
    return false;
}

/**
 * Validates if an item can be equipped to a slot given current equipment
 * @param {Object} item - The item to equip
 * @param {string} slotName - The slot to equip to
 * @param {Object} currentEquipment - Current equipment state
 * @returns {Object} Validation result with isValid and reason
 */
export function validateEquipment(item, slotName, currentEquipment) {
    if (isItemBroken(item)) {
        return {
            isValid: false,
            reason: `${item.name || 'This item'} is broken and cannot be re-equipped until mended to at least d4`
        };
    }

    // Check if item is compatible with the slot
    if (!canEquipToSlot(item, slotName)) {
        return {
            isValid: false,
            reason: `${item.name} cannot be equipped to ${getSlotDisplayName(slotName)}`
        };
    }

    // Check two-handed weapon conflicts
    if (slotName === 'offHand') {
        const mainHandItem = currentEquipment.mainHand;
        if (mainHandItem && isTwoHandedWeapon(mainHandItem)) {
            return {
                isValid: false,
                reason: `Cannot equip to off-hand while wielding two-handed weapon: ${mainHandItem.name}`
            };
        }
    }

    return { isValid: true };
}

/**
 * Checks if the off-hand slot should be disabled due to two-handed weapon
 * @param {Object} currentEquipment - Current equipment state
 * @returns {boolean} True if off-hand should be disabled
 */
export function isOffHandDisabled(currentEquipment) {
    const mainHandItem = currentEquipment?.mainHand;
    return mainHandItem && isTwoHandedWeapon(mainHandItem);
}

/**
 * Standard canonical equipment slot keys used across character sheet and stores
 */
export const EQUIPMENT_SLOT_KEYS = [
    'head', 'neck', 'shoulders', 'back', 'chest', 'shirt', 'tabard', 'wrists',
    'gloves', 'waist', 'legs', 'feet', 'ring1', 'ring2', 'trinket1', 'trinket2',
    'mainHand', 'offHand', 'ranged'
];

/**
 * Creates a fresh empty equipment object with all slots initialized to null
 * @returns {Object} Empty equipment object
 */
export function createEmptyEquipment() {
    return {
        head: null,
        neck: null,
        shoulders: null,
        back: null,
        chest: null,
        shirt: null,
        tabard: null,
        wrists: null,
        gloves: null,
        waist: null,
        legs: null,
        feet: null,
        ring1: null,
        ring2: null,
        trinket1: null,
        trinket2: null,
        mainHand: null,
        offHand: null,
        ranged: null
    };
}

function normalizeStoredEquipmentItem(item) {
    const normalizedItem = createEquipmentItem(item);
    if (normalizedItem && item && item.isEquipped === false) {
        return {
            ...normalizedItem,
            isEquipped: false
        };
    }
    return normalizedItem;
}

/**
 * Normalizes an equipment object to ensure all standard slots exist and migrates legacy slot keys
 * (e.g. weapon -> mainHand, armor -> chest, shield -> offHand, ring/finger -> ring1/ring2).
 * Strips legacy non-standard keys so phantom bonuses aren't calculated for unrendered slots.
 * @param {Object|Array} equipment - Raw equipment from store/persistence
 * @returns {Object} Normalized equipment object
 */
export function normalizeEquipment(equipment) {
    const normalized = createEmptyEquipment();

    if (!equipment || typeof equipment !== 'object' || Array.isArray(equipment)) {
        return normalized;
    }

    const isValidEquipmentRecord = (item) =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item) && (item.id || item.name));

    // 1. Copy standard slots (ensure valid item format)
    EQUIPMENT_SLOT_KEYS.forEach(slot => {
        const item = equipment[slot];
        if (isValidEquipmentRecord(item)) {
            normalized[slot] = normalizeStoredEquipmentItem(item);
        }
    });

    // 2. Migrate legacy 1:1 slot keys when the canonical slot is empty
    const legacyOneToOneSlots = [
        ['weapon', 'mainHand'],
        ['armor', 'chest'],
        ['shield', 'offHand'],
        ['main_hand', 'mainHand'],
        ['off_hand', 'offHand'],
        ['hands', 'gloves'],
        ['hand', 'gloves']
    ];
    legacyOneToOneSlots.forEach(([legacySlot, targetSlot]) => {
        const item = equipment[legacySlot];
        if (!normalized[targetSlot] && isValidEquipmentRecord(item)) {
            normalized[targetSlot] = normalizeStoredEquipmentItem(item);
        }
    });

    // 3. Migrate legacy ring/finger slots into ring1 / ring2 without overwriting canonical slots
    ['ring', 'finger'].forEach(legacySlot => {
        const item = equipment[legacySlot];
        if (!isValidEquipmentRecord(item)) return;
        if (!normalized.ring1) {
            normalized.ring1 = normalizeStoredEquipmentItem(item);
        } else if (!normalized.ring2) {
            normalized.ring2 = normalizeStoredEquipmentItem(item);
        }
    });

    return normalized;
}

