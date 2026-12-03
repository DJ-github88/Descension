/**
 * MYTHRILL B45 — Propagation Preservation & Card Presentation Verification
 *
 * Verifies:
 *   1. Canonical `{ method, behavior, parameters }` normalization across save,
 *      export, import, serializer, storage validation, and Wizard reopen —
 *      including older flat records (Explosion, legacy Chain) and explicit zero decay.
 *   2. Card presentation on Step 10 Review, ExternalLivePreview, SpellLibrary,
 *      and UnifiedSpellCard displays count, range, decay (including 0% decay),
 *      and behavior where applicable, while keeping existing GM-managed status.
 *   3. End-to-end Chain spell creation -> all 3 save triggers -> export from
 *      Account A -> import into Account B -> SpellLibrary card & reopen for edit ->
 *      re-save preserves settings and zero decay.
 *   4. Older flat Explosion record loads cleanly, displays correctly on cards
 *      with GM-managed status, and reopens in Step 4 with radius intact.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellwizardApp from '../SpellwizardApp';
import Step10Review from '../components/steps/Step10Review';
import ExternalLivePreview from '../ExternalLivePreview';
import SpellLibrary from '../components/library/SpellLibrary';
import UnifiedSpellCard from '../components/common/UnifiedSpellCard';
import {
  SpellLibraryProvider,
  useSpellLibrary,
  useSpellLibraryDispatch,
  libraryActionCreators
} from '../context/SpellLibraryContext';
import {
  SpellWizardProvider,
  useSpellWizardState,
  useSpellWizardDispatch
} from '../context/spellWizardContext';
import { CreatureLibraryProvider } from '../../creature-wizard/context/CreatureLibraryContext.js';
import useSpellbookStore from '../../../store/spellbookStore';
import { definitionFromWizard } from '../../../services/authoredAbility';
import {
  normalizePropagationConfig,
  normalizeSpellRecordPropagation,
  sanitizeImportedSpellRecord
} from '../utils/canonicalSpellContract';
import {
  exportLibrary,
  importLibrary,
  validateLibraryIntegrity
} from '../core/utils/libraryManager';
import { serializeSpell, deserializeSpell } from '../core/utils/spellSerializer';
import { transformSpellForCard } from '../core/utils/spellCardTransformer';
import { normalizeSpell } from '../core/utils/spellNormalizer';
import { buildDownloadedLibrarySpell } from '../components/library/CommunitySpellsTab';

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
let mockAuthUid = 'account-a-user';

jest.mock('../../../persistence/spellLibraryScopedStorage', () => ({
  loadSpellLibraryData: () => mockPersisted,
  saveSpellLibraryData: (data) => { mockPersisted = JSON.parse(JSON.stringify(data)); },
  loadCustomSpells: () => [],
  saveCustomSpells: () => {},
  loadDeletedSpellIds: () => [],
  saveDeletedSpellIds: () => {}
}));
jest.mock('../../../services/firebase/userSpellService', () => ({
  loadUserSpells: () => Promise.resolve([]),
  saveUserSpell: jest.fn(() => Promise.resolve({ success: true, localOnly: false }))
}));
jest.mock('../../../utils/assetManager', () => ({
  getIconUrl: () => 'test-icon.png',
  getAbilityIconUrl: () => 'test-icon.png',
  getCustomIconUrl: () => 'fallback-icon.png',
  getCreatureTokenIconUrl: () => 'test-icon.png'
}));
jest.mock('../../../utils/dialogService', () => ({
  showConfirm: jest.fn(() => Promise.resolve(true)),
  showAlert: () => Promise.resolve(true),
  showPrompt: () => Promise.resolve(null)
}));
jest.mock('../../../store/characterStore', () => {
  const state = {
    characters: [],
    currentCharacterId: null,
    activeCharacterId: null,
    currentCharacter: null,
    equipment: {},
    stats: {},
    class_mechanics: {}
  };
  const useCharacterStore = (selector) => (typeof selector === 'function' ? selector(state) : state);
  useCharacterStore.getState = () => state;
  return { __esModule: true, default: useCharacterStore };
});
jest.mock('../../../store/authStore', () => {
  const useAuthStore = (selector) => {
    const auth = { user: { uid: mockAuthUid, isGuest: false } };
    return typeof selector === 'function' ? selector(auth) : auth;
  };
  useAuthStore.getState = () => ({ user: { uid: mockAuthUid, isGuest: false } });
  return { __esModule: true, default: useAuthStore };
});

const clone = (value) => JSON.parse(JSON.stringify(value));

let latestWizardState = null;
let libraryApi = null;

function Probes() {
  latestWizardState = useSpellWizardState();
  libraryApi = {
    state: useSpellLibrary(),
    dispatch: useSpellLibraryDispatch()
  };
  useSpellWizardDispatch();
  return null;
}

function seedLibrary(spells = []) {
  mockPersisted = {
    version: 1,
    timestamp: '2026-11-29T00:00:00.000Z',
    data: {
      categories: [
        { id: 'uncategorized', name: 'Uncategorized', spellIds: [] },
        { id: 'favorites', name: 'Favorites', spellIds: [] },
        { id: 'offensive', name: 'Offensive', spellIds: [] }
      ],
      spells: spells.map(clone),
      collections: [],
      selectedSpell: null
    }
  };
}

function mountAllSurfaces({ seedSpells = [], includeLibrary = false } = {}) {
  seedLibrary(seedSpells);
  useSpellbookStore.setState({ activeTab: 'wizard', wizardEditRequest: null });

  return render(
    <CreatureLibraryProvider>
      <SpellLibraryProvider>
        <SpellWizardProvider>
          <SpellwizardApp hideHeader={true} />
          <Step10Review stepNumber={10} totalSteps={10} isActive={true} onNext={() => {}} onPrevious={() => {}} />
          <ExternalLivePreview />
          {includeLibrary && <SpellLibrary />}
          <Probes />
        </SpellWizardProvider>
      </SpellLibraryProvider>
    </CreatureLibraryProvider>
  );
}

async function loadIntoWizard(record, isEditing) {
  await waitFor(() => expect(typeof window.handleLoadSpell).toBe('function'));
  await act(async () => {
    window.handleLoadSpell(clone(record), isEditing);
  });
  await waitFor(() => expect(latestWizardState?.name).toBe(record.name));
  if (isEditing) {
    await waitFor(() => expect(document.querySelector('.edit-mode-text')).toBeTruthy());
  }
}

async function clickStep(stepName) {
  const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
  const btn = within(nav).getByRole('button', { name: new RegExp(stepName, 'i') });
  await act(async () => { fireEvent.click(btn); });
  await waitFor(() => expect(btn).toHaveAttribute('aria-current', 'step'));
}

async function triggerSave(surface) {
  if (surface === 'header') {
    const btn = document.querySelector('.app-control-btn.finalize-btn');
    expect(btn).toBeTruthy();
    await act(async () => { fireEvent.click(btn); });
    return;
  }
  if (surface === 'review') {
    const btn = document.querySelector('.review-actions .save-button');
    expect(btn).toBeTruthy();
    expect(btn).not.toBeDisabled();
    await act(async () => { fireEvent.click(btn); });
    return;
  }
  if (surface === 'preview') {
    const btn = document.querySelector('.adventurer-action');
    expect(btn).toBeTruthy();
    await act(async () => { fireEvent.click(btn); });
    return;
  }
  throw new Error(`Unknown save surface: ${surface}`);
}

function assertCanonicalPropagationShape(prop, expected) {
  expect(prop).toEqual(expected);
  expect(Object.keys(prop).sort()).toEqual(['behavior', 'method', 'parameters']);
  for (const flatKey of ['count', 'range', 'decay', 'secondaryRadius', 'spreadRate', 'forkCount']) {
    expect(Object.prototype.hasOwnProperty.call(prop, flatKey)).toBe(false);
  }
}

function makeChainBaseFixture() {
  return {
    id: 'b45-chain-seed',
    name: 'Arcane Surge',
    description: 'Jumps cleanly between nearby enemies without decay.',
    level: 2,
    spellType: 'ACTION',
    resolution: 'DICE',
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    typeConfig: { school: 'storm', icon: 'Lightning/Lightning Bolt', castTimeType: 'IMMEDIATE', tags: [] },
    damageConfig: {
      damageType: 'direct',
      formula: '2d6',
      elementType: 'storm',
      damageTypes: ['storm'],
      resolution: 'DICE',
      savingThrow: false
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 40,
      targetRestrictions: ['enemy'],
      maxTargets: 1,
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      aoeShape: 'circle',
      aoeType: 'sphere',
      aoeParameters: {},
      movementBehavior: 'static'
    },
    resourceCost: { actionPoints: 1, mana: 4, components: [] },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    durationConfig: { durationType: 'instant' }
  };
}

function makeOlderFlatExplosionRecord() {
  return {
    id: 'legacy-pyro-detonation',
    name: 'Cinder Detonation',
    description: 'Older flat explosion record that detonates in a 15 ft radius on impact.',
    level: 3,
    spellType: 'ACTION',
    resolution: 'DICE',
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    typeConfig: { school: 'ember', icon: 'Fire/Flame Burst', castTimeType: 'IMMEDIATE', tags: [] },
    damageConfig: {
      damageType: 'direct',
      formula: '3d6',
      elementType: 'ember',
      damageTypes: ['ember'],
      resolution: 'DICE'
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['enemy'],
      maxTargets: 1,
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      aoeShape: 'circle',
      aoeType: 'sphere',
      aoeParameters: {},
      movementBehavior: 'static'
    },
    propagation: {
      method: 'explosion',
      behavior: 'aoe',
      secondaryRadius: 15
    },
    resourceCost: { actionPoints: 2, mana: 8, components: [] },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    durationConfig: { durationType: 'instant' }
  };
}

function renderCardWithLibrary(spell) {
  seedLibrary([]);
  return render(
    <SpellLibraryProvider>
      <UnifiedSpellCard
        spell={transformSpellForCard(spell)}
        behaviorRecord={spell}
        variant="wizard"
        showDescription={true}
        showStats={true}
        showTags={true}
      />
    </SpellLibraryProvider>
  );
}

afterEach(() => {
  cleanup();
  mockPersisted = null;
  mockAuthUid = 'account-a-user';
  jest.clearAllMocks();
});

describe('MYTHRILL B45: Preserve propagation settings & card presentation', () => {
  jest.setTimeout(20000);
  test('1. normalizePropagationConfig normalizes canonical, Step-10-flattened, hybrid, zero-decay, and older flat/aliased records', () => {
    expect(normalizePropagationConfig({
      method: 'chain',
      behavior: 'nearest',
      parameters: { count: 4, range: 25, decay: 0 }
    })).toEqual({
      method: 'chain',
      behavior: 'nearest',
      parameters: { count: 4, range: 25, decay: 0 }
    });

    // Step-10-style hybrid record where flat || 0 keys leaked alongside parameters
    expect(normalizePropagationConfig({
      method: 'chain',
      behavior: 'nearest',
      count: 4,
      range: 25,
      decay: 0,
      secondaryRadius: 0,
      spreadRate: 0,
      forkCount: 0,
      parameters: { count: 4, range: 25, decay: 0 }
    })).toEqual({
      method: 'chain',
      behavior: 'nearest',
      parameters: { count: 4, range: 25, decay: 0 }
    });

    // Older flat Explosion record (pyrofiendData-style)
    expect(normalizePropagationConfig({
      method: 'explosion',
      behavior: 'aoe',
      secondaryRadius: 15
    })).toEqual({
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });

    // Older flat Chain record with zero decay
    expect(normalizePropagationConfig({
      method: 'chain',
      behavior: 'nearest',
      count: 3,
      range: 15,
      decay: 0
    })).toEqual({
      method: 'chain',
      behavior: 'nearest',
      parameters: { count: 3, range: 15, decay: 0 }
    });

    // Legacy targetingConfig.propagation shape (testSpells.js-style)
    expect(normalizePropagationConfig({
      enabled: true,
      maxJumps: 5,
      jumpRange: 30,
      falloffType: 'percentage',
      falloffRate: 25
    })).toEqual({
      method: 'chain',
      behavior: '',
      parameters: { count: 5, range: 30, decay: 25 }
    });

    // Legacy apexData-style type + chainDistance + damageDecay
    expect(normalizePropagationConfig({
      type: 'chain',
      maxTargets: 4,
      chainDistance: 5,
      damageDecay: 0
    })).toEqual({
      method: 'chain',
      behavior: '',
      parameters: { count: 4, range: 5, decay: 0 }
    });

    // sanitizeImportedSpellRecord & serialize/deserialize normalize without fabricating authoredDraft
    const flatExplosion = makeOlderFlatExplosionRecord();
    const sanitized = sanitizeImportedSpellRecord(flatExplosion);
    expect(sanitized.authoredDraft).toBeUndefined();
    assertCanonicalPropagationShape(sanitized.propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });

    const deserialized = deserializeSpell(serializeSpell(flatExplosion));
    assertCanonicalPropagationShape(deserialized.propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });

    const validated = validateLibraryIntegrity({ spells: [flatExplosion] });
    assertCanonicalPropagationShape(validated.spells[0].propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });

    const downloaded = buildDownloadedLibrarySpell(flatExplosion, 'comm-exp-1');
    assertCanonicalPropagationShape(downloaded.propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });
  });

  test('2. Author Chain spell with zero decay -> preview & all 3 canonical saves -> export to Account B -> library card & reopen for edit preserve settings', async () => {
    mockAuthUid = 'account-a-user';
    mountAllSurfaces();
    await loadIntoWizard(makeChainBaseFixture(), false);

    // Step 4: Configure Chain Effect -> Nearest Target -> count 4, range 25, decay 0
    await clickStep('Targeting');
    const chainCard = await screen.findByText('Chain Effect', { selector: '.propagation-card-title' });
    await act(async () => { fireEvent.click(chainCard.closest('.propagation-card')); });

    const propBehaviorSection = document.querySelector('.propagation-behavior');
    expect(propBehaviorSection).toBeTruthy();
    const nearestCard = await within(propBehaviorSection).findByText('Nearest Target', { selector: '.targeting-option-name' });
    await act(async () => { fireEvent.click(nearestCard.closest('.targeting-option-card')); });

    const countSlider = screen.getByText(/Number of Additional Targets/i).closest('.param-group').querySelector('input[type="range"]');
    const rangeSlider = screen.getByText(/Maximum Range \(feet\)/i).closest('.param-group').querySelector('input[type="range"]');
    const decaySlider = screen.getByText(/Effect Decay \(%\)/i).closest('.param-group').querySelector('input[type="range"]');

    await act(async () => {
      fireEvent.change(countSlider, { target: { value: '4' } });
      fireEvent.change(rangeSlider, { target: { value: '25' } });
      fireEvent.change(decaySlider, { target: { value: '0' } });
    });

    await waitFor(() => {
      expect(latestWizardState.propagation).toEqual({
        method: 'chain',
        behavior: 'nearest',
        parameters: {
          count: 4,
          range: 25,
          decay: 0,
          secondaryRadius: 10,
          spreadRate: 5,
          forkCount: 3
        }
      });
    });

    // Verify Step 10 Review preview & ExternalLivePreview both show count, range, 0% decay, behavior, and GM-managed status
    const reviewPreview = document.querySelector('.review-spell-preview');
    expect(reviewPreview).toBeTruthy();
    const reviewPropBadge = reviewPreview.querySelector('.pf-propagation-badge');
    expect(reviewPropBadge).toBeTruthy();
    expect(reviewPropBadge.textContent).toBe('Chain Effect (Nearest) - x4, 25ft, 0% decay');
    expect(reviewPreview.textContent).toContain('chains to 4 targets');
    expect(reviewPreview.textContent).toContain('within 25ft');
    expect(reviewPreview.textContent).toContain('0% decay per jump');
    expect(reviewPreview.textContent).toContain('targets nearest');
    expect(reviewPreview.textContent).toContain('Manual / stored only');
    expect(reviewPreview.textContent).toMatch(/Propagation "Chain Effect" stays GM-manual/i);

    const externalPreview = document.querySelector('#external-live-preview-card-region');
    expect(externalPreview).toBeTruthy();
    expect(externalPreview.querySelector('.pf-propagation-badge')?.textContent).toBe('Chain Effect (Nearest) - x4, 25ft, 0% decay');

    // Save via all 3 canonical surfaces and verify strict { method, behavior, parameters } shape
    const savedByHeader = await (async () => {
      const prevLen = mockPersisted.data.spells.length;
      await triggerSave('header');
      await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(prevLen + 1));
      return clone(mockPersisted.data.spells[mockPersisted.data.spells.length - 1]);
    })();

    const savedByReview = await (async () => {
      const prevLen = mockPersisted.data.spells.length;
      await triggerSave('review');
      await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(prevLen + 1));
      return clone(mockPersisted.data.spells[mockPersisted.data.spells.length - 1]);
    })();

    const savedByPreview = await (async () => {
      const prevLen = mockPersisted.data.spells.length;
      await triggerSave('preview');
      await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(prevLen + 1));
      return clone(mockPersisted.data.spells[mockPersisted.data.spells.length - 1]);
    })();

    const expectedPropagation = {
      method: 'chain',
      behavior: 'nearest',
      parameters: {
        count: 4,
        range: 25,
        decay: 0,
        secondaryRadius: 10,
        spreadRate: 5,
        forkCount: 3
      }
    };

    for (const saved of [savedByHeader, savedByReview, savedByPreview]) {
      assertCanonicalPropagationShape(saved.propagation, expectedPropagation);
      assertCanonicalPropagationShape(saved.authoredDraft.propagation, expectedPropagation);
      const parsedSerialized = JSON.parse(saved.serializedData);
      assertCanonicalPropagationShape(parsedSerialized.propagation, expectedPropagation);
    }

    // Export from Account A -> Import into Account B
    const exportedJson = exportLibrary({
      spells: [savedByReview],
      categories: libraryApi.state.categories
    }, 'json');
    const importedLib = importLibrary(exportedJson);
    expect(importedLib).toBeTruthy();
    expect(importedLib.spells).toHaveLength(1);
    assertCanonicalPropagationShape(importedLib.spells[0].propagation, expectedPropagation);

    cleanup();
    mockAuthUid = 'account-b-user';
    mountAllSurfaces({ seedSpells: [], includeLibrary: true });

    await act(async () => {
      libraryApi.dispatch(libraryActionCreators.importLibrary(importedLib));
    });
    await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(1));

    const importedOnB = clone(mockPersisted.data.spells[0]);
    assertCanonicalPropagationShape(importedOnB.propagation, expectedPropagation);
    assertCanonicalPropagationShape(importedOnB.authoredDraft.propagation, expectedPropagation);

    // Open the imported Chain spell card in SpellLibrary and verify count, range, 0% decay, behavior, and GM-managed status
    const libRow = await screen.findByRole('button', { name: 'Arcane Surge details' });
    await act(async () => { fireEvent.keyDown(libRow, { key: 'Enter' }); });
    await waitFor(() => {
      expect(document.querySelector('.spell-detail-overlay .pf-spell-card')).toBeTruthy();
    });
    const libCard = document.querySelector('.spell-detail-overlay .pf-spell-card');
    expect(libCard.querySelector('.pf-propagation-badge')?.textContent).toBe('Chain Effect (Nearest) - x4, 25ft, 0% decay');
    expect(libCard.textContent).toContain('chains to 4 targets');
    expect(libCard.textContent).toContain('within 25ft');
    expect(libCard.textContent).toContain('0% decay per jump');
    expect(libCard.textContent).toContain('targets nearest');
    expect(libCard.textContent).toContain('Manual / stored only');
    await act(async () => { fireEvent.click(document.querySelector('.spell-detail-overlay')); });

    // Reopen imported spell for edit on Account B -> Step 4 preserves Chain, Nearest, count 4, range 25, decay 0
    await loadIntoWizard(importedOnB, true);
    await clickStep('Targeting');

    const reopenedChain = screen.getByText('Chain Effect', { selector: '.propagation-card-title' }).closest('.propagation-card');
    expect(reopenedChain).toHaveClass('selected');
    const reopenedPropBehavior = document.querySelector('.propagation-behavior');
    expect(reopenedPropBehavior).toBeTruthy();
    const reopenedNearest = within(reopenedPropBehavior).getByText('Nearest Target', { selector: '.targeting-option-name' }).closest('.targeting-option-card');
    expect(reopenedNearest).toHaveClass('selected');

    const reopenedCount = Number(screen.getByText(/Number of Additional Targets/i).closest('.param-group').querySelector('input[type="range"]').value);
    const reopenedRange = Number(screen.getByText(/Maximum Range \(feet\)/i).closest('.param-group').querySelector('input[type="range"]').value);
    const reopenedDecay = Number(screen.getByText(/Effect Decay \(%\)/i).closest('.param-group').querySelector('input[type="range"]').value);

    expect(reopenedCount).toBe(4);
    expect(reopenedRange).toBe(25);
    expect(reopenedDecay).toBe(0);

    // Update spell on Account B and verify canonical shape & zero decay stay intact
    await triggerSave('review');
    await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(1));
    const updatedOnB = clone(mockPersisted.data.spells[0]);
    assertCanonicalPropagationShape(updatedOnB.propagation, expectedPropagation);
    assertCanonicalPropagationShape(updatedOnB.authoredDraft.propagation, expectedPropagation);
  });

  test('3. Older flat Explosion record loads cleanly, displays radius & behavior with GM-managed status, and reopens in Step 4', async () => {
    const legacyExplosion = makeOlderFlatExplosionRecord();
    const exportedJson = exportLibrary({ spells: [legacyExplosion], categories: [] }, 'json');
    const importedLib = importLibrary(exportedJson);
    expect(importedLib).toBeTruthy();
    expect(importedLib.spells).toHaveLength(1);
    assertCanonicalPropagationShape(importedLib.spells[0].propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });

    mountAllSurfaces({ seedSpells: [], includeLibrary: true });
    await act(async () => {
      libraryApi.dispatch(libraryActionCreators.importLibrary(importedLib));
    });
    await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(1));

    const storedLegacy = clone(mockPersisted.data.spells[0]);
    const libRow = await screen.findByRole('button', { name: 'Cinder Detonation details' });
    await act(async () => { fireEvent.keyDown(libRow, { key: 'Enter' }); });
    await waitFor(() => {
      expect(document.querySelector('.spell-detail-overlay .pf-spell-card')).toBeTruthy();
    });
    const libCard = document.querySelector('.spell-detail-overlay .pf-spell-card');
    expect(libCard).toBeTruthy();
    expect(libCard.querySelector('.pf-propagation-badge')?.textContent).toBe('Explosion on Impact (AoE) - 15ft radius');
    expect(libCard.textContent).toContain('15ft explosion radius');
    expect(libCard.textContent).toContain('behavior: AoE');
    expect(libCard.textContent).toContain('Manual / stored only');
    expect(libCard.textContent).toMatch(/Propagation "Explosion on Impact" stays GM-manual/i);
    await act(async () => { fireEvent.click(document.querySelector('.spell-detail-overlay')); });

    // Reopen older Explosion record in Wizard -> Step 4 shows Explosion selected & radius 15
    await loadIntoWizard(storedLegacy, true);
    await clickStep('Targeting');

    const explosionCard = screen.getByText('Explosion on Impact', { selector: '.propagation-card-title' }).closest('.propagation-card');
    expect(explosionCard).toHaveClass('selected');
    const radiusSlider = screen.getByText(/Explosion Radius \(feet\)/i).closest('.param-group').querySelector('input[type="range"]');
    expect(Number(radiusSlider.value)).toBe(15);

    // Re-saving emits clean canonical { method, behavior, parameters } without flat keys
    await triggerSave('review');
    await waitFor(() => expect(mockPersisted.data.spells[0].authoredDraft).toBeTruthy());
    const saved = clone(mockPersisted.data.spells[0]);
    assertCanonicalPropagationShape(saved.propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });
    assertCanonicalPropagationShape(saved.authoredDraft.propagation, {
      method: 'explosion',
      behavior: 'aoe',
      parameters: { secondaryRadius: 15 }
    });
  });

  test('4. Card formatting displays configured count, range, decay, and behavior across methods and hides badge when method is none', () => {
    const base = makeChainBaseFixture();

    const cases = [
      {
        label: 'chain non-zero decay',
        propagation: { method: 'chain', behavior: 'lowest_health', parameters: { count: 3, range: 20, decay: 25 } },
        badge: 'Chain Effect (Lowest HP) - x3, 20ft, 25% decay',
        bullets: ['chains to 3 targets', 'within 20ft', '25% decay per jump', 'targets lowest HP'],
        gmLabel: 'Propagation "Chain Effect" stays GM-manual'
      },
      {
        label: 'bounce zero decay',
        propagation: { method: 'bounce', behavior: 'ricocheting', parameters: { count: 5, range: 30, decay: 0 } },
        badge: 'Bounce Effect (Ricocheting) - x5, 30ft, 0% decay',
        bullets: ['bounces 5 times', 'within 30ft', '0% decay per bounce', 'ricochets off surfaces'],
        gmLabel: 'Propagation "Bounce Effect" stays GM-manual'
      },
      {
        label: 'seeking',
        propagation: { method: 'seeking', behavior: 'aggressive', parameters: { range: 45 } },
        badge: 'Seeking Effect (Aggressive) - 45ft',
        bullets: ['seeks targets within 45ft', 'behavior: Aggressive'],
        gmLabel: 'Propagation "Seeking Effect" stays GM-manual'
      },
      {
        label: 'explosion',
        propagation: { method: 'explosion', behavior: 'standard', parameters: { secondaryRadius: 20 } },
        badge: 'Explosion on Impact (Standard) - 20ft radius',
        bullets: ['20ft explosion radius', 'behavior: Standard'],
        gmLabel: 'Propagation "Explosion on Impact" stays GM-manual'
      },
      {
        label: 'spreading',
        propagation: { method: 'spreading', behavior: 'contagion', parameters: { spreadRate: 8 } },
        badge: 'Spreading Effect (Contagion) - 8ft/s',
        bullets: ['spreads at 8ft/s', 'behavior: Contagion'],
        gmLabel: 'Propagation "Spreading Effect" stays GM-manual'
      },
      {
        label: 'forking',
        propagation: { method: 'forking', behavior: 'equal', parameters: { forkCount: 4 } },
        badge: 'Forking Paths (Equal Split) - x4',
        bullets: ['splits into 4 forks', 'behavior: Equal Split'],
        gmLabel: 'Propagation "Forking Paths" stays GM-manual'
      }
    ];

    for (const c of cases) {
      const record = normalizeSpellRecordPropagation({
        ...clone(base),
        propagation: c.propagation,
        authoredDraft: { ...clone(base), propagation: c.propagation }
      });
      const { container, unmount } = renderCardWithLibrary(record);
      expect(container.querySelector('.pf-propagation-badge')?.textContent).toBe(c.badge);
      for (const b of c.bullets) {
        expect(container.textContent).toContain(b);
      }
      expect(container.textContent).toContain('Manual / stored only');
      expect(container.textContent).toContain(c.gmLabel);
      unmount();
    }

    // Method 'none' hides propagation badge and still compiles normally
    const inertRecord = {
      ...clone(base),
      propagation: { method: 'none', behavior: '', parameters: { count: 3, range: 20, decay: 20 } },
      authoredDraft: {
        ...clone(base),
        propagation: { method: 'none', behavior: '', parameters: { count: 3, range: 20, decay: 20 } }
      }
    };
    const normalized = normalizeSpell(inertRecord);
    expect(normalized.propagation.method).toBe('none');
    const { container: noneContainer } = renderCardWithLibrary(inertRecord);
    expect(noneContainer.querySelector('.pf-propagation-badge')).toBeNull();
    expect(definitionFromWizard(inertRecord, { roomId: 'room-b45', definitionVersion: 1, classId: 'arcanoneer' }).ok).toBe(true);
  });
});
