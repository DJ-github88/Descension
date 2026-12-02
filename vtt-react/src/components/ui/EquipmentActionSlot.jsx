import React from 'react';
import PropTypes from 'prop-types';
import { getIconUrl, getItemFallbackIcon } from '../../utils/assetManager';
import { RARITY_COLORS } from '../../constants/itemConstants';
import ActionFanOutMenu from './ActionFanOutMenu';
import { resolveWeaponSkillInfo } from '../../utils/weaponSkillLookup';
import { isItemBroken } from '../../services/itemAbilityEligibility';
import { kindOf } from '../../services/equipmentBlocking';
import './EquipmentActionSlot.css';

const DEFAULT_SLOT_ICONS = {
    mainHand: getIconUrl('Armor/Neck/magical-sword-pendant', 'items'),
    offHand: getIconUrl('Weapons/Shields/shield-heater-wooden-brown-worn-cracks-beige-boss', 'items'),
    ranged: getIconUrl('Weapons/Bows/bow-simple-brown-tan-grip', 'items')
};

const SLOT_LABELS = {
    mainHand: 'MH',
    offHand: 'OH',
    ranged: 'RNG'
};

export default function EquipmentActionSlot({
    slotName,
    item,
    actions = [],
    isOpen = false,
    isDisabled = false,
    onToggleOpen,
    onActionClick,
    onActionMouseEnter,
    onActionMouseLeave,
    onActionMouseMove,
    onActionFocus,
    onActionBlur,
    onViewWeaponTable,
    onSlotMouseEnter,
    onSlotMouseLeave,
    onSlotMouseMove
}) {
    const isEmpty = !item;
    const slotLabel = SLOT_LABELS[slotName] || slotName;

    // Determine rarity border
    const quality = item?.quality || item?.rarity || 'common';
    const rarityBorderColor = item ? (RARITY_COLORS[quality.toLowerCase()]?.border || '#8B4513') : null;

    // Check if broken, shield, and canonical/numeric durability
    const broken = isItemBroken(item);
    const isShield = Boolean(item && (
        kindOf(item) === 'shield' ||
        item.subtype?.toLowerCase().includes('shield') ||
        item.subtype?.toLowerCase().includes('buckler') ||
        item.name?.toLowerCase().includes('shield')
    ));

    const rawDur = item ? (
        typeof item.durability === 'string'
            ? item.durability
            : (item.durability?.current ?? item.currentDurability ?? item.stats?.durability ?? null)
    ) : null;
    const maxDurability = item ? ((item.durability && typeof item.durability === 'object' ? item.durability.max : null) ?? item.maxDurability ?? null) : null;
    const durabilityText = !item
        ? null
        : broken
            ? 'Broken'
            : typeof rawDur === 'string'
                ? rawDur
                : (rawDur !== null && rawDur !== undefined)
                    ? (maxDurability !== null && maxDurability !== undefined ? `${rawDur}/${maxDurability}` : String(rawDur))
                    : (item.blockingDice ? String(item.blockingDice) : null);

    const getItemImageSrc = () => {
        if (!item) {
            return DEFAULT_SLOT_ICONS[slotName] || (typeof getItemFallbackIcon === 'function' ? getItemFallbackIcon(null, slotName) : null);
        }
        if (item.imageUrl) return item.imageUrl;
        if (item.icon) return getIconUrl(item.icon, 'items');
        if (item.iconId) return getIconUrl(item.iconId, 'items');
        return (typeof getItemFallbackIcon === 'function' ? getItemFallbackIcon(item, slotName) : null) || DEFAULT_SLOT_ICONS[slotName];
    };

    return (
        <div className={`equipment-action-slot-wrapper slot-${slotName}`}>
            {/* Elevated Equipment Slot */}
            <div
                className={`equipment-action-slot ${isEmpty ? 'empty' : 'equipped'} ${isDisabled ? 'disabled' : ''} ${broken ? 'broken' : ''} ${isOpen ? 'active-open' : ''}`}
                style={rarityBorderColor && !isEmpty ? { borderColor: rarityBorderColor } : undefined}
                title={item?.name || slotLabel}
                aria-label={item?.name || slotLabel}
                data-broken={broken ? 'true' : undefined}
                onClick={(e) => {
                    e.stopPropagation();
                    if (!isDisabled && onToggleOpen) {
                        onToggleOpen(slotName);
                    }
                }}
                onMouseEnter={(e) => {
                    if (onSlotMouseEnter) {
                        onSlotMouseEnter(e, item, slotName);
                    }
                }}
                onMouseMove={(e) => {
                    if (onSlotMouseMove) {
                        onSlotMouseMove(e);
                    }
                }}
                onMouseLeave={(e) => {
                    if (onSlotMouseLeave) {
                        onSlotMouseLeave();
                    }
                }}
            >
                <div className="equipment-slot-img-wrap">
                    <img
                        src={getItemImageSrc()}
                        alt={item?.name || slotName}
                        style={{ opacity: isEmpty ? 0.45 : isDisabled ? 0.3 : 1 }}
                        onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = (typeof getItemFallbackIcon === 'function' ? getItemFallbackIcon(item, slotName) : null) || DEFAULT_SLOT_ICONS[slotName];
                        }}
                    />
                </div>

                {/* Disabled Overlay (e.g. 2-Handed weapon equipped in MH) */}
                {isDisabled && (
                    <div className="disabled-cross-overlay">
                        <div className="cross-bar bar-1" />
                        <div className="cross-bar bar-2" />
                    </div>
                )}

                {/* Shield Durability Badge */}
                {isShield && durabilityText !== null && !isDisabled && (
                    <div
                        className={`shield-durability-pill ${broken ? 'broken' : ''}`}
                        data-durability={typeof rawDur === 'string' ? rawDur : (broken ? 'broken' : String(durabilityText))}
                    >
                        🛡️ {durabilityText}
                    </div>
                )}

                {/* Broken Item Badge */}
                {broken && !isDisabled && (
                    <div className="broken-item-badge" aria-label="Broken item">
                        Broken
                    </div>
                )}

                {/* Action Count Pip */}
                {!isDisabled && actions.length > 0 && (
                    <div className="action-count-indicator">
                        {actions.length}
                    </div>
                )}
            </div>

            {/* Radial Fan-Out Popout Menu */}
            <ActionFanOutMenu
                actions={actions}
                isOpen={isOpen && !isDisabled}
                slotType={slotName}
                onActionClick={onActionClick}
                onActionMouseEnter={onActionMouseEnter}
                onActionMouseLeave={onActionMouseLeave}
                onActionMouseMove={onActionMouseMove}
                onActionFocus={onActionFocus}
                onActionBlur={onActionBlur}
                onViewWeaponTable={
                    onViewWeaponTable && item && !isDisabled
                    && resolveWeaponSkillInfo(item, { slotName }).status === 'available'
                        ? onViewWeaponTable
                        : undefined
                }
            />
        </div>
    );
}

EquipmentActionSlot.propTypes = {
    slotName: PropTypes.string.isRequired,
    item: PropTypes.object,
    actions: PropTypes.array,
    isOpen: PropTypes.bool,
    isDisabled: PropTypes.bool,
    onToggleOpen: PropTypes.func,
    onActionClick: PropTypes.func,
    onActionMouseEnter: PropTypes.func,
    onActionMouseLeave: PropTypes.func,
    onActionMouseMove: PropTypes.func,
    onActionFocus: PropTypes.func,
    onActionBlur: PropTypes.func,
    onViewWeaponTable: PropTypes.func,
    onSlotMouseEnter: PropTypes.func,
    onSlotMouseLeave: PropTypes.func,
    onSlotMouseMove: PropTypes.func
};
