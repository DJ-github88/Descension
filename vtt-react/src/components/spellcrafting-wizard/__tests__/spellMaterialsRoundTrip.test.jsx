/**
 * Spell Materials Preservation & Two-Account Round-Trip Suite
 *
 * Covers the three defects identified in COMPONENTS_AND_REUSE_AUDIT.md:
 *   - Defect A1: SpellComponentsSelector leaking raw item IDs from materialComponents
 *     into customMaterialText / resourceCost.materialText when materialText is undefined.
 *   - Defect A2: SpellComponentsSelector silently dropping unresolved/imported item IDs
 *     absent from the recipient's itemStore when adding or removing another material.
 *   - Defect A3: SpellCardHeader & useComponentFormatters exposing raw item IDs and
 *     failing to resolve itemStore names or keep free-text notes distinct from item refs.
 *
 * Also proves a full two-account round-trip:
 *   Account A creates & exports spell (with custom item absent from Account B) ->
 *   Account B imports -> player-facing card & GM instructions verified under current rules ->
 *   Account B edits in Wizard (adds Silver Feather, removes Pinch of Ruby Dust) ->
 *   Review verified -> saved -> reopened -> exported ->
 *   Account A re-imports -> both Brimstone Cinder Ash & Silver Feather resolve to readable names
 *   with distinct free-text material notes and canonical parity intact.
 */
import React from 'react';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  cleanup,
  within
} from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellWizardWrapper from '../SpellWizardWrapper';
import SpellComponentsSelector from '../components/common/SpellComponentsSelector';
import UnifiedSpellCard from '../components/common/UnifiedSpellCard';
import AuthoredAdmission from '../components/library/AuthoredAdmission';
import useComponentFormatters from '../components/common/useComponentFormatters';
import {
  SpellLibraryProvider,
  useSpellLibrary,
  useSpellLibraryDispatch,
  libraryActionCreators
} from '../context/SpellLibraryContext';
import { SpellWizardProvider } from '../context/spellWizardContext';
import { exportLibrary, importLibrary, createDefaultCategories } from '../core/utils/libraryManager';
import { buildCanonicalSpellRecord } from '../utils/canonicalSpellSave';
import { definitionFromWizard } from '../../../services/authoredAbility';
import useItemStore from '../../../store/itemStore';
import useSpellbookStore from '../../../store/spellbookStore';
import useGameStore from '../../../store/gameStore';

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

let mockActiveAccountId = 'account-a';
const mockAccountPersisted = new Map();

jest.mock('../../../persistence/spellLibraryScopedStorage', () => ({
  loadSpellLibraryData: () => {
    const val = mockAccountPersisted.get(mockActiveAccountId);
    return val ? JSON.parse(JSON.stringify(val)) : null;
  },
  saveSpellLibraryData: (data) => {
    mockAccountPersisted.set(mockActiveAccountId, JSON.parse(JSON.stringify(data)));
  },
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
  getIconUrl: (id) => `mock://items/${id || 'fallback'}.png`,
  getAbilityIconUrl: (id) => `mock://abilities/${id || 'fallback'}.png`,
  getCustomIconUrl: (id) => `mock://custom/${id || 'fallback'}.png`,
  getCreatureTokenIconUrl: (id) => `mock://creature/${id || 'fallback'}.png`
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
    currentCharacter: { stats: { intelligence: 18, spirit: 16 } },
    equipment: {},
    stats: {},
    class_mechanics: {}
  };
  const useCharacterStore = (selector) => (typeof selector === 'function' ? selector(state) : state);
  useCharacterStore.getState = () => state;
  return { __esModule: true, default: useCharacterStore };
});

jest.mock('../../../store/authStore', () => {
  const auth = { user: { uid: 'roundtrip-test-user', isGuest: false } };
  const useAuthStore = (selector) => (typeof selector === 'function' ? selector(auth) : auth);
  useAuthStore.getState = () => auth;
  return { __esModule: true, default: useAuthStore };
});

jest.mock('../../quest-log/ItemSelectionModal', () => {
  const ReactLib = require('react');
  const itemStore = require('../../../store/itemStore').default;
  return function MockItemSelectionModal({ isOpen, onClose, onSelectItem }) {
    const items = itemStore((s) => s.items) || [];
    if (!isOpen) return null;
    return ReactLib.createElement(
      'div',
      { 'data-testid': 'mock-item-selection-modal' },
      items.map((item) =>
        ReactLib.createElement(
          'button',
          {
            key: item.id,
            type: 'button',
            'data-testid': `modal-pick-item-${item.id}`,
            onClick: () => {
              onSelectItem(item);
              if (onClose) onClose();
            }
          },
          item.name
        )
      )
    );
  };
});

const clone = (val) => JSON.parse(JSON.stringify(val));

const ORIGINAL_STORE_ITEMS = useItemStore.getState().items;

const ITEM_RUBY_DUST = {
  id: 'ruby_dust_01',
  name: 'Pinch of Ruby Dust',
  type: 'miscellaneous',
  iconId: 'Misc/Profession Resources/Gems/Ruby',
  quality: 'common'
};

const ITEM_SILVER_FEATHER = {
  id: 'silver_feather_02',
  name: 'Silver Feather',
  type: 'miscellaneous',
  iconId: 'Misc/Profession Resources/Tailoring/resource-spotted-fabric-leather-blue-dots',
  quality: 'uncommon'
};

const ITEM_CUSTOM_ASH = {
  id: 'custom_author_ash_99',
  name: 'Brimstone Cinder Ash',
  type: 'miscellaneous',
  iconId: 'Misc/Profession Resources/Alchemy/Red/red-potion-classic-shape',
  quality: 'rare'
};

const ACCOUNT_A_ITEMS = [ITEM_RUBY_DUST, ITEM_CUSTOM_ASH, ITEM_SILVER_FEATHER];
const ACCOUNT_B_ITEMS = [ITEM_RUBY_DUST, ITEM_SILVER_FEATHER]; // Lacks custom_author_ash_99

function makeMaterialSpellRecord(opts = {}) {
  const hasOwn = (k) => Object.prototype.hasOwnProperty.call(opts, k);
  const id = hasOwn('id') ? opts.id : 'cinder-invocation-1';
  const name = hasOwn('name') ? opts.name : 'Cinder Invocation';
  const components = hasOwn('components') ? opts.components : ['verbal', 'somatic', 'material'];
  const verbalText = hasOwn('verbalText') ? opts.verbalText : 'Ignis verba';
  const somaticText = hasOwn('somaticText') ? opts.somaticText : 'Trace spiral arc';
  const materialComponents = hasOwn('materialComponents')
    ? opts.materialComponents
    : 'ruby_dust_01,custom_author_ash_99';
  const materialText = hasOwn('materialText')
    ? opts.materialText
    : 'Crushed in a copper mortar before casting';

  const wizardState = {
    id,
    name,
    description: 'Conjures a swirling ember lance bound by rare powdered reagents.',
    level: 2,
    spellType: 'ACTION',
    typeConfig: {
      school: 'ember',
      castTimeType: 'IMMEDIATE',
      icon: 'Fire/Flame Burst',
      tags: ['ember', 'reagents']
    },
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    damageConfig: {
      damageType: 'direct',
      elementType: 'ember',
      damageTypes: ['ember'],
      formula: '2d6 + 2',
      resolution: 'DICE',
      hasDotEffect: false
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy'],
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual'
    },
    targetingMode: 'unified',
    targetingTags: {},
    effectTargeting: {},
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    triggerConfig: {
      global: { logicType: 'AND', compoundTriggers: [] },
      effectTriggers: {},
      conditionalEffects: {},
      buffDebuffTriggers: {},
      requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
      triggerRole: { mode: 'CONDITIONAL' }
    },
    mechanicsConfig: {},
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 4,
      resourceTypes: ['actionPoints', 'mana'],
      resourceValues: { actionPoints: 1, mana: 4 },
      resourceFormulas: {},
      useFormulas: { actionPoints: false, mana: false },
      components,
      verbalText,
      somaticText,
      materialComponents,
      materialText
    }
  };

  const record = buildCanonicalSpellRecord({
    wizardState,
    isEditing: false,
    now: '2026-11-24T10:00:00.000Z'
  });
  record.id = id;
  return record;
}

function assertCanonicalParity(record) {
  expect(record.authoredDraft).toBeTruthy();
  expect(typeof record.serializedData).toBe('string');
  const parsed = JSON.parse(record.serializedData);
  expect(parsed).toEqual(record.authoredDraft);
  expect(record.resourceCost).toEqual(record.authoredDraft.resourceCost);
  expect(parsed.resourceCost).toEqual(record.authoredDraft.resourceCost);
}

function seedAccountLibrary(accountId, spells = []) {
  mockActiveAccountId = accountId;
  mockAccountPersisted.set(accountId, {
    version: 1,
    timestamp: '2026-11-24T10:00:00.000Z',
    data: {
      categories: createDefaultCategories(),
      spells: spells.map(clone),
      collections: [],
      selectedSpell: null
    }
  });
}

async function importIntoAccountLibrary(accountId, importedData) {
  mockActiveAccountId = accountId;
  let capturedState = null;
  let capturedDispatch = null;

  function Harness() {
    capturedState = useSpellLibrary();
    capturedDispatch = useSpellLibraryDispatch();
    return null;
  }

  const view = render(
    <SpellLibraryProvider>
      <Harness />
    </SpellLibraryProvider>
  );

  await act(async () => {
    capturedDispatch(libraryActionCreators.importLibrary(importedData));
  });

  await waitFor(() => {
    const persisted = mockAccountPersisted.get(accountId);
    expect(persisted?.data?.spells?.length).toBeGreaterThanOrEqual(importedData.spells.length);
  });

  const snapshot = clone(capturedState);
  view.unmount();
  return snapshot;
}

function renderSpellCard(spell, extraProps = {}) {
  return render(
    <SpellLibraryProvider>
      <UnifiedSpellCard
        spell={spell}
        variant="library"
        showStats
        showDescription
        {...extraProps}
      />
    </SpellLibraryProvider>
  );
}

async function clickWizardStep(stepName) {
  const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
  const btn = within(nav).getByRole('button', { name: new RegExp(stepName, 'i') });
  await act(async () => {
    fireEvent.click(btn);
  });
  await waitFor(() => expect(btn).toHaveAttribute('aria-current', 'step'));
}

beforeEach(() => {
  mockAccountPersisted.clear();
  mockActiveAccountId = 'account-a';
  useItemStore.setState({ items: ACCOUNT_B_ITEMS });
  useSpellbookStore.setState({ activeTab: 'wizard', wizardEditRequest: null });
  useGameStore.setState({ isInMultiplayer: false, isGMMode: false, multiplayerRoom: null, multiplayerSocket: null });
});

afterEach(() => {
  cleanup();
  useItemStore.setState({ items: ORIGINAL_STORE_ITEMS });
  useSpellbookStore.setState({ wizardEditRequest: null });
  useGameStore.setState({ isInMultiplayer: false, isGMMode: false, multiplayerRoom: null, multiplayerSocket: null });
});

describe('Defects A1 & A2: SpellComponentsSelector preserves unresolved IDs and isolates materialText', () => {
  test('Defect A1: undefined materialText never receives raw materialComponents item IDs on open or toggle', () => {
    useItemStore.setState({ items: ACCOUNT_B_ITEMS });
    const emissions = [];

    const { container, getByText, getByTitle } = render(
      <SpellComponentsSelector
        components={['material']}
        materialComponents="ruby_dust_01,unknown_ash_99"
        verbalText={undefined}
        somaticText={undefined}
        materialText={undefined}
        onChange={(payload) => emissions.push(payload)}
      />
    );

    fireEvent.click(getByTitle('Edit material component description'));
    const textarea = container.querySelector('.component-text-input');
    expect(textarea).toBeInTheDocument();
    expect(textarea.value).toBe('');

    fireEvent.click(getByText('Verbal (V)').closest('.component-option'));
    const latest = emissions[emissions.length - 1];
    expect(latest.components).toEqual(['material', 'verbal']);
    expect(latest.materialComponents).toBe('ruby_dust_01,unknown_ash_99');
    expect(latest.materialText).toBeUndefined();
  });

  test('Defect A2: displays unresolved label without raw ID text and preserves unknown IDs across add and remove', () => {
    useItemStore.setState({ items: ACCOUNT_B_ITEMS });
    const emissions = [];

    const { container, getByText, getByTestId, getByLabelText } = render(
      <SpellComponentsSelector
        components={['material']}
        materialComponents="ruby_dust_01,unknown_ash_99"
        verbalText=""
        somaticText=""
        materialText="Crushed in an iron bowl"
        onChange={(payload) => emissions.push(payload)}
      />
    );

    const rows = Array.from(container.querySelectorAll('.selected-material-item'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-material-id', 'ruby_dust_01');
    expect(rows[0]).toHaveAttribute('data-material-resolved', 'true');
    expect(rows[0]).toHaveTextContent('Pinch of Ruby Dust');

    expect(rows[1]).toHaveAttribute('data-material-id', 'unknown_ash_99');
    expect(rows[1]).toHaveAttribute('data-material-resolved', 'false');
    expect(rows[1]).toHaveTextContent('Unresolved material (not in item catalogue)');
    expect(rows[1].textContent).not.toContain('unknown_ash_99');

    // Add Silver Feather
    fireEvent.click(getByText('Open Item Library'));
    fireEvent.click(getByTestId('modal-pick-item-silver_feather_02'));

    expect(emissions[emissions.length - 1].materialComponents).toBe('ruby_dust_01,unknown_ash_99,silver_feather_02');
    expect(emissions[emissions.length - 1].materialText).toBe('Crushed in an iron bowl');

    // Remove Pinch of Ruby Dust
    fireEvent.click(getByLabelText('Remove Pinch of Ruby Dust'));
    expect(emissions[emissions.length - 1].materialComponents).toBe('unknown_ash_99,silver_feather_02');

    // Remove Silver Feather; unknown_ash_99 still survives
    fireEvent.click(getByLabelText('Remove Silver Feather'));
    expect(emissions[emissions.length - 1].materialComponents).toBe('unknown_ash_99');
    expect(emissions[emissions.length - 1].materialText).toBe('Crushed in an iron bowl');
  });
});

describe('Defect A3: Card header popover and component formatters display readable names, unresolved labels, and distinct notes', () => {
  test('renders resolved names, unresolved label, and distinct free-text notes with zero raw IDs', () => {
    useItemStore.setState({ items: ACCOUNT_B_ITEMS });
    const spell = makeMaterialSpellRecord({
      materialComponents: 'ruby_dust_01,unknown_ash_99',
      materialText: 'Crushed in a copper mortar before casting'
    });

    const { container } = renderSpellCard(spell);

    const matRow = container.querySelector('.pf-spell-material-components');
    expect(matRow).toBeInTheDocument();
    expect(matRow.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Pinch of Ruby Dust, Unresolved material (not in item catalogue)'
    );
    expect(matRow.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: Crushed in a copper mortar before casting'
    );
    expect(matRow.querySelector('.material-note')).toHaveTextContent(
      '(not automatically consumed; GM/tabletop-managed)'
    );
    expect(matRow.textContent).not.toMatch(/ruby_dust_01|unknown_ash_99|Ruby Dust 01|unknown Ash 99/);

    // Check M pill popover
    fireEvent.click(container.querySelector('.spell-component-pill--material'));
    const popover = container.querySelector('.pf-component-popover--material');
    expect(popover).toBeInTheDocument();
    expect(popover.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Items: Pinch of Ruby Dust, Unresolved material (not in item catalogue)'
    );
    expect(popover.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: “Crushed in a copper mortar before casting”'
    );
    expect(popover.querySelector('.pf-component-popover-meta')).toHaveTextContent(
      'Tabletop requirement · not automatically consumed; GM/tabletop-managed'
    );
  });

  test('omitted materialText shows item summary without raw IDs or fabricated notes, and pluralizes multiple unresolved items', () => {
    useItemStore.setState({ items: ACCOUNT_B_ITEMS });
    const spell = makeMaterialSpellRecord({
      materialComponents: 'ruby_dust_01,unknown_ash_99,missing_crystal_77',
      materialText: undefined
    });

    const { container } = renderSpellCard(spell);

    const matRow = container.querySelector('.pf-spell-material-components');
    expect(matRow).toBeInTheDocument();
    expect(matRow.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Pinch of Ruby Dust, 2 unresolved materials (not in item catalogue)'
    );
    expect(matRow.querySelector('[data-material-notes="true"]')).toBeNull();
    expect(matRow.textContent).not.toMatch(/ruby_dust_01|unknown_ash_99|missing_crystal_77/);

    fireEvent.click(container.querySelector('.spell-component-pill--material'));
    const popover = container.querySelector('.pf-component-popover--material');
    expect(popover.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Items: Pinch of Ruby Dust, 2 unresolved materials (not in item catalogue)'
    );
    expect(popover.querySelector('[data-material-notes="true"]')).toBeNull();
  });

  test('useComponentFormatters formatSpellComponents and legacy prose materialComponents stay readable', () => {
    useItemStore.setState({ items: ACCOUNT_B_ITEMS });
    const legacySpell = makeMaterialSpellRecord({
      materialComponents: 'A cup of alchemical oil',
      materialText: undefined
    });

    function Probe({ spell }) {
      const f = useComponentFormatters({ spell });
      return (
        <div>
          <div data-testid="comp-list">{f.formatSpellComponents()}</div>
          <div data-testid="mat-text">{f.formatMaterialComponentsText()}</div>
        </div>
      );
    }

    const { getByTestId } = render(<Probe spell={legacySpell} />);
    expect(getByTestId('comp-list')).toHaveTextContent('A cup of alchemical oil');
    expect(getByTestId('mat-text')).toHaveTextContent('A cup of alchemical oil');
    expect(getByTestId('mat-text').textContent).not.toContain('Unresolved material');
  });
});

describe('Two-Account Round-Trip Proof: Share, Edit with Missing Item, Save, Reopen, Review, GM Rules, and Re-Export', () => {
  jest.setTimeout(20000);
  test('full two-account round-trip preserves unresolved item ID and custom text across export/import, edit, save, reopen, and re-export', async () => {
    // =========================================================================
    // 1. ACCOUNT A (Author): has Pinch of Ruby Dust + Brimstone Cinder Ash
    // =========================================================================
    useItemStore.setState({ items: ACCOUNT_A_ITEMS });
    const authorSpell = makeMaterialSpellRecord({
      id: 'author-cinder-invocation',
      name: 'Cinder Invocation',
      components: ['verbal', 'somatic', 'material'],
      verbalText: 'Ignis verba',
      somaticText: 'Trace spiral arc',
      materialComponents: 'ruby_dust_01,custom_author_ash_99',
      materialText: 'Crushed in a copper mortar before casting'
    });
    const authorNoNotesSpell = makeMaterialSpellRecord({
      id: 'author-silent-dust',
      name: 'Silent Dust Bolt',
      components: ['material'],
      verbalText: undefined,
      somaticText: undefined,
      materialComponents: 'ruby_dust_01,custom_author_ash_99',
      materialText: undefined
    });
    assertCanonicalParity(authorSpell);
    assertCanonicalParity(authorNoNotesSpell);

    seedAccountLibrary('account-a', [authorSpell, authorNoNotesSpell]);

    // Verify Account A's player-facing card resolves both items cleanly
    const viewA = renderSpellCard(authorSpell);
    expect(viewA.container.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Pinch of Ruby Dust, Brimstone Cinder Ash'
    );
    expect(viewA.container.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: Crushed in a copper mortar before casting'
    );
    viewA.unmount();

    // Account A exports library JSON
    const accountAExportJson = exportLibrary(mockAccountPersisted.get('account-a').data, 'json');
    expect(typeof accountAExportJson).toBe('string');

    // =========================================================================
    // 2. ACCOUNT B (Recipient): lacks custom_author_ash_99 in its itemStore
    // =========================================================================
    useItemStore.setState({ items: ACCOUNT_B_ITEMS });
    seedAccountLibrary('account-b', []);

    const importedIntoBData = importLibrary(accountAExportJson);
    expect(importedIntoBData.spells).toHaveLength(2);
    const libB = await importIntoAccountLibrary('account-b', importedIntoBData);
    const importedSpellB = libB.spells.find((s) => s.name === 'Cinder Invocation');
    const importedNoNotesB = libB.spells.find((s) => s.name === 'Silent Dust Bolt');
    expect(importedSpellB).toBeTruthy();
    expect(importedNoNotesB).toBeTruthy();
    expect(importedSpellB.resourceCost.materialComponents).toBe('ruby_dust_01,custom_author_ash_99');
    expect(importedSpellB.resourceCost.materialText).toBe('Crushed in a copper mortar before casting');
    expect(importedNoNotesB.resourceCost.materialText).toBeUndefined();
    assertCanonicalParity(importedSpellB);

    // 2a. Verify Account B's player-facing card (resolved + unresolved + distinct notes)
    const playerCardB = renderSpellCard(importedSpellB);
    expect(playerCardB.container.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Pinch of Ruby Dust, Unresolved material (not in item catalogue)'
    );
    expect(playerCardB.container.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: Crushed in a copper mortar before casting'
    );
    expect(playerCardB.container.querySelector('.material-note')).toHaveTextContent(
      '(not automatically consumed; GM/tabletop-managed)'
    );
    expect(playerCardB.container.textContent).not.toMatch(/custom_author_ash_99|ruby_dust_01/);
    fireEvent.click(playerCardB.container.querySelector('.spell-component-pill--material'));
    expect(playerCardB.container.querySelector('.pf-component-popover-body')).toHaveTextContent(
      'Items: Pinch of Ruby Dust, Unresolved material (not in item catalogue)'
    );
    expect(playerCardB.container.querySelector('.pf-component-popover-meta')).toHaveTextContent(
      'Tabletop requirement · not automatically consumed; GM/tabletop-managed'
    );
    playerCardB.unmount();

    // 2b. Verify omitted-materialText card on Account B exposes zero raw IDs
    const noNotesCardB = renderSpellCard(importedNoNotesB);
    expect(noNotesCardB.container.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Pinch of Ruby Dust, Unresolved material (not in item catalogue)'
    );
    expect(noNotesCardB.container.querySelector('[data-material-notes="true"]')).toBeNull();
    expect(noNotesCardB.container.textContent).not.toMatch(/custom_author_ash_99|ruby_dust_01/);
    noNotesCardB.unmount();

    // 2c. Verify GM component instructions & current rules on Account B
    const compileCheck = definitionFromWizard(importedSpellB, { roomId: 'room-roundtrip-b', classId: 'arcanoneer' });
    expect(compileCheck.ok).toBe(false);
    expect(compileCheck.reason).toMatch(/resourceCost/);

    useGameStore.setState({
      isInMultiplayer: true,
      isGMMode: true,
      multiplayerRoom: { id: 'room-roundtrip-b' },
      multiplayerSocket: null
    });
    const gmView = render(<AuthoredAdmission spell={importedSpellB} />);
    const gmText = gmView.container.textContent;
    expect(gmText).toMatch(/Manual play: Prism cannot run this ability/);
    expect(gmText).toMatch(/Stopped at "resourceCost": Prism cannot run this as authored/);
    expect(gmText).toMatch(/In a shared room an action Prism does not route posts a manual notice in chat/);
    expect(gmView.getByRole('button', { name: /Admit this saved version/i })).toBeDisabled();
    expect(gmText).toMatch(/Spell components or resource formulas/);
    gmView.unmount();
    useGameStore.setState({ isInMultiplayer: false, isGMMode: false, multiplayerRoom: null, multiplayerSocket: null });

    // =========================================================================
    // 3. ACCOUNT B EDITS IN WIZARD: Add Silver Feather, Remove Pinch of Ruby Dust
    // =========================================================================
    useSpellbookStore.setState({
      activeTab: 'wizard',
      wizardEditRequest: { spell: clone(importedSpellB), guard: { isCurrent: () => true } }
    });
    const wizardViewB = render(
      <SpellWizardProvider>
        <SpellWizardWrapper />
      </SpellWizardProvider>
    );
    await waitFor(() => expect(document.querySelector('.edit-mode-indicator')).toBeTruthy());

    await clickWizardStep('Resources');

    // Unresolved item ID is shown with clear label and preserved alongside resolved item
    await waitFor(() => {
      expect(wizardViewB.container.querySelectorAll('.selected-material-item')).toHaveLength(2);
    });
    expect(wizardViewB.container.querySelector('[data-material-id="custom_author_ash_99"]')).toHaveTextContent(
      'Unresolved material (not in item catalogue)'
    );
    expect(wizardViewB.container.querySelector('[data-material-id="custom_author_ash_99"]').textContent).not.toContain(
      'custom_author_ash_99'
    );

    // Add Silver Feather
    await act(async () => {
      fireEvent.click(wizardViewB.getByText('Open Item Library'));
    });
    await act(async () => {
      fireEvent.click(wizardViewB.getByTestId('modal-pick-item-silver_feather_02'));
    });
    expect(wizardViewB.container.querySelectorAll('.selected-material-item')).toHaveLength(3);

    // Remove Pinch of Ruby Dust
    await act(async () => {
      fireEvent.click(wizardViewB.getByLabelText('Remove Pinch of Ruby Dust'));
    });
    const remainingRows = Array.from(wizardViewB.container.querySelectorAll('.selected-material-item'));
    expect(remainingRows).toHaveLength(2);
    expect(remainingRows[0]).toHaveAttribute('data-material-id', 'custom_author_ash_99');
    expect(remainingRows[1]).toHaveAttribute('data-material-id', 'silver_feather_02');

    // Navigate to Review and verify Review card + Compatibility instructions
    await clickWizardStep('Review');
    const reviewPreview = wizardViewB.container.querySelector('.review-spell-preview');
    expect(reviewPreview).toBeTruthy();
    expect(reviewPreview.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Silver Feather, Unresolved material (not in item catalogue)'
    );
    expect(reviewPreview.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: Crushed in a copper mortar before casting'
    );
    expect(reviewPreview.querySelector('.material-note')).toHaveTextContent(
      '(not automatically consumed; GM/tabletop-managed)'
    );
    expect(reviewPreview.textContent).not.toMatch(/custom_author_ash_99|silver_feather_02|ruby_dust_01/);

    await act(async () => {
      fireEvent.click(reviewPreview.querySelector('.spell-component-pill--material'));
    });
    expect(reviewPreview.querySelector('.pf-component-popover--material .pf-component-popover-body')).toHaveTextContent(
      'Items: Silver Feather, Unresolved material (not in item catalogue)'
    );
    expect(reviewPreview.querySelector('.pf-component-popover--material .pf-component-popover-body')).toHaveTextContent(
      'Notes: “Crushed in a copper mortar before casting”'
    );

    const compatSection = wizardViewB.container.querySelector('.exec-compat');
    expect(compatSection).toHaveAttribute('data-state', 'unsupported');
    expect(compatSection).toHaveTextContent('Manual play: Prism cannot run this ability');
    expect(compatSection).toHaveTextContent('Spell components or resource formulas');

    // Save via Step 10 Review canonical save button
    const prevLastMod = importedSpellB.lastModified;
    await act(async () => {
      fireEvent.click(wizardViewB.container.querySelector('.review-actions .save-button'));
    });
    await waitFor(() => {
      const saved = mockAccountPersisted.get('account-b')?.data?.spells?.find((s) => s.id === importedSpellB.id);
      expect(saved).toBeTruthy();
      expect(saved.lastModified).not.toBe(prevLastMod);
    });

    const savedOnB = clone(
      mockAccountPersisted.get('account-b').data.spells.find((s) => s.id === importedSpellB.id)
    );
    expect(savedOnB.resourceCost.materialComponents).toBe('custom_author_ash_99,silver_feather_02');
    expect(savedOnB.resourceCost.materialText).toBe('Crushed in a copper mortar before casting');
    assertCanonicalParity(savedOnB);

    wizardViewB.unmount();

    // =========================================================================
    // 4. REOPEN ON ACCOUNT B & VERIFY RESOURCES + REVIEW SURVIVE SAVE
    // =========================================================================
    useSpellbookStore.setState({
      activeTab: 'wizard',
      wizardEditRequest: { spell: clone(savedOnB), guard: { isCurrent: () => true } }
    });
    const reopenViewB = render(
      <SpellWizardProvider>
        <SpellWizardWrapper />
      </SpellWizardProvider>
    );
    await waitFor(() => expect(document.querySelector('.edit-mode-indicator')).toBeTruthy());

    await clickWizardStep('Resources');
    await waitFor(() => {
      expect(reopenViewB.container.querySelectorAll('.selected-material-item')).toHaveLength(2);
    });
    const reopenedRows = Array.from(reopenViewB.container.querySelectorAll('.selected-material-item'));
    expect(reopenedRows).toHaveLength(2);
    expect(reopenedRows[0]).toHaveAttribute('data-material-id', 'custom_author_ash_99');
    expect(reopenedRows[0]).toHaveAttribute('data-material-resolved', 'false');
    expect(reopenedRows[0]).toHaveTextContent('Unresolved material (not in item catalogue)');
    expect(reopenedRows[1]).toHaveAttribute('data-material-id', 'silver_feather_02');
    expect(reopenedRows[1]).toHaveAttribute('data-material-resolved', 'true');
    expect(reopenedRows[1]).toHaveTextContent('Silver Feather');

    await act(async () => {
      fireEvent.click(reopenViewB.getByTitle('Edit material component description'));
    });
    expect(reopenViewB.container.querySelector('.component-text-input').value).toBe(
      'Crushed in a copper mortar before casting'
    );

    await clickWizardStep('Review');
    const reopenedReview = reopenViewB.container.querySelector('.review-spell-preview');
    expect(reopenedReview.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Silver Feather, Unresolved material (not in item catalogue)'
    );
    expect(reopenedReview.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: Crushed in a copper mortar before casting'
    );
    reopenViewB.unmount();

    // =========================================================================
    // 5. ACCOUNT B EXPORTS -> ACCOUNT A RE-IMPORTS & RESOLVES BOTH ITEMS
    // =========================================================================
    const accountBExportJson = exportLibrary(mockAccountPersisted.get('account-b').data, 'json');
    expect(typeof accountBExportJson).toBe('string');

    useItemStore.setState({ items: ACCOUNT_A_ITEMS });
    seedAccountLibrary('account-a-reimport', []);
    const reimportedForA = importLibrary(accountBExportJson);
    const libAReimport = await importIntoAccountLibrary('account-a-reimport', reimportedForA);
    const roundTrippedSpellOnA = libAReimport.spells.find((s) => s.name === 'Cinder Invocation');

    expect(roundTrippedSpellOnA).toBeTruthy();
    expect(roundTrippedSpellOnA.resourceCost.materialComponents).toBe('custom_author_ash_99,silver_feather_02');
    expect(roundTrippedSpellOnA.resourceCost.materialText).toBe('Crushed in a copper mortar before casting');
    assertCanonicalParity(roundTrippedSpellOnA);

    const finalCardA = renderSpellCard(roundTrippedSpellOnA);
    expect(finalCardA.container.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Brimstone Cinder Ash, Silver Feather'
    );
    expect(finalCardA.container.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: Crushed in a copper mortar before casting'
    );
    expect(finalCardA.container.textContent).not.toContain('Unresolved material');
    expect(finalCardA.container.textContent).not.toMatch(/custom_author_ash_99|silver_feather_02|ruby_dust_01/);

    fireEvent.click(finalCardA.container.querySelector('.spell-component-pill--material'));
    const finalPopover = finalCardA.container.querySelector('.pf-component-popover--material');
    expect(finalPopover.querySelector('[data-material-refs="true"]')).toHaveTextContent(
      'Items: Brimstone Cinder Ash, Silver Feather'
    );
    expect(finalPopover.querySelector('[data-material-notes="true"]')).toHaveTextContent(
      'Notes: “Crushed in a copper mortar before casting”'
    );
  });
});
