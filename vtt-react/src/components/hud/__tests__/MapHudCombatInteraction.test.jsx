import React, { Suspense } from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import CombatTimeline from '../../combat/CombatTimeline';
import ReactionWindowHost from '../ReactionWindowPanel';
import ActorConsequenceLayer from '../ActorConsequenceLayer';
import Navigation from '../../Navigation';
import MythrillWindow from '../../windows/MythrillWindow';
import CreatureToken from '../../grid/CreatureToken';
import useCombatStore from '../../../store/combatStore';
import useTargetingStore from '../../../store/targetingStore';
import useWindowManagerStore from '../../../store/windowManagerStore';
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useSettingsStore from '../../../store/settingsStore';
import { registerStore } from '../../../store/storeRegistry';
import * as reactionWindowService from '../../../services/reactionWindowService';
import { useReactionWindowStore } from '../../../services/reactionWindowService';
import { useSharedConditionStore, conditionPrincipal } from '../../../services/sharedConditionService';
import { activatePrivateScope, resetBootstrapGateForTests } from '../../../persistence/bootstrapPrivacyGate';
import { createGridSystem } from '../../../utils/InfiniteGridSystem';

jest.setTimeout(20000);

const setViewportSize = (width, height) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
};

describe('Map HUD placement, stacking & keyboard focus interactions', () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    setViewportSize(1280, 720);

    registerStore('combatStore', useCombatStore);
    registerStore('targetingStore', useTargetingStore);
    registerStore('windowManagerStore', useWindowManagerStore);
    registerStore('gameStore', useGameStore);
    registerStore('authStore', useAuthStore);
    registerStore('characterStore', useCharacterStore);
    registerStore('characterTokenStore', useCharacterTokenStore);
    registerStore('creatureStore', useCreatureStore);
    registerStore('settingsStore', useSettingsStore);

    useWindowManagerStore.setState({ windows: new Map() });
    useSettingsStore.setState({ windowScale: 1 });
    useGameStore.setState({
      isInMultiplayer: false,
      isGMMode: false,
      multiplayerRoom: null,
      multiplayerSocket: null
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    setViewportSize(originalWidth, originalHeight);
  });

  describe('CombatTimeline placement, collapse & Escape/focus handling', () => {
    beforeEach(() => {
      const pcRef = {
        kind: 'character',
        roomId: 'room-1',
        mapId: 'map-1',
        tokenId: 'pc-1',
        instanceId: 'pc-inc-1',
        ownerUid: 'user-1',
        characterId: 'char-1'
      };
      useAuthStore.setState({ user: { uid: 'user-1' } });
      useCharacterStore.setState({ currentCharacterId: 'char-1' });
      useGameStore.setState({
        isGMMode: true,
        isInMultiplayer: true,
        multiplayerRoom: { id: 'room-1' },
        multiplayerSocket: { connected: true, on: jest.fn(), off: jest.fn(), emit: jest.fn() }
      });
      useCharacterTokenStore.setState({
        characterTokens: [
          {
            id: 'pc-1',
            mapId: 'map-1',
            name: 'Aria',
            character: { id: 'char-1', name: 'Aria', health: { current: 20, max: 20 }, actionPoints: { current: 4, max: 4 } },
            state: { actorContract: { ...pcRef, version: 1, primary: true, revision: 1 }, conditions: [] }
          }
        ]
      });
      useCreatureStore.setState({ creatureTokens: [], creatures: [] });
      useCombatStore.setState({
        isInCombat: true,
        round: 1,
        currentTurnIndex: 0,
        timelinePosition: { x: 348, y: 74 },
        timelineSize: { width: 420, height: 210 },
        turnOrder: [
          { tokenId: 'pc-1', name: 'Aria', isCharacterToken: true, initiative: 16, currentActionPoints: 4, maxActionPoints: 4, actorRef: pcRef }
        ]
      });
      useSharedConditionStore.setState({
        principal: conditionPrincipal(),
        clockPhase: 'ready',
        combat: { isActive: true, round: 1, currentTurnIndex: 0, turnOrder: [{ tokenId: 'pc-1', actorRef: pcRef }] }
      });
    });

    test('default CombatTimeline and TargetHUD coordinates clear PartyHUD, ActorConsequenceLayer, and ReactionWindowPanel on 1280x720', () => {
      useCombatStore.getState().resetTimelinePosition();
      const timelinePos = useCombatStore.getState().timelinePosition;
      const timelineSize = useCombatStore.getState().timelineSize;
      const targetPos = useTargetingStore.getState().targetHUDPosition;

      // Timeline clears PartyHUD (x <= 330) on the left and ActorConsequenceLayer (x >= 1280 - 16 - 370 = 894) on the right
      expect(timelinePos).toEqual({ x: 348, y: 74 });
      expect(timelineSize).toEqual({ width: 420, height: 210 });
      expect(timelinePos.x).toBeGreaterThan(330);
      expect(timelinePos.x + timelineSize.width).toBeLessThan(894);

      // TargetHUD default sits below PartyHUD without hitting CombatTimeline or bottom ActionBar
      expect(targetPos).toEqual({ x: 20, y: 438 });
      expect(targetPos.y).toBeGreaterThan(timelinePos.y + timelineSize.height);

      // Verify CSS layout regions for ActorConsequenceLayer, ReactionWindowPanel, and AcceptedResultNarration
      const scpCss = fs.readFileSync(path.join(__dirname, '..', 'SpellConsequencePanel.css'), 'utf8');
      expect(scpCss).toMatch(/\.actor-consequence-layer\s*\{[^}]*top:\s*76px;\s*right:\s*16px;/);
      const rwCss = fs.readFileSync(path.join(__dirname, '..', 'ReactionWindowPanel.css'), 'utf8');
      expect(rwCss).toMatch(/\.rw-overlay\s*\{[^}]*right:\s*16px;\s*bottom:\s*112px;/);
      const arnCss = fs.readFileSync(path.join(__dirname, '..', '..', 'combat', 'AcceptedResultNarration.css'), 'utf8');
      expect(arnCss).toMatch(/\.arn\s*\{[^}]*bottom:\s*112px;[^}]*z-index:\s*10020;/);

      render(<CombatTimeline />);
      const region = screen.getByRole('region', { name: 'Combat tracker' });
      expect(region.style.transform).toMatch(/translate\(348px,\s*74px\)/);
      const compactBox = region.querySelector('.combat-timeline-window-compact');
      expect(compactBox).toHaveStyle({ width: '420px', height: '210px' });
    });

    test('onFocus skips redundant bringToFront when combat-timeline is already highest zIndex', () => {
      render(<CombatTimeline />);
      const region = screen.getByRole('region', { name: 'Combat tracker' });
      const bringToFrontSpy = jest.spyOn(useWindowManagerStore.getState(), 'bringToFront');

      // Currently combat-timeline is the only (highest) registered window
      fireEvent.focus(screen.getByRole('button', { name: 'Next Turn' }));
      expect(bringToFrontSpy).not.toHaveBeenCalled();

      // Register a higher window -> focusing combat-timeline brings it to front once
      act(() => {
        useWindowManagerStore.getState().registerWindow('other-window', 'window', jest.fn());
      });
      fireEvent.focus(screen.getByRole('button', { name: 'Next Turn' }));
      expect(bringToFrontSpy).toHaveBeenCalledWith('combat-timeline');

      bringToFrontSpy.mockClear();
      fireEvent.focus(region);
      expect(bringToFrontSpy).not.toHaveBeenCalled();
    });

    test('collapsing shrinks width, keeps Next Turn clickable, ignores Escape inside select, and does not steal focus when already collapsed', () => {
      const nextTurnSpy = jest.fn();
      useCombatStore.setState({ nextTurn: nextTurnSpy });

      render(<CombatTimeline />);
      const region = screen.getByRole('region', { name: 'Combat tracker' });
      const toggleBtn = screen.getByRole('button', { name: 'Collapse combat tracker' });
      const nextTurnBtn = screen.getByRole('button', { name: 'Next Turn' });

      // Escape inside a <select> inside the tracker must not collapse
      const selectEl = region.querySelector('select');
      expect(selectEl).toBeTruthy();
      selectEl.focus();
      fireEvent.keyDown(selectEl, { key: 'Escape', bubbles: true });
      expect(screen.getByRole('button', { name: 'Collapse combat tracker' })).toHaveAttribute('aria-expanded', 'true');

      // Collapse tracker: width shrinks to <=340, height 46, Next Turn still clickable
      fireEvent.click(toggleBtn);
      const compactBox = region.querySelector('.combat-timeline-window-compact');
      expect(compactBox).toHaveClass('timeline-collapsed');
      expect(compactBox).toHaveStyle({ width: '340px', height: '46px' });

      fireEvent.click(nextTurnBtn);
      expect(nextTurnSpy).toHaveBeenCalledTimes(1);

      // Escape when already collapsed must not yank focus back to toggleRef or trigger closeTopmostWindow
      nextTurnBtn.focus();
      expect(document.activeElement).toBe(nextTurnBtn);
      fireEvent.keyDown(nextTurnBtn, { key: 'Escape', bubbles: true });
      expect(document.activeElement).toBe(nextTurnBtn);
      expect(useWindowManagerStore.getState().closeTopmostWindow()).toBe(false);
      expect(document.activeElement).toBe(nextTurnBtn);
    });
  });

  describe('ReactionWindowPanel placement, minimize, Escape, A17 polling & focus safety', () => {
    const makeOpenWindow = (overrides = {}) => ({
      windowId: 'win-1',
      epoch: 'epoch-1',
      moment: 'after_roll',
      status: 'open',
      remainingMs: 8000,
      receivedAt: performance.now(),
      reactor: { kind: 'character', roomId: 'room-1', mapId: 'map-1', tokenId: 'pc-1', instanceId: 'i-1' },
      intents: [],
      ...overrides
    });

    beforeEach(() => {
      resetBootstrapGateForTests();
      activatePrivateScope({ scopeKind: 'user', scopeId: 'u-1' });
      useAuthStore.setState({ user: { uid: 'u-1' } });
      useCharacterStore.setState({ currentCharacterId: 'char-1' });
      useGameStore.setState({
        isGMMode: false,
        multiplayerRoom: { id: 'room-1' },
        multiplayerSocket: { connected: true, on: jest.fn(), off: jest.fn(), emit: jest.fn() }
      });
      jest.spyOn(reactionWindowService, 'bindReactionWindows').mockReturnValue(() => {});
      jest.spyOn(reactionWindowService, 'refreshReactionWindows').mockResolvedValue({ success: true });
      useReactionWindowStore.setState({
        principal: reactionWindowService.reactionPrincipal(),
        epoch: 'epoch-1',
        sequence: 1,
        windows: [makeOpenWindow()],
        pending: null,
        interrupted: [],
        status: '',
        narration: { current: null }
      });
    });

    test('CSS keeps z-index 10100 and bottom-right placement; Minimize/Expand and Escape minimize work', () => {
      const css = fs.readFileSync(path.join(__dirname, '..', 'ReactionWindowPanel.css'), 'utf8');
      expect(css).toMatch(/\.rw-overlay[^}]*z-index:\s*10100/);
      expect(css).toMatch(/\.rw-overlay[^}]*right:\s*16px;\s*bottom:\s*112px;/);

      render(<ReactionWindowHost />);
      const panel = screen.getByRole('region', { name: 'Private declaration collection' });
      const toggle = screen.getByRole('button', { name: 'Minimize' });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(panel).not.toHaveClass('rw-minimized');

      // Click Minimize -> Expand reaction
      fireEvent.click(toggle);
      expect(panel).toHaveClass('rw-minimized');
      expect(screen.getByRole('button', { name: 'Expand reaction' })).toHaveAttribute('aria-expanded', 'false');

      // Click Expand -> back open
      fireEvent.click(screen.getByRole('button', { name: 'Expand reaction' }));
      expect(panel).not.toHaveClass('rw-minimized');

      // Escape inside panel minimizes and stops propagation
      const parentKeyDown = jest.fn();
      window.addEventListener('keydown', parentKeyDown);
      try {
        const cardInput = screen.getByLabelText('Card ID or GM-agreed reference');
        fireEvent.keyDown(cardInput, { key: 'Escape', bubbles: true, cancelable: true });
        expect(panel).toHaveClass('rw-minimized');
        expect(parentKeyDown).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', parentKeyDown);
      }
    });

    test('A17 cutoff polling calls refreshReactionWindows repeatedly after expiry until closed', () => {
      jest.useFakeTimers();
      useReactionWindowStore.setState({
        windows: [makeOpenWindow({ remainingMs: 8000, receivedAt: performance.now() })]
      });

      render(<ReactionWindowHost />);
      expect(reactionWindowService.refreshReactionWindows).not.toHaveBeenCalled();

      act(() => {
        jest.advanceTimersByTime(8100);
      });
      const callsAtExpiry = reactionWindowService.refreshReactionWindows.mock.calls.length;
      expect(callsAtExpiry).toBeGreaterThanOrEqual(1);

      act(() => {
        jest.advanceTimersByTime(1200);
      });
      expect(reactionWindowService.refreshReactionWindows.mock.calls.length).toBeGreaterThanOrEqual(callsAtExpiry + 3);

      const callsBeforeClose = reactionWindowService.refreshReactionWindows.mock.calls.length;
      act(() => {
        useReactionWindowStore.setState({ windows: [makeOpenWindow({ status: 'closed', remainingMs: 0 })] });
      });
      act(() => {
        jest.advanceTimersByTime(1200);
      });
      expect(reactionWindowService.refreshReactionWindows.mock.calls.length).toBe(callsBeforeClose);
    });

    test('suppresses .rw-disconnected during idle disconnect when windows and pending are empty', () => {
      useGameStore.setState({
        multiplayerSocket: { connected: false, on: jest.fn(), off: jest.fn(), emit: jest.fn() }
      });
      useReactionWindowStore.setState({
        principal: reactionWindowService.reactionPrincipal(),
        windows: [],
        pending: null
      });

      const { container } = render(<ReactionWindowHost />);
      expect(container.ownerDocument.querySelector('.rw-disconnected')).toBeNull();
    });

    test('OwnerIntent does not steal focus from an already-focused input elsewhere', () => {
      const externalInput = document.createElement('input');
      externalInput.setAttribute('aria-label', 'External spell note');
      document.body.appendChild(externalInput);
      externalInput.focus();
      expect(document.activeElement).toBe(externalInput);

      try {
        render(<ReactionWindowHost />);
        expect(screen.getByLabelText('Card ID or GM-agreed reference')).toBeInTheDocument();
        expect(document.activeElement).toBe(externalInput);
      } finally {
        externalInput.remove();
      }
    });

    test('OwnerIntent moves focus to minimize toggle when window expires while form is focused', () => {
      jest.useFakeTimers();
      useReactionWindowStore.setState({
        windows: [makeOpenWindow({ remainingMs: 8000, receivedAt: performance.now() })]
      });

      render(<ReactionWindowHost />);
      const cardInput = screen.getByLabelText('Card ID or GM-agreed reference');
      cardInput.focus();
      expect(document.activeElement).toBe(cardInput);

      act(() => {
        jest.advanceTimersByTime(8100);
      });

      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Minimize' }));
    });
  });

  describe('ActorConsequenceLayer Escape guard', () => {
    test('ignores Escape dispatched from a nested select control', () => {
      render(
        <div className="party-hud-frames">
          <ActorConsequenceLayer>
            <label>
              Adjudication option
              <select aria-label="Adjudication option" defaultValue="hold">
                <option value="hold">Hold</option>
                <option value="apply">Apply</option>
              </select>
            </label>
          </ActorConsequenceLayer>
        </div>
      );

      const toggleBtn = screen.getByRole('button', { name: 'Hide combat adjudication' });
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');

      const selectEl = screen.getByLabelText('Adjudication option');
      selectEl.focus();
      fireEvent.keyDown(selectEl, { key: 'Escape', bubbles: true, cancelable: true });

      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      expect(selectEl.closest('.actor-consequence-layer')).not.toHaveClass('acl-collapsed');
    });
  });

  describe('Navigation Space and Escape guards', () => {
    beforeEach(() => {
      useGameStore.setState({
        isGMMode: true,
        activeSceneMode: 'tactical',
        cameraX: 0,
        cameraY: 0,
        gridSize: 50,
        gridOffsetX: 0,
        gridOffsetY: 0
      });
    });

    test('does not swallow Space on a focused button and does not open Exit Confirm when .unified-context-menu is mounted', async () => {
      render(
        <Suspense fallback={<div>Loading...</div>}>
          <Navigation onReturnToLanding={jest.fn()} />
        </Suspense>
      );

      await screen.findByTitle(/Return to Main Menu/i, {}, { timeout: 8000 });

      const externalBtn = document.createElement('button');
      externalBtn.textContent = 'Trigger ability';
      document.body.appendChild(externalBtn);
      externalBtn.focus();

      const menuEl = document.createElement('div');
      menuEl.className = 'unified-context-menu';
      menuEl.textContent = 'Context menu';
      document.body.appendChild(menuEl);

      try {
        const spaceEvent = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
        await act(async () => {
          externalBtn.dispatchEvent(spaceEvent);
        });
        expect(spaceEvent.defaultPrevented).toBe(false);

        await act(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        expect(screen.queryByRole('dialog')).toBeNull();

        // Remove context menu, then dynamically register a window after Navigation mounted:
        // dynamic windows.size > 0 check must still block Exit Confirm
        menuEl.remove();
        act(() => {
          useWindowManagerStore.getState().registerWindow('dynamic-win', 'window', jest.fn());
        });
        await act(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        expect(screen.queryByRole('dialog')).toBeNull();
      } finally {
        externalBtn.remove();
        menuEl.remove();
      }
    });
  });

  describe('MythrillWindow clamping and button mousedown raise', () => {
    test('clamps initial window size to viewport and brings background window to front on button mousedown', () => {
      setViewportSize(1280, 720);
      const bringToFrontSpy = jest.spyOn(useWindowManagerStore.getState(), 'bringToFront');

      render(
        <MythrillWindow
          isOpen={true}
          title="Oversized Window"
          defaultSize={{ width: 1600, height: 900 }}
          defaultPosition={{ x: 900, y: 500 }}
          onClose={jest.fn()}
        >
          <button type="button">Inner action</button>
        </MythrillWindow>
      );

      const dialog = screen.getByRole('dialog', { name: 'Oversized Window' });
      expect(dialog).toHaveStyle({ width: '1256px', height: '656px' });

      bringToFrontSpy.mockClear();
      fireEvent.mouseDown(screen.getByRole('button', { name: 'Inner action' }));
      expect(bringToFrontSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('CreatureToken fallback stats for synced tokens without local template', () => {
    test('renders .creature-token without token.stats or local library entry and hides hidden tokens from non-GM', () => {
      const ashclawToken = {
        id: 'enemy-ashclaw',
        creatureId: 'gm-only-ashclaw-marauder',
        name: 'Ashclaw Marauder',
        size: 'medium',
        position: { x: 225, y: 125 },
        state: { customName: 'Ashclaw Marauder', currentHp: 60, maxHp: 60, hiddenFromPlayers: false, conditions: [] }
      };
      const veiledToken = {
        id: 'enemy-veiled',
        creatureId: 'gm-only-veiled-lurker',
        name: 'Veiled Lurker',
        size: 'medium',
        position: { x: 325, y: 175 },
        state: { customName: 'Veiled Lurker', currentHp: 35, maxHp: 35, hiddenFromPlayers: true, conditions: [] }
      };

      useCreatureStore.setState({
        creatures: [],
        tokens: [ashclawToken, veiledToken],
        creatureTokens: [ashclawToken, veiledToken]
      });
      useGameStore.setState({
        isGMMode: false,
        isInMultiplayer: true,
        gridSize: 50,
        cameraX: 125,
        cameraY: 125,
        zoomLevel: 1,
        playerZoom: 1,
        dynamicFogEnabled: false
      });
      createGridSystem(useGameStore);

      const { container, rerender } = render(
        <>
          <CreatureToken tokenId="enemy-ashclaw" position={{ x: 225, y: 125 }} />
          <CreatureToken tokenId="enemy-veiled" position={{ x: 325, y: 175 }} />
        </>
      );

      expect(container.querySelectorAll('.creature-token')).toHaveLength(1);
      expect(container.querySelector('.creature-token').textContent).toContain('Ashclaw Marauder');

      act(() => {
        useGameStore.setState({ isGMMode: true });
      });
      rerender(
        <>
          <CreatureToken tokenId="enemy-ashclaw" position={{ x: 225, y: 125 }} />
          <CreatureToken tokenId="enemy-veiled" position={{ x: 325, y: 175 }} />
        </>
      );
      expect(container.querySelectorAll('.creature-token')).toHaveLength(2);
    });
  });
});
