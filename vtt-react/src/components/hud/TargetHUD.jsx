import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import Draggable from 'react-draggable';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import useTargetingStore from '../../store/targetingStore';
import useGameStore from '../../store/gameStore';
import useSettingsStore from '../../store/settingsStore';
import { useTooltipPosition } from '../common/useTooltipPosition';
import usePartyStore from '../../store/partyStore';
import useCharacterStore from '../../store/characterStore';
import useCreatureStore from '../../store/creatureStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import { normalizeRaceDisplayName } from '../../utils/raceDisplayNames';
import { CONDITIONS } from '../../data/conditionsData';
import useConditionStore from '../../store/conditionStore';
import { expiryLabel as sharedExpiryLabel } from '../../services/sharedConditionProfile';
import { conditionDetail } from '../../utils/conditionDetail';
import { useSharedConditionStore } from '../../services/sharedConditionService';
import useChatStore from '../../store/chatStore';
import ClassResourceBar from './ClassResourceBar';
import HudStatBar from './HudStatBar';
import StatVial from './StatVial';
import ConditionDurationModal from '../modals/ConditionDurationModal';
import EnhancedCreatureInspectView from '../creature-wizard/components/common/EnhancedCreatureInspectView';
import { getBackgroundData } from '../../data/backgroundData';
import { getCustomBackgroundData, getEnhancedPathData } from '../../data/legacyDisciplineData';
import { getIconUrl, getCreatureTokenIconUrl } from '../../utils/assetManager';
import { getClassIconUrl } from '../../utils/classIconUtils';
import Button from '../common/Button';
import ResourceOverflowModal from '../common/ResourceOverflowModal';
import PortraitLightbox from './PortraitLightbox';
import './PortraitLightbox.css';
import ShopWindow from '../shop/ShopWindow';
import { getTokenResources, getStateKeyForResource, getTempFieldName } from '../../utils/tokenStateUtils';

// Helper function to get background display name
const getBackgroundDisplayName = (backgroundId, backgroundDisplayName) => {
  if (backgroundDisplayName && typeof backgroundDisplayName === 'string' && backgroundDisplayName.trim()) {
    return backgroundDisplayName.trim();
  }
  if (backgroundId) {
    const bgData = getBackgroundData(backgroundId);
    if (bgData) {
      return bgData.name;
    }
    // Try custom backgrounds
    const customBgData = getCustomBackgroundData(String(backgroundId).toLowerCase());
    if (customBgData) {
      return customBgData.name;
    }
    if (typeof backgroundId === 'string' && backgroundId.trim()) {
      return backgroundId.trim();
    }
  }
  return '';
};

// Helper function to get path/discipline display name
const getPathDisplayName = (pathId, pathDisplayName) => {
  if (pathDisplayName) {
    return pathDisplayName;
  }
  if (pathId) {
    const pathData = getEnhancedPathData(pathId);
    if (pathData) {
      return pathData.name;
    }
  }
  return '';
};

const normalizeConditionKey = (value) => String(value || '').trim().toLowerCase();

const getStableConditionId = (condition, scopeKey = 'target') => {
  const normalizedName = normalizeConditionKey(condition?.name || condition?.id || 'condition');
  const normalizedId = normalizeConditionKey(condition?.id);

  // Keep store-generated IDs intact when available
  if (normalizedId && (normalizedId.startsWith('buff_') || normalizedId.startsWith('debuff_'))) {
    return condition.id;
  }

  const safeScope = normalizeConditionKey(scopeKey || 'target');
  return `condition:${safeScope}:${normalizedName || normalizedId || 'unknown'}`;
};

const conditionMatches = (leftCondition, rightCondition) => {
  if (!leftCondition || !rightCondition) return false;

  const leftId = normalizeConditionKey(leftCondition.id);
  const rightId = normalizeConditionKey(rightCondition.id);
  const leftName = normalizeConditionKey(leftCondition.name || leftCondition.sourceConditionName || leftCondition.id);
  const rightName = normalizeConditionKey(rightCondition.name || rightCondition.sourceConditionName || rightCondition.id);
  const rightSourceId = normalizeConditionKey(rightCondition.sourceConditionId);

  if (leftId && rightId && leftId === rightId) return true;
  if (leftId && rightSourceId && leftId === rightSourceId) return true;
  if (leftName && rightName && leftName === rightName) return true;
  if (leftId && rightName && leftId === rightName) return true;
  if (leftName && rightId && leftName === rightId) return true;

  return false;
};

const toFiniteNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

const getFallbackConditionRemainingSeconds = (condition, now = Date.now()) => {
  if (!condition) return 0;

  if (condition.durationType === 'rounds') {
    const rounds = toFiniteNumber(condition.remainingRounds ?? condition.durationValue ?? condition.duration);
    return rounds ? Math.max(0, Math.ceil(rounds)) * 6 : 0;
  }

  const endTime = toFiniteNumber(condition.endTime);
  if (endTime && endTime > 0) {
    return Math.max(0, Math.ceil((endTime - now) / 1000));
  }

  const appliedAt = toFiniteNumber(condition.appliedAt ?? condition.startTime);
  const durationRaw = toFiniteNumber(condition.duration);

  if (appliedAt && durationRaw && durationRaw > 0) {
    const durationMs = durationRaw > 1000 ? durationRaw : durationRaw * 1000;
    return Math.max(0, Math.ceil((appliedAt + durationMs - now) / 1000));
  }

  if (durationRaw && durationRaw > 0) {
    return durationRaw > 1000 ? Math.ceil(durationRaw / 1000) : Math.ceil(durationRaw);
  }

  return 0;
};

const TargetHUD = ({ position, onOpenCharacterSheet }) => {
  const effectCombat = useSharedConditionStore(state => state.combat);
  const nodeRef = useRef(null);
  const [showContextMenu, setShowContextMenu] = useState(false);
  const [contextMenuPosition, setContextMenuPosition] = useState({ x: 0, y: 0 });
  const [hoveredMenuItem, setHoveredMenuItem] = useState(null);
  const contextMenuRef = useRef(null);
  const [tooltip, setTooltip] = useState({ show: false, content: '' });
  const [mousePosition, setMousePosition] = useState({ x: 0, y: 0 });
  const { adjustedPosition, tooltipRef } = useTooltipPosition(mousePosition, tooltip.show);
  const [currentTime, setCurrentTime] = useState(Date.now());
  const [conditionContextMenu, setConditionContextMenu] = useState({ show: false, condition: null, position: { x: 0, y: 0 } });
  const [showDurationModal, setShowDurationModal] = useState(false);
  const [durationModalCondition, setDurationModalCondition] = useState(null);
  const [showCreatureInspect, setShowCreatureInspect] = useState(false);
  const [inspectCreatureData, setInspectCreatureData] = useState(null);
  const [inspectToken, setInspectToken] = useState(null);
  const [showOverhealModal, setShowOverhealModal] = useState(false);
  const [overhealData, setOverhealData] = useState(null); // { resourceType, adjustment, overhealAmount, currentValue, maxValue }
  const [showPortraitZoom, setShowPortraitZoom] = useState(false);
  const [showShopWindow, setShowShopWindow] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720
  }));

  useEffect(() => {
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const {
    currentTarget,
    targetType,
    clearTarget,
    targetHUDPosition,
    setTargetHUDPosition
  } = useTargetingStore(useShallow((state) => ({
    currentTarget: state.currentTarget,
    targetType: state.targetType,
    clearTarget: state.clearTarget,
    targetHUDPosition: state.targetHUDPosition,
    setTargetHUDPosition: state.setTargetHUDPosition
  })));
  const isGMMode = useGameStore(state => state.isGMMode);
  const showCreatureManaBar = useSettingsStore(state => state.showCreatureManaBar ?? true);
  const showCreatureAPBar = useSettingsStore(state => state.showCreatureAPBar ?? true);
  const updatePartyMember = usePartyStore(state => state.updatePartyMember);
  const {
    updateResource,
    updateClassResource,
    activeCharacter,
    updateTempResource
  } = useCharacterStore(useShallow((state) => ({
    updateResource: state.updateResource,
    updateClassResource: state.updateClassResource,
    activeCharacter: state.activeCharacter,
    updateTempResource: state.updateTempResource
  })));
  const {
    updateTokenState,
    getCreature,
    creatures
  } = useCreatureStore(useShallow((state) => ({
    updateTokenState: state.updateTokenState,
    getCreature: state.getCreature,
    creatures: state.creatures
  })));
  const characterTokens = useCharacterTokenStore(state => state.characterTokens);
  const addCombatNotification = useChatStore(state => state.addCombatNotification);

  // Get current player data for comparison
  const currentPlayerData = activeCharacter;
  const {
    getConditionsForTarget,
    getRemainingTime,
    updateConditionTimers,
    getActiveEffects,
    removeCondition
  } = useConditionStore(useShallow((state) => ({
    getConditionsForTarget: state.getConditionsForTarget,
    getRemainingTime: state.getRemainingTime,
    updateConditionTimers: state.updateConditionTimers,
    getActiveEffects: state.getActiveEffects,
    removeCondition: state.removeCondition
  })));

  // Real-time updates for condition timers - also cleans up expired conditions
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.hidden) return;
      setCurrentTime(Date.now());
      // Clean up expired buffs and debuffs (this also syncs with token.state.conditions)
      updateConditionTimers('buff');
      updateConditionTimers('debuff');
      // Clean up expired conditions from character tokens
      const useCharacterTokenStore = require('../../store/characterTokenStore').default;
      const { cleanupExpiredConditions } = useCharacterTokenStore.getState();
      cleanupExpiredConditions();
      // Clean up expired conditions from creature tokens
      const useCreatureStore = require('../../store/creatureStore').default;
      const { cleanupExpiredConditions: cleanupCreatureConditions } = useCreatureStore.getState();
      cleanupCreatureConditions();
    }, 1000); // 1s cadence for visible countdowns and cleanup

    return () => clearInterval(interval);
  }, [updateConditionTimers]);

  // Close context menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      // Check if the click is inside any context menu
      const isInsideContextMenu = event.target.closest('.context-menu-container') ||
        event.target.closest('.buff-context-menu') ||
        event.target.closest('.debuff-context-menu') ||
        event.target.closest('.condition-context-menu') ||
        event.target.closest('.unified-context-menu');

      if (!isInsideContextMenu) {
        if (showContextMenu) {
          setShowContextMenu(false);
          setHoveredMenuItem(null);
        }
        if (conditionContextMenu.show) {
          setConditionContextMenu({ show: false, condition: null, position: { x: 0, y: 0 } });
        }
      }
    };

    const handleKeyDownCapture = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') {
          event.stopImmediatePropagation();
        }
        if (showContextMenu) {
          setShowContextMenu(false);
          setHoveredMenuItem(null);
        }
        if (conditionContextMenu.show) {
          setConditionContextMenu({ show: false, condition: null, position: { x: 0, y: 0 } });
        }
      }
    };

    if (showContextMenu || conditionContextMenu.show) {
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('keydown', handleKeyDownCapture, true);
    }

    // Always return a cleanup function to ensure consistent hook count
    return () => {
      if (showContextMenu || conditionContextMenu.show) {
        document.removeEventListener('mousedown', handleClickOutside);
        window.removeEventListener('keydown', handleKeyDownCapture, true);
      }
    };
  }, [showContextMenu, conditionContextMenu.show]);

  // Get reactive store data for proper memoization
  const partyMembers = usePartyStore(state => state.partyMembers);
  const characterState = useCharacterStore(useShallow((state) => ({
    name: state.name,
    class: state.class,
    race: state.race,
    raceDisplayName: state.raceDisplayName,
    background: state.background,
    backgroundDisplayName: state.backgroundDisplayName,
    path: state.path,
    pathDisplayName: state.pathDisplayName,
    alignment: state.alignment,
    exhaustionLevel: state.exhaustionLevel,
    health: state.health,
    mana: state.mana,
    actionPoints: state.actionPoints,
    tempHealth: state.tempHealth,
    tempMana: state.tempMana,
    tempActionPoints: state.tempActionPoints,
    classResource: state.classResource,
    level: state.level,
    lore: state.lore
  })));
  const tokens = useCreatureStore(state => state.tokens);

  // Helper function to calculate modified stats for a creature including buff/debuff effects
  const getModifiedCreatureStats = useCallback((token, baseStats = {}) => {
    if (!token) return baseStats;

    const targetId = token.id;
    const buffEffects = getActiveEffects('buff', targetId);
    const debuffEffects = getActiveEffects('debuff', targetId);

    // Start with base stats
    const modifiedStats = { ...baseStats };

    // Apply buff effects (positive modifiers)
    Object.entries(buffEffects).forEach(([statKey, effects]) => {
      const totalBonus = effects.reduce((sum, e) => sum + e.value, 0);
      modifiedStats[statKey] = (modifiedStats[statKey] || 0) + totalBonus;
    });

    // Apply debuff effects (negative modifiers - already negated by getActiveEffects('debuff', ...))
    Object.entries(debuffEffects).forEach(([statKey, effects]) => {
      const totalPenalty = effects.reduce((sum, e) => sum + e.value, 0);
      modifiedStats[statKey] = (modifiedStats[statKey] || 0) + totalPenalty;
    });

    return modifiedStats;
  }, [getActiveEffects]);

  // Get target data based on type - memoized to ensure reactivity
  const targetData = useMemo(() => {
    if (!currentTarget) return null;

    if (targetType === 'party_member' || targetType === 'player') {
      // For party members, get fresh data from stores instead of cached data
      if (currentTarget.id === 'current-player') {
        // Get fresh data from character store for current player
        return {
          name: characterState.name,
          class: characterState.class,
          race: normalizeRaceDisplayName(characterState.raceDisplayName || characterState.race),
          background: getBackgroundDisplayName(characterState.background, characterState.backgroundDisplayName),
          path: getPathDisplayName(characterState.path, characterState.pathDisplayName),
          alignment: characterState.alignment,
          exhaustionLevel: characterState.exhaustionLevel,
          health: characterState.health,
          mana: characterState.mana,
          actionPoints: characterState.actionPoints,
          tempHealth: characterState.tempHealth || 0,
          tempMana: characterState.tempMana || 0,
          tempActionPoints: characterState.tempActionPoints || 0,
          classResource: characterState.classResource,
          level: characterState.level || 1,
          isCreature: false
        };
      } else {
        // Get fresh data from party store for other party members
        // FIX: Use multi-field matching like updatePartyMember does
        const member = partyMembers.find(m => 
          m.id === currentTarget.id ||
          m.userId === currentTarget.id ||
          m.socketId === currentTarget.id ||
          m.uid === currentTarget.id ||
          (currentTarget.userId && (m.id === currentTarget.userId || m.userId === currentTarget.userId)) ||
          (currentTarget.socketId && (m.id === currentTarget.socketId || m.socketId === currentTarget.socketId))
        );
        if (member) {
          return {
            name: member.name,
            class: member.character?.class || 'Unknown',
            race: normalizeRaceDisplayName(member.character?.raceDisplayName || member.character?.race || 'Unknown'),
            background: getBackgroundDisplayName(member.character?.background, member.character?.backgroundDisplayName),
            path: getPathDisplayName(member.character?.path, member.character?.pathDisplayName),
            alignment: member.character?.alignment || 'Neutral',
            exhaustionLevel: member.character?.exhaustionLevel || 0,
            health: member.character?.health || { current: 100, max: 100 },
            mana: member.character?.mana || { current: 0, max: 0 },
            actionPoints: member.character?.actionPoints || { current: 2, max: 2 },
            tempHealth: member.character?.tempHealth || 0,
            tempMana: member.character?.tempMana || 0,
            tempActionPoints: member.character?.tempActionPoints || 0,
            classResource: member.character?.classResource,
            level: member.character?.level || 1,
            isCreature: false
          };
        }

        // Fallback to cached data if member not found in party store
        const memberData = currentTarget.data || currentTarget;
        const characterData = memberData.character || memberData;
        return {
          name: currentTarget.name || memberData.name,
          class: characterData.class || 'Unknown',
          race: normalizeRaceDisplayName(characterData.raceDisplayName || characterData.race || 'Unknown'),
          background: getBackgroundDisplayName(characterData.background, characterData.backgroundDisplayName),
          path: getPathDisplayName(characterData.path, characterData.pathDisplayName),
          alignment: characterData.alignment || 'Neutral',
          exhaustionLevel: characterData.exhaustionLevel || 0,
          health: characterData.health || { current: 100, max: 100 },
          mana: characterData.mana || { current: 0, max: 0 },
          actionPoints: characterData.actionPoints || { current: 2, max: 2 },
          tempHealth: characterData.tempHealth || 0,
          tempMana: characterData.tempMana || 0,
          tempActionPoints: characterData.tempActionPoints || 0,
          level: characterData.level || 1,
          isCreature: false
        };
      }
    } else if (targetType === 'creature') {
      // For creatures, use unified resource accessor
      const token = tokens.find(t => t.id === currentTarget.id);
      const creatureObj = (token?.creatureId ? getCreature(token.creatureId) : null) ||
                          (currentTarget.creatureId ? getCreature(currentTarget.creatureId) : null) ||
                          currentTarget.creature ||
                          creatures.find(c => c.id === currentTarget.id || c.name === currentTarget.name) ||
                          currentTarget;

      const resources = getTokenResources(token || currentTarget, 'creature');

      // Get base stats from creature
      const baseStats = creatureObj?.stats || currentTarget.stats || {};
      
      // Apply buff/debuff modifiers to stats
      const modifiedStats = getModifiedCreatureStats(token, baseStats);

      // Calculate max values with buff/debuff modifiers
      const baseHealth = resources.health;
      const baseMana = resources.mana;
      const baseActionPoints = resources.actionPoints;

      // Apply stat modifiers to max values
      const maxHpMod = (modifiedStats.maxHp || 0) - (baseStats.maxHp || 0);
      const maxManaMod = (modifiedStats.maxMana || 0) - (baseStats.maxMana || 0);
      const maxApMod = (modifiedStats.maxActionPoints || 0) - (baseStats.maxActionPoints || 0);

      const health = {
        current: baseHealth.current,
        max: Math.max(1, (baseHealth.max || 1) + maxHpMod)
      };
      const mana = {
        current: baseMana.current,
        max: Math.max(0, (baseMana.max || 0) + maxManaMod)
      };
      const actionPoints = {
        current: baseActionPoints.current,
        max: Math.max(0, (baseActionPoints.max || 0) + maxApMod)
      };

      const isShopkeeper = Boolean(
        creatureObj?.isShopkeeper ||
        creatureObj?.type === 'shopkeeper' ||
        creatureObj?.tags?.includes('shopkeeper') ||
        creatureObj?.tags?.includes('merchant') ||
        currentTarget?.isShopkeeper ||
        currentTarget?.type === 'shopkeeper'
      );

      // Determine clean race/lineage display
      let creatureRace = creatureObj?.race || currentTarget.race;
      if (!creatureRace || creatureRace.toLowerCase() === 'shopkeeper') {
        const foundRaceTag = (creatureObj?.tags || []).find(t =>
          ['gnome', 'dwarf', 'elf', 'human', 'goblin', 'orc', 'halfling', 'dragonborn', 'tiefling', 'fae', 'fey'].includes(t.toLowerCase())
        );
        if (foundRaceTag) {
          creatureRace = foundRaceTag.charAt(0).toUpperCase() + foundRaceTag.slice(1);
        } else if (creatureObj?.nature && /gnome|dwarf|elf|human|goblin/i.test(creatureObj.nature)) {
          const match = creatureObj.nature.match(/\b(gnome|dwarf|elf|human|goblin)\b/i);
          if (match) creatureRace = match[1].charAt(0).toUpperCase() + match[1].slice(1);
        }
      }

      // Determine creature type display
      let creatureTypeDisplay = creatureObj?.type || currentTarget.type || 'Creature';
      if (isShopkeeper) {
        creatureTypeDisplay = 'Shopkeeper';
      } else {
        creatureTypeDisplay = creatureTypeDisplay.charAt(0).toUpperCase() + creatureTypeDisplay.slice(1);
      }

      // Size
      const creatureSize = creatureObj?.size || currentTarget.size;
      const sizeDisplay = creatureSize ? (creatureSize.charAt(0).toUpperCase() + creatureSize.slice(1)) : null;

      // Description / Lore Blurb
      const description = creatureObj?.description ||
                          creatureObj?.nature ||
                          creatureObj?.role ||
                          currentTarget.description ||
                          null;

      const role = creatureObj?.role || currentTarget.role || null;

      return {
        name: token?.state?.customName || currentTarget.name,
        race: creatureRace || null,
        creatureType: creatureTypeDisplay,
        size: sizeDisplay,
        role: role,
        description: description,
        isShopkeeper: isShopkeeper,
        creatureObj: creatureObj,
        class: null, // Creatures don't have classes
        alignment: creatureObj?.alignment || currentTarget.alignment || 'Neutral',
        exhaustionLevel: 0, // Creatures usually don't have exhaustion
        health: health,
        mana: mana,
        actionPoints: actionPoints,
        level: creatureObj?.level || currentTarget.level || 1,
        isCreature: true,
        tempHealth: resources.tempHealth || 0,
        tempMana: resources.tempMana || 0,
        tempActionPoints: resources.tempActionPoints || 0,
        modifiedStats: modifiedStats // Include for reference
      };
    }
    return null;
  }, [targetType, currentTarget, partyMembers, characterState, tokens, creatures, getCreature, getModifiedCreatureStats]);

  const targetCreature = useMemo(() => {
    if (targetType !== 'creature' || !currentTarget) return null;
    const token = tokens.find(t => t.id === currentTarget.id);
    const creatureFromStore = token?.creatureId ? getCreature(token.creatureId) : null;
    return creatureFromStore || currentTarget.creature || targetData?.creatureObj || currentTarget;
  }, [targetType, currentTarget, tokens, getCreature, targetData?.creatureObj]);

  const isTargetShopkeeper = useMemo(() => {
    if (targetType !== 'creature' || !currentTarget) return false;
    const c = targetCreature || currentTarget;
    return Boolean(
      targetData?.isShopkeeper ||
      c?.isShopkeeper ||
      c?.type === 'shopkeeper' ||
      c?.tags?.includes('shopkeeper') ||
      c?.tags?.includes('merchant') ||
      currentTarget?.isShopkeeper ||
      currentTarget?.type === 'shopkeeper'
    );
  }, [targetType, currentTarget, targetCreature, targetData?.isShopkeeper]);

  // Get target image/icon based on target type
  const getTargetImage = () => {
    if (!currentTarget) return null;

    if (targetType === 'party_member' || targetType === 'player') {
      if (currentTarget.id === 'current-player') {
        // Get current player's character image
        const characterState = useCharacterStore.getState();
        if (characterState.tokenSettings?.customIcon) {
          return characterState.tokenSettings.customIcon;
        }
        if (characterState.lore?.characterImage) {
          return characterState.lore.characterImage;
        }
        // Check for characterIcon and convert to URL
        if (characterState.lore?.characterIcon) {
          return getIconUrl(characterState.lore.characterIcon, characterState.lore.characterIcon.includes('/') ? 'creatures' : 'items');
        }
        // No portrait chosen: fall back to the class icon
        return getClassIconUrl(characterState.class, { variant: 'transparent' }) || getClassIconUrl(characterState.class) || getIconUrl('inv_misc_head_human_01', 'items');
      } else {
        // Get party member's character image
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => 
          m.id === currentTarget.id || m.userId === currentTarget.id || m.socketId === currentTarget.id
        );
        if (member?.character) {
          if (member.character.tokenSettings?.customIcon) {
            return member.character.tokenSettings.customIcon;
          }
          if (member.character.lore?.characterImage) {
            return member.character.lore.characterImage;
          }
          // Check for characterIcon and convert to URL
          if (member.character.lore?.characterIcon) {
            return getIconUrl(member.character.lore.characterIcon, member.character.lore.characterIcon.includes('/') ? 'creatures' : 'items');
          }
          // No portrait chosen: fall back to the class icon
          const classIconUrl = getClassIconUrl(member.character.class, { variant: 'transparent' }) || getClassIconUrl(member.character.class);
          if (classIconUrl) return classIconUrl;
        }
        // Default character icon
        return getIconUrl('inv_misc_head_human_01', 'items');
      }
    } else if (targetType === 'creature') {
      // Get creature's token image - currentTarget.id is now the token ID
      const token = tokens.find(t => t.id === currentTarget.id);
      if (token?.state?.customIcon) {
        return token.state.customIcon;
      }
      // Get the creature data to check for custom token image
      if (token) {
        const creature = creatures.find(c => c.id === token.creatureId);
        if (creature?.customTokenImage) {
          return creature.customTokenImage;
        }
        if (creature?.tokenIcon) {
          return getCreatureTokenIconUrl(creature.tokenIcon, creature.type);
        }
      }
      // Fallback to default creature icon
      return getCreatureTokenIconUrl(null, null);
    }

    return null;
  };

  // Get image transformations for the target
  const getImageTransformations = () => {
    if (!currentTarget) return null;

    if (targetType === 'party_member' || targetType === 'player') {
      if (currentTarget.id === 'current-player') {
        const characterState = useCharacterStore.getState();
        return {
          ...characterState.lore?.imageTransformations,
          iconScale: characterState.lore?.iconScale || 1,
          iconOffsetX: characterState.lore?.iconOffsetX || 0,
          iconOffsetY: characterState.lore?.iconOffsetY || 0,
          isCharacterImage: !!characterState.lore?.characterImage
        };
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => 
          m.id === currentTarget.id || m.userId === currentTarget.id || m.socketId === currentTarget.id
        );
        return {
          ...member?.character?.lore?.imageTransformations,
          iconScale: member?.character?.lore?.iconScale || 1,
          iconOffsetX: member?.character?.lore?.iconOffsetX || 0,
          iconOffsetY: member?.character?.lore?.iconOffsetY || 0,
          isCharacterImage: !!member?.character?.lore?.characterImage
        };
      }
    } else if (targetType === 'creature') {
      // Creatures use token-level transformations
      const token = tokens.find(t => t.id === currentTarget.id);
      if (token?.state) {
        return {
          scale: (token.state.iconScale || 100) / 100,
          positionX: ((token.state.iconPosition?.x || 50) - 50) * 2,
          positionY: ((token.state.iconPosition?.y || 50) - 50) * -2,
          rotation: 0 // Creatures don't usually have rotation
        };
      }
    }

    return null;
  };

  // Scene backdrop for icon portraits in the lightbox (matches the HUD's
  // icon background; full uploaded portraits already carry their own scene)
  const getTargetBackground = () => {
    if (!currentTarget) return null;

    if (targetType === 'party_member' || targetType === 'player') {
      let lore;
      let className = '';
      if (currentTarget.id === 'current-player') {
        const charState = useCharacterStore.getState();
        lore = charState.lore;
        className = charState.class || '';
      } else {
        const member = usePartyStore.getState().partyMembers.find(m =>
          m.id === currentTarget.id || m.userId === currentTarget.id || m.socketId === currentTarget.id
        );
        lore = member?.character?.lore;
        className = member?.character?.class || '';
      }
      if (!lore) return null;
      const hasIconPortrait = Boolean(lore.characterIcon) || (!lore.characterImage && Boolean(getClassIconUrl(className)));
      if (lore.characterImage || !hasIconPortrait) return null;
      // Same backdrop the HUD paints behind icon portraits
      if (lore.iconBackgroundImage) {
        return {
          image: `/assets/Backgrounds/${encodeURIComponent(lore.iconBackgroundImage)}`,
          color: '#1a140e'
        };
      }
      return { image: null, color: lore.iconBackgroundColor || '#f8f5eb' };
    }

    return null;
  };

  // Don't render if no target
  if (!currentTarget) {
    console.log('🎯 TargetHUD: No current target, hiding component');
    return null;
  }
  if (!targetData) {
    console.log('🎯 TargetHUD: No target data, hiding component');
    return null;
  }

  // Ensure resource data is properly structured
  const safeHealth = (targetData.health && typeof targetData.health === 'object' &&
    typeof targetData.health.current === 'number' &&
    typeof targetData.health.max === 'number')
    ? targetData.health : { current: 0, max: 1 };

  const safeMana = (targetData.mana && typeof targetData.mana === 'object' &&
    typeof targetData.mana.current === 'number' &&
    typeof targetData.mana.max === 'number')
    ? targetData.mana : { current: 0, max: 0 };

  const safeActionPoints = (targetData.actionPoints && typeof targetData.actionPoints === 'object' &&
    typeof targetData.actionPoints.current === 'number' &&
    typeof targetData.actionPoints.max === 'number')
    ? targetData.actionPoints : { current: 0, max: 1 };

  // Get target ID for buffs/debuffs
  const getTargetId = () => {
    if (targetType === 'party_member' || targetType === 'player') {
      const gameStore = useGameStore.getState();
      const currentPlayerId = gameStore.currentPlayer?.id;

      // If targeting current player, check 'current-player', 'player', and actual playerId
      if (currentTarget.id === 'current-player' ||
        (currentPlayerId && currentTarget.id === currentPlayerId)) {
        return currentTarget.id;
      }
      return currentTarget.id;
    } else if (targetType === 'creature') {
      // For creatures, we now target by tokenId directly
      return currentTarget.id;
    }
    return null;
  };

  const targetId = getTargetId();
  const gameStore = useGameStore.getState();
  const currentPlayerId = gameStore.currentPlayer?.id;

  // Get all relevant store buffs/debuffs
  let rawBuffs = [];
  let rawDebuffs = [];

  if (targetId) {
    rawBuffs = [...getConditionsForTarget('buff', targetId)];
    rawDebuffs = [...getConditionsForTarget('debuff', targetId)];

    // If it's the current player, also check the aliases
    if (targetId === 'current-player' || (currentPlayerId && targetId === currentPlayerId)) {
      if (targetId !== 'player') {
        rawBuffs = [...rawBuffs, ...getConditionsForTarget('buff', 'player')];
        rawDebuffs = [...rawDebuffs, ...getConditionsForTarget('debuff', 'player')];
      }
      if (targetId !== 'current-player') {
        rawBuffs = [...rawBuffs, ...getConditionsForTarget('buff', 'current-player')];
        rawDebuffs = [...rawDebuffs, ...getConditionsForTarget('debuff', 'current-player')];
      }
      if (currentPlayerId && targetId !== currentPlayerId) {
        rawBuffs = [...rawBuffs, ...getConditionsForTarget('buff', currentPlayerId)];
        rawDebuffs = [...rawDebuffs, ...getConditionsForTarget('debuff', currentPlayerId)];
      }
    }
    
    // For party members, also try looking up by various ID types
    if ((targetType === 'party_member' || targetType === 'player') && targetId !== 'current-player') {
      // Try looking up by userId, socketId if available
      const altIds = [
        currentTarget.userId,
        currentTarget.socketId,
        currentTarget.uid
      ].filter(Boolean);
      
      for (const altId of altIds) {
        const altBuffs = getConditionsForTarget('buff', altId);
        const altDebuffs = getConditionsForTarget('debuff', altId);
        if (altBuffs.length > 0 || altDebuffs.length > 0) {
          rawBuffs = [...rawBuffs, ...altBuffs];
          rawDebuffs = [...rawDebuffs, ...altDebuffs];
        }
      }
    }
  }

  // Get conditions from the viewer's projected token state
  let rawConditions = [];
  let targetConditionToken = null;
  if (targetType === 'creature' && currentTarget?.id) {
    targetConditionToken = tokens.find(t => t.id === currentTarget.id) || null;
    rawConditions = targetConditionToken?.state?.conditions || [];
  } else if ((targetType === 'party_member' || targetType === 'player') && currentTarget?.id) {
    // Also get conditions from character tokens for party members
    const characterTokenStore = require('../../store/characterTokenStore').default;
    if (currentTarget.id === 'current-player') {
      targetConditionToken = characterTokenStore.getState().characterTokens.find(t => t.isPlayerToken) || null;
    } else {
      // Find by playerId or token id for other party members
      targetConditionToken = characterTokenStore.getState().characterTokens.find(t => 
        t.playerId === currentTarget.id || 
        t.id === currentTarget.id ||
        t.playerId === currentTarget.userId ||
        t.playerId === currentTarget.socketId
      ) || null;
    }
    rawConditions = targetConditionToken?.state?.conditions || [];
  }

  // CONSOLIDATION & DEDUPLICATION LOGIC
  const finalBuffs = [];
  const finalDebuffs = [];
  const dedupeKeys = new Set();
  const targetScopeKey = `${targetType || 'target'}:${currentTarget?.id || currentTarget?.name || 'unknown'}`;

  const registerCondition = (condition) => {
    const stableId = normalizeConditionKey(getStableConditionId(condition, targetScopeKey));
    const sourceId = normalizeConditionKey(condition?.sourceConditionId);
    const id = normalizeConditionKey(condition?.id);
    const name = normalizeConditionKey(condition?.name || condition?.sourceConditionName || condition?.id);

    const keys = [
      stableId ? `stable:${stableId}` : null,
      sourceId ? `source:${sourceId}` : null,
      id ? `id:${id}` : null,
      name ? `name:${name}` : null
    ].filter(Boolean);

    if (keys.some((key) => dedupeKeys.has(key))) {
      return false;
    }

    keys.forEach((key) => dedupeKeys.add(key));
    return true;
  };

  // 1) Store buffs first (authoritative timers)
  rawBuffs.forEach((buff) => {
    const normalizedBuff = {
      ...buff,
      id: buff.id || getStableConditionId(buff, targetScopeKey),
      type: 'buff',
      sourceConditionId: buff.id,
      sourceConditionName: buff.name,
      __isTokenDerived: false,
      __storeConditionId: buff.id || null
    };

    if (!registerCondition(normalizedBuff)) return;
    finalBuffs.push(normalizedBuff);
  });

  // 2) Store debuffs
  rawDebuffs.forEach((debuff) => {
    const normalizedDebuff = {
      ...debuff,
      id: debuff.id || getStableConditionId(debuff, targetScopeKey),
      type: 'debuff',
      sourceConditionId: debuff.id,
      sourceConditionName: debuff.name,
      __isTokenDerived: false,
      __storeConditionId: debuff.id || null
    };

    if (!registerCondition(normalizedDebuff)) return;
    finalDebuffs.push(normalizedDebuff);
  });

  // 3) Token conditions merged into buffs/debuffs (with stable IDs and store fallbacks)
  rawConditions.forEach((condition) => {
    const lookupById = normalizeConditionKey(condition?.id);
    const lookupByName = normalizeConditionKey(condition?.name || condition?.id);
    const conditionData = CONDITIONS[condition?.id] || CONDITIONS[lookupByName] || CONDITIONS[lookupById] || {};

    const inferredType = normalizeConditionKey(condition?.type || conditionData.type) === 'buff' ? 'buff' : 'debuff';
    const matchingStoreCondition = inferredType === 'buff'
      ? rawBuffs.find((buff) => conditionMatches(buff, condition))
      : rawDebuffs.find((debuff) => conditionMatches(debuff, condition));

    const mergedCondition = {
      ...conditionData,
      ...matchingStoreCondition,
      ...condition,
      id: matchingStoreCondition?.id || getStableConditionId(condition, targetScopeKey),
      sourceConditionId: condition.id || matchingStoreCondition?.id,
      sourceConditionName: condition.name || matchingStoreCondition?.name,
      name: condition.name || matchingStoreCondition?.name || conditionData.name || condition.id || 'Condition',
      icon: condition.icon || matchingStoreCondition?.icon || conditionData.icon,
      color: condition.color || matchingStoreCondition?.color || conditionData.color || (inferredType === 'buff' ? '#32CD32' : '#DC143C'),
      description: condition.description || matchingStoreCondition?.description || conditionData.description,
      effectSummary: condition.effectSummary || matchingStoreCondition?.effectSummary || conditionData.effectSummary || '',
      type: inferredType,
      __isTokenDerived: true,
      __conditionRecord: condition,
      __storeConditionId: matchingStoreCondition?.id || null
    };

    if (!registerCondition(mergedCondition)) return;

    if (inferredType === 'buff') {
      finalBuffs.push(mergedCondition);
    } else {
      finalDebuffs.push(mergedCondition);
    }
  });

  // Use these consolidated lists for rendering
  const targetBuffs = finalBuffs;
  const targetDebuffs = finalDebuffs;
   // This will now be empty as they are merged into buffs/debuffs

  // Calculate resource percentages and colors
  const healthPercent = safeHealth.max > 0 ? Math.min(100, Math.max(0, (Number(safeHealth.current) / Number(safeHealth.max)) * 100)) : 0;
  const manaPercent = safeMana.max > 0 ? Math.min(100, Math.max(0, (Number(safeMana.current) / Number(safeMana.max)) * 100)) : 0;
  const apPercent = safeActionPoints.max > 0 ? Math.min(100, Math.max(0, (Number(safeActionPoints.current) / Number(safeActionPoints.max)) * 100)) : 0;

  const getHealthColor = (percent) => {
    if (percent > 75) return '#506e30';
    if (percent > 50) return '#7a6812';
    if (percent > 25) return '#9a5e15';
    return '#8b3a2a';
  };

  const handleRightClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Use nativeEvent for stopImmediatePropagation if available
    if (e.nativeEvent && e.nativeEvent.stopImmediatePropagation) {
      e.nativeEvent.stopImmediatePropagation();
    }
    console.log('🎯 TargetHUD: Right-click detected at', e.clientX, e.clientY);
    setContextMenuPosition({ x: e.clientX, y: e.clientY });
    setShowContextMenu(true);
    console.log('🎯 TargetHUD: Context menu state set to true');
  };

  const handleClearTarget = () => {
    clearTarget();
    setShowContextMenu(false);
  };

  const handleInspectTarget = () => {
    console.log('🎯 TargetHUD: Inspect Target clicked!');

    if (!currentTarget || !targetData) {
      console.log('🎯 TargetHUD: No target to inspect');
      setShowContextMenu(false);
      return;
    }

    // Check if inspecting a party member or creature
    if (targetType === 'party_member') {
      // For party members, open their character sheet
      const isSelf = targetData.name === currentPlayerData?.name || targetData.id === 'current-player';

      // Use the same logic as PartyHUD inspect
      if (onOpenCharacterSheet) {
        onOpenCharacterSheet(targetData, isSelf);
        console.log('🎯 TargetHUD: Opening character sheet for:', targetData.name);
      } else {
        console.log('🎯 TargetHUD: Character sheet opener not available');
      }
    } else if (targetType === 'creature') {
      // CRITICAL FIX: Only GMs can inspect creatures
      if (!isGMMode) {
        console.warn('⚠️ TargetHUD: Players cannot inspect creature tokens');
        setShowContextMenu(false);
        return;
      }

      // For creatures, fetch the full creature data from the store and open the inspection window
      console.log('🎯 TargetHUD: Opening creature inspection for:', targetData.name);
      console.log('🎯 TargetHUD: Fetching full creature data for token ID:', currentTarget.id);

      // Get the token first, then get the creature data
      const token = tokens.find(t => t.id === currentTarget.id);
      if (token) {
        const fullCreatureData = getCreature(token.creatureId);
        if (fullCreatureData) {
          console.log('🎯 TargetHUD: Full creature data found:', fullCreatureData.name);
          console.log('🎯 TargetHUD: Creature has stats:', !!fullCreatureData.stats);
          setInspectCreatureData(fullCreatureData);
          setInspectToken(token);
          setShowCreatureInspect(true);
        } else {
          console.error('🎯 TargetHUD: Could not find full creature data for creature ID:', token.creatureId);
        }
      } else {
        console.error('🎯 TargetHUD: Could not find token with ID:', currentTarget.id);
      }
    }

    setShowContextMenu(false);
  };


  // Handler for class resource updates (e.g., Inferno Veil)
  
  // Helper function to get character name from target
  const getTargetName = () => {
    if (!currentTarget) return 'Unknown';
    if (targetType === 'creature') {
      return currentTarget.name || 'Creature';
    }
    if (currentTarget.id === 'current-player') {
      return characterState.name || 'Player';
    }
    const member = partyMembers.find(m => m.id === currentTarget.id);
    return member?.name || currentTarget.name || 'Unknown';
  };

  // Helper function to get the actor name (current player, with GM suffix if in GM mode)
  const getActorName = () => {
    const actorName = currentPlayerData?.name || characterState.name || 'Player';
    return isGMMode ? `${actorName} (GM)` : actorName;
  };

  // Helper function to log full restore/drain as a single combined message
  const logFullResourceChange = (characterName, healthAmount, manaAmount, apAmount, isRestore) => {
    const actorName = getActorName();
    const parts = [];

    if (manaAmount > 0) {
      parts.push(`${manaAmount} Mana`);
    }
    if (healthAmount > 0) {
      parts.push(`${healthAmount} Health`);
    }
    if (apAmount > 0) {
      parts.push(`${apAmount} Action Point${apAmount > 1 ? 's' : ''}`);
    }

    if (parts.length === 0) return; // No changes to log

    // Format: "x Mana, y Health and z Action Points"
    let resourceList = '';
    if (parts.length === 1) {
      resourceList = parts[0];
    } else if (parts.length === 2) {
      resourceList = `${parts[0]} and ${parts[1]}`;
    } else {
      resourceList = `${parts[0]}, ${parts[1]} and ${parts[2]}`;
    }

    const actionWord = isRestore ? ['Replenished', 'Restored', 'Recovered'][Math.floor(Math.random() * 3)] : 'Drained';
    const message = `${characterName} ${actionWord} ${resourceList}`;

    addCombatNotification({
      type: isRestore ? 'combat_heal' : 'combat_hit',
      [isRestore ? 'healer' : 'attacker']: actorName,
      target: characterName,
      [isRestore ? 'healing' : 'damage']: healthAmount || manaAmount || apAmount,
      customMessage: message
    });
  };

  // Helper function to generate varied log messages for resource changes (same as PartyHUD)
  const logResourceChange = (characterName, resourceType, amount, isPositive) => {
    if (require('../../services/actorConsequenceService').inSharedRoom()) return; // No applied-result notice before authorization.
    const absAmount = Math.abs(amount);
    const actorName = getActorName();

    if (resourceType === 'health') {
      // Use existing combat_heal and combat_hit types for health
      if (isPositive) {
        const messages = [
          `Healed ${characterName} for ${absAmount} health`,
          `${characterName} regained ${absAmount} health`,
          `${characterName} recovered ${absAmount} health`,
          `Restored ${absAmount} health to ${characterName}`
        ];
        const message = messages[Math.floor(Math.random() * messages.length)];
        addCombatNotification({
          type: 'combat_heal',
          healer: actorName,
          target: characterName,
          healing: absAmount,
          customMessage: message
        });
      } else {
        const messages = [
          `Hit ${characterName} for ${absAmount} damage`,
          `${characterName} took ${absAmount} damage`,
          `Dealt ${absAmount} damage to ${characterName}`,
          `${characterName} suffered ${absAmount} damage`
        ];
        const message = messages[Math.floor(Math.random() * messages.length)];
        addCombatNotification({
          type: 'combat_hit',
          attacker: actorName,
          target: characterName,
          damage: absAmount,
          customMessage: message
        });
      }
    } else {
      // For mana and action points, create custom messages
      const resourceNames = {
        'mana': { positive: ['mana'], negative: ['mana'] },
        'actionPoints': { positive: ['action points', 'AP'], negative: ['action points', 'AP'] }
      };
      const resource = resourceNames[resourceType] || { positive: [resourceType], negative: [resourceType] };
      const variants = isPositive ? resource.positive : resource.negative;
      const resourceName = variants[Math.floor(Math.random() * variants.length)];

      let message = '';
      if (isPositive) {
        const messages = [
          `Restored ${absAmount} ${resourceName} to ${characterName}`,
          `${characterName} regained ${absAmount} ${resourceName}`,
          `${characterName} recovered ${absAmount} ${resourceName}`,
          `Replenished ${absAmount} ${resourceName} for ${characterName}`
        ];
        message = messages[Math.floor(Math.random() * messages.length)];
      } else {
        const messages = [
          `${characterName} lost ${absAmount} ${resourceName}`,
          `Drained ${absAmount} ${resourceName} from ${characterName}`,
          `${characterName} expended ${absAmount} ${resourceName}`,
          `${absAmount} ${resourceName} was drained from ${characterName}`
        ];
        message = messages[Math.floor(Math.random() * messages.length)];
      }

      // For non-health resources, use combat_hit format but with custom message
      addCombatNotification({
        type: 'combat_hit',
        attacker: actorName,
        target: characterName,
        damage: absAmount,
        resourceType: resourceType,
        customMessage: message
      });
    }
  };

  // Handle resource adjustments (similar to PartyHUD)
  const handleResourceAdjust = (resourceType, adjustment, skipLogging = false) => {
    if (!currentTarget) return;

    // Only handle positive adjustments (healing/restoring) for overheal detection
    if (adjustment > 0) {
      const resource = getTargetResource(resourceType);
      const currentValue = resource.current;
      const maxValue = resource.max;

      // Check for overheal
      if (currentValue + adjustment > maxValue) {
        // Show confirmation modal for temporary resources
        const overhealAmount = (currentValue + adjustment) - maxValue;
        const tempFieldMap = {
          'health': 'tempHealth',
          'mana': 'tempMana',
          'actionPoints': 'tempActionPoints'
        };
        const tempField = tempFieldMap[resourceType];
        let currentTemp = 0;
        if (currentTarget.type === 'character' || currentTarget.isPlayer) {
          const charState = useCharacterStore.getState();
          currentTemp = charState[tempField] || 0;
        } else if (currentTarget.type === 'partyMember') {
          const member = partyMembers.find(m => m.id === currentTarget.id);
          currentTemp = member?.character?.[tempField] || 0;
        } else if (currentTarget.type === 'creature') {
          const token = tokens.find(t => t.id === currentTarget.id);
          const creatureTempMap = {
            'health': token?.state?.tempHp || token?.state?.tempHealth || 0,
            'mana': token?.state?.tempMana || 0,
            'actionPoints': token?.state?.tempActionPoints || 0
          };
          currentTemp = creatureTempMap[resourceType] || 0;
        }

        setOverhealData({
          resourceType,
          adjustment,
          overhealAmount,
          currentValue,
          maxValue,
          currentTemp: Number(currentTemp) || 0
        });
        setShowOverhealModal(true);
        return; // Don't apply yet, wait for user confirmation
      }
    }

    // Apply the adjustment (no overheal or negative adjustment)
    applyResourceAdjustment(resourceType, adjustment, false, skipLogging);
  };

  const applyResourceAdjustment = (resourceType, adjustment, asTemporary = false, skipLogging = false) => {
    if (!currentTarget) return;
    const boundary = require('../../services/actorConsequenceService');
    if (boundary.inSharedRoom()) return boundary.adjustSharedResource(currentTarget, resourceType, adjustment, asTemporary);

    const tempField = getTempFieldName(resourceType);

    if (targetType === 'party_member' || targetType === 'player') {
      // Update party member or player - get fresh data from stores
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        // Update character store directly for current player
        const characterState = useCharacterStore.getState();
        const currentResource = characterState[resourceType];
        if (!currentResource) return;

        const currentValue = currentResource.current || 0;
        const maxValue = currentResource.max || 0;
        const currentTemp = characterState[tempField] || 0;

        if (asTemporary && adjustment > 0) {
          // Add as temporary resource (overheal)
          const overhealAmount = (currentValue + adjustment) - maxValue;
          
          // Set resource to max and add overheal as temporary
          updateResource(resourceType, maxValue, maxValue, undefined, true);
          updateTempResource(resourceType, currentTemp + overhealAmount);
        } else if (adjustment < 0) {
          // Taking damage/draining - reduce temporary resources first
          const damageAmount = Math.abs(adjustment);
          let remainingDamage = damageAmount;
          let newTemp = currentTemp;
          let newValue = currentValue;

          // First, reduce temporary resources
          if (currentTemp > 0) {
            if (damageAmount <= currentTemp) {
              // All damage absorbed by temporary resources
              newTemp = currentTemp - damageAmount;
              remainingDamage = 0;
            } else {
              // Temporary resources exhausted, remaining damage goes to actual resource
              remainingDamage = damageAmount - currentTemp;
              newTemp = 0;
            }
          }

          // Apply remaining damage to actual resource
          if (remainingDamage > 0) {
            newValue = Math.max(0, currentValue - remainingDamage);
          }

          // Update both resource and temporary resource
          updateResource(resourceType, newValue, maxValue, undefined, true);
          if (newTemp !== currentTemp) {
            updateTempResource(resourceType, newTemp);
          }
        } else {
          // Positive adjustment (healing/restoring) - capped at max if not asTemporary
          const newValue = Math.max(0, Math.min(maxValue, currentValue + adjustment));
          updateResource(resourceType, newValue, maxValue);
        }

        // Log the resource change (unless logging is skipped)
        if (adjustment !== 0 && !skipLogging) {
          const characterName = getTargetName();
          logResourceChange(characterName, resourceType, adjustment, adjustment > 0);
        }
      } else {
        // Update party member through party store
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);

        if (member && member.character) {
          const currentResource = member.character[resourceType];
          if (!currentResource) return;

          const currentValue = currentResource.current || 0;
          const maxValue = currentResource.max || 0;
          const currentTemp = member.character[tempField] || 0;

          let finalValue = currentValue;
          let finalTemp = currentTemp;

          if (asTemporary && adjustment > 0) {
            // Add as temporary resource (overheal)
            const overhealAmount = (currentValue + adjustment) - maxValue;
            finalValue = maxValue;
            finalTemp = currentTemp + overhealAmount;

            updatePartyMember(memberId, {
              character: {
                ...member.character,
                [resourceType]: {
                  ...member.character[resourceType],
                  current: finalValue
                },
                [tempField]: finalTemp
              }
            });
          } else if (adjustment < 0) {
            // Taking damage/draining - reduce temporary resources first
            const damageAmount = Math.abs(adjustment);
            let remainingDamage = damageAmount;
            finalTemp = currentTemp;
            finalValue = currentValue;

            // First, reduce temporary resources
            if (currentTemp > 0) {
              if (damageAmount <= currentTemp) {
                // All damage absorbed by temporary resources
                finalTemp = currentTemp - damageAmount;
                remainingDamage = 0;
              } else {
                // Temporary resources exhausted, remaining damage goes to actual resource
                remainingDamage = damageAmount - currentTemp;
                finalTemp = 0;
              }
            }

            // Apply remaining damage to actual resource
            if (remainingDamage > 0) {
              finalValue = Math.max(0, currentValue - remainingDamage);
            }

            // Update both resource and temporary resource
            updatePartyMember(memberId, {
              character: {
                ...member.character,
                [resourceType]: {
                  ...member.character[resourceType],
                  current: finalValue
                },
                [tempField]: finalTemp
              }
            });
          } else {
            // Positive adjustment (healing/restoring) - capped at max
            finalValue = Math.max(0, Math.min(maxValue, currentValue + adjustment));
            updatePartyMember(memberId, {
              character: {
                ...member.character,
                [resourceType]: {
                  ...member.character[resourceType],
                  current: finalValue
                }
              }
            });
          }

          // MULTIPLAYER SYNC: Emit calculated values directly
          const socket = useGameStore.getState().multiplayerSocket;
          if (socket && socket.connected && adjustment !== 0) {
            const gameStore = useGameStore.getState();
            const roomId = gameStore.multiplayerRoom?.id;
            const capturedPlayerName = member.name;

            socket.emit('character_resource_updated', {
              roomId: roomId,
              playerId: memberId,
              userId: member.userId || member.uid,
              socketId: member.socketId,
              playerName: capturedPlayerName,
              resource: resourceType,
              current: finalValue,
              max: maxValue,
              temp: finalTemp,
              adjustment: adjustment,
              timestamp: Date.now()
            });
          }

          // Log the resource change (unless logging is skipped)
          if (adjustment !== 0 && !skipLogging) {
            const characterName = getTargetName();
            logResourceChange(characterName, resourceType, adjustment, adjustment > 0);
          }
        }
      }
    } else if (targetType === 'creature') {
      // Update creature token using unified utilities
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);

      if (token) {
        const resources = getTokenResources(token, 'creature');
        const resourceMap = {
          'health': resources.health,
          'mana': resources.mana,
          'actionPoints': resources.actionPoints
        };
        const safeResource = resourceMap[resourceType];
        if (safeResource) {
          const currentValue = safeResource.current;
          const maxValue = safeResource.max;
          const currentTemp = tempField ? (token.state?.[tempField] || 0) : 0;

          let newValue = currentValue;
          let newTemp = currentTemp;

          if (asTemporary && adjustment > 0) {
            // Add overflow as temporary resource
            const overhealAmount = Math.max(0, (currentValue + adjustment) - maxValue);
            newValue = Math.min(maxValue, currentValue + adjustment);
            newTemp = currentTemp + overhealAmount;
          } else if (adjustment < 0) {
            // Drain temporary resources first
            const damageAmount = Math.abs(adjustment);
            let remainingDamage = damageAmount;

            if (currentTemp > 0) {
              if (damageAmount <= currentTemp) {
                newTemp = currentTemp - damageAmount;
                remainingDamage = 0;
              } else {
                newTemp = 0;
                remainingDamage = damageAmount - currentTemp;
              }
            }

            if (remainingDamage > 0) {
              newValue = Math.max(0, currentValue - remainingDamage);
            }
          } else {
            // Standard positive adjustment capped at max
            newValue = Math.max(0, Math.min(maxValue, currentValue + adjustment));
          }

          // Use unified state key accessor
          const stateKey = getStateKeyForResource(resourceType);

          if (stateKey) {
            const stateUpdates = {
              [stateKey]: newValue
            };

            if (tempField && newTemp !== currentTemp) {
              stateUpdates[tempField] = newTemp;
            }

            updateTokenState(token.id, stateUpdates);

            // Log the resource change (unless logging is skipped)
            if (adjustment !== 0 && !skipLogging) {
              const characterName = getTargetName();
              logResourceChange(characterName, resourceType, adjustment, adjustment > 0);
            }
          }
        }
      } else {
        console.error('❌ Token not found for creature:', tokenId);
      }
    }
  };

  // Helper function to get target resource values
  const getTargetResource = (resourceType) => {
    if (!currentTarget || !targetData) return { current: 0, max: 0, temp: 0 };

    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;
      if (memberId === 'current-player') {
        if (!currentPlayerData) return { current: 0, max: 0, temp: 0 };
        const resource = currentPlayerData[resourceType];
        if (!resource) return { current: 0, max: 0, temp: 0 };
        const tempField = resourceType === 'health' ? 'tempHealth' :
          resourceType === 'mana' ? 'tempMana' : 'tempActionPoints';
        return {
          current: resource?.current || 0,
          max: resource?.max || 0,
          temp: currentPlayerData[tempField] || 0
        };
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const resource = member.character[resourceType];
          if (!resource) return { current: 0, max: 0, temp: 0 };
          const tempField = resourceType === 'health' ? 'tempHealth' :
            resourceType === 'mana' ? 'tempMana' : 'tempActionPoints';
          return {
            current: resource?.current || 0,
            max: resource?.max || 0,
            temp: member.character[tempField] || 0
          };
        }
      }
    } else if (targetType === 'creature') {
      // Use unified resource accessor for consistency
      const token = tokens.find(t => t.id === currentTarget.id);
      const resources = getTokenResources(token || currentTarget, 'creature');
      const resourceMap = {
        'health': resources.health,
        'mana': resources.mana,
        'actionPoints': resources.actionPoints
      };
      const tempMap = {
        'health': resources.tempHealth,
        'mana': resources.tempMana,
        'actionPoints': resources.tempActionPoints
      };
      const safeResource = resourceMap[resourceType] || { current: 0, max: 0 };

      return {
        current: safeResource.current || 0,
        max: safeResource.max || 0,
        temp: tempMap[resourceType] || 0
      };
    }
    return { current: 0, max: 0, temp: 0 };
  };

  // Handle full restore all (HP, mana, and AP)
  const handleFullRestoreAll = () => {
    if (!currentTarget || !targetData) return;
    const boundary = require('../../services/actorConsequenceService');
    if (boundary.inSharedRoom()) {setShowContextMenu(false); return boundary.setSharedResourceTotals(currentTarget, true);}

    const characterName = getTargetName();

    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        // Get fresh data from character store
        const characterState = useCharacterStore.getState();
        const maxHp = characterState.health?.max || 0;
        const currentHp = characterState.health?.current || 0;
        const maxMp = characterState.mana?.max || 0;
        const currentMp = characterState.mana?.current || 0;
        const maxAp = characterState.actionPoints?.max || 0;
        const currentAp = characterState.actionPoints?.current || 0;
        const healthAmount = maxHp - currentHp;
        const manaAmount = maxMp - currentMp;
        const apAmount = maxAp - currentAp;

        handleResourceAdjust('health', healthAmount, true);
        handleResourceAdjust('mana', manaAmount, true);
        handleResourceAdjust('actionPoints', apAmount, true);

        // Log as single combined message
        if (healthAmount > 0 || manaAmount > 0 || apAmount > 0) {
          logFullResourceChange(characterName, healthAmount, manaAmount, apAmount, true);
        }
      } else {
        // Get fresh data from party store
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const maxHp = member.character.health?.max || 0;
          const currentHp = member.character.health?.current || 0;
          const maxMp = member.character.mana?.max || 0;
          const currentMp = member.character.mana?.current || 0;
          const maxAp = member.character.actionPoints?.max || 0;
          const currentAp = member.character.actionPoints?.current || 0;
          const healthAmount = maxHp - currentHp;
          const manaAmount = maxMp - currentMp;
          const apAmount = maxAp - currentAp;

          handleResourceAdjust('health', healthAmount, true);
          handleResourceAdjust('mana', manaAmount, true);
          handleResourceAdjust('actionPoints', apAmount, true);

          // Log as single combined message
          if (healthAmount > 0 || manaAmount > 0 || apAmount > 0) {
            logFullResourceChange(characterName, healthAmount, manaAmount, apAmount, true);
          }
        }
      }
    } else if (targetType === 'creature') {
      // For creatures, get fresh data from token state and target stats
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        // Use modified stats from targetData (includes buff/debuff effects)
        const modifiedStats = targetData?.modifiedStats || currentTarget.stats || {};
        const maxHp = modifiedStats.maxHp || 0;
        const currentHp = token.state?.currentHp || 0;
        const maxMp = modifiedStats.maxMana || 0;
        const currentMp = token.state?.currentMana || 0;
        const maxAp = modifiedStats.maxActionPoints || 0;
        const currentAp = token.state?.currentActionPoints || 0;
        const healthAmount = maxHp - currentHp;
        const manaAmount = maxMp - currentMp;
        const apAmount = maxAp - currentAp;

        handleResourceAdjust('health', healthAmount, true);
        handleResourceAdjust('mana', manaAmount, true);
        handleResourceAdjust('actionPoints', apAmount, true);

        // Log as single combined message
        if (healthAmount > 0 || manaAmount > 0 || apAmount > 0) {
          logFullResourceChange(characterName, healthAmount, manaAmount, apAmount, true);
        }
      }
    }
    setShowContextMenu(false);
  };

  // Handle full drain all (HP, mana, and AP, including temporary)
  const handleFullDrainAll = () => {
    if (!currentTarget || !targetData) return;
    const boundary = require('../../services/actorConsequenceService');
    if (boundary.inSharedRoom()) {setShowContextMenu(false); return boundary.setSharedResourceTotals(currentTarget, false);}

    const characterName = getTargetName();

    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        // Get fresh data from character store
        const characterState = useCharacterStore.getState();
        const currentHp = characterState.health?.current || 0;
        const tempHp = characterState.tempHealth || 0;
        const currentMp = characterState.mana?.current || 0;
        const tempMp = characterState.tempMana || 0;
        const currentAp = characterState.actionPoints?.current || 0;
        const tempAp = characterState.tempActionPoints || 0;
        const healthAmount = currentHp + tempHp;
        const manaAmount = currentMp + tempMp;
        const apAmount = currentAp + tempAp;

        // Drain all resources including temporary
        handleResourceAdjust('health', -healthAmount, true);
        handleResourceAdjust('mana', -manaAmount, true);
        handleResourceAdjust('actionPoints', -apAmount, true);

        // Log as single combined message
        if (healthAmount > 0 || manaAmount > 0 || apAmount > 0) {
          logFullResourceChange(characterName, healthAmount, manaAmount, apAmount, false);
        }
      } else {
        // Get fresh data from party store
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const currentHp = member.character.health?.current || 0;
          const tempHp = member.character.tempHealth || 0;
          const currentMp = member.character.mana?.current || 0;
          const tempMp = member.character.tempMana || 0;
          const currentAp = member.character.actionPoints?.current || 0;
          const tempAp = member.character.tempActionPoints || 0;
          const healthAmount = currentHp + tempHp;
          const manaAmount = currentMp + tempMp;
          const apAmount = currentAp + tempAp;

          // Drain all resources including temporary
          handleResourceAdjust('health', -healthAmount, true);
          handleResourceAdjust('mana', -manaAmount, true);
          handleResourceAdjust('actionPoints', -apAmount, true);

          // Log as single combined message
          if (healthAmount > 0 || manaAmount > 0 || apAmount > 0) {
            logFullResourceChange(characterName, healthAmount, manaAmount, apAmount, false);
          }
        }
      }
    } else if (targetType === 'creature') {
      // For creatures, get fresh data from token state
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        const currentHp = token.state?.currentHp || 0;
        const tempHp = token.state?.tempHealth || 0;
        const currentMp = token.state?.currentMana || 0;
        const tempMp = token.state?.tempMana || 0;
        const currentAp = token.state?.currentActionPoints || 0;
        const tempAp = token.state?.tempActionPoints || 0;
        const healthAmount = currentHp + tempHp;
        const manaAmount = currentMp + tempMp;
        const apAmount = currentAp + tempAp;

        // Drain all resources including temporary
        handleResourceAdjust('health', -healthAmount, true);
        handleResourceAdjust('mana', -manaAmount, true);
        handleResourceAdjust('actionPoints', -apAmount, true);

        // Log as single combined message
        if (healthAmount > 0 || manaAmount > 0 || apAmount > 0) {
          logFullResourceChange(characterName, healthAmount, manaAmount, apAmount, false);
        }
      }
    }
    setShowContextMenu(false);
  };

  // Handle full heal (only health)
  const handleFullHeal = () => {
    if (!currentTarget || !targetData) return;

    
    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        const characterState = useCharacterStore.getState();
        const maxHp = characterState.health?.max || 0;
        const currentHp = characterState.health?.current || 0;
        const healAmount = maxHp - currentHp;
        handleResourceAdjust('health', healAmount);
        // logResourceChange removed - handled by handleResourceAdjust
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const maxHp = member.character.health?.max || 0;
          const currentHp = member.character.health?.current || 0;
          const healAmount = maxHp - currentHp;
          handleResourceAdjust('health', healAmount);
          // logResourceChange removed - handled by handleResourceAdjust
        }
      }
    } else if (targetType === 'creature') {
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        // Use modified stats from targetData (includes buff/debuff effects)
        const modifiedStats = targetData?.modifiedStats || currentTarget.stats || {};
        const maxHp = modifiedStats.maxHp || 0;
        const currentHp = token.state?.currentHp || 0;
        const healAmount = maxHp - currentHp;
        handleResourceAdjust('health', healAmount);
        // logResourceChange removed - handled by handleResourceAdjust
      }
    }
    setShowContextMenu(false);
  };

  // Handle kill (set health to 0, including temporary HP)
  const handleKill = () => {
    if (!currentTarget || !targetData) return;

    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        const characterState = useCharacterStore.getState();
        const currentHp = characterState.health?.current || 0;
        const tempHp = characterState.tempHealth || 0;
        handleResourceAdjust('health', -(currentHp + tempHp));
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const currentHp = member.character.health?.current || 0;
          const tempHp = member.character.tempHealth || 0;
          handleResourceAdjust('health', -(currentHp + tempHp));
        }
      }
    } else if (targetType === 'creature') {
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        const currentHp = token.state?.currentHp || 0;
        const tempHp = token.state?.tempHealth || 0;
        handleResourceAdjust('health', -(currentHp + tempHp));
      }
    }
    setShowContextMenu(false);
  };

  // Handle drain mana (set mana to 0, including temporary mana)
  const handleDrainMana = () => {
    if (!currentTarget || !targetData) return;

    
    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        const characterState = useCharacterStore.getState();
        const currentMp = characterState.mana?.current || 0;
        const tempMp = characterState.tempMana || 0;
        const drainAmount = currentMp + tempMp;
        handleResourceAdjust('mana', -drainAmount);
        // logResourceChange removed - handled by handleResourceAdjust
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const currentMp = member.character.mana?.current || 0;
          const tempMp = member.character.tempMana || 0;
          const drainAmount = currentMp + tempMp;
          handleResourceAdjust('mana', -drainAmount);
          // logResourceChange removed - handled by handleResourceAdjust
        }
      }
    } else if (targetType === 'creature') {
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        const currentMp = token.state?.currentMana || 0;
        const tempMp = token.state?.tempMana || 0;
        handleResourceAdjust('mana', -(currentMp + tempMp));
        // logResourceChange removed - handled by handleResourceAdjust
      }
    }
    setShowContextMenu(false);
  };

  // Handle full restore mana (set mana to max)
  const handleFullRestoreMana = () => {
    if (!currentTarget || !targetData) return;

    
    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        const characterState = useCharacterStore.getState();
        const maxMp = characterState.mana?.max || 0;
        const currentMp = characterState.mana?.current || 0;
        const restoreAmount = maxMp - currentMp;
        handleResourceAdjust('mana', restoreAmount);
        // logResourceChange removed - handled by handleResourceAdjust
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const maxMp = member.character.mana?.max || 0;
          const currentMp = member.character.mana?.current || 0;
          const restoreAmount = maxMp - currentMp;
          handleResourceAdjust('mana', restoreAmount);
          // logResourceChange removed - handled by handleResourceAdjust
        }
      }
    } else if (targetType === 'creature') {
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        // Use modified stats from targetData (includes buff/debuff effects)
        const modifiedStats = targetData?.modifiedStats || currentTarget.stats || {};
        const maxMp = modifiedStats.maxMana || 0;
        const currentMp = token.state?.currentMana || 0;
        const restoreAmount = maxMp - currentMp;
        handleResourceAdjust('mana', restoreAmount);
        // logResourceChange removed - handled by handleResourceAdjust
      }
    }
    setShowContextMenu(false);
  };

  // Handle drain AP (set action points to 0, including temporary AP)
  const handleDrainAP = () => {
    if (!currentTarget || !targetData) return;

    
    if (targetType === 'party_member' || targetType === 'player') {
      const memberId = currentTarget.id;

      if (memberId === 'current-player') {
        const characterState = useCharacterStore.getState();
        const currentAp = characterState.actionPoints?.current || 0;
        const tempAp = characterState.tempActionPoints || 0;
        const drainAmount = currentAp + tempAp;
        handleResourceAdjust('actionPoints', -drainAmount);
        // logResourceChange removed - handled by handleResourceAdjust
      } else {
        const partyState = usePartyStore.getState();
        const member = partyState.partyMembers.find(m => m.id === memberId);
        if (member && member.character) {
          const currentAp = member.character.actionPoints?.current || 0;
          const tempAp = member.character.tempActionPoints || 0;
          const drainAmount = currentAp + tempAp;
          handleResourceAdjust('actionPoints', -drainAmount);
          // logResourceChange removed - handled by handleResourceAdjust
        }
      }
    } else if (targetType === 'creature') {
      const tokenId = currentTarget.id;
      const token = tokens.find(t => t.id === tokenId);
      if (token) {
        const currentAp = token.state?.currentActionPoints || 0;
        const tempAp = token.state?.tempActionPoints || 0;
        handleResourceAdjust('actionPoints', -(currentAp + tempAp));
        // logResourceChange removed - handled by handleResourceAdjust
      }
    }
    setShowContextMenu(false);
  };

  // Handle position changes from dragging with immediate visual feedback
  const handleDrag = (e, data) => {
    // Update position IMMEDIATELY for responsive visual feedback
    setTargetHUDPosition({ x: data.x, y: data.y });
  };

  // Tooltip handlers. Keyboard focus has no pointer coordinates, so anchor to the focused icon.
  const handleTooltipShow = (e, content) => {
    const rect = e?.currentTarget?.getBoundingClientRect?.();
    const hasPointer = Number.isFinite(e?.clientX) && Number.isFinite(e?.clientY);
    setTooltip({ show: true, content });
    setMousePosition(hasPointer
      ? { x: e.clientX, y: e.clientY }
      : { x: rect ? rect.left + rect.width / 2 : 0, y: rect ? rect.top : 0 });
  };
  const handleConditionKeyDown = (e) => {
    if (e.key === 'Escape') handleTooltipHide();
  };
  const conditionDetailText = (content) => [
    content?.title,
    ...(content?.changes || []),
    content?.expiry,
    content?.expiryDetail
  ].filter(Boolean).join('. ');

  const handleTooltipHide = () => {
    setTooltip({ show: false, content: '' });
  };

  // Format time for display
  const formatTime = (seconds, durationType = 'minutes', record) => {
    if (sharedExpiryLabel(record, effectCombat)) return sharedExpiryLabel(record, effectCombat);
    if (seconds <= 0) return durationType === 'rounds' ? '0 rounds' : '0:00';

    if (durationType === 'rounds') {
      const rounds = Math.ceil(seconds / 6); // 6 seconds per round
      return rounds === 1 ? '1 round' : `${rounds} rounds`;
    }

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
  };

  const STAT_DISPLAY_MAP = {
    'strength': 'Strength', 'agility': 'Agility', 'constitution': 'Constitution',
    'intelligence': 'Intelligence', 'spirit': 'Spirit', 'charisma': 'Charisma',
    'str': 'Strength', 'agi': 'Agility', 'con': 'Constitution',
    'int': 'Intelligence', 'spi': 'Spirit', 'spir': 'Spirit', 'cha': 'Charisma',
    'armor': 'Legacy armor (unresolved, no current effect)', 'damage': 'Damage', 'spelldamage': 'Spell Damage',
    'maxhp': 'Max Health', 'maxhealth': 'Max Health', 'max_hp': 'Max Health', 'max_health': 'Max Health',
    'maxmana': 'Max Mana', 'max_mana': 'Max Mana', 'maxmp': 'Max Mana', 'max_mp': 'Max Mana',
    'maxap': 'Max Action Points', 'maxactionpoints': 'Max Action Points', 'max_ap': 'Max Action Points', 'max_action_points': 'Max Action Points',
    'healingpower': 'Healing Power', 'healthregen': 'Health Regen', 'manaregen': 'Mana Regen',
    'movespeed': 'Movement Speed', 'move_speed': 'Movement Speed', 'movementspeed': 'Movement Speed', 'speed': 'Movement Speed',
    'actionpoints': 'Action Points', 'action_points': 'Action Points',
    'emberspellpower': 'Ember Power', 'rimespellpower': 'Rime Power', 'arcanespellpower': 'Arcane Power',
    'stormspellpower': 'Storm Power', 'primalspellpower': 'Primal Power', 'blightspellpower': 'Blight Power',
    'wyrdsignspellpower': 'Wyrd Power', 'divinespellpower': 'Divine Power'
  };

  const UNIT_STATS = new Set(['movespeed', 'move_speed', 'movementspeed', 'speed', 'movement speed']);

  const resolveStatName = (stat) => {
    let statName = STAT_DISPLAY_MAP[stat.toLowerCase()];
    if (!statName) {
      statName = stat
        .replace(/([A-Z])/g, ' $1')
        .replace(/_/g, ' ')
        .split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ')
        .trim();
    }
    return statName;
  };

  const formatBuffEffects = (effects) => {
    if (!effects || typeof effects !== 'object') return null;

    const effectLines = [];
    Object.entries(effects).forEach(([stat, value]) => {
      if (value !== 0 && value !== null && value !== undefined) {
        const statName = resolveStatName(stat);
        const absVal = Math.abs(value);
        const unitSuffix = UNIT_STATS.has(stat.toLowerCase()) ? ' units' : '';
        if (value > 0) {
          effectLines.push(`Increases ${statName} by ${absVal}${unitSuffix}`);
        } else {
          effectLines.push(`Decreases ${statName} by ${absVal}${unitSuffix}`);
        }
      }
    });

    return effectLines.length > 0 ? effectLines.join(', ') : null;
  };

  const formatDebuffEffects = (effects) => {
    if (!effects || typeof effects !== 'object') return null;

    const effectLines = [];
    Object.entries(effects).forEach(([stat, value]) => {
      if (value !== 0 && value !== null && value !== undefined) {
        const statName = resolveStatName(stat);
        const absVal = Math.abs(value);
        const unitSuffix = UNIT_STATS.has(stat.toLowerCase()) ? ' units' : '';
        effectLines.push(`Decreases ${statName} by ${absVal}${unitSuffix}`);
      }
    });

    return effectLines.length > 0 ? effectLines.join(', ') : null;
  };

  // Condition context menu handlers
  const handleConditionRightClick = (e, condition, type) => {
    e.preventDefault();
    e.stopPropagation();
    
    // Allow both GMs and players to interact with condition context menus
    // (Removing the isGMMode check as requested by user)
    
    setConditionContextMenu({
      show: true,
      condition: { ...condition, type },
      position: { x: e.clientX, y: e.clientY }
    });
  };

  const handleRemoveCondition = (condition, type) => {
    if (!condition) return;

    console.log('🎯 TargetHUD: Removing condition:', condition.name || condition.id, 'of type:', type);

    // 1. Remove from appropriate store if it exists there
    if (type === 'buff') {
      removeCondition('buff', condition.id);
    } else if (type === 'debuff') {
      removeCondition('debuff', condition.id);
    }

    // 2. If it's token-derived (or type was override to 'condition'), also handle token state directly
    if (condition.__isTokenDerived || type === 'condition') {
      let targetToken = null;
      let isCharacterToken = false;

      if (targetType === 'creature') {
        targetToken = tokens.find(t => t.id === currentTarget.id);
      } else if (targetType === 'party_member' || targetType === 'player') {
        const { characterTokens } = useCharacterTokenStore.getState();
        
        if (currentTarget.id === 'current-player') {
          targetToken = characterTokens.find(t => t.isPlayerToken);
          isCharacterToken = true;
        } else {
          targetToken = characterTokens.find(t => 
            t.playerId === currentTarget.id || 
            t.id === currentTarget.id ||
            t.playerId === currentTarget.userId
          );
          isCharacterToken = true;
        }
      }

      if (targetToken?.state?.conditions) {
        // A10 review finding 5: an exact v1 instance removes only itself, never same-named sibling instances.
        const updatedConditions = targetToken.state.conditions.filter(c =>
          condition.recordId ? c.recordId !== condition.recordId : !(c.id === condition.id || c.name === condition.name)
        );

        if (isCharacterToken) {
          const { updateCharacterTokenState } = useCharacterTokenStore.getState();
          updateCharacterTokenState(targetToken.id, { conditions: updatedConditions });
        } else {
          updateTokenState(targetToken.id, { conditions: updatedConditions });
        }
      }
    }

    setConditionContextMenu({ show: false, condition: null, position: { x: 0, y: 0 } });
  };

  const handleAdjustConditionTime = () => {
    if (!conditionContextMenu.condition) return;

    const condition = conditionContextMenu.condition;
    const type = condition.type;
    const currentDuration = type === 'buff' ?
      getRemainingTime('buff', condition.id) :
      getRemainingTime('debuff', condition.id);

    // Calculate current values for the modal
    const isRoundBased = condition.durationType === 'rounds';
    let initialDurationType, initialDurationValue;

    if (isRoundBased) {
      initialDurationType = 'rounds';
      initialDurationValue = Math.ceil(currentDuration / 6); // Convert seconds to rounds
    } else {
      // For time-based durations, determine the best unit
      if (currentDuration >= 3600) {
        initialDurationType = 'hours';
        initialDurationValue = Math.ceil(currentDuration / 3600);
      } else if (currentDuration >= 60) {
        initialDurationType = 'minutes';
        initialDurationValue = Math.ceil(currentDuration / 60);
      } else {
        initialDurationType = 'minutes';
        initialDurationValue = Math.max(1, Math.ceil(currentDuration / 60));
      }
    }

    // Store the condition data with initial values for the modal
    setDurationModalCondition({
      ...conditionContextMenu.condition,
      initialDurationType,
      initialDurationValue
    });
    setShowDurationModal(true);
    setConditionContextMenu({ show: false, condition: null, position: { x: 0, y: 0 } });
  };

  const handleDurationModalApply = (durationData) => {
    if (!durationModalCondition) return;

    const condition = durationModalCondition.condition || durationModalCondition;
    const type = condition.type;

    // Convert the duration data to the format expected by the stores
    let duration, durationType;

    if (durationData.durationType === 'rounds') {
      duration = durationData.durationValue;
      durationType = 'rounds';
    } else {
      // Convert from milliseconds to seconds for the store
      duration = Math.ceil(durationData.duration / 1000);
      durationType = durationData.durationType;
    }

    if (type === 'buff') {
      useConditionStore.getState().updateConditionDuration('buff', condition.id, duration, durationType);
    } else if (type === 'debuff') {
      useConditionStore.getState().updateConditionDuration('debuff', condition.id, duration, durationType);
    } else {
      // For plain conditions, update the token's condition directly
      let targetToken = null;
      let isCharacterToken = false;

      if (targetType === 'creature') {
        targetToken = tokens.find(t => t.id === currentTarget.id);
      } else if (targetType === 'party_member' || targetType === 'player') {
        const { characterTokens } = useCharacterTokenStore.getState();
        
        if (currentTarget.id === 'current-player') {
          targetToken = characterTokens.find(t => t.isPlayerToken);
          isCharacterToken = true;
        } else {
          targetToken = characterTokens.find(t => 
            t.playerId === currentTarget.id || 
            t.id === currentTarget.id ||
            t.playerId === currentTarget.userId
          );
          isCharacterToken = true;
        }
      }

      if (targetToken?.state?.conditions) {
        const updatedConditions = targetToken.state.conditions.map(c => {
          if (c.id === condition.id || c.name === condition.name) {
            return {
              ...c,
              duration: durationData.durationType === 'rounds' ? durationData.durationValue * 6000 : durationData.duration,
              durationValue: duration,
              durationType: durationType,
              remainingRounds: durationType === 'rounds' ? duration : undefined,
              appliedAt: Date.now()
            };
          }
          return c;
        });

        if (isCharacterToken) {
          const { updateCharacterTokenState } = useCharacterTokenStore.getState();
          updateCharacterTokenState(targetToken.id, { conditions: updatedConditions });
        } else {
          updateTokenState(targetToken.id, { conditions: updatedConditions });
        }
      }
    }

    // Also update token state if it's token-derived to ensure persistence
    if (condition.__isTokenDerived) {
       let targetToken = null;
       let isCharacterToken = false;
 
       if (targetType === 'creature') {
         targetToken = tokens.find(t => t.id === currentTarget.id);
       } else if (targetType === 'party_member' || targetType === 'player') {
         const { characterTokens } = useCharacterTokenStore.getState();
         
         if (currentTarget.id === 'current-player') {
           targetToken = characterTokens.find(t => t.isPlayerToken);
           isCharacterToken = true;
         } else {
           targetToken = characterTokens.find(t => 
             t.playerId === currentTarget.id || 
             t.id === currentTarget.id ||
             t.playerId === currentTarget.userId
           );
           isCharacterToken = true;
         }
       }
 
       if (targetToken?.state?.conditions) {
         const updatedConditions = targetToken.state.conditions.map(c => {
           if (c.id === condition.id || c.name === condition.name) {
             return {
               ...c,
               durationValue: duration,
               durationType: durationType,
               remainingRounds: durationType === 'rounds' ? duration : undefined,
               // If it's time-based, the endpoint will be calculated by the store upon sync,
               // but we can update the core fields here.
             };
           }
           return c;
         });
 
         if (isCharacterToken) {
          const { updateCharacterTokenState } = useCharacterTokenStore.getState();
          updateCharacterTokenState(targetToken.id, { conditions: updatedConditions });
         } else {
           updateTokenState(targetToken.id, { conditions: updatedConditions });
         }
       }
    }

    setShowDurationModal(false);
    setDurationModalCondition(null);
  };





  // Check if target has a class resource bar to add appropriate styling
  const hasClassResource = targetData?.class && targetData?.classResource;
  const classResourceType = targetData?.class?.toLowerCase().replace(/\s+/g, '-');

  // Resolved once for the enlarged-portrait popup
  const targetLightboxBackground = getTargetBackground();

  const clampedPosition = {
    x: Math.max(12, Math.min(targetHUDPosition.x, viewport.width - (viewport.width <= 1366 ? 322 : 392))),
    y: Math.max(72, Math.min(targetHUDPosition.y, viewport.height - 190))
  };

  return (
    <>
      <div className="target-hud-frame">
        <Draggable
          handle=".target-frame"
          cancel="button, input, select, textarea, .target-hud-shop-btn, .party-portrait, .buff-icon, .debuff-icon, .resource-bar, .party-corner-mount"
          position={clampedPosition}
          onDrag={handleDrag}
          nodeRef={nodeRef}
          enableUserSelectHack={true} // Enable user select hack to prevent text selection during drag
          scale={1} // Fixed scale to prevent transform calculations
          disabled={false} // Ensure dragging is always enabled
        >
          <div ref={nodeRef} className="target-frame" style={{ position: 'relative' }}>
            <div
              className={`party-member-frame target-frame-style ${hasClassResource ? 'has-class-resource' : ''} ${hasClassResource ? `class-${classResourceType}` : ''}`}
              onContextMenu={handleRightClick}
            >
              {/* Portrait — click to enlarge with zoom */}
              <div
                className="party-portrait"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowPortraitZoom(true);
                }}
                title={`Enlarge portrait of ${targetData?.name || 'target'} (click to zoom)`}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setShowPortraitZoom(true);
                  }
                }}
              >
                {(() => {
                  const lore = (targetType === 'party_member' || targetType === 'player') ? (
                    currentTarget.id === 'current-player' 
                      ? characterState.lore 
                      : partyMembers.find(m => m.id === currentTarget.id || m.userId === currentTarget.id || m.socketId === currentTarget.id)?.character?.lore
                  ) : null;
                  
                  const hasCustomStyling = !!(lore?.iconBackgroundImage || lore?.iconBackgroundColor || lore?.iconBorderColor);
                  const transformations = getImageTransformations();
                  const imageUrl = getTargetImage();
                  
                  return (
                    <>
                      {/* Backdrop Ring Layer */}
                      {hasCustomStyling && (
                        <div 
                          className="portrait-backdrop-ring"
                          style={{
                            position: 'absolute',
                            top: '0',
                            left: '0',
                            right: '0',
                            bottom: '0',
                            borderRadius: '8px',
                            backgroundColor: lore?.iconBackgroundImage ? '#1a140e' : (lore?.iconBackgroundColor || '#f8f5eb'),
                            borderColor: 'transparent',
                            borderWidth: '0',
                            backgroundImage: lore?.iconBackgroundImage ? `url(/assets/Backgrounds/${encodeURIComponent(lore.iconBackgroundImage)})` : 'none',
                            backgroundSize: 'cover',
                            backgroundPosition: `calc(50% + ${lore?.iconBackgroundOffsetX || 0}px) center`,
                            backgroundRepeat: 'no-repeat',
                            zIndex: 0
                          }}
                        />
                      )}
                      
                      <div 
                        className="portrait-image"
                        style={{
                          ...(hasCustomStyling ? { 
                            background: 'none', 
                            backgroundColor: 'transparent', 
                            borderColor: 'transparent', 
                            borderRadius: '8px' 
                          } : {}),
                          overflow: 'hidden',
                          position: 'relative',
                          zIndex: 1
                        }}
                      >
                        {imageUrl ? (
                          <img 
                            src={imageUrl} 
                            alt="Target Portrait" 
                            style={{
                              width: '100%',
                              height: '100%',
                              display: 'block',
                              objectFit: 'cover',
                              objectPosition: 'center',
                              transformOrigin: 'center center',
                              transform: transformations ? 
                                `scale(${(transformations.scale || (transformations.isCharacterImage ? 1.2 : 1.1)) * (transformations.iconScale || 1)}) rotate(${transformations.rotation || 0}deg) translate(${(transformations.positionX || 0) + (transformations.iconOffsetX || 0)}px, ${(transformations.positionY || 0) + (transformations.iconOffsetY || 0)}px)` : 
                                'scale(1.2)',
                              transition: 'transform 0.2s ease-out'
                            }}
                            draggable={false}
                          />
                        ) : (
                          <div className="portrait-placeholder-icon">
                            <i className="fas fa-crosshairs"></i>
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Info Section */}
              <div className="party-member-info">
                <div className="member-header">
                  <div className="target-header-top-row">
                    <div className="member-name" title={targetData.name}>{targetData.name}</div>
                    {isTargetShopkeeper && (
                      <button
                        type="button"
                        className="target-hud-shop-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowShopWindow(true);
                        }}
                        title={`Open ${targetData.name}'s Shop`}
                      >
                        <i className="fas fa-store"></i>
                        <span>Shop</span>
                      </button>
                    )}
                  </div>
                  <div className="member-details">
                    {targetData.isCreature ? (
                      <div className="target-meta-row">
                        <span className="target-type-badge">
                          {[targetData.size, targetData.race, targetData.creatureType || 'Creature']
                            .filter(Boolean)
                            .join(' ')}
                        </span>
                        {targetData.alignment && (
                          <span className={`target-alignment-badge alignment-${(targetData.alignment || '').toLowerCase()}`}>
                            {targetData.alignment}
                          </span>
                        )}
                      </div>
                    ) : (
                      <>
                        {/* Line 1: Race */}
                        <div className="member-race">
                          {targetData.race || 'Unknown Race'}
                        </div>
                        {/* Line 2: Background Class (Discipline) */}
                        {(() => {
                          const classParts = [];
                          if (targetData.background) {
                            classParts.push(targetData.background);
                          }
                          if (targetData.class) {
                            classParts.push(targetData.class);
                          }
                          if (targetData.path) {
                            classParts.push(`(${targetData.path})`);
                          }
                          const classLine = classParts.join(' ');
                          return classLine ? (
                            <div className="member-class-background">
                              {classLine}
                            </div>
                          ) : null;
                        })()}
                      </>
                    )}
                    {/* Line 3: Alignment (for player/party members) */}
                    {!targetData.isCreature && (
                      <div className="member-alignment">
                        <span className="alignment">{targetData.alignment}</span>
                        {targetData.exhaustionLevel > 0 && (
                          <span className="exhaustion">Exhausted {targetData.exhaustionLevel}</span>
                        )}
                      </div>
                    )}

                    {/* Role subtitle if available */}
                    {targetData.role && (
                      <div className="target-role-text" title={targetData.role}>
                        {targetData.role}
                      </div>
                    )}

                    {/* Description Blurb if available */}
                    {targetData.description && (
                      <div className="target-description-text" title={targetData.description}>
                        "{targetData.description}"
                      </div>
                    )}
                  </div>
                </div>

                {/* Resource Bars */}
                <div className="resource-bars-container">
                  {/* Creatures: drawn HP / mana / AP bars. Characters use corner mounts (see below). */}
                  {targetData?.isCreature && (
                    <>
                      <HudStatBar
                        kind="health"
                        current={safeHealth.current}
                        max={safeHealth.max}
                        temp={targetData.tempHealth || 0}
                        name={targetData?.name}
                      />
                      {((showCreatureManaBar && safeMana.max > 0) || (showCreatureAPBar && safeActionPoints.max > 0)) && (
                        <div className="hsb-pair">
                          {showCreatureManaBar && safeMana.max > 0 && (
                            <HudStatBar kind="mana" current={safeMana.current} max={safeMana.max} temp={targetData.tempMana || 0} name={targetData?.name} />
                          )}
                          {showCreatureAPBar && safeActionPoints.max > 0 && (
                            <HudStatBar kind="ap" current={safeActionPoints.current} max={safeActionPoints.max} temp={targetData.tempActionPoints || 0} name={targetData?.name} />
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* Class Resource Bar - Only show if character has a class and class resource */}
                  {targetData?.class && targetData?.classResource && (
                    <ClassResourceBar
                      characterClass={targetData.class}
                      classResource={targetData.classResource}
                      isGMMode={isGMMode}
                      isOwner={false}
                      onClassResourceUpdate={null}
                      size="small"
                    />
                  )}
                </div>
              </div>

              {/* Status Indicators */}
              <div className="member-status-indicators">
                <div className="status-dot online"></div>
              </div>

              {/* Characters: HP vial, mana crystal and AP mount on the frame corners, as in the party HUD */}
              {!targetData?.isCreature && (
                <>
                  <div className="party-corner-mount mount-health">
                    <StatVial kind="health" current={safeHealth.current} max={safeHealth.max} temp={targetData?.tempHealth || 0} memberName={targetData?.name} tilt={-12} />
                  </div>
                  {safeMana.max > 0 && (
                    <div className="party-corner-mount mount-mana">
                      <StatVial kind="mana" current={safeMana.current} max={safeMana.max} temp={targetData?.tempMana || 0} memberName={targetData?.name} tilt={12} />
                    </div>
                  )}
                  {safeActionPoints.max > 0 && (
                    <div className="party-corner-mount mount-ap">
                      <StatVial kind="ap" current={safeActionPoints.current} max={safeActionPoints.max} temp={targetData?.tempActionPoints || 0} memberName={targetData?.name} />
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Target Conditions - positioned beneath the HUD */}
            {(() => {
              // Get target token conditions
              let targetConditions = [];
              if (targetType === 'creature') {
                const targetToken = tokens.find(t => t.id === currentTarget.id);
                targetConditions = targetToken?.state?.conditions || [];
              } else if (targetType === 'party_member' || targetType === 'player') {
                if (currentTarget.id === 'current-player') {
                  const playerToken = characterTokens.find(t => t.isPlayerToken);
                  targetConditions = playerToken?.state?.conditions || [];
                } else {
                  // For other party members, try to find their character token
                  const memberToken = characterTokens.find(t => t.playerId === currentTarget.id);
                  targetConditions = memberToken?.state?.conditions || [];
                }
              }

              // Format time helper for conditions
              
              return (targetBuffs.length > 0 || targetDebuffs.length > 0 || targetConditions.length > 0) && (
                <div
                  className="target-conditions-beneath"
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: '0',
                    width: '100%',
                    marginTop: '4px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    pointerEvents: 'none'
                  }}
                >
                  {/* Buffs Row */}
                  {targetBuffs.length > 0 && (
                    <div className="target-buffs" style={{ display: 'flex', gap: '4px' }}>
                      {targetBuffs.map((buff) => {
                        const remainingTime = buff.__isTokenDerived ? getFallbackConditionRemainingSeconds(buff, currentTime) : getRemainingTime('buff', buff.id);
                        
                        // Dynamic effect summary from effects object
                        const detail = conditionDetail(buff, { token: targetConditionToken, combat: effectCombat, creatures });
                        const formattedEffects = formatBuffEffects(buff.effects);
                        const effectSummary = detail?.changes?.length ? detail.summary : (formattedEffects || buff.effectSummary);

                        const tooltipContent = {
                          title: buff.name,
                          type: 'buff',
                          color: buff.color || '#32CD32',
                          changes: detail?.changes?.map(change => change.text) || [],
                          expiry: detail?.timing?.text || null,
                          expiryDetail: detail?.timing?.detail || '',
                          effectSummary: effectSummary,
                          description: buff.description,
                          effects: buff.effects,
                          duration: formatTime(remainingTime, buff.durationType, buff),
                          durationType: buff.durationType,
                          remainingSeconds: remainingTime,
                        };
                        return (
                          <div
                            key={buff.id}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              pointerEvents: 'auto'
                            }}
                          >
                            <div
                              className="buff-icon"
                              style={{
                                backgroundColor: buff.color || '#32CD32'
                              }}
                              role="button"
                              tabIndex={0}
                              aria-label={`${buff.name} condition details`}
                              title={conditionDetailText(tooltipContent)}
                              onMouseEnter={(e) => handleTooltipShow(e, tooltipContent)}
                              onMouseLeave={handleTooltipHide}
                              onFocus={(e) => handleTooltipShow(e, tooltipContent)}
                              onBlur={handleTooltipHide}
                              onKeyDown={handleConditionKeyDown}
                              onContextMenu={(e) => handleConditionRightClick(e, buff, 'buff')}
                            >
                              {buff.icon && buff.icon.startsWith('/assets/') ? (
                                <img
                                  src={buff.icon}
                                  alt={buff.name}
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                  }}
                                />
                              ) : (
                                <i className={buff.icon || 'fas fa-plus'}></i>
                              )}
                            </div>
                            <div style={{
                              fontSize: '10px',
                              color: '#ffffff !important',
                              fontWeight: 'bold',
                              textShadow: '1px 1px 2px rgba(0, 0, 0, 0.9)',
                              marginTop: '2px',
                              fontFamily: 'Cinzel, serif'
                            }}>
                              {formatTime(remainingTime, buff.durationType, buff)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Debuffs Row */}
                  {targetDebuffs.length > 0 && (
                    <div className="target-debuffs" style={{ display: 'flex', gap: '4px' }}>
                      {targetDebuffs.map((debuff) => {
                        const remainingTime = debuff.__isTokenDerived ? getFallbackConditionRemainingSeconds(debuff, currentTime) : getRemainingTime('debuff', debuff.id);
                        
                        const detail = conditionDetail(debuff, { token: targetConditionToken, combat: effectCombat, creatures });
                        const formattedEffects = formatDebuffEffects(debuff.effects);
                        const effectSummary = detail?.changes?.length ? detail.summary : (formattedEffects || debuff.effectSummary);

                        const tooltipContent = {
                          title: debuff.name,
                          type: 'debuff',
                          color: debuff.color || '#DC143C',
                          changes: detail?.changes?.map(change => change.text) || [],
                          expiry: detail?.timing?.text || null,
                          expiryDetail: detail?.timing?.detail || '',
                          effectSummary: effectSummary,
                          description: debuff.description,
                          effects: debuff.effects,
                          duration: formatTime(remainingTime, debuff.durationType, debuff),
                          durationType: debuff.durationType,
                          remainingSeconds: remainingTime,
                        };
                        return (
                          <div
                            key={debuff.id}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              pointerEvents: 'auto'
                            }}
                          >
                            <div
                              className="debuff-icon"
                              style={{
                                backgroundColor: debuff.color || '#DC143C'
                              }}
                              role="button"
                              tabIndex={0}
                              aria-label={`${debuff.name} condition details`}
                              title={conditionDetailText(tooltipContent)}
                              onMouseEnter={(e) => handleTooltipShow(e, tooltipContent)}
                              onMouseLeave={handleTooltipHide}
                              onFocus={(e) => handleTooltipShow(e, tooltipContent)}
                              onBlur={handleTooltipHide}
                              onKeyDown={handleConditionKeyDown}
                              onContextMenu={(e) => handleConditionRightClick(e, debuff, 'debuff')}
                            >
                              {debuff.icon && debuff.icon.startsWith('/assets/') ? (
                                <img
                                  src={debuff.icon}
                                  alt={debuff.name}
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                  }}
                                />
                              ) : (
                                <i className={debuff.icon || 'fas fa-minus'}></i>
                              )}
                            </div>
                            <div style={{
                              fontSize: '10px',
                              color: '#ffffff !important',
                              fontWeight: 'bold',
                              textShadow: '1px 1px 2px rgba(0, 0, 0, 0.9)',
                              marginTop: '2px',
                              fontFamily: 'Cinzel, serif'
                            }}>
                              {formatTime(remainingTime, debuff.durationType, debuff)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Conditions Row merged into buffs/debuffs row above */}
                </div>
              );
            })()}
          </div>
        </Draggable>
      </div>
      {/* Context Menu - Outside draggable container */}
      {showContextMenu && (() => {
        const menuItems = [];

        // Inspect - Only show for creatures if GM, otherwise show for players/party members
        const showInspect = targetType !== 'creature' || isGMMode;

        if (showInspect) {
          menuItems.push({
            icon: <i className="fas fa-search"></i>,
            label: 'Inspect',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowContextMenu(false);
              handleInspectTarget();
            }
          });
        }

        // Shop action for shopkeeper target
        if (isTargetShopkeeper) {
          menuItems.push({
            icon: <i className="fas fa-store"></i>,
            label: 'Open Shop',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowContextMenu(false);
              setShowShopWindow(true);
            }
          });
        }

        // Clear Target
        menuItems.push({
          icon: <i className="fas fa-times"></i>,
          label: 'Clear Target',
          onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            setShowContextMenu(false);
            handleClearTarget();
          }
        });

        // Resource adjustment options - show if GM mode for all target types
        if (isGMMode) {
          menuItems.push({ type: 'separator' });

          // Full Restore All
          menuItems.push({
            icon: <i className="fas fa-redo"></i>,
            label: 'Full Restore All',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              handleFullRestoreAll();
            },
            className: 'heal'
          });

          // Full Drain All
          menuItems.push({
            icon: <i className="fas fa-battery-empty"></i>,
            label: 'Full Drain All',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              handleFullDrainAll();
            },
            className: 'danger'
          });

          menuItems.push({ type: 'separator' });

          // Health submenu
          menuItems.push({
            icon: <i className="fas fa-heart"></i>,
            label: 'Health',
            submenu: [
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Damage (5)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('health', -5);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Damage (10)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('health', -10);
                  setShowContextMenu(false);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Heal (5)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('health', 5);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Heal (10)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('health', 10);
                  setShowContextMenu(false);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-heart"></i>,
                label: 'Full Heal',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleFullHeal();
                },
                className: 'heal'
              },
              {
                icon: <i className="fas fa-skull"></i>,
                label: 'Kill',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleKill();
                },
                className: 'danger'
              }
            ]
          });

          // Mana submenu
          menuItems.push({
            icon: <i className="fas fa-magic"></i>,
            label: 'Mana',
            submenu: [
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Drain (5)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('mana', -5);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Drain (10)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('mana', -10);
                  setShowContextMenu(false);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (5)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('mana', 5);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (10)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('mana', 10);
                  setShowContextMenu(false);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-magic"></i>,
                label: 'Full Restore',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleFullRestoreMana();
                },
                className: 'heal'
              },
              {
                icon: <i className="fas fa-battery-empty"></i>,
                label: 'Drain All',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleDrainMana();
                },
                className: 'danger'
              }
            ]
          });

          // Action Points submenu
          menuItems.push({
            icon: <i className="fas fa-bolt"></i>,
            label: 'Action Points',
            submenu: [
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Spend (1)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('actionPoints', -1);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Spend (2)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('actionPoints', -2);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Spend (3)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('actionPoints', -3);
                  setShowContextMenu(false);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (1)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('actionPoints', 1);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (2)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('actionPoints', 2);
                  setShowContextMenu(false);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (3)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleResourceAdjust('actionPoints', 3);
                  setShowContextMenu(false);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-bolt"></i>,
                label: 'Full Restore',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!currentTarget || !targetData) return;

                  if (targetType === 'party_member' || targetType === 'player') {
                    const memberId = currentTarget.id;

                    if (memberId === 'current-player') {
                      const characterState = useCharacterStore.getState();
                      const maxAp = characterState.actionPoints?.max || 0;
                      const currentAp = characterState.actionPoints?.current || 0;
                      handleResourceAdjust('actionPoints', maxAp - currentAp);
                    } else {
                      const partyState = usePartyStore.getState();
                      const member = partyState.partyMembers.find(m => m.id === memberId);
                      if (member && member.character) {
                        const maxAp = member.character.actionPoints?.max || 0;
                        const currentAp = member.character.actionPoints?.current || 0;
                        handleResourceAdjust('actionPoints', maxAp - currentAp);
                      }
                    }
                  } else if (targetType === 'creature') {
                    const tokenId = currentTarget.id;
                    const token = tokens.find(t => t.id === tokenId);
                    if (token) {
                      // Use modified stats from targetData (includes buff/debuff effects)
                      const modifiedStats = targetData?.modifiedStats || currentTarget.stats || {};
                      const maxAp = modifiedStats.maxActionPoints || 0;
                      const currentAp = token.state?.currentActionPoints || 0;
                      handleResourceAdjust('actionPoints', maxAp - currentAp);
                    }
                  }
                  setShowContextMenu(false);
                },
                className: 'heal'
              },
              {
                icon: <i className="fas fa-battery-empty"></i>,
                label: 'Drain All',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleDrainAP();
                },
                className: 'danger'
              }
            ]
          });
        }

        const vw = viewport.width || (typeof window !== 'undefined' ? window.innerWidth : 1280);
        const vh = viewport.height || (typeof window !== 'undefined' ? window.innerHeight : 720);
        const clampedLeft = Math.max(8, Math.min(contextMenuPosition.x, Math.max(8, vw - 240)));
        const clampedTop = Math.max(8, Math.min(contextMenuPosition.y, Math.max(8, vh - 260)));
        const hasOpenSubmenu = hoveredMenuItem !== null && Boolean(menuItems[hoveredMenuItem]?.submenu);
        const flipSubmenuLeft = clampedLeft + 300 > vw;
        const containerLeft = (flipSubmenuLeft && hasOpenSubmenu) ? Math.max(8, clampedLeft - 134) : clampedLeft;

        return createPortal(
          <div
            ref={contextMenuRef}
            className="context-menu-container"
            style={{
              position: 'fixed',
              left: containerLeft,
              top: clampedTop,
              zIndex: 100000,
              backgroundColor: '#f0e6d2',
              border: '2px solid #a08c70',
              borderRadius: '8px',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3)',
              fontFamily: "'Bookman Old Style', 'Garamond', serif",
              color: '#7a3b2e',
              padding: '8px',
              display: 'flex',
              flexDirection: flipSubmenuLeft ? 'row-reverse' : 'row',
              gap: '0',
              minWidth: hasOpenSubmenu ? '280px' : '160px'
            }}
            onMouseLeave={() => {
              // Close menu when mouse leaves entire container
              setHoveredMenuItem(null);
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Main menu items */}
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              {menuItems.map((item, index) => (
                <React.Fragment key={index}>
                  {item.type === 'separator' ? (
                    <hr style={{
                      border: 'none',
                      borderTop: '1px solid #a08c70',
                      margin: '4px 0',
                      width: '100%'
                    }} />
                  ) : (
                    <button
                      className={`context-menu-button${hoveredMenuItem !== index && item.className === 'danger' ? ' context-menu-button--danger' : ''}`}
                      style={{
                        pointerEvents: 'auto',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '6px 12px',
                        border: '1px solid #a08c70',
                        borderRadius: '4px',
                        backgroundColor: hoveredMenuItem === index ? '#e8dcc0' : (item.className === 'danger' ? '#ffebee' : item.className === 'heal' ? '#e8f5e9' : '#d4c4a8'),
                        color: '#7a3b2e',
                        cursor: 'pointer',
                        fontSize: '12px',
                        fontFamily: "'Bookman Old Style', 'Garamond', serif",
                        width: '100%',
                        textAlign: 'left',
                        margin: '2px 0',
                        minWidth: '140px'
                      }}
                      onMouseEnter={() => {
                        setHoveredMenuItem(index);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (item.submenu) {
                          // Don't close on submenu items, just keep submenu open
                          return;
                        }
                        if (item.onClick) {
                          item.onClick(e);
                        }
                        if (!item.submenu) {
                          setShowContextMenu(false);
                        }
                      }}
                      disabled={item.disabled}
                      title={item.title}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                      {item.submenu && <i className={`fas ${flipSubmenuLeft ? 'fa-chevron-left' : 'fa-chevron-right'}`} style={{ marginLeft: 'auto', fontSize: '10px' }} />}
                    </button>
                  )}
                </React.Fragment>
              ))}
            </div>

            {/* Submenu - always rendered but only visible when hovering */}
            {menuItems[hoveredMenuItem]?.submenu && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  backgroundColor: '#f0e6d2',
                  border: '1px solid #a08c70',
                  borderLeft: flipSubmenuLeft ? '1px solid #a08c70' : 'none',
                  borderRight: flipSubmenuLeft ? 'none' : '1px solid #a08c70',
                  borderRadius: flipSubmenuLeft ? '4px 0 0 4px' : '0 4px 4px 0',
                  padding: '8px 4px',
                  minWidth: '130px',
                  marginLeft: flipSubmenuLeft ? 0 : '4px',
                  marginRight: flipSubmenuLeft ? '4px' : 0,
                  opacity: hoveredMenuItem !== null ? 1 : 0,
                  visibility: hoveredMenuItem !== null ? 'visible' : 'hidden',
                  transition: 'opacity 0.1s ease, visibility 0.1s ease'
                }}
              >
                {menuItems[hoveredMenuItem].submenu.map((subItem, subIndex) => (
                  <React.Fragment key={subIndex}>
                    {subItem.type === 'separator' ? (
                      <hr style={{
                        border: 'none',
                        borderTop: '1px solid #a08c70',
                        margin: '2px 0',
                        width: '100%'
                      }} />
                    ) : (
                      <button
                        className={`context-menu-button${subItem.className === 'danger' ? ' context-menu-button--danger' : ''}`}
                        style={{
                          pointerEvents: 'auto',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 8px',
                          border: '1px solid #a08c70',
                          borderRadius: '3px',
                          backgroundColor: subItem.className === 'danger' ? '#ffebee' : subItem.className === 'heal' ? '#e8f5e9' : '#d4c4a8',
                          color: '#7a3b2e',
                          cursor: 'pointer',
                          fontSize: '11px',
                          fontFamily: "'Bookman Old Style', 'Garamond', serif",
                          width: '100%',
                          textAlign: 'left',
                          margin: '1px 0'
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (subItem.onClick) {
                            subItem.onClick(e);
                          }
                          setShowContextMenu(false);
                        }}
                      >
                        {subItem.icon}
                        <span>{subItem.label}</span>
                      </button>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>,
          document.body
        );
      })()}
      {/* Condition Duration Modal */}
      {showDurationModal && durationModalCondition && (
        <ConditionDurationModal
          show={showDurationModal}
          onClose={() => {
            setShowDurationModal(false);
            setDurationModalCondition(null);
          }}
          onApply={handleDurationModalApply}
          conditionName={durationModalCondition.name || ''}
          initialDurationType={durationModalCondition.initialDurationType || 'minutes'}
          initialDurationValue={durationModalCondition.initialDurationValue || 10}
        />
      )}
      {/* Condition Tooltip */}
      {tooltip.show && (
        <div
          ref={tooltipRef}
          className="equipment-slot-tooltip"
          style={{
            position: 'fixed',
            left: adjustedPosition.x,
            top: adjustedPosition.y,
            zIndex: 10000,
            pointerEvents: 'none',
            backgroundColor: '#2c1810',
            backgroundImage: 'url("https://www.transparenttextures.com/patterns/parchment.png")',
            border: '2px solid #8b6f47',
            borderRadius: '6px',
            padding: '10px 14px',
            minWidth: '200px',
            maxWidth: '320px',
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.6)',
            fontFamily: "'Bookman Old Style', 'Garamond', serif",
          }}
        >
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '6px',
            paddingBottom: '6px',
            borderBottom: `2px solid ${tooltip.content.color || '#8b6f47'}`,
          }}>
            <div style={{
              width: '10px',
              height: '10px',
              borderRadius: '50%',
              backgroundColor: tooltip.content.color || '#8b6f47',
              flexShrink: 0,
            }}></div>
            <div style={{
              fontSize: '14px',
              fontWeight: 'bold',
              color: '#f0e6d2',
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
            }}>
              {tooltip.content.title}
            </div>
            <div style={{
              fontSize: '10px',
              color: tooltip.content.color || '#8b6f47',
              marginLeft: 'auto',
              fontStyle: 'italic',
              textTransform: 'uppercase',
            }}>
              {tooltip.content.type}
            </div>
          </div>
          {tooltip.content.description && (
            <div style={{
              fontSize: '12px',
              color: '#d4c5b9',
              marginBottom: '8px',
              lineHeight: '1.4',
              fontStyle: 'italic',
            }}>
              {tooltip.content.description}
            </div>
          )}
          {Array.isArray(tooltip.content.changes) && tooltip.content.changes.length > 0 && (
            <div
              className="condition-current-changes"
              style={{
                fontSize: '12px',
                color: '#a0d995',
                fontWeight: '600',
                marginBottom: '8px',
                padding: '6px 10px',
                backgroundColor: 'rgba(122, 59, 46, 0.15)',
                borderRadius: '4px',
                borderLeft: '3px solid #7a3b2e',
                lineHeight: '1.5',
              }}
            >
              <div style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '2px' }}>Currently changes</div>
              {tooltip.content.changes.map(change => <div key={change}>{change}</div>)}
            </div>
          )}
          {tooltip.content.effectSummary && (
            <div style={{
              fontSize: '12px',
              color: '#d4c5b9',
              marginBottom: '8px',
              lineHeight: '1.5',
            }}>
              {tooltip.content.effectSummary}
            </div>
          )}
          {tooltip.content.effects && typeof tooltip.content.effects === 'object' && !tooltip.content.effectSummary && (
            <div style={{
              fontSize: '11px',
              color: '#a0d995',
              marginBottom: '6px',
            }}>
              {Object.entries(tooltip.content.effects).map(([stat, val]) => {
                if (!val) return null;
                const statName = stat.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ')
                  .split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ').trim();
                const isPositive = Number(val) > 0;
                return (
                  <div key={stat} style={{ color: isPositive ? '#a0d995' : '#e57373' }}>
                    {isPositive ? '+' : ''}{val} {statName}
                  </div>
                );
              })}
            </div>
          )}
          <div
            className="condition-expiry"
            style={{
              marginTop: '6px',
              fontSize: '11px',
              color: '#e8d3a8',
              fontWeight: 'bold',
              lineHeight: '1.5',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <i className="fas fa-hourglass-half" style={{ fontSize: '10px' }}></i>
              {tooltip.content.remainingSeconds <= 0
                ? 'Expired'
                : tooltip.content.expiry
                  ? tooltip.content.expiry
                  : `Duration: ${tooltip.content.duration}`}
            </div>
            {tooltip.content.expiryDetail && (
              <div style={{ marginLeft: '14px', fontSize: '10px', color: '#bfa77a', fontWeight: '600' }}>
                {tooltip.content.expiryDetail}
              </div>
            )}
          </div>
        </div>
      )}
      {/* Condition Context Menu */}
      {conditionContextMenu.show && createPortal(
        <>
          <div
            className="context-menu-overlay"
            style={{ zIndex: 99999 }}
            onClick={() => setConditionContextMenu({ show: false, condition: null, position: { x: 0, y: 0 } })}
          />
          <div
            className={`unified-context-menu small condition-context-menu ${conditionContextMenu.condition?.type === 'buff' ? 'buff-context-menu' : 'debuff-context-menu'}`}
            style={{
              left: Math.max(8, Math.min(conditionContextMenu.position.x, Math.max(8, (viewport.width || 1280) - 240))),
              top: Math.max(8, Math.min(conditionContextMenu.position.y, Math.max(8, (viewport.height || 720) - 260))),
              zIndex: 100000
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="context-menu-main">
              <div
                className="context-menu-item"
                onClick={(e) => {
                  e.stopPropagation();
                  handleAdjustConditionTime();
                }}
              >
                <i className="fas fa-clock" style={{ marginRight: '8px' }}></i>
                Adjust Duration
              </div>
              <div
                className="context-menu-item danger"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveCondition(conditionContextMenu.condition, conditionContextMenu.condition?.type);
                }}
              >
                <i className="fas fa-times" style={{ marginRight: '8px' }}></i>
                Remove Condition
              </div>
            </div>
          </div>
        </>,
        document.body
      )}
      {/* Creature Inspection Window */}
      {showCreatureInspect && targetType === 'creature' && inspectCreatureData && (
        <EnhancedCreatureInspectView
          creature={inspectCreatureData}
          token={inspectToken}
          isOpen={showCreatureInspect}
          onClose={() => {
            setShowCreatureInspect(false);
            setInspectCreatureData(null);
            setInspectToken(null);
          }}
        />
      )}
      {/* Resource Overflow / Overheal Confirmation Modal — Calm TTRPG Manuscript Theme */}
      <ResourceOverflowModal
        isOpen={showOverhealModal && !!overhealData}
        data={overhealData}
        targetName={getTargetName()}
        onCancel={() => {
          setShowOverhealModal(false);
          setOverhealData(null);
        }}
        onCap={() => {
          if (!overhealData) return;
          applyResourceAdjustment(overhealData.resourceType, overhealData.adjustment, false);
          setShowOverhealModal(false);
          setOverhealData(null);
        }}
        onAddTemporary={() => {
          if (!overhealData) return;
          applyResourceAdjustment(overhealData.resourceType, overhealData.adjustment, true);
          setShowOverhealModal(false);
          setOverhealData(null);
        }}
      />
      {/* Enlarged portrait popup with zoom (closes on outside click / Esc) */}
      <PortraitLightbox
        isOpen={showPortraitZoom}
        imageUrl={getTargetImage()}
        backgroundImage={targetLightboxBackground?.image || ''}
        backgroundColor={targetLightboxBackground?.color || ''}
        title={targetData?.name || 'Target'}
        subtitle={targetData?.isCreature ? ([targetData?.size, targetData?.race, targetData?.creatureType || 'Creature'].filter(Boolean).join(' ')) : ([targetData?.class, targetData?.level ? `Level ${targetData.level}` : ''].filter(Boolean).join(' • '))}
        onClose={() => setShowPortraitZoom(false)}
      />
      {/* Shop Window for targeted shopkeeper */}
      {isTargetShopkeeper && (targetCreature || targetData?.creatureObj) && (
        <ShopWindow
          isOpen={showShopWindow}
          onClose={() => setShowShopWindow(false)}
          creature={targetCreature || targetData?.creatureObj}
        />
      )}
    </>
  );
};

export default TargetHUD;
