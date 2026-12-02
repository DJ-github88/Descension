/**
 * Hook for managing action bar persistence
 * Automatically saves and loads action bar configurations per character per room
 */

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react';
import actionBarPersistenceService from '../services/actionBarPersistenceService';
import { getBootstrapGateState, subscribeBootstrapGate } from '../persistence/bootstrapPrivacyGate';
import { captureConsumerContext, isConsumerContextCurrent } from '../persistence/scopedConsumer';

const SLOT_COUNT = 10;
const AUTO_SAVE_DEBOUNCE_MS = 2000;

function normalizeSlots(slots) {
  const normalized = Array(SLOT_COUNT).fill(null);
  if (!Array.isArray(slots)) return normalized;
  for (let i = 0; i < SLOT_COUNT; i += 1) {
    normalized[i] = slots[i] ?? null;
  }
  return normalized;
}

function stripTransientSlotFields(slot) {
  if (!slot || typeof slot !== 'object') return null;
  return {
    id: slot.id ?? null,
    name: slot.name ?? null,
    type: slot.type ?? null,
    icon: slot.icon ?? null,
    originalItemId: slot.originalItemId ?? null,
    maxCooldown: slot.maxCooldown ?? null,
    rarity: slot.rarity ?? null,
    description: slot.description ?? null,
    cooldownType: slot.cooldownType ?? null,
    cooldownConfig: slot.cooldownConfig ?? null,
    spellType: slot.spellType ?? null,
    definitionId: slot.definitionId ?? null,
    authoredDefinitionId: slot.authoredDefinitionId ?? null,
    authoredDefinitionVersion: slot.authoredDefinitionVersion ?? null,
    authoredDefinitionHash: slot.authoredDefinitionHash ?? null,
    admittedDefinitionId: slot.admittedDefinitionId ?? null,
    admittedRoomId: slot.admittedRoomId ?? null,
    catalogueSource: slot.catalogueSource ?? null,
    quality: slot.quality ?? null,
    damage: slot.damage ?? null,
    manaCost: slot.manaCost ?? null,
    castTime: slot.castTime ?? null,
    range: slot.range ?? null,
    duration: slot.duration ?? null,
    school: slot.school ?? null,
    level: slot.level ?? null,
    spellData: slot.spellData ?? null
  };
}

function persistedSignature(slots) {
  return JSON.stringify(normalizeSlots(slots).map(stripTransientSlotFields));
}

export const useActionBarPersistence = (roomId = 'global') => {
  const useCharacterStore = require('../store/characterStore').default;
  const EMPTY_SLOTS = useRef(Array(SLOT_COUNT).fill(null)).current;

  const [actionSlots, setActionSlots] = useState(EMPTY_SLOTS);
  const [isLoading, setIsLoading] = useState(true);
  const [lastSaveTime, setLastSaveTime] = useState(null);
  const [loadedTargetKey, setLoadedTargetKey] = useState(null);

  const actionSlotsRef = useRef(actionSlots);
  const autoSaveTimerRef = useRef(null);
  const pendingSaveRef = useRef(null);
  const loadSeqRef = useRef(0);
  const editSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const currentCharacterId = useCharacterStore(state => state.currentCharacterId);
  const gate = useSyncExternalStore(subscribeBootstrapGate, getBootstrapGateState, getBootstrapGateState);

  const normalizedRoomId = roomId || 'global';
  const isGateActive = gate.phase === 'active' && Boolean(gate.scope);
  const gateScopeKey = isGateActive
    ? `${gate.accountGeneration}:${gate.scope.scopeKind}:${gate.scope.scopeId}`
    : 'inactive';
  const targetKey = isGateActive && currentCharacterId
    ? `${gateScopeKey}|${currentCharacterId}|${normalizedRoomId}`
    : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * Flush any pending debounced action bar save synchronously while enforcing P5 owner context.
   */
  const flushPendingSave = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (!pending) {
      return false;
    }

    if (!pending.context || !isConsumerContextCurrent(pending.context)) {
      return false;
    }

    const success = actionBarPersistenceService.saveActionBarConfig(
      pending.characterId,
      pending.roomId,
      pending.slots
    );

    if (success && mountedRef.current) {
      setLastSaveTime(new Date());
    }

    return success;
  }, []);

  /**
   * Load action bar configuration for current character and room
   */
  const loadActionBarConfig = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const startEditSeq = editSeqRef.current;

    if (!currentCharacterId || !isGateActive) {
      if (persistedSignature(actionSlotsRef.current) !== persistedSignature(EMPTY_SLOTS)) {
        actionSlotsRef.current = EMPTY_SLOTS;
        setActionSlots(EMPTY_SLOTS);
      }
      setLoadedTargetKey(targetKey);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    if (actionSlotsRef.current !== EMPTY_SLOTS) {
      actionSlotsRef.current = EMPTY_SLOTS;
      setActionSlots(EMPTY_SLOTS);
    }

    try {
      const savedConfig = await actionBarPersistenceService.loadActionBarConfig(
        currentCharacterId,
        normalizedRoomId
      );

      if (!mountedRef.current || loadSeqRef.current !== seq || editSeqRef.current !== startEditSeq) {
        return;
      }

      if (savedConfig && Array.isArray(savedConfig)) {
        const normalizedConfig = normalizeSlots(savedConfig);
        actionSlotsRef.current = normalizedConfig;
        setActionSlots(normalizedConfig);
      } else {
        actionSlotsRef.current = EMPTY_SLOTS;
        setActionSlots(EMPTY_SLOTS);
      }
      setLoadedTargetKey(targetKey);
    } catch (error) {
      console.error('Error loading action bar config:', error);
      if (mountedRef.current && loadSeqRef.current === seq && editSeqRef.current === startEditSeq) {
        actionSlotsRef.current = EMPTY_SLOTS;
        setActionSlots(EMPTY_SLOTS);
        setLoadedTargetKey(targetKey);
      }
    } finally {
      if (mountedRef.current && loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, [currentCharacterId, normalizedRoomId, isGateActive, targetKey, EMPTY_SLOTS]);

  /**
   * Save action bar configuration
   */
  const saveActionBarConfig = useCallback(async (slotsToSave = null) => {
    if (!currentCharacterId || !isGateActive) {
      console.warn('Cannot save action bar: no character selected');
      return false;
    }

    const slots = normalizeSlots(slotsToSave || actionSlotsRef.current);

    try {
      const success = actionBarPersistenceService.saveActionBarConfig(
        currentCharacterId,
        normalizedRoomId,
        slots
      );

      if (success && mountedRef.current) {
        setLastSaveTime(new Date());
      }

      return success;
    } catch (error) {
      console.error('Error saving action bar config:', error);
      return false;
    }
  }, [currentCharacterId, normalizedRoomId, isGateActive]);

  /**
   * Update action slots (array or functional updater) with debounced persistence
   */
  const updateActionSlots = useCallback((nextOrUpdater) => {
    const prevSlots = actionSlotsRef.current;
    const computed = typeof nextOrUpdater === 'function' ? nextOrUpdater(prevSlots) : nextOrUpdater;

    if (!Array.isArray(computed) || computed === prevSlots) {
      return;
    }

    const nextSlots = normalizeSlots(computed);
    actionSlotsRef.current = nextSlots;
    setActionSlots(nextSlots);

    if (persistedSignature(prevSlots) === persistedSignature(nextSlots)) {
      return;
    }

    if (!currentCharacterId || !isGateActive) {
      return;
    }

    editSeqRef.current += 1;
    const captured = captureConsumerContext();
    if (!captured.ok) {
      return;
    }

    pendingSaveRef.current = {
      characterId: currentCharacterId,
      roomId: normalizedRoomId,
      slots: nextSlots,
      context: captured.context
    };

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    autoSaveTimerRef.current = setTimeout(() => {
      flushPendingSave();
    }, AUTO_SAVE_DEBOUNCE_MS);
  }, [currentCharacterId, normalizedRoomId, isGateActive, flushPendingSave]);

  /**
   * Update a specific slot
   */
  const updateSlot = useCallback((slotIndex, item) => {
    if (slotIndex < 0 || slotIndex >= SLOT_COUNT) {
      console.warn('Invalid slot index:', slotIndex);
      return;
    }

    updateActionSlots(prev => {
      const next = [...prev];
      next[slotIndex] = item;
      return next;
    });
  }, [updateActionSlots]);

  /**
   * Clear a specific slot
   */
  const clearSlot = useCallback((slotIndex) => {
    updateSlot(slotIndex, null);
  }, [updateSlot]);

  /**
   * Clear all slots
   */
  const clearAllSlots = useCallback(() => {
    updateActionSlots(Array(SLOT_COUNT).fill(null));
  }, [updateActionSlots]);

  /**
   * Copy configuration from another room
   */
  const copyFromRoom = useCallback(async (sourceRoomId) => {
    if (!currentCharacterId || !isGateActive) {
      console.warn('Cannot copy action bar: no character selected');
      return false;
    }

    try {
      const success = await actionBarPersistenceService.copyActionBarConfig(
        currentCharacterId,
        sourceRoomId,
        normalizedRoomId
      );

      if (success) {
        await loadActionBarConfig();
      }

      return success;
    } catch (error) {
      console.error('Error copying action bar config:', error);
      return false;
    }
  }, [currentCharacterId, normalizedRoomId, isGateActive, loadActionBarConfig]);

  /**
   * Force save current configuration
   */
  const forceSave = useCallback(() => {
    if (pendingSaveRef.current) {
      return flushPendingSave();
    }

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    return saveActionBarConfig(actionSlotsRef.current);
  }, [flushPendingSave, saveActionBarConfig]);

  // Load configuration when character, room, or owner gate changes; flush prior target's edits first
  useEffect(() => {
    loadActionBarConfig();
    return () => {
      flushPendingSave();
    };
  }, [loadActionBarConfig, flushPendingSave]);

  // Flush unsaved edits immediately when the page reloads, hides, or unloads
  useEffect(() => {
    const handleFlush = () => {
      flushPendingSave();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushPendingSave();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handleFlush);
      window.addEventListener('pagehide', handleFlush);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleFlush);
        window.removeEventListener('pagehide', handleFlush);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [flushPendingSave]);

  return {
    // State
    actionSlots,
    isLoading: isLoading || (Boolean(targetKey) && loadedTargetKey !== targetKey),
    lastSaveTime,

    // Actions
    updateActionSlots,
    updateSlot,
    clearSlot,
    clearAllSlots,

    // Persistence actions
    saveActionBarConfig: forceSave,
    loadActionBarConfig,
    copyFromRoom,

    // Utility
    hasUnsavedChanges: pendingSaveRef.current !== null || autoSaveTimerRef.current !== null
  };
};
