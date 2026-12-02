import { renderHook, act, cleanup } from '@testing-library/react';
import { create } from 'zustand';

const mockUseCharacterStore = create(() => ({
  currentCharacterId: 'char-1'
}));

jest.mock('../../config/firebase', () => ({
  db: {},
  isFirebaseConfigured: true,
  isDemoMode: false,
  auth: { currentUser: { uid: 'owner-a' } }
}));

jest.mock('firebase/firestore', () => ({
  doc: jest.fn((...args) => args.slice(1).join('/')),
  getDoc: jest.fn(),
  setDoc: jest.fn(() => Promise.resolve()),
  deleteDoc: jest.fn(() => Promise.resolve())
}));

jest.mock('../../store/characterStore', () => ({
  __esModule: true,
  default: mockUseCharacterStore
}));

const slugSpell = {
  id: 'arc_spark_bolt',
  name: 'Marrow-Piercing Slug',
  type: 'spell',
  icon: 'Arcane/Ebon Blaze',
  cooldown: 0,
  maxCooldown: 2,
  cooldownType: 'turn_based',
  cooldownConfig: { type: 'turn_based', value: 2 },
  spellType: 'ACTION',
  definitionId: 'arc_spark_bolt',
  authoredDefinitionId: 'arc_spark_bolt',
  catalogueSource: 'class',
  quality: 'rare'
};

const claspSpell = {
  id: 'arc_frost_touch',
  name: 'Rime-Iron Clasp',
  type: 'spell',
  icon: 'Frost/Frozen',
  cooldown: 0,
  maxCooldown: 0
};

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushMicrotasks = async (count = 8) => {
  for (let i = 0; i < count; i += 1) {
    await Promise.resolve();
  }
};

function setupModules() {
  const gate = require('../../persistence/bootstrapPrivacyGate');
  const { createUserScope } = require('../../persistence/scopeModel');
  const fs = require('firebase/firestore');
  const actionBarPersistenceService = require('../../services/actionBarPersistenceService').default;
  const { useActionBarPersistence } = require('../useActionBarPersistence');

  gate.resetBootstrapGateForTests();
  const scopeA = createUserScope('owner-a');
  const scopeB = createUserScope('owner-b');
  gate.activatePrivateScope(scopeA);
  localStorage.setItem('auth-storage', JSON.stringify({ state: { user: { uid: 'owner-a' } } }));
  fs.doc.mockImplementation((...args) => args.slice(1).join('/'));
  fs.getDoc.mockResolvedValue({ exists: () => false });
  fs.setDoc.mockResolvedValue();
  fs.deleteDoc.mockResolvedValue();
  actionBarPersistenceService.cache.clear();

  return { gate, scopeA, scopeB, fs, actionBarPersistenceService, useActionBarPersistence };
}

describe('useActionBarPersistence', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    mockUseCharacterStore.setState({ currentCharacterId: 'char-1' });
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    cleanup();
    jest.useRealTimers();
  });

  it('persists debounced slot changes across simulated reload and preserves spell metadata', async () => {
    const { actionBarPersistenceService, useActionBarPersistence } = setupModules();

    const firstMount = renderHook(({ roomId }) => useActionBarPersistence(roomId), {
      initialProps: { roomId: 'room-a' }
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(firstMount.result.current.isLoading).toBe(false);

    act(() => {
      firstMount.result.current.updateSlot(0, slugSpell);
    });
    expect(firstMount.result.current.actionSlots[0]?.id).toBe('arc_spark_bolt');
    expect(firstMount.result.current.hasUnsavedChanges).toBe(true);

    // Clear just before 2000ms must not fire prematurely; advancing full 2000ms persists
    await act(async () => {
      jest.advanceTimersByTime(1900);
    });
    await act(async () => {
      jest.advanceTimersByTime(200);
      await flushMicrotasks();
    });
    expect(firstMount.result.current.hasUnsavedChanges).toBe(false);

    // Simulate browser reload: unmount and clear in-memory cache
    firstMount.unmount();
    actionBarPersistenceService.cache.clear();

    const secondMount = renderHook(({ roomId }) => useActionBarPersistence(roomId), {
      initialProps: { roomId: 'room-a' }
    });
    await act(async () => {
      await flushMicrotasks();
    });

    const restored = secondMount.result.current.actionSlots[0];
    expect(restored).toBeTruthy();
    expect(restored.id).toBe('arc_spark_bolt');
    expect(restored.name).toBe('Marrow-Piercing Slug');
    expect(restored.cooldownType).toBe('turn_based');
    expect(restored.cooldownConfig).toEqual({ type: 'turn_based', value: 2 });
    expect(restored.definitionId).toBe('arc_spark_bolt');
    expect(restored.authoredDefinitionId).toBe('arc_spark_bolt');
    expect(restored.catalogueSource).toBe('class');
    expect(restored.quality).toBe('rare');
  });

  it('supports functional updaters while ignoring no-op and cooldown-only ticks without cancelling pending saves', async () => {
    const { actionBarPersistenceService, useActionBarPersistence } = setupModules();
    const saveSpy = jest.spyOn(actionBarPersistenceService, 'saveActionBarConfig');

    const { result } = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });

    // Place a spell via functional updater
    act(() => {
      result.current.updateActionSlots(prev => {
        const next = [...prev];
        next[0] = slugSpell;
        return next;
      });
    });

    // Advance 1000ms (debounce still pending for 1000ms more)
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(saveSpy).not.toHaveBeenCalled();

    // No-op reference return + transient cooldown-only tick must not reset or cancel the pending save
    act(() => {
      result.current.updateActionSlots(prev => prev);
      result.current.updateActionSlots(prev => {
        const next = [...prev];
        next[0] = { ...next[0], cooldown: 2, cooldownEndTime: Date.now() + 2000, cooldownStartRound: 1 };
        return next;
      });
    });
    expect(result.current.actionSlots[0].cooldown).toBe(2);

    // Remaining 1000ms completes the original 2000ms debounce timer
    await act(async () => {
      jest.advanceTimersByTime(1000);
      await flushMicrotasks();
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Another transient cooldown tick after save does not schedule any extra save
    act(() => {
      result.current.updateActionSlots(prev => {
        const next = [...prev];
        next[0] = { ...next[0], cooldown: 1, cooldownEndTime: Date.now() + 1000 };
        return next;
      });
    });
    await act(async () => {
      jest.advanceTimersByTime(3000);
      await flushMicrotasks();
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('flushes an edit made immediately before reload on beforeunload and pagehide', async () => {
    const { actionBarPersistenceService, useActionBarPersistence } = setupModules();

    const mount1 = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });

    // Edit just before reload with 0ms debounce elapsed
    act(() => {
      mount1.result.current.updateSlot(2, slugSpell);
      window.dispatchEvent(new Event('beforeunload'));
    });

    mount1.unmount();
    actionBarPersistenceService.cache.clear();

    const mount2 = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });
    expect(mount2.result.current.actionSlots[2]?.id).toBe('arc_spark_bolt');

    // Verify pagehide also flushes an immediate edit
    act(() => {
      mount2.result.current.updateSlot(0, claspSpell);
      window.dispatchEvent(new Event('pagehide'));
    });

    mount2.unmount();
    actionBarPersistenceService.cache.clear();

    const mount3 = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });
    expect(mount3.result.current.actionSlots[0]?.id).toBe('arc_frost_touch');
    expect(mount3.result.current.actionSlots[2]?.id).toBe('arc_spark_bolt');
  });

  it('flushes outgoing room edits before loading target room and isolates room A and room B layouts', async () => {
    const { useActionBarPersistence } = setupModules();

    const view = renderHook(({ roomId }) => useActionBarPersistence(roomId), {
      initialProps: { roomId: 'room-a' }
    });
    await act(async () => {
      await flushMicrotasks();
    });

    // Unsaved edit in room-a, immediately switch to room-b before debounce
    act(() => {
      view.result.current.updateSlot(0, slugSpell);
    });

    view.rerender({ roomId: 'room-b' });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(view.result.current.actionSlots[0]).toBeNull();

    act(() => {
      view.result.current.updateSlot(1, claspSpell);
    });

    // Switch back to room-a -> flushes room-b and restores room-a
    view.rerender({ roomId: 'room-a' });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(view.result.current.actionSlots[0]?.id).toBe('arc_spark_bolt');
    expect(view.result.current.actionSlots[1]).toBeNull();

    // Switch back to room-b -> restores room-b
    view.rerender({ roomId: 'room-b' });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(view.result.current.actionSlots[0]).toBeNull();
    expect(view.result.current.actionSlots[1]?.id).toBe('arc_frost_touch');
  });

  it('flushes outgoing character edits and restores exact per-character layouts on switch', async () => {
    const { useActionBarPersistence } = setupModules();

    const { result } = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });

    act(() => {
      result.current.updateSlot(0, slugSpell);
    });

    // Switch to char-2 without waiting for debounce
    await act(async () => {
      mockUseCharacterStore.setState({ currentCharacterId: 'char-2' });
      await flushMicrotasks();
    });
    expect(result.current.actionSlots[0]).toBeNull();

    act(() => {
      result.current.updateSlot(3, claspSpell);
    });

    // Switch back to char-1 -> restores char-1's layout
    await act(async () => {
      mockUseCharacterStore.setState({ currentCharacterId: 'char-1' });
      await flushMicrotasks();
    });
    expect(result.current.actionSlots[0]?.id).toBe('arc_spark_bolt');
    expect(result.current.actionSlots[3]).toBeNull();

    // Switch back to char-2 -> restores char-2's layout
    await act(async () => {
      mockUseCharacterStore.setState({ currentCharacterId: 'char-2' });
      await flushMicrotasks();
    });
    expect(result.current.actionSlots[0]).toBeNull();
    expect(result.current.actionSlots[3]?.id).toBe('arc_frost_touch');
  });

  it('hydrates when bootstrapPrivacyGate becomes active and refuses cross-owner pending flush', async () => {
    const { gate, scopeA, scopeB, actionBarPersistenceService, useActionBarPersistence } = setupModules();

    // Pre-populate scoped bar for owner-a while booted
    actionBarPersistenceService.saveActionBarConfig('char-1', 'room-a', [slugSpell]);
    actionBarPersistenceService.cache.clear();
    gate.clearToSignedOut();

    const { result } = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });
    // Boot/signed-out phase must remain empty
    expect(result.current.actionSlots[0]).toBeNull();

    // Activate scopeA -> auto-hydrates char-1's saved bar
    await act(async () => {
      gate.activatePrivateScope(scopeA);
      await flushMicrotasks();
    });
    expect(result.current.actionSlots[0]?.id).toBe('arc_spark_bolt');

    // Edit under owner-a, then switch owner to scopeB -> must NOT flush owner-a edits into owner-b
    act(() => {
      result.current.updateSlot(1, claspSpell);
    });
    await act(async () => {
      gate.clearToSignedOut();
      gate.activatePrivateScope(scopeB);
      localStorage.setItem('auth-storage', JSON.stringify({ state: { user: { uid: 'owner-b' } } }));
      await flushMicrotasks();
    });

    expect(result.current.actionSlots[0]).toBeNull();
    expect(result.current.actionSlots[1]).toBeNull();
    const ownerBRoomA = await actionBarPersistenceService.loadActionBarConfig('char-1', 'room-a');
    expect(ownerBRoomA).toBeNull();
  });

  it('ignores stale async Firebase load response after room switch or local edit', async () => {
    const { fs, useActionBarPersistence } = setupModules();
    const slowRoomARead = deferred();
    fs.getDoc.mockImplementation((refPath) => {
      if (String(refPath).includes('room-a')) {
        return slowRoomARead.promise;
      }
      return Promise.resolve({
        exists: () => true,
        data: () => ({ actionSlots: [null, claspSpell] })
      });
    });

    const view = renderHook(({ roomId }) => useActionBarPersistence(roomId), {
      initialProps: { roomId: 'room-a' }
    });
    await act(async () => {
      await flushMicrotasks(3);
    });

    // Switch to room-b while room-a cloud load is still in flight
    view.rerender({ roomId: 'room-b' });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(view.result.current.actionSlots[1]?.id).toBe('arc_frost_touch');

    // Late room-a cloud response arrives -> must not clobber room-b state
    await act(async () => {
      slowRoomARead.resolve({
        exists: () => true,
        data: () => ({ actionSlots: [slugSpell] })
      });
      await flushMicrotasks();
    });
    expect(view.result.current.actionSlots[0]).toBeNull();
    expect(view.result.current.actionSlots[1]?.id).toBe('arc_frost_touch');
  });

  it('prefers local verified-owner storage over stale Firebase document on reload', async () => {
    const { fs, actionBarPersistenceService, useActionBarPersistence } = setupModules();

    // Save local config and simulate fresh mount (cache empty) while cloud still returns an empty/stale bar
    actionBarPersistenceService.saveActionBarConfig('char-1', 'room-a', [null, null, slugSpell]);
    actionBarPersistenceService.cache.clear();
    fs.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ actionSlots: [claspSpell] })
    });

    const { result } = renderHook(() => useActionBarPersistence('room-a'));
    await act(async () => {
      await flushMicrotasks();
    });

    expect(fs.getDoc).not.toHaveBeenCalled();
    expect(result.current.actionSlots[0]).toBeNull();
    expect(result.current.actionSlots[2]?.id).toBe('arc_spark_bolt');
  });
});
