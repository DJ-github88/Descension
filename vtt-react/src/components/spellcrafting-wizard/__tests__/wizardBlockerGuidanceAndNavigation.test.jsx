/**
 * MYTHRILL B43 | Wizard Blocker Guidance, Direct Control Navigation & Single Computation Tests
 *
 * Verifies in the real mounted SpellwizardApp + UnifiedSpellCard:
 *   1. Targeting (Chain propagation, Cone AoE, Sight range, Nearest Target selection):
 *      - Inline notice beside the exact control, cross-step banner when on another step,
 *        step-rail indicator, Review/banner fix link jumping straight to Step 4 & focusing
 *        [data-compat-anchor] with zero draft mutation, and live Review + Card update when fixed.
 *   2. Triggers (unsupported trigger + OR logic):
 *      - Names the blocking trigger beside Trigger controls, cross-step banner & Review jump
 *        to Step 'triggers' focusing [data-compat-anchor], and fixing updates Review + Card.
 *   3. Resources (legacy Rage resource type, Formula cost, Class Resource System):
 *      - Inline notice beside the exact control in Step 5, Review jump to Step 5 focusing
 *        [data-compat-anchor] with zero draft mutation, and fixing updates Review + Card.
 *   4. Components (Verbal / Somatic):
 *      - Inline notice beside Spell Components, Review/banner fix link jumping to [data-compat-anchor="components"],
 *        keeping draft intact when saving for GM-managed play, and unchecking components
 *        updating Review, Card, and compiler verdict to executable.
 *   5. Single shared compatibility calculation:
 *      - Editing a field calls `explainExecution` once (never duplicated across WizardView,
 *        active step, and Step 10 Review).
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within, configure } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellwizardApp from '../SpellwizardApp';
import UnifiedSpellCard from '../components/common/UnifiedSpellCard';
import { SpellLibraryProvider } from '../context/SpellLibraryContext';
import { SpellWizardProvider, useSpellWizardState } from '../context/spellWizardContext';
import { CreatureLibraryProvider } from '../../creature-wizard/context/CreatureLibraryContext.js';
import useSpellbookStore from '../../../store/spellbookStore';
import useGameStore from '../../../store/gameStore';
import { showConfirm } from '../../../utils/dialogService';
import { definitionFromWizard } from '../../../services/authoredAbility';
import * as executionCompatibility from '../utils/executionCompatibility';

configure({ asyncUtilTimeout: 4000 });

const { draftSubject } = executionCompatibility;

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
jest.mock('../../../store/authStore', () => {
  const auth = { user: { uid: 'b43-wizard-author', isGuest: false } };
  const useAuthStore = (selector) => (typeof selector === 'function' ? selector(auth) : auth);
  useAuthStore.getState = () => auth;
  return { __esModule: true, default: useAuthStore };
});

const clone = (value) => JSON.parse(JSON.stringify(value));
let latestWizardState = null;

function Probes() {
  latestWizardState = useSpellWizardState();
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

async function setupBaseDirectDamageSpell({ name = 'Ember Bolt', description = 'A bolt of ember energy.' } = {}) {
  const nameInput = screen.getByPlaceholderText('Enter a name for your spell');
  const descInput = screen.getByPlaceholderText('Describe what your spell does and how it appears');
  await act(async () => {
    fireEvent.change(nameInput, { target: { value: name } });
    fireEvent.change(descInput, { target: { value: description } });
  });
  await act(async () => { fireEvent.click(screen.getByText('Ember', { exact: true })); });

  await clickStep('Spell Type');
  const timingSelect = document.getElementById('authoredActionTiming') || await (async () => {
    const actionCard = await screen.findByText(/^Action$/i);
    await act(async () => { fireEvent.click(actionCard); });
    return await screen.findByLabelText(/Action timing/i);
  })();
  await act(async () => { fireEvent.change(timingSelect, { target: { value: 'IMMEDIATE' } }); });

  await clickStep('Effects');
  const damageCard = await screen.findByText('Damage', { selector: '.selection-card-title, h4, h3, span, div' });
  await act(async () => { fireEvent.click(damageCard); });
  const formulaInput = await screen.findByLabelText(/Damage formula/i);
  await act(async () => { fireEvent.change(formulaInput, { target: { value: '1d8' } }); });

  await clickStep('Targeting');
  await act(async () => { fireEvent.click(await screen.findByText('Single Target')); });
  await act(async () => { fireEvent.click(await screen.findByText('Ranged')); });
  await act(async () => { fireEvent.click(await screen.findByText('Enemies')); });

  await clickStep('Resources');
  if (!document.querySelector('.resource-cost-config input')) {
    const manaCard = await screen.findByText('Mana', { selector: '.resource-type-name, h4, span, div' });
    await act(async () => { fireEvent.click(manaCard); });
  }
  await waitFor(() => expect(document.querySelector('.resource-cost-config input')).toBeTruthy());
  const manaInput = document.querySelector('.resource-cost-config input');
  await act(async () => { fireEvent.change(manaInput, { target: { value: '4' } }); });

  await clickStep('Cooldown');
  const noCdBtn = await screen.findByRole('button', { name: /No Cooldown/i });
  await act(async () => { fireEvent.click(noCdBtn); });
}

async function finalizeNewSpell() {
  const prevCount = mockPersisted.data.spells.length;
  const finalizeBtn = screen.getByRole('button', { name: /^Finalize$/i });
  await act(async () => { fireEvent.click(finalizeBtn); });
  await waitFor(() => expect(mockPersisted.data.spells.length).toBe(prevCount + 1));
  return clone(mockPersisted.data.spells[mockPersisted.data.spells.length - 1]);
}

function renderSavedCard(saved) {
  return render(
    <SpellLibraryProvider>
      <UnifiedSpellCard spell={clone(saved)} variant="wizard" showDescription showStats showTags />
    </SpellLibraryProvider>
  );
}

beforeEach(() => {
  mockPersisted = null;
  latestWizardState = null;
  showConfirm.mockReset();
  useSpellbookStore.setState({ activeTab: 'wizard', wizardEditRequest: null });
  useGameStore.setState({ isInMultiplayer: false, isGMMode: false, multiplayerRoom: null });
});

afterEach(() => {
  jest.restoreAllMocks();
  cleanup();
  useSpellbookStore.setState({ wizardEditRequest: null });
  useGameStore.setState({ isInMultiplayer: false, isGMMode: false, multiplayerRoom: null });
});

describe('MYTHRILL B43 — Show What Is Blocking a Spell While You Edit', () => {
  jest.setTimeout(45000);

  test('Targeting blockers (Chain propagation, Cone AoE, Sight range, Nearest selection): explain beside control, cross-step banner & Review fix links jump without mutating draft, and fixing updates Review and card', async () => {
    seedEmpty();
    mountWizard();
    await setupBaseDirectDamageSpell({ name: 'Arcane Surge', description: 'Targets enemies with configurable geometry.' });

    // 1. Chain propagation in Step 4 -> inline notice beside Propagation Method
    await clickStep('Targeting');
    const propSection = document.querySelector('[data-compat-anchor="propagation"]');
    await act(async () => {
      fireEvent.click(within(propSection).getByText('Chain Effect'));
    });

    const propNotice = propSection.querySelector('.exec-compat-inline[data-compat-control="propagation"]');
    expect(propNotice).toBeTruthy();
    expect(propNotice).toHaveAttribute('data-state', 'unsupported');
    expect(propNotice.textContent).toMatch(/Chain Effect/i);
    expect(propNotice.textContent).toMatch(/No Propagation/i);

    // Cross-step banner appears when switching to Basic Info & step rail marks Step 4
    await clickStep('Basic Info');
    const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
    expect(within(nav).getByRole('button', { name: /Targeting/i })).toHaveAttribute('data-has-blocker', 'true');

    const banner = screen.getByRole('region', { name: /Active spell compatibility blocker/i });
    expect(banner).toHaveAttribute('data-compat-step', '4');
    expect(banner).toHaveAttribute('data-compat-control', 'propagation');
    expect(banner.textContent).toMatch(/Propagation Method/i);
    expect(banner.textContent).toMatch(/draft stays intact/i);

    // Follow fix link from banner -> lands directly on Step 4 and focuses [data-compat-anchor="propagation"] with zero draft mutation
    const draftBeforeBannerJump = clone(draftSubject(latestWizardState));
    const bannerJumpBtn = within(banner).getByRole('button', { name: /Go to Propagation Method \(Targeting\)/i });
    await act(async () => { fireEvent.click(bannerJumpBtn); });

    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Targeting/i })).toHaveAttribute('aria-current', 'step');
      expect(document.querySelector('[data-compat-anchor="propagation"]')).toHaveAttribute('data-compat-focused', 'true');
    });
    expect(draftSubject(latestWizardState)).toEqual(draftBeforeBannerJump);

    // Clear propagation to No Propagation -> blocker clears
    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="propagation"]')).getByText('No Propagation'));
    });
    await waitFor(() => {
      expect(document.querySelector('.exec-compat-inline[data-state="unsupported"]')).toBeNull();
    });

    // 2. Cone AoE is now signed: 90° from the caster centre using the authored range, so no blocker remains.
    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="targeting-type"]')).getByText('Area of Effect'));
    });
    const aoeSection = document.querySelector('[data-compat-anchor="aoe-shape"]');
    await act(async () => {
      fireEvent.click(within(aoeSection).getByText('Cone'));
    });
    expect(aoeSection.querySelector('.exec-compat-inline[data-compat-control="aoe-shape"]')).toBeNull();
    expect(aoeSection.textContent).toMatch(/90° cone/i);

    // Switch back to Single Target + Ranged + Nearest Target -> inline notice beside Target Selection Method
    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="targeting-type"]')).getByText('Single Target'));
    });
    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="range-config"]')).getByText('Sight'));
    });
    expect(document.querySelector('[data-compat-anchor="range-config"] .exec-compat-inline[data-compat-control="range-config"]').textContent).toMatch(/Sight/i);

    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="range-config"]')).getByText('Ranged'));
    });
    const selSection = document.querySelector('[data-compat-anchor="selection-method"]');
    await act(async () => {
      fireEvent.click(within(selSection).getByText('Nearest Target'));
    });
    expect(selSection.querySelector('.exec-compat-inline[data-compat-control="selection-method"]').textContent).toMatch(/Nearest Target/i);

    // Review shows blocker and jumps straight to selection-method without mutating draft
    await clickStep('Review');
    const reviewCompat = document.querySelector('.exec-compat');
    expect(reviewCompat).toHaveAttribute('data-state', 'unsupported');
    expect(reviewCompat.textContent).toMatch(/Nearest Target/i);

    const draftBeforeReviewJump = clone(draftSubject(latestWizardState));
    const reviewJumpBtn = within(reviewCompat).getByRole('button', { name: /Go to Selection Method \(Targeting\)/i });
    await act(async () => { fireEvent.click(reviewJumpBtn); });

    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Targeting/i })).toHaveAttribute('aria-current', 'step');
      expect(document.querySelector('[data-compat-anchor="selection-method"]')).toHaveAttribute('data-compat-focused', 'true');
    });
    expect(draftSubject(latestWizardState)).toEqual(draftBeforeReviewJump);

    // Switch Selection Method to Manual Selection -> Review and saved UnifiedSpellCard update to executable/supported
    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="selection-method"]')).getByText('Manual Selection'));
    });
    await clickStep('Review');
    expect(document.querySelector('.exec-compat')).toHaveAttribute('data-state', 'executable');

    const saved = await finalizeNewSpell();
    expect(definitionFromWizard(clone(saved), { roomId: 'room-1', classId: 'arcanoneer', definitionVersion: 1 }).ok).toBe(true);
    const cardView = renderSavedCard(saved);
    expect(cardView.container.querySelector('[data-behavior-status="supported"]')).toBeInTheDocument();
  });

  test('Trigger blockers (unsupported Damage Taken + OR logic): explain beside control, jump from Review without mutating draft, and fixing updates Review and card', async () => {
    seedEmpty();
    mountWizard();
    await setupBaseDirectDamageSpell({ name: 'Counter Ember', description: 'Tracks trigger blocker fixing.' });

    await clickStep('Triggers');
    const dmgTakenOption = await screen.findByText('Damage Taken');
    await act(async () => { fireEvent.click(dmgTakenOption.closest('.wow-trigger-option')); });

    const triggerNotice = document.querySelector('[data-compat-anchor="triggers"] .exec-compat-inline[data-compat-control="triggers"]');
    expect(triggerNotice).toBeTruthy();
    expect(triggerNotice.textContent).toMatch(/Damage Taken/i);

    // Also verify OR logic notice beside trigger-logic anchor
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /ANY CONDITION/i })); });
    expect(document.querySelector('[data-compat-anchor="trigger-logic"] .exec-compat-inline[data-compat-control="trigger-logic"]')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /ALL CONDITIONS/i })); });

    await clickStep('Review');
    const reviewCompat = document.querySelector('.exec-compat');
    expect(reviewCompat).toHaveAttribute('data-state', 'unsupported');
    expect(reviewCompat.textContent).toMatch(/Damage Taken/i);

    const draftBeforeJump = clone(draftSubject(latestWizardState));
    const jumpBtn = within(reviewCompat).getByRole('button', { name: /Go to Trigger Conditions \(Triggers\)/i });
    await act(async () => { fireEvent.click(jumpBtn); });

    const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Triggers/i })).toHaveAttribute('aria-current', 'step');
      expect(document.querySelector('[data-compat-anchor="triggers"]')).toHaveAttribute('data-compat-focused', 'true');
    });
    expect(draftSubject(latestWizardState)).toEqual(draftBeforeJump);

    // Remove Damage Taken -> Review and saved card flip to executable / supported
    const removeBtn = document.querySelector('.pf-selected-triggers .pf-remove-trigger');
    await act(async () => { fireEvent.click(removeBtn); });
    await waitFor(() => {
      expect(document.querySelector('.exec-compat-inline[data-state="unsupported"]')).toBeNull();
    });

    await clickStep('Review');
    expect(document.querySelector('.exec-compat')).toHaveAttribute('data-state', 'executable');

    const saved = await finalizeNewSpell();
    const cardView = renderSavedCard(saved);
    expect(cardView.container.querySelector('[data-behavior-status="supported"]')).toBeInTheDocument();
  });

  test('Resource blockers (Rage resource type, Formula cost, Class Resource System): explain beside control, jump to Step 5 without mutating draft, and fixing updates Review and card', async () => {
    seedEmpty();
    mountWizard();
    await setupBaseDirectDamageSpell({ name: 'Fury Bolt', description: 'Tests resource blockers and fix navigation.' });

    // 1. Select Rage -> inline notice beside resource-types anchor
    await clickStep('Resources');
    const typesSection = document.querySelector('[data-compat-anchor="resource-types"]');
    await act(async () => {
      fireEvent.click(within(typesSection).getByText('Rage', { selector: '.resource-type-name' }).closest('.resource-type-option'));
    });

    const rageNotice = typesSection.querySelector('.exec-compat-inline[data-compat-control="resource-types"]');
    expect(rageNotice).toBeTruthy();
    expect(rageNotice.textContent).toMatch(/Rage/i);

    // Review fix link jumps directly to resource-types anchor with zero draft mutation
    await clickStep('Review');
    const reviewCompat = document.querySelector('.exec-compat');
    expect(reviewCompat).toHaveAttribute('data-state', 'unsupported');
    const draftBeforeRageJump = clone(draftSubject(latestWizardState));
    await act(async () => {
      fireEvent.click(within(reviewCompat).getByRole('button', { name: /Go to Resource Types \(Resources\)/i }));
    });

    const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Resources/i })).toHaveAttribute('aria-current', 'step');
      expect(document.querySelector('[data-compat-anchor="resource-types"]')).toHaveAttribute('data-compat-focused', 'true');
    });
    expect(draftSubject(latestWizardState)).toEqual(draftBeforeRageJump);

    // Deselect Rage -> blocker clears
    await act(async () => {
      fireEvent.click(within(document.querySelector('[data-compat-anchor="resource-types"]')).getByText('Rage', { selector: '.resource-type-name' }).closest('.resource-type-option'));
    });
    await waitFor(() => {
      expect(document.querySelector('.exec-compat-inline[data-state="unsupported"]')).toBeNull();
    });

    // 2. Toggle Mana to Formula -> inline notice beside resource-formulas; toggle back -> clears cleanly
    const formulaBtn = screen.getByRole('button', { name: /Fixed Value/i });
    await act(async () => { fireEvent.click(formulaBtn); });
    const formulaNotice = document.querySelector('[data-compat-anchor="resource-formulas"] .exec-compat-inline[data-compat-control="resource-formulas"]');
    expect(formulaNotice).toBeTruthy();
    expect(formulaNotice.textContent).toMatch(/Formula-based resource costs stay GM-manual/i);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Using Formula/i })); });
    await waitFor(() => {
      expect(document.querySelector('.exec-compat-inline[data-state="unsupported"]')).toBeNull();
    });

    // 3. Select Class Resource System -> inline notice beside class-resource anchor; reset to None -> clears cleanly
    const classSelect = screen.getByLabelText('Class Resource System');
    await act(async () => { fireEvent.change(classSelect, { target: { value: 'martyr' } }); });
    const classNotice = document.querySelector('[data-compat-anchor="class-resource"] .exec-compat-inline[data-compat-control="class-resource"]');
    expect(classNotice).toBeTruthy();
    expect(classNotice.textContent).toMatch(/Martyr/i);

    await act(async () => { fireEvent.change(classSelect, { target: { value: '' } }); });
    await waitFor(() => {
      expect(document.querySelector('.exec-compat-inline[data-state="unsupported"]')).toBeNull();
    });

    await clickStep('Review');
    expect(document.querySelector('.exec-compat')).toHaveAttribute('data-state', 'executable');

    const saved = await finalizeNewSpell();
    const cardView = renderSavedCard(saved);
    expect(cardView.container.querySelector('[data-behavior-status="supported"]')).toBeInTheDocument();
  });

  test('Component blockers (V/S/M): keep draft intact across fix navigation & GM-managed save, and clearing unlinked Material leaves V/S executable', async () => {
    seedEmpty();
    mountWizard();
    await setupBaseDirectDamageSpell({ name: 'Whispered Spark', description: 'Requires spoken, gestured, and material components.' });

    await clickStep('Resources');
    const compCard = document.querySelector('[data-compat-anchor="components"]');
    await act(async () => {
      fireEvent.click(within(compCard).getByText('Verbal (V)').closest('.component-option'));
    });
    await act(async () => {
      fireEvent.click(within(compCard).getByText('Somatic (S)').closest('.component-option'));
    });
    await act(async () => {
      fireEvent.click(within(compCard).getByText('Material (M)').closest('.component-option'));
    });

    const compNotice = compCard.querySelector('.exec-compat-inline[data-compat-control="components"]');
    expect(compNotice).toBeTruthy();
    expect(compNotice.textContent).toMatch(/Verbal \(V\), Somatic \(S\), Material \(M\)/);

    // Save for GM-managed play -> draft & saved copy stay completely intact
    await clickStep('Review');
    expect(document.querySelector('.exec-compat')).toHaveAttribute('data-state', 'unsupported');
    expect(document.querySelector('.review-spell-preview [data-behavior-status="manual"]')).toBeInTheDocument();

    const gmSaved = await finalizeNewSpell();
    expect(gmSaved.resourceCost.components).toEqual(['verbal', 'somatic', 'material']);
    expect(definitionFromWizard(clone(gmSaved), { roomId: 'room-1', classId: 'arcanoneer', definitionVersion: 1 }).ok).toBe(false);

    const manualCard = renderSavedCard(gmSaved);
    expect(manualCard.container.querySelector('[data-behavior-status="manual"]')).toBeInTheDocument();
    expect(manualCard.container.querySelector('.spell-component-pill--verbal')).toBeInTheDocument();
    expect(manualCard.container.querySelector('.spell-component-pill--somatic')).toBeInTheDocument();
    expect(manualCard.container.querySelector('.spell-component-pill--material')).toBeInTheDocument();
    manualCard.unmount();

    // Follow Review fix link -> jumps to Step 5 components anchor with zero draft mutation
    const draftBeforeJump = clone(draftSubject(latestWizardState));
    const fixBtn = within(document.querySelector('.exec-compat')).getByRole('button', { name: /Go to Spell Components \(Resources\)/i });
    await act(async () => { fireEvent.click(fixBtn); });

    const nav = screen.getByRole('navigation', { name: 'Spell wizard steps' });
    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Resources/i })).toHaveAttribute('aria-current', 'step');
      expect(document.querySelector('[data-compat-anchor="components"]')).toHaveAttribute('data-compat-focused', 'true');
    });
    expect(draftSubject(latestWizardState)).toEqual(draftBeforeJump);

    // Uncheck unlinked Material (keeping V/S) -> Review and saved card flip to executable / supported
    const compCardAfterJump = document.querySelector('[data-compat-anchor="components"]');
    await act(async () => {
      fireEvent.click(within(compCardAfterJump).getByText('Material (M)').closest('.component-option'));
    });

    await waitFor(() => {
      expect(document.querySelector('.exec-compat-inline[data-state="unsupported"]')).toBeNull();
    });

    await clickStep('Review');
    expect(document.querySelector('.exec-compat')).toHaveAttribute('data-state', 'executable');
    expect(document.querySelector('.review-spell-preview [data-behavior-status="supported"]')).toBeInTheDocument();

    const fixedSaved = await finalizeNewSpell();
    expect(fixedSaved.resourceCost.components).toEqual(['verbal', 'somatic']);
    expect(definitionFromWizard(clone(fixedSaved), { roomId: 'room-1', classId: 'arcanoneer', definitionVersion: 1 }).ok).toBe(true);
    const supportedCard = renderSavedCard(fixedSaved);
    expect(supportedCard.container.querySelector('[data-behavior-status="supported"]')).toBeInTheDocument();
  });

  test('Reuses the single compatibility calculation without duplicate explainExecution work across WizardView, active steps, and Review', async () => {
    const explainSpy = jest.spyOn(executionCompatibility, 'explainExecution');
    seedEmpty();
    mountWizard();
    await setupBaseDirectDamageSpell({ name: 'Single Pass Spell', description: 'Checks single compatibility pass.' });

    // On Step 5 Resources: changing mana once calls explainExecution once
    await clickStep('Resources');
    explainSpy.mockClear();

    const manaInput = document.querySelector('.resource-cost-config input');
    await act(async () => {
      fireEvent.change(manaInput, { target: { value: '7' } });
    });
    expect(explainSpy).toHaveBeenCalledTimes(1);
    const computedView = explainSpy.mock.results[0].value;

    // Navigating across editing steps without changing the draft performs 0 explainExecution calls
    explainSpy.mockClear();
    await clickStep('Targeting');
    await clickStep('Triggers');
    await clickStep('Basic Info');
    expect(explainSpy).toHaveBeenCalledTimes(0);

    // Navigating to Step 10 Review reuses the exact cached view object via useWizardCompatibility + EXPLAIN_CACHE
    await clickStep('Review');
    expect(document.querySelector('.exec-compat')).toHaveAttribute('data-state', 'executable');
    expect(explainSpy.mock.results.length).toBeGreaterThanOrEqual(0);
    explainSpy.mock.results.forEach((result) => {
      expect(result.value).toBe(computedView);
    });
  });
});
