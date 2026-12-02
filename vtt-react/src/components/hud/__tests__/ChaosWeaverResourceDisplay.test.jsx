import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ChaosWeaverResourceDisplay from '../ChaosWeaverResourceDisplay';
import { createTileState } from '../../../data/classes/chaosWeaverRules';
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';

const tileState = (overrides = {}) => ({ ...createTileState(), ...overrides });

const pending = {
  actionId: 'action-1',
  spellId: 'cr1_chaos_weaver_second_possibility',
  sourceLabel: 'T1 Second',
  targetLabel: 'goblin',
  primaryTileIds: ['S1', 'F1'],
  continuationTileId: 'M1',
  mapping: {
    order: ['S1', 'F1'],
    dice: 'd6',
    rule: 'two-ids-d6-1-3-4-6',
    entries: [
      { tileId: 'S1', faces: [1, 2, 3] },
      { tileId: 'F1', faces: [4, 5, 6] }
    ]
  },
  selectedTileId: 'S1',
  recordedFaces: [2],
  phase: 'continuation-pending'
};

const anomaly = {
  actionId: 'action-1',
  spellId: 'cr1_chaos_weaver_unsteady_ground',
  sourceLabel: 'Unsteady Ground',
  tileIds: ['M1', 'F1'],
  centerLabel: 'doorway',
  radiusFeet: 5,
  placementRangeFeet: 30,
  trigger: 'first-enemy-original-voluntary-entry',
  createdOwnTurn: 1,
  expiresEndOwnTurn: 3,
  profile: null
};

const mixedTiles = () =>
  tileState({ available: ['S1', 'S2', 'M1', 'M2'], committed: ['F1'], bound: [], spent: ['F2'] });

beforeEach(() => {
  jest.restoreAllMocks();
  useGameStore.setState({ isInMultiplayer: false, isGMMode: false, multiplayerRoom: null });
  useAuthStore.setState({ user: null });
  useCharacterStore.setState({ currentCharacterId: null, class: 'Chaos Weaver', classResource: null });
  useCharacterTokenStore.setState({ characterTokens: [] });
  useSpellConsequenceStore.setState({ authoredEntries: [], authoredRoomId: null, registryRevision: 0 });
});

afterEach(() => {
  cleanup();
});

// =========================================================================
// 1. Legacy standalone 6-tile rehearsal preservation
// =========================================================================

test('renders six tokens in four zone lanes with counts and summary text', () => {
  render(<ChaosWeaverResourceDisplay tiles={mixedTiles()} />);
  const group = screen.getByRole('group', { name: /Chaos Weaver tiles/ });
  expect(group).toHaveAttribute('data-cw-resource-display', 'true');
  expect(group.getAttribute('aria-label')).toContain('Six tiles: 4 available, 1 committed, 0 bound, 1 spent');
  ['S1', 'S2', 'M1', 'M2', 'F1', 'F2'].forEach((tileId) => {
    expect(document.querySelector(`[data-tile-id="${tileId}"]`)).toBeTruthy();
  });
  expect(document.querySelector('[data-tile-id="F1"]')).toHaveAttribute('data-zone', 'committed');
  expect(document.querySelector('[data-tile-id="F2"]')).toHaveAttribute('data-zone', 'spent');
  ['Available', 'Committed', 'Bound', 'Spent'].forEach((label) => {
    expect(group.textContent).toContain(label);
  });
});

test('without a handler tokens are images and inspect buttons are disabled', () => {
  render(<ChaosWeaverResourceDisplay tiles={mixedTiles()} />);
  expect(document.querySelector('[data-tile-id="S1"]')).toHaveAttribute('role', 'img');
  expect(screen.getByRole('button', { name: 'Inspect tiles' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Inspect draw' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Inspect anomaly' })).toBeDisabled();
});

test('tokens are keyboard buttons and root Escape clears the inspection', () => {
  const onInspect = jest.fn();
  render(<ChaosWeaverResourceDisplay tiles={mixedTiles()} onInspect={onInspect} />);
  const token = screen.getByRole('button', { name: /^S1/ });
  fireEvent.click(token);
  expect(onInspect).toHaveBeenCalledWith('S1');
  fireEvent.keyDown(token, { key: 'Enter' });
  expect(onInspect).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(screen.getByRole('group'), { key: 'Escape' });
  expect(onInspect).toHaveBeenLastCalledWith(null);
});

test('pending continuation and anomaly lines render with both inspect targets enabled', () => {
  const onInspect = jest.fn();
  render(
    <ChaosWeaverResourceDisplay
      tiles={tileState({ available: ['S2', 'M2', 'F2'], committed: ['S1', 'F1', 'M1'], bound: [], spent: [] })}
      pending={pending}
      anomaly={anomaly}
      onInspect={onInspect}
    />
  );
  expect(screen.getByText(/Face 2 . S1 recorded; M1 reserved/)).toBeTruthy();
  expect(screen.getByText(/Anomaly: M1\+F1 bound/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Inspect draw' }));
  expect(onInspect).toHaveBeenCalledWith('pending');
  fireEvent.click(screen.getByRole('button', { name: 'Inspect anomaly' }));
  expect(onInspect).toHaveBeenCalledWith('anomaly');
});

test('a deterministic face-recorded pending with no recorded faces renders without inventing a face', () => {
  const deterministic = {
    ...pending,
    continuationTileId: null,
    selectedTileId: null,
    recordedFaces: null,
    phase: 'face-recorded',
    mapping: { order: ['S1', 'F1'], dice: null, rule: 'deterministic-no-sample', entries: [] }
  };
  render(
    <ChaosWeaverResourceDisplay
      tiles={tileState({ available: ['S2', 'M2', 'F2'], committed: ['S1', 'F1', 'M1'], bound: [], spent: [] })}
      pending={deterministic}
    />
  );
  expect(screen.getByText(/Deterministic result S1\+F1 recorded/)).toBeTruthy();
  expect(screen.queryByText(/Face \d/)).toBeNull();
});

test('an invalid tile state renders the brick fallback note instead of tokens', () => {
  const invalid = tileState({ available: ['S1', 'S1', 'M1', 'M2', 'F1', 'F2'] });
  render(<ChaosWeaverResourceDisplay tiles={invalid} />);
  const note = screen.getByRole('note');
  expect(note).toHaveAttribute('data-cw-invalid', 'true');
  expect(note.textContent).toMatch(/Tile state invalid/);
  expect(document.querySelector('[data-tile-id]')).toBeNull();
});

test('a locked reason renders as a status note', () => {
  render(
    <ChaosWeaverResourceDisplay
      tiles={mixedTiles()}
      disabledReason="A draw is locked: no Fold, rest or native exchange until it settles or is voided."
    />
  );
  expect(screen.getByRole('status')).toHaveTextContent('A draw is locked');
});

// =========================================================================
// 2. Calm Die + Coin HUD, ClassTip, Portal Menu & Offline Shift Simulator
// =========================================================================

test('renders calm die+coin SVG, Mayhem pill, ±1 indicator, and ClassTip via hover, focus, and ? button', () => {
  const { container } = render(
    <ChaosWeaverResourceDisplay resource={{ type: 'chaos-weaver-mayhem', mayhem: 2 }} isOwner />
  );

  const svg = container.querySelector('svg.cw-calm-bar-svg');
  expect(svg).toBeInTheDocument();
  expect(svg.querySelector('filter')).toBeNull();
  expect(svg.getAttribute('aria-label')).toContain('die d?');
  expect(svg.getAttribute('aria-label')).toContain('50/50 fair coin');
  expect(svg.getAttribute('aria-label')).toContain('Mayhem 2');
  expect(svg.getAttribute('aria-label')).toContain('±1');
  expect(screen.getByText('Mayhem 2')).toBeInTheDocument();
  expect(screen.getByText(/d\? · ±1/)).toBeInTheDocument();

  // Hover opens ClassTip tooltip
  const trigger = screen.getByRole('button', { name: /Chaos Weaver.*open menu/i });
  fireEvent.mouseEnter(trigger);
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip).toHaveTextContent('Chaos Weaver');
  expect(tooltip).toHaveTextContent(/How it works/i);
  expect(tooltip).toHaveTextContent(/Mayhem: 2/);

  fireEvent.mouseLeave(trigger);
  expect(screen.queryByRole('tooltip')).toBeNull();

  // Focus opens ClassTip tooltip, blur closes it
  fireEvent.focus(trigger);
  expect(screen.getByRole('tooltip')).toBeInTheDocument();
  fireEvent.blur(trigger);
  expect(screen.queryByRole('tooltip')).toBeNull();

  // ? button pins tooltip until clicked again
  const infoBtn = screen.getByRole('button', { name: 'Chaos Weaver info' });
  fireEvent.click(infoBtn);
  expect(screen.getByRole('tooltip')).toBeInTheDocument();
  fireEvent.click(infoBtn);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

test('portal click menu opens with all four sections and Escape closes menu and restores trigger focus', () => {
  render(<ChaosWeaverResourceDisplay resource={{ current: 0, max: 0 }} isOwner />);
  const trigger = screen.getByRole('button', { name: /Chaos Weaver.*open menu/i });
  act(() => {
    trigger.focus();
  });
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog', { name: 'Chaos Weaver Menu' });
  expect(dialog).toBeInTheDocument();
  expect(within(dialog).getByText('Admitted Fair-Die & Fair-Coin Spells')).toBeInTheDocument();
  expect(within(dialog).getByText('Offline Post-Reveal Shift Simulator')).toBeInTheDocument();
  expect(within(dialog).getByText('Live Combat Automation')).toBeInTheDocument();
  expect(within(dialog).getByText('Saved Legacy 6-Tile Rehearsal')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Settle Post-Reveal Shift (Combat)' })).toBeDisabled();
  expect(within(dialog).getByText(/Withheld — awaiting D-CW1..D-CW9/)).toBeInTheDocument();

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Chaos Weaver Menu' })).toBeNull();
  expect(trigger).toHaveFocus();
});

test('offline simulator shows non-monotone #1..#6 table, rolls 1d6, adjusts Mayhem, and clamps ±1 shifts without wrapping', () => {
  const propResource = { current: 0, max: 0, mayhem: 0 };
  const snapshot = JSON.stringify(propResource);

  render(<ChaosWeaverResourceDisplay resource={propResource} isOwner />);
  fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));

  const table = screen.getByRole('list', { name: 'Non-monotone outcome shift table' });
  const rows = within(table).getAllByRole('listitem');
  expect(rows).toHaveLength(6);
  // Non-monotone check: #2 is a 0-damage Ward while #3 is peak 2d8 damage and #5 is healing
  expect(rows[1].textContent).toContain('0 damage');
  expect(rows[2].textContent).toContain('2d8 wyrd damage');
  expect(rows[4].textContent).toContain('healing');

  // Roll #1 (Math.random() = 0 -> face 1)
  const mathSpy = jest.spyOn(Math, 'random').mockReturnValue(0);
  fireEvent.click(screen.getByRole('button', { name: 'Roll Outcome (1d6)' }));
  expect(screen.getByText('#1 · ±1')).toBeInTheDocument();

  // Add Mayhem (+1 twice -> 2), then confirm Shift -1 cannot wrap #1 -> #6
  fireEvent.click(screen.getByRole('button', { name: '+1 Mayhem' }));
  fireEvent.click(screen.getByRole('button', { name: '+1 Mayhem' }));
  expect(screen.getByText('Mayhem 2')).toBeInTheDocument();
  const shiftDownBtn = screen.getByRole('button', { name: 'Shift -1 (1 Mayhem)' });
  const shiftUpBtn = screen.getByRole('button', { name: 'Shift +1 (1 Mayhem)' });
  expect(shiftDownBtn).toBeDisabled();
  expect(shiftUpBtn).toBeEnabled();

  // Shift +1 from #1 -> #2, spends 1 Mayhem
  fireEvent.click(shiftUpBtn);
  expect(screen.getByText('#2 · ±1 (+1)')).toBeInTheDocument();
  expect(screen.getByText('Mayhem 1')).toBeInTheDocument();

  // Shift -1 back to #1 -> #1, spends 1 Mayhem (0 left)
  fireEvent.click(screen.getByRole('button', { name: 'Shift -1 (1 Mayhem)' }));
  expect(screen.getByText('#1 · ±1')).toBeInTheDocument();
  expect(screen.getByText('Mayhem 0')).toBeInTheDocument();

  // Roll #6 (Math.random() = 0.99 -> face 6) and give 1 Mayhem -> Shift +1 cannot wrap #6 -> #1
  mathSpy.mockReturnValue(0.99);
  fireEvent.click(screen.getByRole('button', { name: 'Roll Outcome (1d6)' }));
  fireEvent.click(screen.getByRole('button', { name: '+1 Mayhem' }));
  expect(screen.getByRole('button', { name: 'Shift +1 (1 Mayhem)' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Shift -1 (1 Mayhem)' })).toBeEnabled();

  // -1 Mayhem and Zero Mayhem controls
  fireEvent.click(screen.getByRole('button', { name: '+1 Mayhem' }));
  expect(screen.getByText('Mayhem 2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '-1 Mayhem' }));
  expect(screen.getByText('Mayhem 1')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Zero Mayhem' }));
  expect(screen.getByText('Mayhem 0')).toBeInTheDocument();

  // Prop object never mutated
  expect(JSON.stringify(propResource)).toBe(snapshot);
});

test('in multiplayer, ALL simulator mutations and live shift settlement are disabled with Withheld — awaiting D-CW1..D-CW9', () => {
  useGameStore.setState({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'room-cw' } });
  useAuthStore.setState({ user: { uid: 'owner-1' } });
  useCharacterStore.setState({ currentCharacterId: 'cw-1', class: 'Chaos Weaver' });
  useCharacterTokenStore.setState({
    characterTokens: [{
      id: 'pc-1',
      mapId: 'm',
      ownerUserId: 'owner-1',
      character: { id: 'cw-1', class: 'Chaos Weaver', classResource: { type: 'chaos-weaver-mayhem', current: 3, max: 10 } },
      state: { actorContract: { kind: 'character', roomId: 'room-cw', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1', ownerUid: 'owner-1', characterId: 'cw-1', primary: true, revision: 1 } }
    }]
  });

  render(<ChaosWeaverResourceDisplay resource={{ current: 0, max: 0 }} isOwner />);
  fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));

  [
    'Roll Outcome (1d6)',
    'Shift -1 (1 Mayhem)',
    'Shift +1 (1 Mayhem)',
    '+1 Mayhem',
    '-1 Mayhem',
    'Zero Mayhem',
    'Settle Post-Reveal Shift (Combat)'
  ].forEach((name) => {
    expect(screen.getByRole('button', { name })).toBeDisabled();
  });
  expect(screen.getAllByText(/Withheld — awaiting D-CW1\.\.D-CW9/).length).toBeGreaterThanOrEqual(2);
});

test('conceals Chaos Weaver state cleanly (Hidden) for an unrelated observer when the actor token is hidden', () => {
  useGameStore.setState({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'room-cw' } });
  useAuthStore.setState({ user: { uid: 'observer-99' } });
  useCharacterTokenStore.setState({
    characterTokens: [{
      id: 'pc-1',
      mapId: 'm',
      ownerUserId: 'owner-1',
      character: { id: 'cw-1', class: 'Chaos Weaver', classResource: { type: 'chaos-weaver-mayhem', current: 5, naturalRoll: 4 } },
      state: {
        hiddenFromPlayers: true,
        actorContract: { kind: 'character', roomId: 'room-cw', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1', ownerUid: 'owner-1', characterId: 'cw-1', primary: true, revision: 1 }
      }
    }]
  });

  const { container } = render(
    <ChaosWeaverResourceDisplay
      resource={{ type: 'chaos-weaver-mayhem', mayhem: 5, tiles: mixedTiles() }}
      isOwner={false}
      ownerUid="owner-1"
      characterId="cw-1"
      tokenId="pc-1"
    />
  );

  expect(screen.getByText('Hidden')).toBeInTheDocument();
  expect(container.innerHTML).not.toContain('Mayhem 5');
  expect(container.innerHTML).not.toContain('S1');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*Hidden/i }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
