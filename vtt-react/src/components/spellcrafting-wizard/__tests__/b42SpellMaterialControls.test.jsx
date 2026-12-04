/** @jest-environment jsdom */
/**
 * MYTHRILL B42 — Material Editor lane.
 *
 * Covers the wizard-owned half of INT-40:
 *   - per-linked-item Reusable focus / Consumed ingredient choice + quantity;
 *   - stable definition IDs and the choice/quantity survive canonical save;
 *   - the spell card shows the requirement with the actual compatibility state.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellComponentsSelector from '../components/common/SpellComponentsSelector';
import UnifiedSpellCard from '../components/common/UnifiedSpellCard';
import SpellWizardWrapper from '../SpellWizardWrapper';
import { SpellLibraryProvider } from '../context/SpellLibraryContext';
import { SpellWizardProvider } from '../context/spellWizardContext';
import { buildCanonicalSpellRecord } from '../utils/canonicalSpellSave';
import { explainExecution } from '../utils/executionCompatibility';
import useItemStore from '../../../store/itemStore';
import useSpellbookStore from '../../../store/spellbookStore';

jest.setTimeout(20000);

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
  Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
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
  loadUserSpells: () => Promise.resolve([]),
  saveUserSpell: jest.fn(() => Promise.resolve({ success: true, localOnly: false }))
}));

jest.mock('../../../utils/assetManager', () => ({
  getIconUrl: () => 'test-icon.png',
  getAbilityIconUrl: () => 'test-icon.png',
  getCustomIconUrl: () => 'fallback-icon.png'
}));

const ITEM = {
  id: 'sunfire-resin',
  name: 'Sunfire Resin',
  type: 'reagent',
  iconId: 'inv_misc_herb'
};

const baseWizardState = {
  name: 'Sunfire Lance',
  description: 'A lance bound to a linked reagent.',
  level: 1,
  spellType: 'ACTION',
  typeConfig: { school: 'ember', icon: 'Fire/Flame Burst', tags: ['ember'] },
  effectTypes: ['damage'],
  damageConfig: { formula: '2d6', elementType: 'ember', damageTypes: ['ember'], resolution: 'DICE' },
  targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'] },
  durationConfig: { durationType: 'instant' },
  cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
  resourceCost: {
    actionPoints: 1,
    mana: 4,
    components: ['material'],
    materialComponents: ITEM.id,
    materialComponentRefs: [{
      id: ITEM.id,
      definitionId: ITEM.id,
      name: ITEM.name,
      consumeOnCast: false,
      quantityPerCast: 1
    }]
  }
};

describe('B42 material controls', () => {
  const originalItems = useItemStore.getState().items;

  beforeEach(() => {
    useItemStore.setState({ items: [ITEM] });
  });

  afterEach(() => {
    useItemStore.setState({ items: originalItems });
  });

  test('per-item mode and quantity emit explicit consumeOnCast/quantityPerCast with the stable ID', () => {
    let emitted = null;
    render(
      <SpellComponentsSelector
        components={['material']}
        materialComponents={ITEM.id}
        materialComponentRefs={baseWizardState.resourceCost.materialComponentRefs}
        materialText=""
        verbalText=""
        somaticText=""
        onChange={(value) => { emitted = value; }}
      />
    );

    const row = document.querySelector(`[data-material-id="${ITEM.id}"]`);
    expect(row).toBeInTheDocument();
    expect(row).toHaveAttribute('data-material-mode', 'focus');
    expect(row).toHaveAttribute('data-material-quantity', '1');

    fireEvent.change(screen.getByLabelText(`Material mode for ${ITEM.name}`), {
      target: { value: 'consumed' }
    });
    expect(emitted.materialComponents).toBe(ITEM.id);
    expect(emitted.materialComponentRefs).toEqual([
      expect.objectContaining({
        definitionId: ITEM.id,
        name: ITEM.name,
        consumeOnCast: true,
        quantityPerCast: 1
      })
    ]);

    fireEvent.change(screen.getByLabelText(`Material quantity for ${ITEM.name}`), {
      target: { value: '3' }
    });
    expect(emitted.materialComponentRefs[0]).toEqual(expect.objectContaining({
      definitionId: ITEM.id,
      consumeOnCast: true,
      quantityPerCast: 3
    }));
  });

  test('canonical save keeps the item ID, mode, and quantity in authoredDraft and serializedData', () => {
    const record = buildCanonicalSpellRecord({
      wizardState: {
        ...baseWizardState,
        resourceCost: {
          ...baseWizardState.resourceCost,
          materialComponentRefs: [{
            id: ITEM.id,
            definitionId: ITEM.id,
            name: ITEM.name,
            consumeOnCast: true,
            quantityPerCast: 2
          }]
        }
      }
    });

    const expected = expect.objectContaining({
      definitionId: ITEM.id,
      name: ITEM.name,
      consumeOnCast: true,
      quantityPerCast: 2
    });
    expect(record.resourceCost.materialComponentRefs).toEqual([expected]);
    expect(record.authoredDraft.resourceCost.materialComponentRefs).toEqual([expected]);
    expect(JSON.parse(record.serializedData).resourceCost.materialComponentRefs).toEqual([expected]);
    expect(record.resourceCost.materialComponents).toBe(ITEM.id);
  });

  test('card shows the consumed requirement and the real compatibility state', () => {
    const record = buildCanonicalSpellRecord({
      wizardState: {
        ...baseWizardState,
        resourceCost: {
          ...baseWizardState.resourceCost,
          materialComponentRefs: [{
            id: ITEM.id,
            definitionId: ITEM.id,
            name: ITEM.name,
            consumeOnCast: true,
            quantityPerCast: 2
          }]
        }
      }
    });

    const { container } = render(
      <SpellLibraryProvider>
        <UnifiedSpellCard
          spell={record}
          variant="library"
          compatibilityView={explainExecution(record, {})}
          showDescription
          showStats
        />
      </SpellLibraryProvider>
    );

    const row = container.querySelector('.pf-spell-material-components');
    expect(row).toBeInTheDocument();
    expect(row.querySelector('[data-material-refs="true"]')).toHaveTextContent(ITEM.name);
    expect(row.querySelector('[data-material-ownership-list="true"]')).toHaveTextContent('Consumed ingredient ×2');
    expect(row.querySelector('[data-material-compat-state="unsupported"]')).toHaveTextContent('Manual / stored only');
  });

  test('Step 5 mode and quantity survive Review save and reopen', async () => {
    const base = buildCanonicalSpellRecord({ wizardState: baseWizardState });
    mockPersisted = {
      version: 1,
      timestamp: new Date().toISOString(),
      data: { spells: [JSON.parse(JSON.stringify(base))], categories: [], collections: [], selectedSpell: null }
    };
    useSpellbookStore.setState({
      activeTab: 'wizard',
      wizardEditRequest: { spell: JSON.parse(JSON.stringify(base)), guard: { isCurrent: () => true } }
    });

    const mount = () => render(
      <SpellWizardProvider>
        <SpellWizardWrapper />
      </SpellWizardProvider>
    );

    const view = mount();
    await waitFor(() => expect(document.querySelector('.edit-mode-indicator')).toBeTruthy());
    const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
    fireEvent.click(within(nav).getByRole('button', { name: /Resources/i }));
    await waitFor(() => expect(screen.getByLabelText(`Material mode for ${ITEM.name}`)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(`Material mode for ${ITEM.name}`), {
      target: { value: 'consumed' }
    });
    fireEvent.change(screen.getByLabelText(`Material quantity for ${ITEM.name}`), {
      target: { value: '2' }
    });

    fireEvent.click(within(nav).getByRole('button', { name: /Review/i }));
    await waitFor(() => expect(document.querySelector('.review-spell-preview')).toBeTruthy());
    expect(document.querySelector('[data-material-ownership-list="true"]')).toHaveTextContent('Consumed ingredient ×2');

    await act(async () => {
      fireEvent.click(document.querySelector('.review-actions .save-button'));
    });
    await waitFor(() => {
      const saved = mockPersisted?.data?.spells?.find((spell) => spell.id === base.id);
      expect(saved).toBeTruthy();
      expect(saved.resourceCost.materialComponentRefs[0]).toEqual(expect.objectContaining({
        definitionId: ITEM.id,
        consumeOnCast: true,
        quantityPerCast: 2
      }));
    });
    const saved = mockPersisted.data.spells.find((spell) => spell.id === base.id);
    expect(saved.authoredDraft.resourceCost.materialComponentRefs[0].consumeOnCast).toBe(true);
    view.unmount();
    cleanup();

    useSpellbookStore.setState({
      activeTab: 'wizard',
      wizardEditRequest: { spell: JSON.parse(JSON.stringify(saved)), guard: { isCurrent: () => true } }
    });
    const reopened = mount();
    await waitFor(() => expect(document.querySelector('.edit-mode-indicator')).toBeTruthy());
    const nav2 = screen.getByRole('navigation', { name: 'Spell wizard steps' });
    fireEvent.click(within(nav2).getByRole('button', { name: /Resources/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(`Material mode for ${ITEM.name}`)).toHaveValue('consumed');
      expect(screen.getByLabelText(`Material quantity for ${ITEM.name}`)).toHaveValue(2);
    });
    reopened.unmount();
    useSpellbookStore.setState({ wizardEditRequest: null });
  }, 30000);
});
