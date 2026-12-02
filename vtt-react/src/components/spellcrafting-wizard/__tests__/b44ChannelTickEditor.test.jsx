/**
 * MYTHRILL B44 | Step 8 per-tick channel formula editor.
 *
 * Proves the canonical save shape from docs/CHANNELED_SPELL_CONTRACT.md:
 *   channelingConfig.perRoundFormulas.dot_damage = [
 *     { round: 1, formula: '1d4' }, { round: 2, formula: '1d6' }, { round: 3, formula: '2d6+1' }
 *   ]
 *
 * The authored sequence must survive Step 8 -> Step 10 Review -> save ->
 * export/import -> library import -> reopen -> update, and the legacy flat
 * single-formula channel must round-trip byte-identically.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellwizardApp from '../SpellwizardApp';
import {
  SpellLibraryProvider,
  useSpellLibrary,
  useSpellLibraryDispatch,
  libraryActionCreators
} from '../context/SpellLibraryContext';
import { SpellWizardProvider } from '../context/spellWizardContext';
import { CreatureLibraryProvider } from '../../creature-wizard/context/CreatureLibraryContext.js';
import useSpellbookStore from '../../../store/spellbookStore';
import { showConfirm } from '../../../utils/dialogService';
import { definitionFromWizard, CHANNELED_CAPABILITY } from '../../../services/authoredAbility';
import { serializeSpell, deserializeSpell } from '../core/utils/spellSerializer';

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
  Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
}

if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = function (type) {
    if (type !== '2d') return null;
    return {
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      save: () => {},
      restore: () => {},
      translate: () => {},
      scale: () => {},
      fillText: () => {},
      measureText: () => ({ width: 0 }),
      setLineDash: () => {}
    };
  };
}

let mockPersisted = null;
jest.mock('../../../persistence/spellLibraryScopedStorage', () => ({
  loadSpellLibraryData: () => mockPersisted,
  saveSpellLibraryData: (data) => { mockPersisted = JSON.parse(JSON.stringify(data)); },
  loadCustomSpells: () => [],
  saveCustomSpells: () => {},
  loadDeletedSpellIds: () => [],
  saveDeletedSpellIds: () => {}
}));
jest.mock('../../../services/firebase/userSpellService', () => ({
  loadUserSpells: () => Promise.resolve([])
}));
jest.mock('../../../utils/assetManager', () => ({
  getIconUrl: () => 'test-icon.png',
  getAbilityIconUrl: () => 'test-icon.png',
  getCustomIconUrl: () => 'fallback-icon.png',
  getCreatureTokenIconUrl: () => 'test-icon.png'
}));
jest.mock('../../../utils/dialogService', () => ({
  showConfirm: jest.fn(),
  showAlert: () => Promise.resolve(true),
  showPrompt: () => Promise.resolve(null)
}));
jest.mock('../../../store/characterStore', () => {
  const state = { characters: [], currentCharacterId: null, activeCharacterId: null, currentCharacter: null };
  const useCharacterStore = (selector) => (typeof selector === 'function' ? selector(state) : state);
  useCharacterStore.getState = () => state;
  return { __esModule: true, default: useCharacterStore };
});
jest.mock('../../../store/authStore', () => ({
  __esModule: true,
  default: () => ({ user: { uid: 'channel-tick-author' } })
}));

const clone = (value) => JSON.parse(JSON.stringify(value));
let libraryApi = null;

function Probes() {
  const state = useSpellLibrary();
  const dispatch = useSpellLibraryDispatch();
  libraryApi = { state, dispatch };
  return null;
}

const mountWizard = () => render(
  <CreatureLibraryProvider>
    <SpellLibraryProvider>
      <SpellWizardProvider>
        <SpellwizardApp hideHeader={true} />
        <Probes />
      </SpellWizardProvider>
    </SpellLibraryProvider>
  </CreatureLibraryProvider>
);

const seedEmpty = () => {
  mockPersisted = {
    version: 1,
    lastSaved: new Date().toISOString(),
    data: {
      categories: [{ id: 'uncategorized', name: 'Uncategorized', spellIds: [] }],
      spells: [],
      collections: [],
      selectedSpell: null
    }
  };
};

async function clickStep(stepName) {
  const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
  const btn = within(nav).getByRole('button', { name: new RegExp(stepName, 'i') });
  await act(async () => { fireEvent.click(btn); });
  await waitFor(() => expect(btn).toHaveAttribute('aria-current', 'step'));
}

async function fillBasicInfo(name, description) {
  await act(async () => {
    fireEvent.change(screen.getByPlaceholderText('Enter a name for your spell'), { target: { value: name } });
    fireEvent.change(screen.getByPlaceholderText('Describe what your spell does and how it appears'), { target: { value: description } });
  });
}

async function configureChanneledType() {
  await clickStep('Spell Type');
  const card = await screen.findByText(/^CHANNELED$/i, { selector: '.spell-type-title' });
  await act(async () => { fireEvent.click(card); });
  const durInput = await screen.findByLabelText(/Max Channel Duration/i);
  const unitSelect = await screen.findByLabelText(/Duration Unit/i);
  const freqSelect = await screen.findByLabelText(/Effect Frequency/i);
  await act(async () => {
    fireEvent.change(durInput, { target: { value: '3' } });
    fireEvent.change(unitSelect, { target: { value: 'TURNS' } });
    fireEvent.change(freqSelect, { target: { value: 'START_OF_TURN' } });
  });
}

async function selectEffectCard(titleText) {
  const cardTitle = screen.getByText(titleText, { selector: '.selection-card-title, h4, h3, span, div' });
  await act(async () => { fireEvent.click(cardTitle); });
}

async function setResourceCostInput(cardTitle, headerRegex, value) {
  let block = Array.from(document.querySelectorAll('.resource-cost-config'))
    .find(el => headerRegex.test(el.querySelector('.resource-type-name')?.textContent || ''));
  if (!block) {
    const card = await screen.findByText(cardTitle, { selector: '.resource-type-name' });
    await act(async () => { fireEvent.click(card); });
    await waitFor(() => {
      block = Array.from(document.querySelectorAll('.resource-cost-config'))
        .find(el => headerRegex.test(el.querySelector('.resource-type-name')?.textContent || ''));
      expect(block).toBeTruthy();
    });
  }
  const input = block.querySelector('input.resource-input');
  expect(input).toBeTruthy();
  await act(async () => { fireEvent.change(input, { target: { value: String(value) } }); });
}

async function authorChannel({ name, description, damageFormula = '1d4' }) {
  await fillBasicInfo(name, description);
  await configureChanneledType();

  await clickStep('Effects');
  await selectEffectCard('Damage');
  const damageFormulaInput = await screen.findByLabelText('Damage formula');
  await act(async () => { fireEvent.change(damageFormulaInput, { target: { value: damageFormula } }); });

  await clickStep('Targeting');
  await act(async () => { fireEvent.click(screen.getByText('Single Target', { selector: '.targeting-option-name' })); });
  await act(async () => { fireEvent.click(screen.getByText('Ranged', { selector: '.targeting-option-name' })); });
  await act(async () => { fireEvent.change(document.querySelector('input[type="range"]'), { target: { value: '30' } }); });
  await act(async () => { fireEvent.click(screen.getByText('Enemies', { selector: '.targeting-option-name' })); });

  await clickStep('Resources');
  await setResourceCostInput('Action Points', /Action Points/i, 2);
  await setResourceCostInput('Mana', /Mana/i, 10);
}

async function saveViaReview() {
  await clickStep('Review');
  const prevCount = mockPersisted.data.spells.length;
  const btn = await screen.findByRole('button', { name: /Save to Library/i });
  await act(async () => { fireEvent.click(btn); });
  await waitFor(() => expect(mockPersisted.data.spells.length).toBe(prevCount + 1));
  return clone(mockPersisted.data.spells[mockPersisted.data.spells.length - 1]);
}

async function loadIntoWizardForEdit(record) {
  await waitFor(() => expect(typeof window.handleLoadSpell).toBe('function'));
  await act(async () => { window.handleLoadSpell(clone(record), true); });
  await waitFor(() => expect(document.querySelector('.edit-mode-text')).toBeTruthy());
}

async function clickHeaderUpdateAndWait(savedRecord) {
  const prevModified = savedRecord.lastModified;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Update$/i })); });
  await waitFor(() => {
    const found = mockPersisted.data.spells.find((s) => s.id === savedRecord.id);
    expect(found).toBeTruthy();
    expect(found.lastModified).not.toBe(prevModified);
  });
  return clone(mockPersisted.data.spells.find((s) => s.id === savedRecord.id));
}

const tickRows = (record) => record?.channelingConfig?.perRoundFormulas?.dot_damage;
const expectTickFormulas = (record, expected) => {
  const rows = tickRows(record);
  expect(Array.isArray(rows)).toBe(true);
  expect(rows.map((row) => row.round)).toEqual(expected.map((_, index) => index + 1));
  expect(rows.map((row) => row.formula)).toEqual(expected);
};

function compile(record) {
  return definitionFromWizard(clone(record), {
    roomId: 'room-b44-editor',
    definitionVersion: 1,
    classId: 'arcanoneer'
  });
}

beforeEach(() => {
  mockPersisted = null;
  libraryApi = null;
  showConfirm.mockReset();
  showConfirm.mockResolvedValue(true);
  useSpellbookStore.setState({ activeTab: 'wizard', wizardEditRequest: null });
});

afterEach(() => {
  cleanup();
  useSpellbookStore.setState({ wizardEditRequest: null });
});

describe('MYTHRILL B44 | canonical per-tick channel formulas', () => {
  jest.setTimeout(60000);

  test('1d4 -> 1d6 -> 2d6+1 survives Step 8, Review, save, export/import, library import, reopen, and update', async () => {
    seedEmpty();
    mountWizard();
    await authorChannel({
      name: 'Cinder Ladder',
      description: 'Three ember channel ticks that climb 1d4, 1d6, then 2d6+1.'
    });

    await clickStep('Channeling');
    expect(await screen.findByTestId('channel-tick-formula-editor')).toBeInTheDocument();
    // Tick 1 is synced to the Step 3 effect formula.
    expect(screen.getByLabelText('Tick 1 formula')).toHaveValue('1d4');
    for (const [index, formula] of [['2', '1d6'], ['3', '2d6+1']]) {
      const input = screen.getByLabelText(`Tick ${index} formula`);
      await act(async () => { fireEvent.change(input, { target: { value: formula } }); });
    }
    await waitFor(() => expect(screen.getByTestId('channel-tick-sequence')).toHaveTextContent('1d4 → 1d6 → 2d6+1'));
    expect(screen.getByTestId('channel-tick-sequence')).toHaveTextContent('3 ticks');

    // Review shows the same ordered sequence on the spell card.
    await clickStep('Review');
    await waitFor(() => {
      expect(screen.getAllByText(/1d4 → 1d6 → 2d6\+1/).length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('spell-card-channel-ticks')).toHaveTextContent('1d4 → 1d6 → 2d6+1');

    const saved = await saveViaReview();
    expectTickFormulas(saved, ['1d4', '1d6', '2d6+1']);
    expect(saved.channelingConfig.perRoundFormulas.dot_damage).toHaveLength(3);
    expect(saved.authoredDraft.channelingConfig.perRoundFormulas.dot_damage).toHaveLength(3);
    expect(JSON.parse(saved.serializedData).channelingConfig.perRoundFormulas.dot_damage.map((row) => row.formula))
      .toEqual(['1d4', '1d6', '2d6+1']);
    expect(saved.channelingConfig.perRoundFormulas).not.toHaveProperty('channel_tick');
    expect(saved.channelingConfig.perRoundFormulas).not.toHaveProperty('damage');
    expect(saved.damageConfig.formula).toBe('1d4');

    const compiled = compile(saved);
    expect(compiled.ok).toBe(true);
    expect(compiled.definition.capability).toBe(CHANNELED_CAPABILITY);
    expect(compiled.definition.tickEffect.formula).toBe('1d4');
    expect(compiled.definition.tickEffect.formulas).toEqual(['1d4', '1d6', '2d6+1']);
    expect(compiled.definition.channel.occurrences).toBe(3);

    // Export -> import keeps the canonical sequence.
    const exported = serializeSpell(saved);
    const deserialized = deserializeSpell(exported);
    expectTickFormulas(deserialized, ['1d4', '1d6', '2d6+1']);
    expect(compile(deserialized).definition.tickEffect.formulas).toEqual(['1d4', '1d6', '2d6+1']);

    // Library import (colliding id gets a fresh name but the same recipe).
    await act(async () => {
      libraryApi.dispatch(libraryActionCreators.importLibrary({ spells: [clone(saved)], categories: [] }));
    });
    const imported = clone(mockPersisted.data.spells.find((s) => s.name === 'Cinder Ladder (Imported)'));
    expect(imported).toBeTruthy();
    expectTickFormulas(imported, ['1d4', '1d6', '2d6+1']);
    expect(compile(imported).definition.tickEffect.formulas).toEqual(['1d4', '1d6', '2d6+1']);

    // Reopen the saved recipe: the exact inputs come back, and Tick 1 still matches Effects.
    await loadIntoWizardForEdit(saved);
    await clickStep('Channeling');
    await waitFor(() => expect(screen.getByLabelText('Tick 1 formula')).toHaveValue('1d4'));
    expect(screen.getByLabelText('Tick 2 formula')).toHaveValue('1d6');
    expect(screen.getByLabelText('Tick 3 formula')).toHaveValue('2d6+1');
    expect(screen.getByTestId('channel-tick-sequence')).toHaveTextContent('1d4 → 1d6 → 2d6+1');

    // Reopened Review/card text matches the authored recipe exactly.
    await clickStep('Review');
    await waitFor(() => expect(screen.getByTestId('spell-card-channel-ticks')).toHaveTextContent('1d4 → 1d6 → 2d6+1'));
    expect(screen.getAllByText(/1d4 → 1d6 → 2d6\+1/).length).toBeGreaterThan(0);

    const updated = await clickHeaderUpdateAndWait(saved);
    expectTickFormulas(updated, ['1d4', '1d6', '2d6+1']);
  });

  test('duration edits keep exactly one sequential tick per authored turn', async () => {
    seedEmpty();
    mountWizard();
    await authorChannel({
      name: 'Ember Escalation',
      description: 'A three-tick ember channel extended by the author.'
    });

    await clickStep('Channeling');
    for (const [index, formula] of [['2', '1d6'], ['3', '2d6+1']]) {
      const input = screen.getByLabelText(`Tick ${index} formula`);
      await act(async () => { fireEvent.change(input, { target: { value: formula } }); });
    }

    const durationCard = Array.from(document.querySelectorAll('.channeling-container .pf-card'))
      .find((el) => /Duration/i.test(el.textContent || ''));
    expect(durationCard).toBeTruthy();
    const durationInput = durationCard.querySelector('input[type="number"]');
    await act(async () => { fireEvent.change(durationInput, { target: { value: '4' } }); });

    await waitFor(() => expect(screen.getByLabelText('Tick 4 formula')).toHaveValue('2d6+1'));
    expect(screen.getByTestId('channel-tick-sequence')).toHaveTextContent('1d4 → 1d6 → 2d6+1 → 2d6+1');

    const saved = await saveViaReview();
    expectTickFormulas(saved, ['1d4', '1d6', '2d6+1', '2d6+1']);
    expect(saved.channelingConfig.perRoundFormulas.dot_damage.map((row) => row.round)).toEqual([1, 2, 3, 4]);
    expect(saved.channelingConfig.maxDuration).toBe(4);
    expect(saved.typeConfig.maxChannelDuration).toBe(4);

    const compiled = compile(saved);
    expect(compiled.ok).toBe(true);
    expect(compiled.definition.channel.maxChannelDuration).toBe(4);
    expect(compiled.definition.channel.occurrences).toBe(4);
    expect(compiled.definition.tickEffect.formulas).toEqual(['1d4', '1d6', '2d6+1', '2d6+1']);
  });

  test('legacy single-formula control stays flat through save, export/import, reopen, and update', async () => {
    seedEmpty();
    mountWizard();
    await authorChannel({
      name: 'Steady Lantern',
      description: 'A flat channel that repeats one formula on every tick.',
      damageFormula: '1d6'
    });

    // Visit Step 8 but never edit a tick: the flat channel must not gain a sequence.
    await clickStep('Channeling');
    expect(await screen.findByTestId('channel-tick-formula-editor')).toBeInTheDocument();
    expect(screen.getByTestId('channel-tick-sequence')).toHaveTextContent('1d6 (all ticks)');

    await clickStep('Review');
    const reviewText = document.body.textContent || '';
    expect(reviewText).toContain('1d6');
    expect(reviewText).toContain('per tick');
    expect(reviewText).not.toContain('across ticks');
    expect(screen.queryByTestId('spell-card-channel-ticks')).toBeNull();

    const saved = await saveViaReview();
    expect(saved.channelingConfig.perRoundFormulas).toBeUndefined();
    expect(compile(saved).definition.tickEffect.formulas).toBeUndefined();
    expect(compile(saved).definition.tickEffect.formula).toBe('1d6');

    const deserialized = deserializeSpell(serializeSpell(saved));
    expect(deserialized.channelingConfig.perRoundFormulas).toBeUndefined();

    await loadIntoWizardForEdit(saved);
    await clickStep('Channeling');
    expect(screen.getByLabelText('Tick 1 formula')).toHaveValue('1d6');
    expect(screen.getByLabelText('Tick 3 formula')).toHaveValue('1d6');

    const updated = await clickHeaderUpdateAndWait(saved);
    expect(updated.channelingConfig.perRoundFormulas).toBeUndefined();
    expect(compile(updated).definition.tickEffect.formulas).toBeUndefined();
  });
});
