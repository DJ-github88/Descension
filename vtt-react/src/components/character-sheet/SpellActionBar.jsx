import React, { useState, useEffect, useRef } from 'react';
import useCharacterStore from '../../store/characterStore';
import useInventoryStore from '../../store/inventoryStore';
import useDiceStore from '../../store/diceStore';
import useChatStore from '../../store/chatStore';
import useConditionStore from '../../store/conditionStore';
import useGameStore from '../../store/gameStore';
import { applyItemConditions, postInventoryNotice, consumableNotUsedText, consumeKey, withConsumeLock, settleEarlierUse, sendRemainingRecords, markUseCompleted, isHeld, releaseHeld, findActor, preserveAcceptedForReconciliation, planConsumableResources } from '../../services/consumableCondition';
import { getCustomIconUrl, getIconUrl, getAbilityIconUrl } from '../../utils/assetManager';
import UnifiedSpellCard from '../spellcrafting-wizard/components/common/UnifiedSpellCard';
import { missingHealthFormula } from '../spellcrafting-wizard/components/common/healthFormulaDisclosure';
import ItemTooltip from '../item-generation/ItemTooltip';
import { ALL_CLASS_SPELLS } from '../../data/classSpellGenerator';
import { resolveClassResourceEngineId } from '../../data/classResourceAliases';
import { normalizeManagedClassResource, getManagedSpellResourcePlan } from '../../data/classResourceContracts';
import { getActiveHeritageAbilities } from '../../data/heritageEdgeAdapter';
import { toCanonicalSphere, extractSphereRequirementsAndGains } from '../../data/classResourceBanks';
import { RARITY_COLORS } from '../../constants/itemConstants';
import { createDeck, drawCards } from '../spellcrafting-wizard/core/mechanics/cardSystem';
import { flipMultipleCoins } from '../spellcrafting-wizard/core/mechanics/coinSystem';
import { useCharacterSpells } from '../../hooks/useCharacterSpells';
import { routeSpellCast, isP9Routed, spellDiagnostic } from '../../services/spellConsequenceService';
import { routeWeaponStrike, strikeDiagnostic } from '../../services/weaponStrikeService';
import { postManualNotice, MANUAL_NOTE, extractManualSpellDraft } from '../../services/manualActionGate';
import { isSignedGrantId } from '../../services/grantAbilityRuntime';
import { createScopedNativeFamily } from '../../persistence/scopedNativeFamily';
import EquipmentActionSlot from '../ui/EquipmentActionSlot';
import WeaponSkillTable from './WeaponSkillTable';
import { getActionsForSlot } from '../../data/weaponActionSpells';
import { normalizeEquipment, isOffHandDisabled as checkOffHandDisabled } from '../../utils/equipmentUtils';
import { getSpellDisplayName } from '../../utils/spellDisplayNames';
import { evaluateEquippedItemEligibility } from '../../services/itemAbilityEligibility';
import useNotificationStore from '../../store/notificationStore';
import useTooltipPosition from '../common/useTooltipPosition';
import TooltipPortal from '../tooltips/TooltipPortal';
import './SpellActionBar.css';

// Wave B closure: spell action bars are verified-owner scoped private authored state.
const spellActionBarFamily = createScopedNativeFamily({
  familyId: 'character.spellActionBar',
  legacyKeys: []
});

const DEFAULT_SLOT_COUNT = 10;
const HOTKEY_LABELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

export { toCanonicalSphere, extractSphereRequirementsAndGains };

export const getSpellTooltipCostSummary = (spellData) => {
  if (!spellData) return '';
  const { costs: sphereCosts, gains: sphereGains } = extractSphereRequirementsAndGains(spellData);
  const parts = [];

  const sphereCostCounts = {};
  sphereCosts.forEach(s => {
    const name = s.charAt(0).toUpperCase() + s.slice(1);
    sphereCostCounts[name] = (sphereCostCounts[name] || 0) + 1;
  });
  Object.entries(sphereCostCounts).forEach(([name, count]) => {
    parts.push(`${count} ${name}`);
  });

  const sphereGainCounts = {};
  sphereGains.forEach(s => {
    const name = s.charAt(0).toUpperCase() + s.slice(1);
    sphereGainCounts[name] = (sphereGainCounts[name] || 0) + 1;
  });
  Object.entries(sphereGainCounts).forEach(([name, count]) => {
    parts.push(`+${count} ${name}`);
  });

  const missingHealth = missingHealthFormula(spellData);
  const mana = Number(spellData.manaCost || spellData.resourceCost?.mana || spellData.resourceCost?.resourceValues?.mana || 0);
  if (mana > 0) parts.push(`${mana} MP`);
  else if (missingHealth) parts.push('0 Mana');

  const ap = Number(spellData.apCost || spellData.resourceCost?.actionPoints || spellData.resourceCost?.resourceValues?.actionPoints || (spellData.spellType === 'PASSIVE' ? 0 : (spellData.spellType === 'FREE_ACTION' ? 0 : 1)));
  if (ap > 0) parts.push(`${ap} AP`);

  if (missingHealth) parts.push(missingHealth);
  if (spellData.damageFormula) parts.push(spellData.damageFormula);
  if (spellData.healingFormula) parts.push(`Heal: ${spellData.healingFormula}`);

  return parts.join(' • ');
};

// Dynamic Formula Evaluator with primary attributes and elemental spell powers
export const resolveDynamicSpellFormula = (spellData, charStore) => {
  if (!spellData) return null;

  // 1. Primary character attributes
  const rawAttrs = charStore?.attributes || charStore?.stats || {};
  const getScore = (keys) => {
    for (const k of keys) {
      if (typeof rawAttrs[k] === 'number') return rawAttrs[k];
      if (typeof rawAttrs[k]?.value === 'number') return rawAttrs[k].value;
      if (typeof charStore?.[k] === 'number') return charStore[k];
    }
    return 10;
  };

  const str = getScore(['strength', 'str']);
  const agi = getScore(['agility', 'agi', 'dexterity', 'dex']);
  const con = getScore(['constitution', 'con']);
  const int = getScore(['intelligence', 'int', 'intellect']);
  const spir = getScore(['spirit', 'spir', 'wisdom', 'wis']);
  const cha = getScore(['charisma', 'cha']);

  const getMod = (score) => Math.floor((score - 10) / 2);
  const intMod = getMod(int);
  const strMod = getMod(str);
  const agiMod = getMod(agi);
  const spirMod = getMod(spir);
  const chaMod = getMod(cha);
  const conMod = getMod(con);

  // 2. Spell powers / elemental damage bonuses
  const rawSpellPower = charStore?.spellPower || charStore?.stats?.spellPower || {};
  const getPower = (keys) => {
    for (const k of keys) {
      if (typeof rawSpellPower[k] === 'number') return rawSpellPower[k];
      if (typeof charStore?.stats?.[`${k}_spell_power`] === 'number') return charStore.stats[`${k}_spell_power`];
      if (typeof charStore?.stats?.[k] === 'number') return charStore.stats[k];
    }
    return 0;
  };

  // 3. Find base formulas across spell definition
  const rawFormula = spellData.damageFormula ||
                     spellData.healingFormula ||
                     spellData.damageConfig?.formula ||
                     spellData.healingConfig?.formula ||
                     (spellData.primaryDamage?.dice ? `${spellData.primaryDamage.dice}${spellData.primaryDamage.scalingAttribute ? ` + ${spellData.primaryDamage.scalingAttribute}` : ''}` : null) ||
                     spellData.formula ||
                     null;

  if (!rawFormula) return null;

  // Determine school / damage type
  const schoolOrElement = String(spellData.damageType || spellData.school || spellData.element || spellData.typeConfig?.element || '').toLowerCase();

  let elementalBonus = 0;
  let elementLabel = '';
  if (schoolOrElement.includes('storm') || schoolOrElement.includes('lightning')) {
    elementalBonus = getPower(['storm', 'lightning', 'storm_spell_power', 'lightning_spell_power']);
    elementLabel = 'Storm Power';
  } else if (schoolOrElement.includes('ember') || schoolOrElement.includes('fire')) {
    elementalBonus = getPower(['ember', 'fire', 'ember_spell_power', 'fire_spell_power']);
    elementLabel = 'Ember Power';
  } else if (schoolOrElement.includes('rime') || schoolOrElement.includes('frost') || schoolOrElement.includes('ice') || schoolOrElement.includes('cold')) {
    elementalBonus = getPower(['rime', 'frost', 'ice', 'rime_spell_power', 'frost_spell_power']);
    elementLabel = 'Rime Power';
  } else if (schoolOrElement.includes('arcane') || schoolOrElement.includes('force')) {
    elementalBonus = getPower(['arcane', 'force', 'arcane_spell_power']);
    elementLabel = 'Arcane Power';
  } else if (schoolOrElement.includes('primal') || schoolOrElement.includes('nature')) {
    elementalBonus = getPower(['primal', 'nature', 'primal_spell_power', 'nature_spell_power']);
    elementLabel = 'Primal Power';
  } else if (schoolOrElement.includes('blight') || schoolOrElement.includes('necrotic') || schoolOrElement.includes('shadow') || schoolOrElement.includes('poison')) {
    elementalBonus = getPower(['blight', 'necrotic', 'shadow', 'blight_spell_power', 'necrotic_spell_power']);
    elementLabel = 'Blight Power';
  } else if (schoolOrElement.includes('wyrd') || schoolOrElement.includes('chaos') || schoolOrElement.includes('psychic')) {
    elementalBonus = getPower(['wyrd', 'chaos', 'psychic', 'wyrd_spell_power']);
    elementLabel = 'Wyrd Power';
  } else if (schoolOrElement.includes('sacred') || schoolOrElement.includes('holy') || schoolOrElement.includes('radiant')) {
    elementalBonus = getPower(['sacred', 'holy', 'radiant', 'sacred_spell_power', 'holy_spell_power']);
    elementLabel = 'Sacred Power';
  }

  // Parse dice part (e.g. 3d6, 2d8, 1d10)
  const diceMatch = rawFormula.match(/(\d+d\d+)/i);
  const dicePart = diceMatch ? diceMatch[1] : '1d20';

  // Parse flat numbers in formula
  const flatMatches = rawFormula.replace(/\d+d\d+/gi, '').match(/([+-]?\s*\d+)/g) || [];
  let baseFlat = 0;
  flatMatches.forEach(m => {
    const num = parseInt(m.replace(/\s+/g, ''), 10);
    if (!isNaN(num)) baseFlat += num;
  });

  // Check attribute keywords in formula
  const lowerFormula = rawFormula.toLowerCase();
  let attrBonus = 0;
  let attrLabel = '';

  if (lowerFormula.includes('intelligence') || lowerFormula.includes('int')) {
    attrBonus += intMod;
    attrLabel = `+${intMod} (INT)`;
  } else if (lowerFormula.includes('spirit') || lowerFormula.includes('spir') || lowerFormula.includes('wis')) {
    attrBonus += spirMod;
    attrLabel = `+${spirMod} (SPI)`;
  } else if (lowerFormula.includes('strength') || lowerFormula.includes('str')) {
    attrBonus += strMod;
    attrLabel = `+${strMod} (STR)`;
  } else if (lowerFormula.includes('agility') || lowerFormula.includes('agi') || lowerFormula.includes('dex')) {
    attrBonus += agiMod;
    attrLabel = `+${agiMod} (AGI)`;
  } else if (lowerFormula.includes('charisma') || lowerFormula.includes('cha')) {
    attrBonus += chaMod;
    attrLabel = `+${chaMod} (CHA)`;
  } else if (lowerFormula.includes('constitution') || lowerFormula.includes('con')) {
    attrBonus += conMod;
    attrLabel = `+${conMod} (CON)`;
  }

  const totalBonus = baseFlat + attrBonus + elementalBonus;
  const finalRollableFormula = totalBonus !== 0
    ? `${dicePart}${totalBonus >= 0 ? `+${totalBonus}` : totalBonus}`
    : dicePart;

  const breakdownParts = [dicePart];
  if (baseFlat !== 0) breakdownParts.push(`${baseFlat >= 0 ? `+${baseFlat}` : baseFlat} (Base)`);
  if (attrLabel) breakdownParts.push(attrLabel);
  if (elementalBonus !== 0) breakdownParts.push(`+${elementalBonus} (${elementLabel})`);

  const damageTypeLabel = spellData.damageType || (schoolOrElement ? schoolOrElement.charAt(0).toUpperCase() + schoolOrElement.slice(1) : '');

  return {
    rawFormula,
    dicePart,
    totalBonus,
    finalRollableFormula,
    breakdownText: `${breakdownParts.join(' ')}${damageTypeLabel ? ` ${damageTypeLabel} Damage` : ''}`,
    damageType: damageTypeLabel
  };
};

export const getSpellSlotIconUrl = (spell) => {
  const PLACEHOLDER = getCustomIconUrl('Arcane/Abstract Rune', 'abilities');
  if (!spell) return PLACEHOLDER;
  const iconId = spell?.typeConfig?.icon || spell?.icon || spell?.damageConfig?.icon || spell?.healingConfig?.icon || null;
  if (!iconId || iconId === 'inv_misc_questionmark') return PLACEHOLDER;
  if (typeof iconId !== 'string') return PLACEHOLDER;
  if (iconId.startsWith('/assets/')) return iconId;
  if (iconId.startsWith('http://') || iconId.startsWith('https://')) return iconId;
  if (iconId.includes('/')) return getCustomIconUrl(iconId, 'abilities');
  if (iconId.startsWith('inv_') || iconId.startsWith('spell_') || iconId.startsWith('ability_') || iconId.startsWith('achievement_')) {
    // Same resolution chain the SpellLibrary uses (bigger mapping table +
    // root-level file fallback) so the bar matches the book's icon.
    return getAbilityIconUrl(iconId);
  }
  // Bare icon name with no known prefix: try it as a root-level ability icon
  // file before giving up (e.g. "Shadow Beast", "Stealth").
  return getCustomIconUrl(iconId, 'abilities');
};

// Resolve the icon for a slot item (spell or consumable)
export const getSlotItemIconUrl = (item) => {
  if (!item) return getCustomIconUrl('Arcane/Abstract Rune', 'abilities');
  if (item.type === 'consumable') {
    if (item.imageUrl) return item.imageUrl;
    return getIconUrl(item.icon || 'inv_potion_51', 'items');
  }
  return getSpellSlotIconUrl(item);
};

// Rarity border color for consumable slots (WoW-style)
export const getRarityBorderColor = (item) => {
  if (!item || item.type !== 'consumable') return null;
  const quality = item.quality || item.rarity || 'common';
  const qualityLower = quality.toLowerCase();
  return RARITY_COLORS[qualityLower]?.border || RARITY_COLORS.common.border;
};

export default function SpellActionBar({ characterId, allSpells = [] }) {
  const character = useCharacterStore(state => state.character);
  const inventoryItems = useInventoryStore(state => state.items);
  const activeCharId = characterId || character?.id || 'default';

  const [slots, setSlots] = useState(() => {
    try {
      const saved = spellActionBarFamily.load([String(activeCharId)]);
      if (Array.isArray(saved) && saved.length === DEFAULT_SLOT_COUNT) {
        return saved;
      }
    } catch (e) {
      console.warn('Could not load spell action bar from storage', e);
    }
    return Array(DEFAULT_SLOT_COUNT).fill(null);
  });
  const [dragOverSlot, setDragOverSlot] = useState(null);
  const [hoveredSlot, setHoveredSlot] = useState(null);
  const [quickAssignSlotIndex, setQuickAssignSlotIndex] = useState(null);
  const [inspectingSpell, setInspectingSpell] = useState(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [pendingConsumable, setPendingConsumable] = useState(null);
  const [pendingSpellCast, setPendingSpellCast] = useState(null);
  const [resolutionResult, setResolutionResult] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [assignTab, setAssignTab] = useState('all'); // 'all' | 'spells' | 'consumables'
  const dragSourceSlotRef = useRef(null);
  const rawEquipment = useCharacterStore(state => state.equipment) || {};
  const equipment = React.useMemo(() => normalizeEquipment(rawEquipment), [rawEquipment]);
  const isOffHandDisabled = React.useMemo(() => checkOffHandDisabled(equipment), [equipment]);
  const mhActions = React.useMemo(() => getActionsForSlot('mainHand', equipment), [equipment]);
  const ohActions = React.useMemo(() => getActionsForSlot('offHand', equipment), [equipment]);
  const rangedActions = React.useMemo(() => getActionsForSlot('ranged', equipment), [equipment]);
  const [openEquipmentSlot, setOpenEquipmentSlot] = useState(null);
  const [equipmentTooltipItem, setEquipmentTooltipItem] = useState(null);
  const [equipmentMousePos, setEquipmentMousePos] = useState({ x: 0, y: 0 });
  const { adjustedPosition: equipmentTooltipPos, tooltipRef: equipmentTooltipRef } = useTooltipPosition(
    equipmentMousePos,
    !!equipmentTooltipItem,
    { estimateHeight: 450, estimateWidth: 380, offsetX: 16, anchor: 'above' }
  );

  // Hover spell card for action-bar orbs
  const [hoverCardSpell, setHoverCardSpell] = useState(null);
  const [hoverCardPos, setHoverCardPos] = useState({ x: 0, y: 0 });
  const { adjustedPosition: hoverCardAdjPos, tooltipRef: hoverCardRef } = useTooltipPosition(
    hoverCardPos,
    !!hoverCardSpell,
    { estimateHeight: 450, estimateWidth: 380, offsetX: 16, anchor: 'above' }
  );

  const skillRanks = useCharacterStore(state => state.skillRanks) || {};
  const skillProgress = useCharacterStore(state => state.skillProgress) || {};
  const [fanCompanion, setFanCompanion] = useState(null);
  const [fanCompanionPos, setFanCompanionPos] = useState({ x: 0, y: 0 });
  const fanCloseTimerRef = useRef(null);

  const { adjustedPosition: fanCompanionAdjPos, tooltipRef: fanCompanionRef } = useTooltipPosition(
    fanCompanionPos,
    !!fanCompanion,
    { estimateHeight: 520, estimateWidth: fanCompanion ? 780 : 380, offsetX: 16, anchor: 'above' }
  );

  const handleFanActionMouseEnter = (e, action, slotName) => {
    if (fanCloseTimerRef.current) {
      clearTimeout(fanCloseTimerRef.current);
      fanCloseTimerRef.current = null;
    }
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
  }, [activeCharId]);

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

  const handleEquipmentActionClick = (action) => {
    setFanCompanion(null);
    setOpenEquipmentSlot(null);
    if (action?.itemGrant) {
      const itemCheck = evaluateEquippedItemEligibility({
        equipment: useCharacterStore.getState().equipment || rawEquipment,
        grant: action.itemGrant
      });
      if (!itemCheck.eligible) {
        useNotificationStore.getState().showWarning?.(itemCheck.reason, { title: 'Item Ability Unavailable', duration: 4000 });
        return;
      }
      routeSpellCast(action, {
        producer: 'sheet-equipment',
        itemId: action.itemId || action.itemGrant.itemId,
        itemGrant: action.itemGrant
      });
      return;
    }
    // P9: weapon actions resolve no original class definition and stay manual,
    // but every sheet producer routes through the same supported-spell gate.
    if (routeWeaponStrike(action, { producer: 'sheet-equipment' })) return;
    if (routeSpellCast(action, { producer: 'sheet-equipment' })) return;
    setPendingSpellCast({ spell: action });
  };

  const handleEquipmentSlotMouseEnter = (e, item, slotName) => {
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

  // Auto-dismiss resolution toast after 8 seconds
  useEffect(() => {
    if (!resolutionResult) return;
    const timer = setTimeout(() => setResolutionResult(null), 8000);
    return () => clearTimeout(timer);
  }, [resolutionResult]);

  // Save to verified-owner scoped storage when slots change
  useEffect(() => {
    try {
      spellActionBarFamily.save(slots, [String(activeCharId)]);
    } catch (e) {
      console.warn('Could not save spell action bar to storage', e);
    }
  }, [slots, activeCharId]);

  // Handle Drag Over
  const handleDragOver = (e, index) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (dragOverSlot !== index) {
      setDragOverSlot(index);
    }
  };

  const handleDragLeave = (e, index) => {
    if (dragOverSlot === index) {
      setDragOverSlot(null);
    }
  };

  // Handle Drop onto a Slot
  const handleDrop = (e, targetIndex) => {
    e.preventDefault();
    setDragOverSlot(null);

    try {
      // Check if dragging from another slot
      if (dragSourceSlotRef.current !== null) {
        const sourceIndex = dragSourceSlotRef.current;
        dragSourceSlotRef.current = null;
        if (sourceIndex === targetIndex) return;

        setSlots(prev => {
          const next = [...prev];
          const temp = next[targetIndex];
          next[targetIndex] = next[sourceIndex];
          next[sourceIndex] = temp;
          return next;
        });
        return;
      }

      // Dropped from SpellLibrary or Inventory
      let rawData = e.dataTransfer.getData('application/json');
      if (!rawData) {
        rawData = e.dataTransfer.getData('text/plain');
      }
      if (rawData) {
        let data = null;
        try {
          data = JSON.parse(rawData);
        } catch (parseErr) {
          console.warn('Could not parse dropped data as JSON', parseErr);
          return;
        }

        // Check if it's an inventory item and if it's consumable
        if ((data.type === 'inventory-item' && data.item && data.item.type === 'consumable') || (data.type === 'consumable' && (data.originalItemId || data.id))) {
          const item = data.item || data;
          setSlots(prev => {
            const next = [...prev];
            next[targetIndex] = {
              id: item.id || item.originalItemId,
              name: item.name,
              icon: item.iconId || item.icon || 'inv_potion_51',
              imageUrl: item.imageUrl || null,
              type: 'consumable',
              originalItemId: item.originalItemId || item.id,
              quality: item.quality || item.rarity || 'common',
              rarity: item.rarity || item.quality || 'common',
              description: item.description || ''
            };
            return next;
          });
          return;
        }

        // Dropped spell
        if (data.id || data.name) {
          const spellData = data;
          setSlots(prev => {
            const next = [...prev];
            next[targetIndex] = {
              ...spellData,
              id: spellData.id,
              name: spellData.name,
              icon: spellData.typeConfig?.icon || spellData.icon || spellData.damageConfig?.icon || spellData.healingConfig?.icon || null,
              spellType: spellData.spellType || 'ACTION',
              description: spellData.description || '',
              manaCost: spellData.resourceCost?.mana || spellData.manaCost || 0,
              apCost: spellData.resourceCost?.actionPoints || spellData.apCost || 1,
              damageFormula: spellData.damageConfig?.formula || spellData.primaryDamage?.dice || null,
              healingFormula: spellData.healingConfig?.formula || spellData.healing?.dice || null
            };
            return next;
          });
          return;
        }
      }
    } catch (err) {
      console.error('Error dropping into action bar:', err);
    }
  };

  // Handle Drag Start from an existing filled slot
  const handleSlotDragStart = (e, index) => {
    if (!slots[index]) return;
    dragSourceSlotRef.current = index;
    e.dataTransfer.setData('application/json', JSON.stringify(slots[index]));
    e.dataTransfer.effectAllowed = 'move';
  };

  // Clear a single slot
  const handleClearSlot = (e, index) => {
    e?.stopPropagation?.();
    setSlots(prev => {
      const next = [...prev];
      next[index] = null;
      return next;
    });
  };

  // Clear all slots - opens custom modal
  const handleClearAll = () => {
    setConfirmClearOpen(true);
  };

  const confirmClearAll = () => {
    setSlots(Array(DEFAULT_SLOT_COUNT).fill(null));
    setConfirmClearOpen(false);
  };

  // Assign a spell from quick assign modal or event
  const handleAssignSpell = (spell, targetSlotIndex = quickAssignSlotIndex) => {
    let resolvedIndex = targetSlotIndex;
    if (resolvedIndex === null || resolvedIndex === undefined) {
      setSlots(prev => {
        const firstEmpty = prev.findIndex(s => !s);
        const idx = firstEmpty !== -1 ? firstEmpty : 0;
        const next = [...prev];
        next[idx] = {
          ...spell,
          id: spell.id,
          name: spell.name,
          icon: spell.typeConfig?.icon || spell.icon || spell.damageConfig?.icon || spell.healingConfig?.icon || null,
          spellType: spell.spellType || 'ACTION',
          description: spell.description || '',
          manaCost: spell.resourceCost?.mana || spell.manaCost || 0,
          apCost: spell.resourceCost?.actionPoints || spell.apCost || 1,
          damageFormula: spell.damageConfig?.formula || spell.primaryDamage?.dice || null,
          healingFormula: spell.healingConfig?.formula || spell.healing?.dice || null
        };
        return next;
      });
      setQuickAssignSlotIndex(null);
      setSearchQuery('');
      return;
    }

    setSlots(prev => {
      const next = [...prev];
      next[resolvedIndex] = {
        ...spell,
        id: spell.id,
        name: spell.name,
        icon: spell.typeConfig?.icon || spell.icon || spell.damageConfig?.icon || spell.healingConfig?.icon || null,
        spellType: spell.spellType || 'ACTION',
        description: spell.description || '',
        manaCost: spell.resourceCost?.mana || spell.manaCost || 0,
        apCost: spell.resourceCost?.actionPoints || spell.apCost || 1,
        damageFormula: spell.damageConfig?.formula || spell.primaryDamage?.dice || null,
        healingFormula: spell.healingConfig?.formula || spell.healing?.dice || null
      };
      return next;
    });
    setQuickAssignSlotIndex(null);
    setSearchQuery('');
  };

  // Assign a consumable item from quick assign modal or event
  const handleAssignConsumable = (item, targetSlotIndex = quickAssignSlotIndex) => {
    let resolvedIndex = targetSlotIndex;
    if (resolvedIndex === null || resolvedIndex === undefined) {
      setSlots(prev => {
        const firstEmpty = prev.findIndex(s => !s);
        const idx = firstEmpty !== -1 ? firstEmpty : 0;
        const next = [...prev];
        next[idx] = {
          id: item.id,
          name: item.name,
          icon: item.iconId || item.icon || 'inv_potion_51',
          imageUrl: item.imageUrl || null,
          type: 'consumable',
          originalItemId: item.originalItemId || item.id,
          quality: item.quality || item.rarity || 'common',
          rarity: item.rarity || item.quality || 'common',
          description: item.description || ''
        };
        return next;
      });
      setQuickAssignSlotIndex(null);
      setSearchQuery('');
      return;
    }

    setSlots(prev => {
      const next = [...prev];
      next[resolvedIndex] = {
        id: item.id,
        name: item.name,
        icon: item.iconId || item.icon || 'inv_potion_51',
        imageUrl: item.imageUrl || null,
        type: 'consumable',
        originalItemId: item.originalItemId || item.id,
        quality: item.quality || item.rarity || 'common',
        rarity: item.rarity || item.quality || 'common',
        description: item.description || ''
      };
      return next;
    });
    setQuickAssignSlotIndex(null);
    setSearchQuery('');
  };

  // Listen for assign events from touch drag, item inspect panel, or custom class bars
  useEffect(() => {
    const handleAssignEvent = (e) => {
      const { slotIndex, item, spell, autoFindSlot } = e.detail || {};
      const candidateSpell = spell || (item && (item.type === 'spell' || item.level !== undefined || item._cadenceNotes || (!item.isConsumable && item.type !== 'consumable')) ? item : null);
      const candidateConsumable = !candidateSpell ? item : null;

      if (candidateSpell) {
        if (autoFindSlot || slotIndex === undefined || slotIndex === null) {
          handleAssignSpell(candidateSpell, null);
        } else if (slotIndex >= 0 && slotIndex < DEFAULT_SLOT_COUNT) {
          handleAssignSpell(candidateSpell, slotIndex);
        }
      } else if (candidateConsumable) {
        if (autoFindSlot || slotIndex === undefined || slotIndex === null) {
          handleAssignConsumable(candidateConsumable, null);
        } else if (slotIndex >= 0 && slotIndex < DEFAULT_SLOT_COUNT) {
          handleAssignConsumable(candidateConsumable, slotIndex);
        }
      }
    };

    window.addEventListener('spell-action-bar-assign-item', handleAssignEvent);
    return () => window.removeEventListener('spell-action-bar-assign-item', handleAssignEvent);
  }, [slots]);

  const characterSpellsData = useCharacterSpells(activeCharId);

  // Filter available spells for quick assign
  const availableSpells = (allSpells && allSpells.length > 0)
    ? allSpells
    : (characterSpellsData?.allSpells || []);

  const availableConsumables = (characterSpellsData?.consumables || []);
  const spellCounts = characterSpellsData?.counts || {
    all: availableSpells.length,
    class: 0,
    talent: 0,
    racial: 0,
    skill: 0,
    general: 0,
    custom: 0,
    consumable: availableConsumables.length
  };

  const characterClass = character?.class || useCharacterStore.getState().class;

  // Filtered spells for Quick Assign based on search and active tab
  const filteredQuickSpells = availableSpells.filter(s => {
    if (assignTab !== 'all' && assignTab !== 'spells') {
      if (assignTab === 'class' && s.category !== 'class') return false;
      if (assignTab === 'talent' && s.category !== 'talent') return false;
      if (assignTab === 'racial' && s.category !== 'racial' && s.category !== 'discipline') return false;
      if (assignTab === 'skill' && s.category !== 'skill') return false;
      if (assignTab === 'general' && s.category !== 'general') return false;
      if (assignTab === 'custom' && s.category !== 'custom') return false;
      if (assignTab === 'consumables') return false;
    }
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return s.name?.toLowerCase().includes(q) ||
           s.spellType?.toLowerCase().includes(q) ||
           s.category?.toLowerCase().includes(q) ||
           s.sourceLabel?.toLowerCase().includes(q) ||
           s.school?.toLowerCase().includes(q) ||
           s.element?.toLowerCase().includes(q) ||
           s.description?.toLowerCase().includes(q) ||
           s.damageFormula?.toLowerCase().includes(q) ||
           s.healingFormula?.toLowerCase().includes(q);
  });

  const filteredQuickConsumables = availableConsumables.filter(item => {
    if (assignTab !== 'all' && assignTab !== 'consumables') return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return item.name?.toLowerCase().includes(q) ||
           item.description?.toLowerCase().includes(q) ||
           item.quality?.toLowerCase().includes(q) ||
           item.rarity?.toLowerCase().includes(q);
  });

  // Helper to get current quantity of a consumable item in the inventory
  const getItemQuantity = (itemId) => {
    const item = inventoryItems.find(invItem =>
      invItem.originalItemId === itemId || invItem.id === itemId
    );
    return item ? (item.quantity || 1) : 0;
  };

  // Helper to retrieve the full inventory item for a consumable slot
  const getFullConsumableItem = (slotItem) => {
    if (!slotItem) return null;
    return inventoryItems.find(invItem =>
      invItem.originalItemId === slotItem.originalItemId || invItem.id === slotItem.originalItemId
    ) || null;
  };

  // Helper to retrieve full spell data for unified card inspection
  const getFullSpellData = (slotSpell) => {
    if (!slotSpell) return null;
    if (isSignedGrantId(slotSpell.id)) {
      const liveGrant = availableSpells.find(s => s.id === slotSpell.id);
      if (liveGrant) return { ...slotSpell, ...liveGrant };
    }
    if (slotSpell.effects || slotSpell.damageConfig || slotSpell.healingConfig || slotSpell.typeConfig) {
      return slotSpell;
    }
    const foundInAvailable = availableSpells.find(s => s.id === slotSpell.id);
    if (foundInAvailable) return { ...foundInAvailable, ...slotSpell };

    if (ALL_CLASS_SPELLS && typeof ALL_CLASS_SPELLS === 'object') {
      for (const classSpellsList of Object.values(ALL_CLASS_SPELLS)) {
        if (Array.isArray(classSpellsList)) {
          const match = classSpellsList.find(s => s && (s.id === slotSpell.id || s.name === slotSpell.name || getSpellDisplayName(s) === slotSpell.name));
          if (match) return { ...match, ...slotSpell };
        }
      }
    }
    return slotSpell;
  };

  // Extract buff/duration data from consumable
  const extractItemBuffData = (item) => {
    if (!item) return null;
    let durationSeconds = 0;
    if (typeof item.duration === 'number' && item.duration > 0) {
      durationSeconds = item.duration;
    } else if (item.utilityStats?.duration) {
      const dVal = Number(item.utilityStats.duration.value) || 0;
      const dType = (item.utilityStats.duration.type || '').toUpperCase();
      if (dType === 'MINUTES') durationSeconds = dVal * 60;
      else if (dType === 'ROUNDS') durationSeconds = dVal * 6;
      else durationSeconds = dVal;
    } else if (item.useEffects?.duration) {
      const dVal = Number(item.useEffects.duration.value) || 0;
      const dType = (item.useEffects.duration.type || '').toUpperCase();
      if (dType === 'MINUTES') durationSeconds = dVal * 60;
      else if (dType === 'ROUNDS') durationSeconds = dVal * 6;
      else durationSeconds = dVal;
    }

    const effects = {};
    if (item.baseStats && typeof item.baseStats === 'object') {
      Object.assign(effects, item.baseStats);
    }
    if (item.statModifiers && typeof item.statModifiers === 'object') {
      Object.assign(effects, item.statModifiers);
    }
    if (item.combatStats && typeof item.combatStats === 'object') {
      ['armor', 'spellPower', 'physicalDamage', 'magicDamage', 'critChance', 'speed', 'evasion', 'strength', 'agility', 'intelligence', 'spirit', 'constitution', 'charisma', 'healthRegen', 'manaRegen', 'healingPower', 'moveSpeed', 'maxHealth', 'damage', 'spellDamage'].forEach(k => {
        const raw = item.combatStats[k];
        const val = typeof raw === 'object' && raw !== null ? raw.value : raw;
        if (typeof val === 'number' && val !== 0) {
          effects[k] = val;
        }
      });
    }

    const hasAnyBuff = durationSeconds > 0 || Object.keys(effects).length > 0 || item.buffEffect;
    if (!hasAnyBuff) return null;

    if (durationSeconds <= 0) {
      durationSeconds = 300; // default 5 minutes
    }

    return {
      name: item.name,
      icon: item.iconId || item.icon || 'inv_potion_51',
      description: item.description || `Buff from ${item.name}`,
      duration: durationSeconds,
      durationType: 'seconds',
      durationValue: durationSeconds,
      effects: effects,
      source: 'consumable',
      targetId: 'player',
      targetType: 'player'
    };
  };

  // Open Consume Confirmation Modal
  const handleUseConsumable = (slotItem, slotIndex) => {
    if (!slotItem) return;
    const fullItem = getFullConsumableItem(slotItem) || slotItem;
    const currentQty = getItemQuantity(slotItem.originalItemId);

    if (currentQty <= 0 && (!fullItem.quantity || fullItem.quantity <= 0)) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Inventory',
        content: `⚠️ You have no more ${slotItem.name} left in your inventory!`,
        timestamp: new Date().toISOString()
      });
      return;
    }

    setPendingConsumable({ item: fullItem, slotIndex });
  };

  // Execute Confirmed Consumption
  // Shared room: the room takes the item's stat condition first. A refusal (or an answer that never came) leaves the pack and
  // the sheet untouched and says so; only a confirmation lets the item be used. Offline keeps the single local pass.
  const executeConfirmConsume = async () => {
    if (!pendingConsumable?.item) return;
    const fullItem = pendingConsumable.item;
    if (useGameStore.getState().isInMultiplayer !== true) { await withConsumeLock(consumeKey(fullItem), async () => applyConsumeLocally(fullItem, false)); return; }
    const key = consumeKey(fullItem);
    if (isHeld(key)) {
      postInventoryNotice(`${fullItem.name}: the room already took its effect and a healing choice is waiting; choose or cancel it first.`);
      setPendingConsumable(null);
      if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
      return;
    }
    const initiatingCharState = useCharacterStore.getState();
    const activeChar = characterId || character?.id || initiatingCharState?.currentCharacterId || initiatingCharState?.id;
    const initiatingPrincipal = useGameStore.getState().currentPlayer?.id || initiatingCharState?.playerId || null;
    const initiatingActor = findActor(activeChar || 'player');
    const initiatingActorId = initiatingActor?.id || null;

    await withConsumeLock(key, async () => {
      const earlier = await settleEarlierUse(key, fullItem.name, activeChar, fullItem.id);
      if (!earlier.proceed) {
        setPendingConsumable(null);
        if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
        return;
      }
      if (earlier.alreadyDeducted) {
        markUseCompleted(key, activeChar, fullItem.id);
        releaseHeld(key);
        postInventoryNotice(`${fullItem.name}: the earlier use's item deduction was already saved with its completed command; no second deduction was made.`);
        setPendingConsumable(null);
        if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
        return;
      }
      const settledCommandId = earlier.settledCommandId || null;
      const targetItemId = (earlier.alreadyConfirmed && earlier.settledItemId) ? earlier.settledItemId : fullItem.id;
      const buffData = earlier.alreadyConfirmed ? null : extractItemBuffData(fullItem);
      let partial = null;
      let lastCommandId = null;
      let lastOutcome = null;
      let resourcesApplied = !!earlier.resourcesApplied;
      if (buffData) {
        const plannedResources = freshToken => planConsumableResources(fullItem, { allowOverhealCap: true, sourceOverride: freshToken?.character });
        const sent = await applyItemConditions(useConditionStore.getState().addCondition, key, [{ polarity: 'buff', condition: buffData }], activeChar, plannedResources, fullItem.id);
        if (!sent.confirmed) {
          postInventoryNotice(consumableNotUsedText(fullItem.name, sent.refused.message));
          setPendingConsumable(null);
          if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
          return;
        }
        partial = sent.partialRefusal;
        lastCommandId = sent.commandId;
        lastOutcome = sent.outcome;
        resourcesApplied = !!sent.resourcesApplied;
      }
      if (partial) postInventoryNotice(`${fullItem.name} took effect, except one part. ${partial.message}`);
      if (earlier.alreadyConfirmed) await sendRemainingRecords(useConditionStore.getState().addCondition, key, fullItem.name, earlier.rest);
      // The pack may have changed while the room answered: nothing more is used if the exact item instance is gone.
      const liveItems = useInventoryStore.getState().items || [];
      const liveTargetItem = (targetItemId ? liveItems.find(invItem => invItem.id === targetItemId) : null)
        || (!targetItemId && fullItem.originalItemId ? liveItems.find(invItem => invItem.originalItemId === fullItem.originalItemId) : null);
      if (!liveTargetItem) {
        markUseCompleted(key, activeChar, fullItem.id);
        releaseHeld(key);
        postInventoryNotice(`${fullItem.name} took effect in the room, but it is no longer in your pack, so nothing more was used.`);
        setPendingConsumable(null);
        if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
        return;
      }

      // Direct acceptance callback: verify character / principal / actor did not switch
      const nowChar = useCharacterStore.getState();
      const nowCharId = nowChar?.currentCharacterId || nowChar?.id;
      const nowPrincipal = useGameStore.getState().currentPlayer?.id || nowChar?.playerId || null;
      const nowActor = findActor(nowCharId || 'player');
      const nowActorId = nowActor?.id || null;

      const changed = nowCharId !== activeChar ||
          !!(initiatingPrincipal && nowPrincipal && nowPrincipal !== initiatingPrincipal) ||
          !!(initiatingActorId && nowActorId && nowActorId !== initiatingActorId);

      if (changed) {
        if (lastCommandId || earlier.alreadyConfirmed) {
          preserveAcceptedForReconciliation(key, {
            commandId: lastCommandId || settledCommandId,
            outcome: lastOutcome,
            name: liveTargetItem.name,
            characterId: activeChar,
            ...(targetItemId ? { itemId: targetItemId } : {})
          });
        }
        releaseHeld(key);
        setPendingConsumable(null);
        if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
        return;
      }

      const completedCommandId = lastCommandId || settledCommandId;
      applyConsumeLocally(liveTargetItem, true, resourcesApplied,
        completedCommandId ? { commandId: completedCommandId, characterId: activeChar } : null);
      markUseCompleted(key, activeChar, targetItemId);
      setPendingConsumable(null);
      if (inspectingSpell && inspectingSpell.type === 'consumable') setInspectingSpell(null);
    });
  };

  const applyConsumeLocally = (fullItem, conditionsAlreadySent, resourcesAlreadyApplied = false, completion = null) => {
    // Deduct 1 from inventory (with the completed-command marker in the same inventory save when a room command existed)
    const itemIdToRemove = fullItem.id || fullItem.originalItemId || fullItem.id;
    useInventoryStore.getState().removeItem(itemIdToRemove, 1, completion);

    // Apply restoration effects
    const charStore = useCharacterStore.getState();
    const hpRestore = Number(fullItem.combatStats?.healthRestore?.value ?? fullItem.combatStats?.healthRestore ?? fullItem.healthRestore ?? 0) || 0;
    const mpRestore = Number(fullItem.combatStats?.manaRestore?.value ?? fullItem.combatStats?.manaRestore ?? fullItem.manaRestore ?? 0) || 0;
    const apRestore = Number(fullItem.combatStats?.apRestore?.value ?? fullItem.combatStats?.actionPointRestore?.value ?? fullItem.combatStats?.apRestore ?? 0) || 0;

    const effectsApplied = [];

    if (hpRestore !== 0) {
      if (!resourcesAlreadyApplied) {
        const curHP = charStore.health?.current ?? 45;
        const maxHP = charStore.health?.max ?? 50;
        const newHP = Math.max(0, Math.min(maxHP, curHP + hpRestore));
        charStore.updateResource('health', newHP);
      }
      effectsApplied.push(`${hpRestore > 0 ? '+' : ''}${hpRestore} HP`);
    }

    if (mpRestore !== 0) {
      if (!resourcesAlreadyApplied) {
        const curMP = charStore.mana?.current ?? 45;
        const maxMP = charStore.mana?.max ?? 50;
        const newMP = Math.max(0, Math.min(maxMP, curMP + mpRestore));
        charStore.updateResource('mana', newMP);
      }
      effectsApplied.push(`${mpRestore > 0 ? '+' : ''}${mpRestore} Mana`);
    }

    if (apRestore !== 0) {
      if (!resourcesAlreadyApplied) {
        const curAP = charStore.actionPoints?.current ?? 1;
        const maxAP = charStore.actionPoints?.max ?? 3;
        const newAP = Math.max(0, Math.min(maxAP, curAP + apRestore));
        charStore.updateResource('actionPoints', newAP);
      }
      effectsApplied.push(`${apRestore > 0 ? '+' : ''}${apRestore} AP`);
    }

    // Apply Buff / Condition to conditionStore if item has duration/buffs
    const buffData = extractItemBuffData(fullItem);
    if (buffData) {
      if (!conditionsAlreadySent) useConditionStore.getState().addCondition('buff', buffData);
      effectsApplied.push(`✨ ${buffData.name} (${Math.round(buffData.duration)}s)`);
    }

    const playerName = charStore.name || 'Player';
    const effectStr = effectsApplied.length > 0 ? ` (${effectsApplied.join(', ')})` : '';
    useChatStore.getState().addCombatNotification?.({
      type: 'combat',
      sender: playerName,
      content: `🍷 ${playerName} used ${fullItem.name}${effectStr}.`,
      timestamp: new Date().toISOString()
    });

    setPendingConsumable(null);
    if (inspectingSpell && inspectingSpell.type === 'consumable') {
      setInspectingSpell(null);
    }
  };

  // Execute Confirmed Spell Cast
  const executeConfirmCast = () => {
    if (!pendingSpellCast?.spell) return;
    const success = handleCastSpell(pendingSpellCast.spell);
    if (success) {
      setPendingSpellCast(null);
    }
  };

  // Handle Dice Rolling
  const handleRollDice = (spell, customFormula = null) => {
    const spellData = getFullSpellData(spell) || spell;
    const formula = customFormula || spellData.damageFormula || spellData.healingFormula || spellData.damageConfig?.formula || spellData.healingConfig?.formula || '1d20';
    const charStore = useCharacterStore.getState();
    const playerName = charStore.name || 'Player';

    if (typeof useDiceStore?.getState?.().rollDiceDirectly === 'function') {
      useDiceStore.getState().rollDiceDirectly(formula, `${spellData.name} (${spellData.spellType || 'Spell'})`);
    }

    useChatStore.getState().addCombatNotification?.({
      type: 'combat',
      sender: playerName,
      content: `🎲 ${playerName} rolled ${formula} for ${spellData.name}`,
      timestamp: new Date().toISOString()
    });

    setResolutionResult({
      type: 'dice',
      title: `${spellData.name} - Dice Roll`,
      formula: formula,
      timestamp: Date.now()
    });
  };

  // Handle Card Drawing
  const handleDrawCards = (spell, count = 1, deckType = 'standard', showToast = true) => {
    const spellData = getFullSpellData(spell) || spell;
    const charStore = useCharacterStore.getState();
    const playerName = charStore.name || 'Player';

    try {
      const deck = createDeck(deckType);
      const { cards } = drawCards(deck, count);

      const SUIT_ICONS = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
      const formattedCards = cards.map(c => {
        const icon = SUIT_ICONS[c.suit] || '';
        return `${c.rank || c.name || ''}${icon}`;
      });

      let outcome = count === 1 ? 'Card Drawn' : 'Cards Drawn';
      if (cards.length > 1) {
        const ranks = cards.map(c => c.rank);
        const hasPair = ranks.some((r, i) => ranks.indexOf(r) !== i);
        const allRed = cards.every(c => c.suit === 'hearts' || c.suit === 'diamonds');
        const allBlack = cards.every(c => c.suit === 'spades' || c.suit === 'clubs');
        if (hasPair) outcome = 'Pair Detected! (Empowered)';
        else if (allRed) outcome = 'All Red! (Radiant Alignment)';
        else if (allBlack) outcome = 'All Black! (Shadow Alignment)';
      }

      useChatStore.getState().addCombatNotification?.({
        type: 'combat',
        sender: playerName,
        content: `🎴 ${playerName} drew ${count} card${count > 1 ? 's' : ''} for ${spellData.name}: [ ${formattedCards.join(', ')} ] (${outcome})`,
        timestamp: new Date().toISOString()
      });

      if (showToast) {
        setResolutionResult({
          type: 'card',
          title: `${spellData.name} - Card Draw`,
          cards: cards,
          outcome: outcome,
          timestamp: Date.now()
        });
      }
    } catch (e) {
      console.warn('Error drawing cards:', e);
    }
  };

  // Handle Coin Flipping
  const handleFlipCoins = (spell, count = 3, coinType = 'STANDARD', showToast = true) => {
    const spellData = getFullSpellData(spell) || spell;
    const charStore = useCharacterStore.getState();
    const playerName = charStore.name || 'Player';

    try {
      const flips = flipMultipleCoins(coinType, count);
      const results = flips.map(f => f.sideName || (f.result === 0 ? 'heads' : 'tails'));

      const headsCount = results.filter(r => r === 'heads').length;
      let outcome = `${headsCount}/${count} Heads`;
      if (headsCount === count) outcome = `All Heads! (Critical Success)`;
      else if (headsCount === 0) outcome = `All Tails! (Fumble)`;
      else if (headsCount > count / 2) outcome = `Majority Heads (Success)`;

      const coinIcons = results.map(r => r === 'heads' ? '🪙 [Heads]' : '🪙 [Tails]').join(', ');

      useChatStore.getState().addCombatNotification?.({
        type: 'combat',
        sender: playerName,
        content: `🪙 ${playerName} flipped ${count} coin${count > 1 ? 's' : ''} for ${spellData.name}: ${coinIcons} (${outcome})`,
        timestamp: new Date().toISOString()
      });

      if (showToast) {
        setResolutionResult({
          type: 'coin',
          title: `${spellData.name} - Coin Flip`,
          flips: results,
          outcome: outcome,
          timestamp: Date.now()
        });
      }
    } catch (e) {
      console.warn('Error flipping coins:', e);
    }
  };

  // Handle Casting a Spell with complete Resource Cost / Gain logic
  const handleCastSpell = (slotSpell) => {
    if (!slotSpell) return;
    const spellData = getFullSpellData(slotSpell);
    const itemGrant = slotSpell.itemGrant || spellData?.itemGrant || null;
    if (itemGrant) {
      const charEq = useCharacterStore.getState().equipment || rawEquipment;
      const itemCheck = evaluateEquippedItemEligibility({ equipment: charEq, grant: itemGrant });
      if (!itemCheck.eligible) {
        useNotificationStore.getState().showWarning?.(itemCheck.reason, { title: 'Item Ability Unavailable', duration: 4000 });
        useChatStore.getState().addCombatNotification?.({
          type: 'system',
          sender: 'Equipment',
          content: `⚠️ ${itemCheck.reason}`,
          timestamp: new Date().toISOString()
        });
        return false;
      }
      if (routeSpellCast(spellData || slotSpell, {
        producer: 'sheet',
        itemId: slotSpell.itemId || itemGrant.itemId,
        itemGrant
      })) return true;
    }
    if (routeWeaponStrike(spellData, { producer: 'sheet' })) return true;
    // P9: supported spells in a shared room are never spent locally.
    if (isP9Routed(spellData)) {
      routeSpellCast(spellData, { producer: 'sheet' });
      return true;
    }
    const charStore = useCharacterStore.getState();
    const playerName = charStore.name || 'Player';
    // P12C-B1 §3: an unsupported action in a shared room is manual — nothing is spent locally.
    if (postManualNotice(spellData, playerName)) return true;

    // 1. Calculate costs
    const manaCost = Number(spellData.manaCost || spellData.resourceCost?.mana || spellData.resourceCost?.resourceValues?.mana || 0);
    const apCost = Number(spellData.apCost || spellData.resourceCost?.actionPoints || spellData.resourceCost?.resourceValues?.actionPoints || (spellData.spellType === 'PASSIVE' ? 0 : (spellData.spellType === 'FREE_ACTION' ? 0 : 1)));
    const healthCost = Number(spellData.healthCost || spellData.resourceCost?.health || 0);

    // 2. Check Action Points
    const curAP = charStore.actionPoints?.current ?? 0;
    if (apCost > 0 && curAP < apCost) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Not enough Action Points to cast ${spellData.name}! (Requires ${apCost} AP, have ${curAP})`,
        timestamp: new Date().toISOString()
      });
      return;
    }

    // 3. Check Mana
    const curMana = charStore.mana?.current ?? 0;
    if (manaCost > 0 && curMana < manaCost) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Not enough Mana to cast ${spellData.name}! (Requires ${manaCost} Mana, have ${curMana})`,
        timestamp: new Date().toISOString()
      });
      return;
    }

    // 4. Check Health
    const curHP = charStore.health?.current ?? 0;
    if (healthCost > 0 && curHP <= healthCost) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Cannot cast ${spellData.name}: Health cost (${healthCost} HP) would be fatal!`,
        timestamp: new Date().toISOString()
      });
      return;
    }

    // 5. Check Arcanoneer Elemental Spheres (only if character uses elemental spheres)
    const classRes = normalizeManagedClassResource(charStore.classResource || {}, charStore.class);
    const managedPlan = getManagedSpellResourcePlan(spellData, classRes, charStore.class);
    const isArcanoneer = !managedPlan.bank && (classRes.type === 'elementalSpheres' || Array.isArray(classRes.spheres));
    const { costs: sphereCosts, gains: sphereGains } = extractSphereRequirementsAndGains(spellData);
    let sphereBankCopy = [];

    if (isArcanoneer && (sphereCosts.length > 0 || sphereGains.length > 0)) {
      const currentSpheres = Array.isArray(classRes.spheres) ? classRes.spheres.map(toCanonicalSphere).filter(Boolean) : [];
      sphereBankCopy = [...currentSpheres];
      const missingSpheres = [];

      for (const req of sphereCosts) {
        const idx = sphereBankCopy.indexOf(req);
        if (idx === -1) {
          missingSpheres.push(req.charAt(0).toUpperCase() + req.slice(1));
        } else {
          sphereBankCopy.splice(idx, 1);
        }
      }

      if (missingSpheres.length > 0) {
        useChatStore.getState().addCombatNotification?.({
          type: 'system',
          sender: 'Combat',
          content: `⚠️ Cannot cast ${spellData.name}: Missing ${missingSpheres.join(', ')} sphere(s)!`,
          timestamp: new Date().toISOString()
        });
        return false;
      }
    }

    // 5b. Generic class resource costs (Tension, Authority, Ancestral Resonance, …).
    // Chronarch Time Shards keep their dedicated time_shard_* handling below.
    const genericCr = spellData.resourceCost?.classResource || {};
    const genericCrType = genericCr.type;
    const genericCrEngineId = resolveClassResourceEngineId(genericCrType);
    const genericCrCost = Number(genericCr.cost || 0);
    if (managedPlan.handled && !managedPlan.affordable) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system', sender: 'Combat',
        content: managedPlan.reason ? `Cannot cast ${spellData.name}: ${managedPlan.reason}.` : managedPlan.bank
          ? `Cannot cast ${spellData.name}: the required ${managedPlan.label} pitches/categories are unavailable or invalid.`
          : `Cannot cast ${spellData.name}: requires ${Math.max(managedPlan.cost, managedPlan.required)} ${managedPlan.label}; have ${managedPlan.current}.`,
        timestamp: new Date().toISOString()
      });
      return false;
    }
    const usesGenericCr = !managedPlan.handled && genericCrCost !== 0 && !!genericCrType && genericCrEngineId !== 'timeShardsStrain';
    const genericCrLabel = genericCrType
      ? genericCrType.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
      : 'Class Resource';
    if (usesGenericCr && genericCrCost > 0 && Number(classRes.current || 0) < genericCrCost) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Not enough ${genericCrLabel} to cast ${spellData.name}! (Requires ${genericCrCost}, have ${Number(classRes.current || 0)})`,
        timestamp: new Date().toISOString()
      });
      return false;
    }

    // 6. Check Pyrofiend Inferno Veil
    const infernoReq = Number(spellData.infernoRequired || spellData.resourceCost?.resourceValues?.inferno_required || 0);
    const currentInferno = Number(classRes.current || 0);
    if (!managedPlan.handled && infernoReq > 0 && currentInferno < infernoReq) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Requires Inferno Level ${infernoReq} to cast ${spellData.name}!`,
        timestamp: new Date().toISOString()
      });
      return false;
    }

    // 7. Check Martyr Devotion
    const devCost = Number(spellData.devotionCost || spellData.resourceCost?.resourceValues?.devotion_cost || 0);
    const devReq = Number(spellData.devotionRequired || spellData.resourceCost?.resourceValues?.devotion_required || 0);
    const currentDev = Number(classRes.current || 0);
    if (!managedPlan.handled && devReq > 0 && currentDev < devReq) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Requires Devotion Level ${devReq} to cast ${spellData.name}!`,
        timestamp: new Date().toISOString()
      });
      return false;
    }
    if (!managedPlan.handled && devCost > 0 && currentDev < devCost) {
      useChatStore.getState().addCombatNotification?.({
        type: 'system',
        sender: 'Combat',
        content: `⚠️ Not enough Devotion (${devCost} required, have ${currentDev})!`,
        timestamp: new Date().toISOString()
      });
      return false;
    }

    // 8. Check Minstrel Musical Cadence Notes
    const cadenceNotes = spellData._cadenceNotes || spellData.notes || spellData.resourceCost?.notes;
    const NUMERAL_TO_INDEX = { I: 0, II: 1, III: 2, IV: 3, V: 4, VI: 5, VII: 6 };
    if (cadenceNotes && !managedPlan.bank) {
      const charNotes = Array.isArray(classRes.notes) ? classRes.notes : (Array.isArray(charStore.classResource?.notes) ? charStore.classResource.notes : null);
      if (charNotes) {
        const missingNotes = [];
        for (const [numeral, reqCount] of Object.entries(cadenceNotes)) {
          const idx = NUMERAL_TO_INDEX[numeral];
          const currentBanked = idx !== undefined ? (charNotes[idx] || 0) : 0;
          if (currentBanked < reqCount) {
            missingNotes.push(`${numeral} (need ${reqCount}, have ${currentBanked})`);
          }
        }
        if (missingNotes.length > 0) {
          useChatStore.getState().addCombatNotification?.({
            type: 'system',
            sender: 'Combat',
            content: `⚠️ Cannot cast ${spellData.name}: Missing banked cadence notes: ${missingNotes.join(', ')}!`,
            timestamp: new Date().toISOString()
          });
          return false;
        }
      }
    }

    // All checks passed! Apply Resource Deductions & Gains
    const changesLog = [];

    // AP
    if (apCost > 0) {
      charStore.updateResource('actionPoints', Math.max(0, curAP - apCost));
      changesLog.push(`-${apCost} AP`);
    }

    // Mana
    if (manaCost > 0) {
      charStore.updateResource('mana', Math.max(0, curMana - manaCost));
      changesLog.push(`-${manaCost} Mana`);
    }

    // Health
    if (healthCost > 0) {
      charStore.updateResource('health', Math.max(0, curHP - healthCost));
      changesLog.push(`-${healthCost} HP`);
    }

    // Spheres (only if Arcanoneer)
    if (isArcanoneer && (sphereCosts.length > 0 || sphereGains.length > 0)) {
      let updatedSpheres = [...sphereBankCopy, ...sphereGains];
      const maxBank = classRes.max || 12;
      if (updatedSpheres.length > maxBank) {
        updatedSpheres = updatedSpheres.slice(0, maxBank);
      }
      charStore.updateClassResource('spheres', updatedSpheres);

      const sphereCostCounts = {};
      sphereCosts.forEach(s => {
        const name = s.charAt(0).toUpperCase() + s.slice(1);
        sphereCostCounts[name] = (sphereCostCounts[name] || 0) + 1;
      });
      Object.entries(sphereCostCounts).forEach(([name, count]) => {
        changesLog.push(`-${count} ${name} Sphere${count > 1 ? 's' : ''}`);
      });

      const sphereGainCounts = {};
      sphereGains.forEach(s => {
        const name = s.charAt(0).toUpperCase() + s.slice(1);
        sphereGainCounts[name] = (sphereGainCounts[name] || 0) + 1;
      });
      Object.entries(sphereGainCounts).forEach(([name, count]) => {
        changesLog.push(`+${count} ${name} Sphere${count > 1 ? 's' : ''}`);
      });
    }

    // Inferno Veil
    const infernoAscend = Number(spellData.infernoAscend || spellData.resourceCost?.resourceValues?.inferno_ascend || 0);
    const infernoDescend = Number(spellData.infernoDescend || spellData.resourceCost?.resourceValues?.inferno_descend || 0);
    if (!managedPlan.handled && infernoAscend > 0) {
      charStore.gainClassResource(infernoAscend);
      changesLog.push(`+${infernoAscend} Inferno`);
    } else if (!managedPlan.handled && infernoDescend > 0) {
      charStore.consumeClassResource(infernoDescend);
      changesLog.push(`-${infernoDescend} Inferno`);
    }

    // Devotion
    const devGain = Number(spellData.devotionGain || spellData.resourceCost?.resourceValues?.devotion_gain || 0);
    if (!managedPlan.handled && devCost > 0) {
      charStore.consumeClassResource(devCost);
      changesLog.push(`-${devCost} Devotion`);
    }
    if (!managedPlan.handled && devGain > 0) {
      charStore.gainClassResource(devGain);
      changesLog.push(`+${devGain} Devotion`);
    }

    if (managedPlan.handled) {
      if (managedPlan.transition === 'infernoVeil') {
        charStore.updateClassResource('debtCall', managedPlan.nextResource.debtCall);
        charStore.updateClassResource('current', managedPlan.nextResource.current);
        changesLog.push(`Veil ${managedPlan.current} → ${managedPlan.nextResource.current}; Debt Call ${managedPlan.nextResource.debtCall.status}`);
      } else if (managedPlan.transition === 'shaper') {
        charStore.updateClassResource('current', managedPlan.nextResource.current);
        charStore.updateClassResource('bodyToll', managedPlan.nextResource.bodyToll);
        if (managedPlan.targetForm) charStore.updateClassResource('stance', managedPlan.targetForm);
        changesLog.push(`Flux ${managedPlan.current} → ${managedPlan.nextResource.current}; Body Toll ${managedPlan.nextResource.bodyToll}/10`);
      } else if (managedPlan.bank) {
        charStore.updateClassResource(managedPlan.bank, managedPlan.nextResource[managedPlan.bank]);
        changesLog.push(`-${managedPlan.costs.length} / +${managedPlan.gains.length} ${managedPlan.label}`);
      } else {
        if (managedPlan.cost > 0) charStore.consumeClassResource(managedPlan.cost, managedPlan.resourceKey);
        if (managedPlan.gain > 0) charStore.gainClassResource(managedPlan.gain, managedPlan.resourceKey);
        changesLog.push(`${managedPlan.cost > 0 ? `-${managedPlan.cost}` : `+${managedPlan.gain}`} ${managedPlan.label}`);
      }
    }

    // Time Shards
    const shardCost = Number(spellData.timeShardCost || spellData.resourceCost?.resourceValues?.time_shard_cost || 0);
    const shardGain = Number(spellData.timeShardGenerate || spellData.resourceCost?.resourceValues?.time_shard_generate || 0);
    if (shardCost > 0) {
      charStore.consumeClassResource(shardCost);
      changesLog.push(`-${shardCost} Time Shard${shardCost > 1 ? 's' : ''}`);
    }
    if (shardGain > 0) {
      charStore.gainClassResource(shardGain);
      changesLog.push(`+${shardGain} Time Shard${shardGain > 1 ? 's' : ''}`);
    }

    // Minstrel Cadence Notes deduction
    if (cadenceNotes && !managedPlan.bank) {
      const charNotes = Array.isArray(classRes.notes) ? classRes.notes : (Array.isArray(charStore.classResource?.notes) ? charStore.classResource.notes : null);
      if (charNotes) {
        const nextNotes = [...charNotes];
        const consumedList = [];
        for (const [numeral, reqCount] of Object.entries(cadenceNotes)) {
          const idx = NUMERAL_TO_INDEX[numeral];
          if (idx !== undefined) {
            nextNotes[idx] = Math.max(0, (nextNotes[idx] || 0) - reqCount);
            consumedList.push(`${numeral}×${reqCount}`);
          }
        }
        charStore.updateClassResource('notes', nextNotes);
        changesLog.push(`Cadence Notes: -${consumedList.join(', -')}`);
      }
    }

    // Generic class resource spend/gain (Tension, Authority, Ancestral Resonance, …)
    if (usesGenericCr) {
      if (genericCrCost > 0) {
        charStore.consumeClassResource(genericCrCost);
        changesLog.push(`-${genericCrCost} ${genericCrLabel}`);
      } else {
        charStore.gainClassResource(-genericCrCost);
        changesLog.push(`+${-genericCrCost} ${genericCrLabel}`);
      }
    }

    // Execute Resolution Mechanics (Cards, Coins, Dice)
    const isCardSpell = spellData.resolutionType === 'CARDS' || spellData.resolutionType === 'card' || !!spellData.cardConfig;
    const isCoinSpell = spellData.resolutionType === 'COINS' || spellData.resolutionType === 'coin' || !!spellData.coinConfig;

    const resolvedFormulaData = resolveDynamicSpellFormula(spellData, charStore);
    let resolutionLogStr = '';

    if (isCardSpell) {
      const count = Number(spellData.cardConfig?.count || spellData.cardCount || 1);
      const deckType = spellData.cardConfig?.deckType || 'standard';
      handleDrawCards(spellData, count, deckType, true);
    } else if (isCoinSpell) {
      const count = Number(spellData.coinConfig?.count || spellData.coinCount || 3);
      const coinType = (spellData.coinConfig?.coinType || 'STANDARD').toUpperCase();
      handleFlipCoins(spellData, count, coinType, true);
    }

    if (resolvedFormulaData) {
      if (typeof useDiceStore?.getState?.().rollDiceDirectly === 'function') {
        useDiceStore.getState().rollDiceDirectly(
          resolvedFormulaData.finalRollableFormula,
          `${spellData.name} (${resolvedFormulaData.breakdownText || spellData.spellType || 'Action'})`
        );
      }
      resolutionLogStr = ` • [Rolled ${resolvedFormulaData.finalRollableFormula} (${resolvedFormulaData.breakdownText})]`;
    }

    // Post to chat / combat log
    const changesStr = changesLog.length > 0 ? ` (${changesLog.join(', ')})` : '';
    useChatStore.getState().addCombatNotification?.({
      type: 'combat',
      sender: playerName,
      content: `✨ ${playerName} cast ${spellData.name}${changesStr}${resolutionLogStr}.`,
      timestamp: new Date().toISOString()
    });

    // Heritage capability (native or qualified E route). Context comes from an
    // explicit override or the spell's target restrictions; when the condition
    // cannot be established nothing fires. Advisory only — never blocks a cast.
    try {
      const restrictions = spellData.targetingConfig?.targetRestrictions || spellData.targetRestrictions || [];
      const derived = {};
      if (restrictions.includes('ally')) derived.target = 'ally';
      else if (restrictions.includes('enemy')) derived.target = 'enemy';
      const heritageContext = { ...derived, ...(charStore.heritageContext || {}) };
      const heritage = getActiveHeritageAbilities(charStore, heritageContext);
      if (heritage.applies && heritage.capabilities.length > 0) {
        useChatStore.getState().addCombatNotification?.({
          type: 'combat',
          sender: playerName,
          content: `✧ ${playerName}'s heritage edge is active — ${heritage.capabilities.join(', ')}${heritage.costCapabilities.length ? ` (paired cost: ${heritage.costCapabilities.join(', ')})` : ''}.`,
          timestamp: new Date().toISOString()
        });
      }
    } catch (error) {
      console.warn('Heritage edge evaluation skipped:', error);
    }

    return true;
  };

  // Slot Click: either assign or show full spell card / consumable modal
  const handleSlotClick = (index) => {
    const spell = slots[index];
    if (!spell) {
      setQuickAssignSlotIndex(index);
      return;
    }

    if (spell.type === 'consumable') {
      handleUseConsumable(spell, index);
      return;
    }

    // Inspect spell on click (opens full UnifiedSpellCard with Cast button)
    setInspectingSpell({ ...spell, slotIndex: index });
  };

  return (
    <div className="action-bar-assembly spell-action-bar-assembly">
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
          onSlotMouseEnter={handleEquipmentSlotMouseEnter}
          onSlotMouseMove={handleEquipmentSlotMouseMove}
          onSlotMouseLeave={handleEquipmentSlotMouseLeave}
        />
      </div>

      <div className="action-bar-container spell-action-bar-container">
      <div className="spell-action-slots-wrapper">
        <div className="action-bar spell-action-slots-row">
          {slots.map((spell, index) => {
            const hotkey = HOTKEY_LABELS[index] || (index + 1);
            const isDragOver = dragOverSlot === index;
            const isHovered = hoveredSlot === index;
            const isConsumable = spell && spell.type === 'consumable';
            const rarityBorderColor = isConsumable ? getRarityBorderColor(spell) : null;
            const quantity = isConsumable ? getItemQuantity(spell.originalItemId) : 0;
            const fullSpell = spell && !isConsumable ? getFullSpellData(spell) : null;
            const tooltipSummary = fullSpell ? getSpellTooltipCostSummary(fullSpell) : '';
            const displaySlotName = spell ? (isConsumable ? spell.name : getSpellDisplayName(fullSpell || spell)) : '';

            return (
              <div
                key={`action-slot-${index}`}
                data-slot-index={index}
                className={`action-slot spell-action-slot ${spell ? 'filled has-spell' : 'empty'} ${isDragOver ? 'drag-over' : ''}`}
                style={rarityBorderColor ? { borderColor: rarityBorderColor } : undefined}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragLeave={(e) => handleDragLeave(e, index)}
                onDrop={(e) => handleDrop(e, index)}
                draggable={!!spell}
                onDragStart={(e) => handleSlotDragStart(e, index)}
                onClick={() => handleSlotClick(index)}
                onMouseEnter={(e) => {
                  setHoveredSlot(index);
                  if (spell && !isConsumable) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const casterHealth = useCharacterStore.getState().health;
                    setHoverCardPos({ x: rect.left + rect.width / 2, y: rect.top });
                    setHoverCardSpell(casterHealth ? { ...(fullSpell || spell), casterHealth: { current: casterHealth.current, max: casterHealth.max } } : (fullSpell || spell));
                  }
                }}
                onMouseLeave={() => { setHoveredSlot(null); setHoverCardSpell(null); }}
                title={spell ? (isConsumable ? `${displaySlotName} (Consumable • Click to Inspect / Hover to Use)` : `${displaySlotName} (Click to Inspect / Hover to Cast)`) : `Slot ${hotkey} (Empty)`}
              >
                <span className="slot-number spell-slot-key">{hotkey}</span>

                {spell ? (
                  <>
                    <img
                      src={getSlotItemIconUrl(spell)}
                      alt={displaySlotName}
                      className="spell-slot-icon-img"
                      onError={(e) => {
                        e.target.onerror = null;
                        e.target.src = isConsumable
                          ? getIconUrl('inv_potion_51', 'items')
                          : getCustomIconUrl('Arcane/Abstract Rune', 'abilities');
                      }}
                    />
                    {!isConsumable && spell.manaCost > 0 && (
                      <span className="spell-slot-cost">{spell.manaCost} MP</span>
                    )}
                    {isConsumable && (
                      <span className={`spell-slot-quantity ${quantity === 0 ? 'out-of-stock' : ''}`}>{quantity}</span>
                    )}

                    {/* Clear button on hover */}
                    <button
                      type="button"
                      className="spell-slot-clear-btn"
                      onClick={(e) => handleClearSlot(e, index)}
                      title={`Remove ${displaySlotName} from action bar`}
                    >
                      <i className="fas fa-times"></i>
                    </button>
                  </>
                ) : (
                  <i className="fas fa-plus spell-slot-empty"></i>
                )}

                {/* Hover Tooltip (consumables only; spells show the full card via portal) */}
                {isHovered && spell && isConsumable && (
                  <div className="spell-slot-tooltip">
                    <span className="spell-slot-tooltip-name">{displaySlotName}</span>
                    <span className="spell-slot-tooltip-type">
                      {isConsumable
                        ? `Consumable • ${quantity} in bag • Click USE to consume`
                        : `${spell.spellType || 'Action'} ${tooltipSummary ? `• ${tooltipSummary}` : ''}`}
                    </span>
                  </div>
                )}
              </div>
            );
          })}

        </div>
      </div>
      </div>

      {/* Right Elevated Wing: Off Hand & Ranged + Tool Accessories */}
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
          onSlotMouseEnter={handleEquipmentSlotMouseEnter}
          onSlotMouseMove={handleEquipmentSlotMouseMove}
          onSlotMouseLeave={handleEquipmentSlotMouseLeave}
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
          onSlotMouseEnter={handleEquipmentSlotMouseEnter}
          onSlotMouseMove={handleEquipmentSlotMouseMove}
          onSlotMouseLeave={handleEquipmentSlotMouseLeave}
        />
      </div>

      {/* Action Bar Accessories (Dice Roller Cog & Clear All) - standalone cluster outside equipment box */}
      <div className="spell-action-tools-cluster">
        <button
          type="button"
          className="dice-button spell-action-cog-btn"
          onClick={(e) => {
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent('toggle-dice-roller'));
          }}
          title="Roll Dice & Configure Throw"
        >
          <i className="fas fa-cog dice-button-icon"></i>
        </button>

        <button
          type="button"
          className="spell-bar-clear-inline-btn"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmClearOpen(true);
          }}
          title="Clear Action Bar"
        >
          <i className="fas fa-trash-can"></i>
        </button>
      </div>

      {/* Floating Equipment Slot Tooltip - No Screen Dimming, Portaled above all windows */}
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
              zIndex: 2147483647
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

      {/* Floating spell card shown when hovering an action-bar orb */}
      {hoverCardSpell && (
        <TooltipPortal>
          <div
            ref={hoverCardRef}
            className="equipment-slot-floating-tooltip"
            style={{
              position: 'fixed',
              left: `${hoverCardAdjPos.x}px`,
              top: `${hoverCardAdjPos.y}px`,
              maxHeight: 'calc(100vh - 36px)',
              overflowY: 'auto',
              pointerEvents: 'none',
              zIndex: 2147483647
            }}
          >
            <UnifiedSpellCard
              spell={hoverCardSpell}
              variant="wizard"
              showActions={false}
              showDescription={true}
              showStats={true}
              showTags={true}
            />
          </div>
        </TooltipPortal>
      )}

      {/* Floating companion spellcard + weapon table shown when hovering/focusing fanned equipment actions */}
      {fanCompanion && (
        <TooltipPortal>
          <div
            ref={fanCompanionRef}
            className="action-bar-fan-companion-overlay"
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

      {/* Quick Assign Modal (Mobile & Tap friendly) */}
      {quickAssignSlotIndex !== null && (
        <div className="spell-quick-assign-overlay" onClick={() => { setQuickAssignSlotIndex(null); setSearchQuery(''); }}>
          <div className="spell-quick-assign-modal" onClick={(e) => e.stopPropagation()}>
            <div className="spell-quick-assign-header">
              <div className="spell-quick-assign-header-title">
                <i className="fas fa-wand-magic-sparkles"></i>
                <h3>Assign to Slot {HOTKEY_LABELS[quickAssignSlotIndex] || (quickAssignSlotIndex + 1)}</h3>
              </div>
              <button
                type="button"
                className="spell-quick-assign-close"
                onClick={() => { setQuickAssignSlotIndex(null); setSearchQuery(''); }}
                title="Close"
              >
                <i className="fas fa-times"></i>
              </button>
            </div>

            {/* Tab filter for Categories — icon-only with count badges; names live in tooltips */}
            <div className="spell-quick-assign-tabs" role="tablist" aria-label="Spell categories">
              <button
                type="button"
                role="tab"
                aria-selected={assignTab === 'all'}
                className={`spell-quick-assign-tab ${assignTab === 'all' ? 'active' : ''}`}
                onClick={() => setAssignTab('all')}
                title={`All (${availableSpells.length + availableConsumables.length})`}
                aria-label={`All (${availableSpells.length + availableConsumables.length})`}
              >
                <i className="fas fa-sparkles"></i>
                <span className="spell-quick-assign-tab-count">{availableSpells.length + availableConsumables.length}</span>
              </button>
              {spellCounts.class > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={assignTab === 'class'}
                  className={`spell-quick-assign-tab ${assignTab === 'class' ? 'active' : ''}`}
                  onClick={() => setAssignTab('class')}
                  title={`${characterClass || 'Class'} (${spellCounts.class})`}
                  aria-label={`${characterClass || 'Class'} (${spellCounts.class})`}
                >
                  <i className="fas fa-wand-magic-sparkles"></i>
                  <span className="spell-quick-assign-tab-count">{spellCounts.class}</span>
                </button>
              )}
              {spellCounts.talent > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={assignTab === 'talent'}
                  className={`spell-quick-assign-tab ${assignTab === 'talent' ? 'active' : ''}`}
                  onClick={() => setAssignTab('talent')}
                  title={`Talents (${spellCounts.talent})`}
                  aria-label={`Talents (${spellCounts.talent})`}
                >
                  <i className="fas fa-tree"></i>
                  <span className="spell-quick-assign-tab-count">{spellCounts.talent}</span>
                </button>
              )}
              {spellCounts.racial > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={assignTab === 'racial'}
                  className={`spell-quick-assign-tab ${assignTab === 'racial' ? 'active' : ''}`}
                  onClick={() => setAssignTab('racial')}
                  title={`Racial & Path (${spellCounts.racial})`}
                  aria-label={`Racial & Path (${spellCounts.racial})`}
                >
                  <i className="fas fa-shield-halved"></i>
                  <span className="spell-quick-assign-tab-count">{spellCounts.racial}</span>
                </button>
              )}
              {spellCounts.skill > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={assignTab === 'skill'}
                  className={`spell-quick-assign-tab ${assignTab === 'skill' ? 'active' : ''}`}
                  onClick={() => setAssignTab('skill')}
                  title={`Skills (${spellCounts.skill})`}
                  aria-label={`Skills (${spellCounts.skill})`}
                >
                  <i className="fas fa-graduation-cap"></i>
                  <span className="spell-quick-assign-tab-count">{spellCounts.skill}</span>
                </button>
              )}
              {spellCounts.general > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={assignTab === 'general'}
                  className={`spell-quick-assign-tab ${assignTab === 'general' ? 'active' : ''}`}
                  onClick={() => setAssignTab('general')}
                  title={`General (${spellCounts.general})`}
                  aria-label={`General (${spellCounts.general})`}
                >
                  <i className="fas fa-fist-raised"></i>
                  <span className="spell-quick-assign-tab-count">{spellCounts.general}</span>
                </button>
              )}
              {availableConsumables.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={assignTab === 'consumables'}
                  className={`spell-quick-assign-tab ${assignTab === 'consumables' ? 'active' : ''}`}
                  onClick={() => setAssignTab('consumables')}
                  title={`Consumables (${availableConsumables.length})`}
                  aria-label={`Consumables (${availableConsumables.length})`}
                >
                  <i className="fas fa-flask"></i>
                  <span className="spell-quick-assign-tab-count">{availableConsumables.length}</span>
                </button>
              )}
            </div>

            <div className="spell-quick-assign-search">
              <i className="fas fa-search spell-search-glass-icon"></i>
              <input
                type="text"
                className="spell-quick-assign-input"
                placeholder="Search spells or items by name, type, school, or effect..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  className="spell-search-clear-btn"
                  onClick={() => setSearchQuery('')}
                  title="Clear search"
                >
                  <i className="fas fa-times"></i>
                </button>
              )}
            </div>

            <div className="spell-quick-assign-list">
              {assignTab !== 'consumables' && filteredQuickSpells.map((spell) => {
                const slottedSlotIndex = slots.findIndex(s => s && s.id === spell.id);
                const isSlotted = slottedSlotIndex !== -1;
                const costSummary = getSpellTooltipCostSummary(spell);

                return (
                  <div
                    key={`quick-spell-${spell.id || spell.name}`}
                    className={`spell-quick-assign-item ${isSlotted ? 'is-slotted' : ''}`}
                    onClick={() => handleAssignSpell(spell, quickAssignSlotIndex)}
                    title={isSlotted ? `Already placed in Slot ${HOTKEY_LABELS[slottedSlotIndex] || (slottedSlotIndex + 1)}. Click to place in Slot ${HOTKEY_LABELS[quickAssignSlotIndex] || (quickAssignSlotIndex + 1)}.` : `Assign to Slot ${HOTKEY_LABELS[quickAssignSlotIndex] || (quickAssignSlotIndex + 1)}`}
                  >
                    <div className="spell-quick-assign-icon-box">
                      <img
                        src={getSpellSlotIconUrl(spell)}
                        alt={getSpellDisplayName(spell)}
                        className="spell-quick-assign-icon"
                        onError={(e) => {
                          e.target.onerror = null;
                          e.target.src = getCustomIconUrl('Arcane/Abstract Rune', 'abilities');
                        }}
                      />
                    </div>
                    <div className="spell-quick-assign-info">
                      <div className="spell-quick-assign-row">
                        <span className="spell-quick-assign-name">{getSpellDisplayName(spell)}</span>
                        <div className="spell-quick-assign-tags">
                          {isSlotted && (
                            <span className="spell-quick-assign-tag slotted">
                              Slot {HOTKEY_LABELS[slottedSlotIndex] || (slottedSlotIndex + 1)}
                            </span>
                          )}
                          <span className={`spell-quick-assign-tag ${spell.spellType === 'PASSIVE' ? 'passive' : 'spell'}`}>
                            {spell.spellType || 'ACTION'}
                          </span>
                          {spell.sourceLabel && (
                            <span className="spell-quick-assign-tag source">
                              {spell.sourceLabel}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="spell-quick-assign-details">
                        {costSummary ? (
                          <span className="spell-quick-assign-cost-summary">{costSummary}</span>
                        ) : (
                          <span className="spell-quick-assign-desc">{spell.description || spell.spellType || 'Ability'}</span>
                        )}
                      </div>
                    </div>
                    <div className="spell-quick-assign-action-btn">
                      <i className="fas fa-plus"></i>
                    </div>
                  </div>
                );
              })}

              {(assignTab === 'all' || assignTab === 'consumables') && filteredQuickConsumables.map((item) => {
                const qty = getItemQuantity(item.originalItemId || item.id);
                const quality = item.quality || item.rarity || 'common';
                const qualityColor = RARITY_COLORS[quality.toLowerCase()]?.border || '#8b4513';
                const iconSrc = getSlotItemIconUrl(item);
                const slottedSlotIndex = slots.findIndex(s => s && s.type === 'consumable' && (s.originalItemId === (item.originalItemId || item.id) || s.id === item.id));
                const isSlotted = slottedSlotIndex !== -1;

                return (
                  <div
                    key={`quick-item-${item.id}`}
                    className={`spell-quick-assign-item consumable ${isSlotted ? 'is-slotted' : ''}`}
                    style={{ borderLeft: `4px solid ${qualityColor}` }}
                    onClick={() => handleAssignConsumable(item, quickAssignSlotIndex)}
                    title={`Assign consumable to Slot ${HOTKEY_LABELS[quickAssignSlotIndex] || (quickAssignSlotIndex + 1)}`}
                  >
                    <div className="spell-quick-assign-icon-box">
                      <img
                        src={iconSrc}
                        alt={item.name}
                        className="spell-quick-assign-icon"
                        onError={(e) => {
                          e.target.onerror = null;
                          e.target.src = getIconUrl('inv_potion_51', 'items');
                        }}
                      />
                    </div>
                    <div className="spell-quick-assign-info">
                      <div className="spell-quick-assign-row">
                        <span className="spell-quick-assign-name">{item.name}</span>
                        <div className="spell-quick-assign-tags">
                          {isSlotted && (
                            <span className="spell-quick-assign-tag slotted">
                              Slot {HOTKEY_LABELS[slottedSlotIndex] || (slottedSlotIndex + 1)}
                            </span>
                          )}
                          <span className="spell-quick-assign-tag consumable">CONSUMABLE</span>
                        </div>
                      </div>
                      <div className="spell-quick-assign-details">
                        <span className="spell-quick-assign-cost-summary" style={{ color: qualityColor }}>
                          {qty > 0 ? `${qty} in bag` : '0 remaining'} • {quality.toUpperCase()}
                        </span>
                        {item.description && (
                          <span className="spell-quick-assign-desc">{item.description}</span>
                        )}
                      </div>
                    </div>
                    <div className="spell-quick-assign-action-btn">
                      <i className="fas fa-plus"></i>
                    </div>
                  </div>
                );
              })}

              {((assignTab !== 'consumables' && filteredQuickSpells.length === 0 && (assignTab !== 'all' || filteredQuickConsumables.length === 0)) ||
                (assignTab === 'consumables' && filteredQuickConsumables.length === 0)) && (
                <div className="spell-quick-assign-empty-msg">
                  <i className="fas fa-book-open-reader"></i>
                  <p>No matching spells or abilities found.</p>
                  {searchQuery && (
                    <button
                      type="button"
                      className="spell-quick-assign-reset-search"
                      onClick={() => setSearchQuery('')}
                    >
                      Clear Filter "{searchQuery}"
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clear All Confirmation Modal */}
      {confirmClearOpen && (
        <div className="spell-confirm-overlay" onClick={() => setConfirmClearOpen(false)}>
          <div className="spell-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="spell-confirm-title">
              <i className="fas fa-triangle-exclamation"></i>
              <span>Clear Prepared Action Bar?</span>
            </h3>
            <p className="spell-confirm-body">
              This will unassign all spells and consumables from your action bar. You can re-assign them anytime from your spellbook or inventory.
            </p>
            <div className="spell-confirm-buttons">
              <button
                type="button"
                className="spell-confirm-btn cancel"
                onClick={() => setConfirmClearOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="spell-confirm-btn confirm"
                onClick={confirmClearAll}
              >
                Clear All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spell/Item Inspection Popup */}
      {inspectingSpell && (
        <div className="spell-inspect-overlay" onClick={() => setInspectingSpell(null)}>
          <div className="spell-inspect-popup" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="spell-inspect-popup-close"
              onClick={() => setInspectingSpell(null)}
              title="Close"
            >
              <i className="fas fa-times"></i>
            </button>

            <div className="spell-inspect-popup-content">
              {inspectingSpell.type === 'consumable' ? (() => {
                const fullItem = getFullConsumableItem(inspectingSpell);
                const quantity = getItemQuantity(inspectingSpell.originalItemId);
                const displayItem = fullItem ? { ...fullItem, quantity: (quantity !== undefined && quantity !== null) ? quantity : fullItem.quantity } : inspectingSpell;
                return (
                  <div className="spell-inspect-item-wrap">
                    <ItemTooltip item={displayItem} />
                    {!fullItem && (
                      <p className="spell-inspect-consumable-missing">
                        <i className="fas fa-triangle-exclamation"></i> This item is no longer in your inventory.
                      </p>
                    )}
                  </div>
                );
              })() : (
                <div className="spell-inspect-spell-wrap">
                  <UnifiedSpellCard
                    spell={getFullSpellData(inspectingSpell)}
                    variant="wizard"
                    showActions={false}
                    showDescription={true}
                    showStats={true}
                    showTags={true}
                  />
                </div>
              )}
            </div>

            <div className="spell-inspect-actions-bar">
              {inspectingSpell.type === 'consumable' ? (
                <button
                  type="button"
                  className="spell-inspect-btn use-item"
                  onClick={() => {
                    handleUseConsumable(inspectingSpell, inspectingSpell.slotIndex);
                  }}
                >
                  <i className="fas fa-flask"></i>
                  <span>Use Consumable</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="spell-inspect-btn cast"
                  onClick={() => {
                    const inspected = inspectingSpell;
                    const fullSpell = getFullSpellData(inspected);
                    const itemGrant = inspected?.itemGrant || fullSpell?.itemGrant || null;
                    setInspectingSpell(null);
                    if (itemGrant) {
                      const itemCheck = evaluateEquippedItemEligibility({
                        equipment: useCharacterStore.getState().equipment || rawEquipment,
                        grant: itemGrant
                      });
                      if (!itemCheck.eligible) {
                        useNotificationStore.getState().showWarning?.(itemCheck.reason, { title: 'Item Ability Unavailable', duration: 4000 });
                        return;
                      }
                      if (routeSpellCast(fullSpell || inspected, {
                        producer: 'sheet',
                        itemId: inspected?.itemId || itemGrant.itemId,
                        itemGrant
                      })) return;
                    }
                    if (routeWeaponStrike(fullSpell, { producer: 'sheet' })) return;
                    if (routeSpellCast(fullSpell, { producer: 'sheet' })) return;
                    if (isSignedGrantId(fullSpell?.id) && postManualNotice(fullSpell, useCharacterStore.getState().name || 'Player')) return;
                    setPendingSpellCast({ spell: fullSpell });
                  }}
                >
                  <i className="fas fa-wand-magic-sparkles"></i>
                  <span>Cast Spell</span>
                </button>
              )}

              <button
                type="button"
                className="spell-inspect-btn replace"
                onClick={() => {
                  const targetSlot = inspectingSpell.slotIndex;
                  setInspectingSpell(null);
                  setQuickAssignSlotIndex(targetSlot);
                }}
                title="Choose a different spell or item for this slot"
              >
                <i className="fas fa-arrows-rotate"></i>
                <span>Replace</span>
              </button>

              <button
                type="button"
                className="spell-inspect-btn remove"
                onClick={(e) => {
                  handleClearSlot(e, inspectingSpell.slotIndex);
                  setInspectingSpell(null);
                }}
              >
                <i className="fas fa-trash-can"></i>
                <span>Remove from Bar</span>
              </button>
              <button
                type="button"
                className="spell-inspect-btn close"
                onClick={() => setInspectingSpell(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consumable Confirmation Modal */}
      {pendingConsumable && (
        <div className="spell-confirm-overlay" onClick={() => setPendingConsumable(null)}>
          <div className="spell-consume-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="spell-consume-confirm-header">
              <img
                src={getSlotItemIconUrl(pendingConsumable.item)}
                alt={pendingConsumable.item.name}
                className="spell-consume-confirm-icon"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = getIconUrl('inv_potion_51', 'items');
                }}
              />
              <div className="spell-consume-confirm-title-block">
                <h3 className="spell-consume-confirm-name">{pendingConsumable.item.name}</h3>
                <span className="spell-consume-confirm-rarity" style={{ color: getRarityBorderColor(pendingConsumable.item) || '#d4af37' }}>
                  {(pendingConsumable.item.quality || pendingConsumable.item.rarity || 'Common').toUpperCase()} CONSUMABLE • {getItemQuantity(pendingConsumable.item.originalItemId || pendingConsumable.item.id)} IN BAG
                </span>
              </div>
              <button
                type="button"
                className="spell-quick-assign-close"
                onClick={() => setPendingConsumable(null)}
              >
                <i className="fas fa-times"></i>
              </button>
            </div>

            <div className="spell-consume-confirm-body">
              {pendingConsumable.item.description && (
                <p className="spell-consume-confirm-desc">{pendingConsumable.item.description}</p>
              )}

              <div className="spell-consume-preview-section">
                <h4 className="spell-consume-preview-title">
                  <i className="fas fa-sparkles"></i>
                  <span>Resource & Stat Effects Preview</span>
                </h4>

                {/* Health Diff */}
                {(() => {
                  const hpRestore = Number(pendingConsumable.item.combatStats?.healthRestore?.value ?? pendingConsumable.item.combatStats?.healthRestore ?? pendingConsumable.item.healthRestore ?? 0) || 0;
                  const charStore = useCharacterStore.getState();
                  const curHP = charStore.health?.current ?? 45;
                  const maxHP = charStore.health?.max ?? 50;
                  const nextHP = Math.min(maxHP, curHP + hpRestore);
                  const isEffective = hpRestore !== 0;

                  return isEffective ? (
                    <div className="spell-consume-diff-row health">
                      <div className="diff-label">
                        <i className="fas fa-heart"></i>
                        <span>Health</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{curHP}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className="diff-after">{nextHP}</span>
                        <span className="diff-max">/ {maxHP}</span>
                        <span className="diff-gain">({hpRestore > 0 ? `+${hpRestore}` : hpRestore} HP)</span>
                      </div>
                    </div>
                  ) : null;
                })()}

                {/* Mana Diff */}
                {(() => {
                  const mpRestore = Number(pendingConsumable.item.combatStats?.manaRestore?.value ?? pendingConsumable.item.combatStats?.manaRestore ?? pendingConsumable.item.manaRestore ?? 0) || 0;
                  const charStore = useCharacterStore.getState();
                  const curMP = charStore.mana?.current ?? 45;
                  const maxMP = charStore.mana?.max ?? 50;
                  const nextMP = Math.min(maxMP, curMP + mpRestore);
                  const isEffective = mpRestore !== 0;

                  return isEffective ? (
                    <div className="spell-consume-diff-row mana">
                      <div className="diff-label">
                        <i className="fas fa-flask"></i>
                        <span>Mana</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{curMP}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className="diff-after">{nextMP}</span>
                        <span className="diff-max">/ {maxMP}</span>
                        <span className="diff-gain">({mpRestore > 0 ? `+${mpRestore}` : mpRestore} MP)</span>
                      </div>
                    </div>
                  ) : null;
                })()}

                {/* AP Diff */}
                {(() => {
                  const apRestore = Number(pendingConsumable.item.combatStats?.apRestore?.value ?? pendingConsumable.item.combatStats?.actionPointRestore?.value ?? pendingConsumable.item.combatStats?.apRestore ?? 0) || 0;
                  const charStore = useCharacterStore.getState();
                  const curAP = charStore.actionPoints?.current ?? 1;
                  const maxAP = charStore.actionPoints?.max ?? 3;
                  const nextAP = Math.min(maxAP, curAP + apRestore);
                  const isEffective = apRestore !== 0;

                  return isEffective ? (
                    <div className="spell-consume-diff-row ap">
                      <div className="diff-label">
                        <i className="fas fa-bolt"></i>
                        <span>Action Points</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{curAP}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className="diff-after">{nextAP}</span>
                        <span className="diff-max">/ {maxAP}</span>
                        <span className="diff-gain">({apRestore > 0 ? `+${apRestore}` : apRestore} AP)</span>
                      </div>
                    </div>
                  ) : null;
                })()}

                {/* Buff / Duration Preview */}
                {(() => {
                  const buffData = extractItemBuffData(pendingConsumable.item);
                  if (!buffData) return null;
                  const formatDuration = (secs) => {
                    if (secs >= 60) {
                      const mins = Math.floor(secs / 60);
                      const rem = secs % 60;
                      return rem > 0 ? `${mins}m ${rem}s` : `${mins} Minute${mins > 1 ? 's' : ''}`;
                    }
                    return `${secs} Seconds`;
                  };

                  return (
                    <div className="spell-consume-buff-preview">
                      <div className="buff-preview-header">
                        <i className="fas fa-star"></i>
                        <span>Grants Buff: <strong>{buffData.name}</strong></span>
                      </div>
                      <div className="buff-preview-duration">
                        <i className="fas fa-clock"></i>
                        <span>Duration: <strong>{formatDuration(buffData.duration)}</strong> (Live Countdown)</span>
                      </div>
                      {Object.keys(buffData.effects || {}).length > 0 && (
                        <div className="buff-preview-stats">
                          {Object.entries(buffData.effects).map(([stat, val]) => (
                            <span key={stat} className="buff-stat-pill">
                              +{val} {stat.charAt(0).toUpperCase() + stat.slice(1)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <p className="spell-consume-remaining-hint">
                <i className="fas fa-info-circle"></i> Consuming this will use 1 item from your bag ({getItemQuantity(pendingConsumable.item.originalItemId || pendingConsumable.item.id)} → {Math.max(0, getItemQuantity(pendingConsumable.item.originalItemId || pendingConsumable.item.id) - 1)} remaining).
              </p>
            </div>

            <div className="spell-confirm-buttons">
              {pendingConsumable.slotIndex !== undefined && pendingConsumable.slotIndex !== null && (
                <button
                  type="button"
                  className="spell-confirm-btn remove-slot-btn"
                  onClick={(e) => {
                    handleClearSlot(e, pendingConsumable.slotIndex);
                    setPendingConsumable(null);
                  }}
                  title="Remove from Action Bar"
                >
                  <i className="fas fa-trash-can"></i>
                  <span>Remove from Bar</span>
                </button>
              )}
              <button
                type="button"
                className="spell-confirm-btn cancel"
                onClick={() => setPendingConsumable(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="spell-confirm-btn confirm-consume"
                onClick={executeConfirmConsume}
              >
                <i className="fas fa-flask"></i>
                <span>Drink / Consume</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spell Cast Confirmation & Resource Diff Modal */}
      {pendingSpellCast && (
        <div className="spell-confirm-overlay" onClick={() => setPendingSpellCast(null)}>
          <div className="spell-consume-confirm-modal spell-cast-modal" onClick={(e) => e.stopPropagation()}>
            <div className="spell-consume-confirm-header">
              <img
                src={getSlotItemIconUrl(pendingSpellCast.spell)}
                alt={getSpellDisplayName(pendingSpellCast.spell)}
                className="spell-consume-confirm-icon"
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = getCustomIconUrl('Arcane/Abstract Rune', 'abilities');
                }}
              />
              <div className="spell-consume-confirm-title-block">
                <h3 className="spell-consume-confirm-name">{getSpellDisplayName(pendingSpellCast.spell)}</h3>
                <span className="spell-consume-confirm-rarity" style={{ color: '#d97706' }}>
                  {(pendingSpellCast.spell.spellType || 'ACTION').toUpperCase()} • {pendingSpellCast.spell.school || pendingSpellCast.spell.element || 'PREPARED SPELL'}
                </span>
              </div>
              <button
                type="button"
                className="spell-quick-assign-close"
                onClick={() => setPendingSpellCast(null)}
              >
                <i className="fas fa-times"></i>
              </button>
            </div>

            <div className="spell-consume-confirm-body">
              {(() => {
                const manualDiag = strikeDiagnostic(pendingSpellCast.spell) || spellDiagnostic(pendingSpellCast.spell);
                if (!manualDiag) return null;
                const manualDraft = extractManualSpellDraft(pendingSpellCast.spell);
                return (
                  <>
                    <p className="spell-consume-confirm-desc spell-p9-manual" role="note">{MANUAL_NOTE} Reason: {manualDiag}</p>
                    {manualDraft && (
                      <div className="p9-manual-draft-summary" data-testid="manual-spell-draft-summary">
                        <div className="p9-manual-draft-title">GM-Managed Draft Sent With Notice (Unchanged)</div>
                        <dl className="p9-manual-draft-grid">
                          {manualDraft.rangeText && (<><dt>Range</dt><dd>{manualDraft.rangeText}</dd></>)}
                          {manualDraft.jumpsText && (<><dt>Jumps</dt><dd>{manualDraft.jumpsText}</dd></>)}
                          {manualDraft.decayText && (<><dt>Decay</dt><dd>{manualDraft.decayText}</dd></>)}
                          {manualDraft.diceText && (<><dt>Dice</dt><dd>{manualDraft.diceText}</dd></>)}
                          {manualDraft.costsText && (<><dt>Listed costs</dt><dd>{manualDraft.costsText}</dd></>)}
                        </dl>
                      </div>
                    )}
                  </>
                );
              })()}
              {pendingSpellCast.spell.description && (
                <p className="spell-consume-confirm-desc">{pendingSpellCast.spell.description}</p>
              )}

              <div className="spell-consume-preview-section">
                <h4 className="spell-consume-preview-title">
                  <i className="fas fa-sparkles"></i>
                  <span>Resource & Casting Cost Preview</span>
                </h4>

                {/* Mana Cost Diff */}
                {(() => {
                  const manaCost = Number(pendingSpellCast.spell.manaCost || pendingSpellCast.spell.resourceCost?.mana || pendingSpellCast.spell.resourceCost?.resourceValues?.mana || 0);
                  if (manaCost <= 0) return null;
                  const charStore = useCharacterStore.getState();
                  const curMP = charStore.mana?.current ?? 45;
                  const maxMP = charStore.mana?.max ?? 50;
                  const nextMP = Math.max(0, curMP - manaCost);

                  return (
                    <div className="spell-consume-diff-row mana">
                      <div className="diff-label">
                        <i className="fas fa-flask"></i>
                        <span>Mana</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{curMP}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className={`diff-after ${curMP < manaCost ? 'insufficient' : ''}`}>{nextMP}</span>
                        <span className="diff-max">/ {maxMP}</span>
                        <span className="diff-cost">(-{manaCost} MP)</span>
                      </div>
                    </div>
                  );
                })()}

                {/* Action Points Diff */}
                {(() => {
                  const apCost = Number(pendingSpellCast.spell.apCost || pendingSpellCast.spell.resourceCost?.actionPoints || pendingSpellCast.spell.resourceCost?.resourceValues?.actionPoints || (pendingSpellCast.spell.spellType === 'PASSIVE' ? 0 : (pendingSpellCast.spell.spellType === 'FREE_ACTION' ? 0 : 1)));
                  if (apCost <= 0) return null;
                  const charStore = useCharacterStore.getState();
                  const curAP = charStore.actionPoints?.current ?? 3;
                  const maxAP = charStore.actionPoints?.max ?? 3;
                  const nextAP = Math.max(0, curAP - apCost);

                  return (
                    <div className="spell-consume-diff-row ap">
                      <div className="diff-label">
                        <i className="fas fa-bolt"></i>
                        <span>Action Points</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{curAP}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className={`diff-after ${curAP < apCost ? 'insufficient' : ''}`}>{nextAP}</span>
                        <span className="diff-max">/ {maxAP}</span>
                        <span className="diff-cost">(-{apCost} AP)</span>
                      </div>
                    </div>
                  );
                })()}

                {/* Health Cost Diff */}
                {(() => {
                  const healthCost = Number(pendingSpellCast.spell.healthCost || pendingSpellCast.spell.resourceCost?.health || 0);
                  if (healthCost <= 0) return null;
                  const charStore = useCharacterStore.getState();
                  const curHP = charStore.health?.current ?? 50;
                  const maxHP = charStore.health?.max ?? 50;
                  const nextHP = Math.max(0, curHP - healthCost);

                  return (
                    <div className="spell-consume-diff-row health">
                      <div className="diff-label">
                        <i className="fas fa-heart"></i>
                        <span>Health Cost</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{curHP}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className={`diff-after ${curHP <= healthCost ? 'insufficient' : ''}`}>{nextHP}</span>
                        <span className="diff-max">/ {maxHP}</span>
                        <span className="diff-cost">(-{healthCost} HP)</span>
                      </div>
                    </div>
                  );
                })()}

                {/* Elemental Spheres (Arcanoneer ONLY) */}
                {(() => {
                  const charStore = useCharacterStore.getState();
                  const classRes = charStore.classResource || {};
                  const isArcanoneer = classRes.type === 'elementalSpheres' || Array.isArray(classRes.spheres);
                  if (!isArcanoneer) return null;

                  const { costs: sphereCosts, gains: sphereGains } = extractSphereRequirementsAndGains(pendingSpellCast.spell);
                  if (sphereCosts.length === 0 && sphereGains.length === 0) return null;

                  const currentSpheres = Array.isArray(classRes.spheres) ? classRes.spheres.map(toCanonicalSphere).filter(Boolean) : [];

                  const costCounts = {};
                  sphereCosts.forEach(s => {
                    const name = s.charAt(0).toUpperCase() + s.slice(1);
                    costCounts[name] = (costCounts[name] || 0) + 1;
                  });
                  const gainCounts = {};
                  sphereGains.forEach(s => {
                    const name = s.charAt(0).toUpperCase() + s.slice(1);
                    gainCounts[name] = (gainCounts[name] || 0) + 1;
                  });

                  return (
                    <div className="spell-cast-sphere-preview">
                      <div className="sphere-preview-header">
                        <i className="fas fa-gem"></i>
                        <span>Elemental Spheres</span>
                        <span className="sphere-bank-count">Bank: {currentSpheres.length} / {classRes.max || 12}</span>
                      </div>
                      <div className="sphere-pills-row">
                        {Object.entries(costCounts).map(([sphere, count]) => (
                          <span key={`cost-${sphere}`} className="sphere-pill cost">
                            -{count} {sphere}
                          </span>
                        ))}
                        {Object.entries(gainCounts).map(([sphere, count]) => (
                          <span key={`gain-${sphere}`} className="sphere-pill gain">
                            +{count} {sphere}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Musical Notes (Minstrel) */}
                {(() => {
                  const state = useCharacterStore.getState();
                  const plan = getManagedSpellResourcePlan(pendingSpellCast.spell, state.classResource, state.class);
                  if (plan.bank !== 'notes') return null;
                  return (
                    <div className="spell-cast-sphere-preview">
                      <div className="sphere-preview-header">
                        <i className="fas fa-music" />
                        <span>Musical Notes</span>
                        <span className="sphere-bank-count">Bank: {plan.current} / 35</span>
                      </div>
                      <div className="sphere-pills-row">
                        {[...new Set([...plan.costs, ...plan.gains])].map(numeral => (
                          <span key={numeral} className="sphere-pill">
                            {numeral}: −{plan.costs.filter(key => key === numeral).length} / +{plan.gains.filter(key => key === numeral).length}
                          </span>
                        ))}
                      </div>
                      {!plan.affordable && <span className="insufficient">Required pitches are unavailable.</span>}
                    </div>
                  );
                })()}

                {/* Time Shards (Chronomancer) */}
                {(() => {
                  const shardCost = Number(pendingSpellCast.spell.timeShardCost || pendingSpellCast.spell.resourceCost?.resourceValues?.time_shard_cost || 0);
                  const shardGain = Number(pendingSpellCast.spell.timeShardGenerate || pendingSpellCast.spell.resourceCost?.resourceValues?.time_shard_generate || 0);
                  if (shardCost === 0 && shardGain === 0) return null;

                  const charStore = useCharacterStore.getState();
                  const classRes = charStore.classResource || {};
                  const currentShards = Number(classRes.current ?? classRes.timeShards ?? 0);
                  const maxShards = Number(classRes.max || 10);
                  const nextShards = Math.min(maxShards, Math.max(0, currentShards - shardCost + shardGain));

                  return (
                    <div className="spell-consume-diff-row ap">
                      <div className="diff-label">
                        <i className="fas fa-hourglass-half" style={{ color: '#06b6d4' }}></i>
                        <span>Time Shards</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{currentShards}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className="diff-after">{nextShards}</span>
                        <span className="diff-max">/ {maxShards}</span>
                        {shardCost > 0 && <span className="diff-cost">(-{shardCost} Shard{shardCost > 1 ? 's' : ''})</span>}
                        {shardGain > 0 && <span className="diff-gain" style={{ color: '#06b6d4', fontWeight: 700 }}>(+{shardGain} Shard{shardGain > 1 ? 's' : ''})</span>}
                      </div>
                    </div>
                  );
                })()}

                {/* Devotion (Martyr) */}
                {(() => {
                  const devCost = Number(pendingSpellCast.spell.devotionCost || pendingSpellCast.spell.resourceCost?.resourceValues?.devotion_cost || 0);
                  const devGain = Number(pendingSpellCast.spell.devotionGain || pendingSpellCast.spell.resourceCost?.resourceValues?.devotion_gain || 0);
                  if (devCost === 0 && devGain === 0) return null;

                  const charStore = useCharacterStore.getState();
                  const classRes = charStore.classResource || {};
                  const currentDev = Number(classRes.current || 0);
                  const maxDev = Number(classRes.max || 100);
                  const nextDev = Math.min(maxDev, Math.max(0, currentDev - devCost + devGain));

                  return (
                    <div className="spell-consume-diff-row devotion">
                      <div className="diff-label">
                        <i className="fas fa-cross" style={{ color: '#eab308' }}></i>
                        <span>Devotion</span>
                      </div>
                      <div className="diff-values">
                        <span className="diff-before">{currentDev}</span>
                        <i className="fas fa-arrow-right diff-arrow"></i>
                        <span className="diff-after">{nextDev}</span>
                        <span className="diff-max">/ {maxDev}</span>
                        {devCost > 0 && <span className="diff-cost">(-{devCost} Devotion)</span>}
                        {devGain > 0 && <span className="diff-gain" style={{ color: '#eab308', fontWeight: 700 }}>(+{devGain} Devotion)</span>}
                      </div>
                    </div>
                  );
                })()}

                {/* Dynamic Evaluated Formula Breakdown */}
                {(() => {
                  const charStore = useCharacterStore.getState();
                  const resolved = resolveDynamicSpellFormula(pendingSpellCast.spell, charStore);
                  if (!resolved) return null;

                  return (
                    <div className="spell-cast-formula-preview">
                      <i className="fas fa-dice-d20"></i>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: 1 }}>
                        <span style={{ fontWeight: 700, color: '#3b1810' }}>
                          Dice Roll: <strong>{resolved.finalRollableFormula}</strong> ({resolved.damageType || 'Spell Effect'})
                        </span>
                        <span style={{ fontSize: '0.78rem', color: '#8b4513', fontStyle: 'italic' }}>
                          Breakdown: {resolved.breakdownText}
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="spell-confirm-buttons">
              <button
                type="button"
                className="spell-confirm-btn cancel"
                onClick={() => setPendingSpellCast(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="spell-confirm-btn confirm-cast"
                onClick={executeConfirmCast}
              >
                <i className="fas fa-wand-magic-sparkles"></i>
                <span>{(strikeDiagnostic(pendingSpellCast.spell) || spellDiagnostic(pendingSpellCast.spell)) ? 'Post manual notice' : 'Confirm & Cast'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Spell Resolution Toast (Dice, Card, Coin) */}
      {resolutionResult && (
        <div className="spell-resolution-toast">
          <div className="spell-resolution-header">
            <span className="spell-resolution-title">
              {resolutionResult.type === 'dice' && <i className="fas fa-dice-d20" style={{ color: '#ffd700', marginRight: '6px' }}></i>}
              {resolutionResult.type === 'card' && <i className="fas fa-clone" style={{ color: '#818cf8', marginRight: '6px' }}></i>}
              {resolutionResult.type === 'coin' && <i className="fas fa-coins" style={{ color: '#facc15', marginRight: '6px' }}></i>}
              {resolutionResult.title}
            </span>
            <button
              type="button"
              className="spell-resolution-close"
              onClick={() => setResolutionResult(null)}
            >
              <i className="fas fa-times"></i>
            </button>
          </div>

          <div className="spell-resolution-body">
            {resolutionResult.type === 'card' && Array.isArray(resolutionResult.cards) && (
              <div className="resolution-cards-container">
                {resolutionResult.cards.map((c, i) => {
                  const isRed = c.suit === 'hearts' || c.suit === 'diamonds';
                  const suitSymbol = c.suit === 'hearts' ? '♥' : (c.suit === 'diamonds' ? '♦' : (c.suit === 'clubs' ? '♣' : '♠'));
                  return (
                    <div key={i} className={`resolution-card-item ${isRed ? 'red' : 'black'}`}>
                      <span className="resolution-card-rank">{c.rank || c.name || 'A'}</span>
                      <span className="resolution-card-suit">{suitSymbol}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {resolutionResult.type === 'coin' && Array.isArray(resolutionResult.flips) && (
              <div className="resolution-coins-container">
                {resolutionResult.flips.map((side, i) => (
                  <div key={i} className="resolution-coin-item" title={side}>
                    <i className={side === 'heads' ? 'fas fa-crown' : 'fas fa-feather'}></i>
                    <span>{side === 'heads' ? 'H' : 'T'}</span>
                  </div>
                ))}
              </div>
            )}

            {resolutionResult.outcome && (
              <div className="resolution-outcome-badge">
                {resolutionResult.outcome}
              </div>
            )}

            {resolutionResult.formula && (
              <div className="resolution-outcome-badge">
                Rolled Formula: <strong>{resolutionResult.formula}</strong>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
