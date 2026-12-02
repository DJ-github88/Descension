/** B29 follow-up: a player's Action Bar slot shows the admitted revision it is saved on,
 * offers the current admitted version after a GM replacement/withdrawal, and never hides
 * the old binding behind an automatic cast. */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ActionBar from '../ActionBar';
import { registerStore } from '../../../store/storeRegistry';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';

const ROOM = 'room-p9';
const DEF = '2179f6c4-4cd0-4713-b4ca-6fbcfc576203';
let mockActionSlots = Array(12).fill(null);
const mockUpdateSlot = jest.fn((index, item) => {
  mockActionSlots = [...mockActionSlots];
  mockActionSlots[index] = item;
});
const mockCharacter = {
  updateResource: jest.fn(), gainClassResource: jest.fn(), consumeClassResource: jest.fn(), updateClassResource: jest.fn(), updateTempResource: jest.fn(),
  class: 'Martyr', name: 'Ilse', currentCharacterId: 'ilse', id: 'ilse', level: 3, experience: 0,
  stats: { strength: 10, agility: 10, constitution: 14, intelligence: 10, spirit: 14, charisma: 12 },
  health: { current: 24, max: 40 }, mana: { current: 20, max: 20 }, actionPoints: { current: 4, max: 4 }, tempHealth: 6, tempMana: 0, tempActionPoints: 0
};
const mockGame = { setCooldown: jest.fn(), clearCooldown: jest.fn(), clearAllCooldowns: jest.fn(), restoreCooldowns: jest.fn(), activeCooldowns: [],
  currentPlayer: { id: 'player-1', name: 'Ilse' }, isInMultiplayer: true, multiplayerRoom: { id: ROOM }, multiplayerSocket: { emit: jest.fn(), connected: true } };

jest.mock('../../../contexts/RoomContext', () => ({ useRoomContext: () => ({ currentRoomId: 'room-p9' }) }));
jest.mock('../../../hooks/useActionBarPersistence', () => ({
  useActionBarPersistence: () => ({ actionSlots: mockActionSlots, updateSlot: mockUpdateSlot, clearSlot: jest.fn(), updateActionSlots: jest.fn(), isLoading: false })
}));
jest.mock('../../../store/inventoryStore', () => { const s = { items: [], removeItem: jest.fn() }; const h = sel => sel(s); h.getState = () => s; h.subscribe = () => () => {}; return { __esModule: true, default: h }; });
jest.mock('../../../store/conditionStore', () => { const s = { addCondition: jest.fn() }; const h = sel => sel(s); h.getState = () => s; h.subscribe = () => () => {}; return { __esModule: true, default: h }; });
jest.mock('../../../store/characterStore', () => {
  const h = sel => (sel ? sel(mockCharacter) : mockCharacter); h.getState = () => mockCharacter; h.subscribe = () => () => {};
  return { __esModule: true, default: h };
});
jest.mock('../../../store/combatStore', () => {
  const s = { isInCombat: false, getCurrentCombatant: () => null, round: 1, currentTurnIndex: 0, turnOrder: [] };
  const h = sel => (sel ? sel(s) : s); h.getState = () => s; h.subscribe = () => () => {}; return { __esModule: true, default: h };
});
jest.mock('../../../store/gameStore', () => { const h = sel => (sel ? sel(mockGame) : mockGame); h.getState = () => mockGame; h.subscribe = () => () => {}; return { __esModule: true, default: h }; });
jest.mock('../../spellcrafting-wizard/context/SpellLibraryContext', () => ({ useSpellLibrary: () => ({ spells: [] }) }));
jest.mock('../../../utils/assetManager', () => ({ getIconUrl: i => `icon:${i}`, getCustomIconUrl: i => `icon:${i}`, getAbilityIconUrl: i => `icon:${i}` }));
jest.mock('../HotkeyAssignmentPopup', () => function MockHotkey() { return null; });
jest.mock('../../../store/partyStore', () => ({ __esModule: true, default: { getState: () => ({ partyMembers: [] }) } }));
jest.mock('../CooldownAdjustmentMenu', () => function MockCooldown() { return null; });
jest.mock('../ExperienceBar', () => function MockExpBar() { return null; });

const entry = (version, { revoked = false } = {}) => ({
  definitionRef: { roomId: ROOM, definitionId: DEF, definitionVersion: version, definitionHash: String(version).padStart(64, 'b') },
  canonicalDefinition: { name: 'Penitent Reckoning', binding: { classId: 'martyr' } },
  descriptor: { price: { ap: 0, mana: version === 1 ? 2 : 3 } },
  revoked
});
const savedSlot = (version = 1) => ({
  type: 'spell', id: 'penitent-reckoning-shared', name: 'Penitent Reckoning', icon: 'spell_holy_searinglight',
  authoredDefinitionId: DEF, authoredDefinitionVersion: version, cooldown: 0, maxCooldown: 0
});

beforeEach(() => {
  const hookOf = state => { const hook = selector => (selector ? selector(state) : state); hook.getState = () => state; hook.setState = () => {}; hook.subscribe = () => () => {}; return hook; };
  registerStore('characterStore', require('../../../store/characterStore').default);
  registerStore('gameStore', require('../../../store/gameStore').default);
  registerStore('chatStore', hookOf({ notifications: { combat: [] }, addNotification: jest.fn() }));
  mockActionSlots = Array(12).fill(null);
  mockActionSlots[0] = savedSlot(1);
  mockUpdateSlot.mockClear();
  useSpellConsequenceStore.setState({ owner: null, ownerStatus: null, authoredRoomId: ROOM, authoredEntries: [entry(1)], registryRevision: 1 });
});

test('a replaced admitted version marks the slot and the player can select the current version', () => {
  useSpellConsequenceStore.setState({ authoredEntries: [entry(2), entry(1)], registryRevision: 2 });
  const { rerender } = render(<ActionBar />);
  const notice = screen.getByRole('status', { name: /Needs attention.*newer admitted version 2/i });
  expect(notice).toBeInTheDocument();
  const select = screen.getByRole('button', { name: /Select currently admitted version 2 of Penitent Reckoning/i });
  fireEvent.click(select);
  expect(mockUpdateSlot).toHaveBeenCalledWith(0, expect.objectContaining({
    authoredDefinitionVersion: 2,
    authoredDefinitionHash: String(2).padStart(64, 'b'),
    admittedDefinitionId: `authored:${DEF}:2:${String(2).padStart(64, 'b')}`
  }));
  // The real persistence hook publishes the updated slot; the mock hook has no state of its own.
  mockActionSlots[0] = mockUpdateSlot.mock.calls[0][1];
  rerender(<ActionBar />);
  expect(screen.queryByRole('status', { name: /Needs attention/i })).toBeNull();
});

test('a withdrawn saved version with no current admission asks for GM action', () => {
  mockActionSlots[0] = savedSlot(1);
  useSpellConsequenceStore.setState({ authoredEntries: [entry(1, { revoked: true })], registryRevision: 3 });
  render(<ActionBar />);
  expect(screen.getByRole('status', { name: /Needs attention.*admission withdrawn.*ask the GM/i })).toBeInTheDocument();
  expect(screen.getByText('Withdrawn')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Select currently admitted version/i })).toBeNull();
});

test('a live registry refresh updates the same slot without a reload', () => {
  const { rerender } = render(<ActionBar />);
  expect(screen.queryByRole('status', { name: /Needs attention/i })).toBeNull();
  act(() => {
    useSpellConsequenceStore.setState({ authoredEntries: [entry(2), entry(1, { revoked: true })], registryRevision: 4 });
  });
  rerender(<ActionBar />);
  expect(screen.getByRole('button', { name: /Select currently admitted version 2 of Penitent Reckoning/i })).toBeInTheDocument();
});
