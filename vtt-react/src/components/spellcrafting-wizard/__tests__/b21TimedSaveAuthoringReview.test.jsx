/**
 * MYTHRILL B21 — Timed Saves from the Wizard (@timed-save-authoring)
 *
 * Proves the complete client lifecycle for a fresh second spell ("Galebind Dart")
 * exercising N0E's timed-save + structured target-turn expiry rule, plus the N0E
 * Control authored-effect:v1 reopen/normalize parity fix in authoredAbility.js:
 *   1. Authoring via DebuffEffects UI (DC clear/edit without snap-back, Agility DC 13, Target Turn End x2, -15 ft).
 *   2. Step 10 Review & UnifiedSpellCard + ExecutionCompatibility + SpellBehaviorFlow + SpellCompatibilityCard
 *      naming the exact save ("Agility DC 13"), outcome (rider negated; direct storm damage applies on both outcomes),
 *      and structured expiry ("expires at the 2nd upcoming end of the target's turn"), plus negative guard when save is OFF.
 *   3. Share (library export/import & community download) -> Reopen into DebuffEffects -> Save Update -> Compiler parity.
 *   4. N0E Control authored-effect:v1 round-trip with normalized { durationType: 'instant', durationValue: 0, durationUnit: 'instant' }.
 */
import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import DebuffEffects from '../data/effects/DebuffEffects';
import Step10Review from '../components/steps/Step10Review';
import UnifiedSpellCard from '../components/common/UnifiedSpellCard';
import SpellCompatibilityCard from '../components/common/SpellCompatibilityCard';
import { saveDisclosureForRecord } from '../components/common/spellSavePresentation';
import { SpellLibraryProvider } from '../context/SpellLibraryContext';
import { SpellWizardProvider, useSpellWizardState, useSpellWizardDispatch, actionCreators } from '../context/spellWizardContext';
import { CreatureLibraryProvider } from '../../creature-wizard/context/CreatureLibraryContext.js';
import { definitionFromWizard, EFFECT_CAPABILITY } from '../../../services/authoredAbility';
import { buildCanonicalSpellRecord } from '../utils/canonicalSpellSave';
import { buildDownloadedLibrarySpell } from '../components/library/CommunitySpellsTab';
import { exportLibrary, importLibrary } from '../core/utils/libraryManager';
import { serializeSpell, deserializeSpell } from '../core/utils/spellSerializer';
import { normalizeSpell } from '../core/utils/spellNormalizer';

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
  saveUserSpell: () => Promise.resolve({ success: true })
}));
jest.mock('../../../services/firebase/communitySpellService', () => ({
  getAllCommunitySpells: () => Promise.resolve([]),
  searchSpells: () => Promise.resolve([]),
  uploadSpell: jest.fn(),
  downloadSpell: jest.fn(),
  getCommunitySpellById: jest.fn(),
  voteSpell: jest.fn(),
  favoriteSpell: jest.fn(),
  getSpellVoteStatuses: () => Promise.resolve({}),
  getSpellFavoriteStatuses: () => Promise.resolve({})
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
  const authState = { user: { uid: 'b21-author-tester', isGuest: false } };
  const useAuthStore = (selector) => (typeof selector === 'function' ? selector(authState) : authState);
  useAuthStore.getState = () => authState;
  return { __esModule: true, default: useAuthStore };
});
jest.mock('../../../store/gameStore', () => {
  const gameState = { isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'b21-room' } };
  const useGameStore = (selector) => (typeof selector === 'function' ? selector(gameState) : gameState);
  useGameStore.getState = () => gameState;
  return { __esModule: true, default: useGameStore };
});

function buildGalebindDartBaseDraft(authoredDebuffConfig) {
  return {
    id: 'spell-galebind-dart-b21',
    authoredDefinitionId: '77777777-7777-4777-8777-777777777721',
    definitionVersion: 1,
    name: 'Galebind Dart',
    description: 'Fires a storm dart that slows the target by 15 ft until the 2nd upcoming end of the target\'s turn unless it succeeds on an Agility save.',
    spellType: 'ACTION',
    typeConfig: { school: 'storm', icon: 'Lightning/Lightning Bolt', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'debuff'],
    effectsMap: { damage: true, debuff: true },
    durationConfig: { durationType: 'instant', durationValue: 0, durationUnit: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['enemy'],
      maxTargets: 1,
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual'
    },
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 2,
      components: [],
      resourceTypes: ['mana', 'actionPoints'],
      resourceValues: { mana: 2, actionPoints: 1 }
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    damageConfig: {
      formula: '1d6+2',
      damageType: 'direct',
      resolution: 'DICE',
      elementType: 'storm',
      damageTypes: ['storm'],
      canCrit: false,
      savingThrow: false
    },
    debuffConfig: authoredDebuffConfig
  };
}

describe('MYTHRILL B21 — Timed-Save Authoring, Review & Reopen Parity (@timed-save-authoring)', () => {
  jest.setTimeout(30000);

  beforeEach(() => {
    mockPersisted = null;
  });

  afterEach(() => {
    cleanup();
  });

  test('authors Galebind Dart via DebuffEffects UI, shows accurate Review save/outcome/expiry, survives Share+Reopen, and preserves N0E Control round-trip', async () => {
    let latestWizardState = null;

    function AuthoringHarness() {
      const state = useSpellWizardState();
      const dispatch = useSpellWizardDispatch();
      const [mounted, setMounted] = useState(false);
      latestWizardState = state;
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              dispatch(actionCreators.setSpellType('ACTION'));
              dispatch(actionCreators.addEffectType('debuff'));
              dispatch(actionCreators.updateEffectsMap({ debuff: true }));
              dispatch(actionCreators.updateDurationConfig({ durationType: 'rounds', durationValue: 3 }));
              dispatch(actionCreators.updateDebuffConfig({
                debuffType: 'statReduction',
                label: '',
                duration: 3,
                durationValue: 3,
                durationType: 'rounds',
                durationUnit: 'rounds',
                canBeDispelled: true,
                concentrationRequired: false,
                stackingRule: 'replace',
                maxStacks: 1,
                statPenalties: [],
                statusEffects: [],
                isProgressive: false,
                progressiveStages: [],
                hasSavingThrow: false,
                difficultyClass: 15,
                savingThrow: 'constitution',
                saveOutcome: 'negates',
                effects: []
              }));
              setMounted(true);
            }}
          >
            Init Debuff UI
          </button>
          {mounted && <DebuffEffects state={state} dispatch={dispatch} actionCreators={actionCreators} />}
        </div>
      );
    }

    const { container } = render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <SpellWizardProvider>
            <AuthoringHarness />
          </SpellWizardProvider>
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Init Debuff UI'));
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Debuff effect label'), { target: { value: 'Galebind Drag' } });
      fireEvent.click(screen.getByRole('button', { name: 'Target Turn End' }));
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Debuff target turn count'), { target: { value: '2' } });
      fireEvent.click(screen.getByText('Utility'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Movement Speed'));
      fireEvent.click(screen.getByLabelText('Enable debuff saving throw'));
    });

    const penaltyInput = container.querySelector('.pf-stat-input');
    expect(penaltyInput).not.toBeNull();
    await act(async () => {
      fireEvent.change(penaltyInput, { target: { value: '-15' } });
      fireEvent.blur(penaltyInput);
    });

    // Clear DC to '' without snapping back to 15, then enter 13 and choose Agility
    const dcInput = screen.getByLabelText('Debuff saving throw DC');
    await act(async () => {
      fireEvent.change(dcInput, { target: { value: '' } });
    });
    expect(dcInput.value).toBe('');

    await act(async () => {
      fireEvent.change(dcInput, { target: { value: '13' } });
      fireEvent.click(screen.getByRole('button', { name: /Agility/i }));
    });

    // Verify Halves vs Negate button wording reflects selected outcome, ending on Negate
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Halves' }));
    });
    expect(screen.getByLabelText('Enable debuff saving throw').textContent).toMatch(/Halves Debuff/i);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Negate' }));
    });
    expect(screen.getByLabelText('Enable debuff saving throw').textContent).toMatch(/Negates Debuff/i);

    await waitFor(() => {
      expect(latestWizardState.debuffConfig.label).toBe('Galebind Drag');
      expect(latestWizardState.debuffConfig.durationType).toBe('target_turn_end');
      expect(latestWizardState.debuffConfig.durationValue).toBe(2);
      expect(latestWizardState.debuffConfig.statPenalties[0]).toMatchObject({
        id: 'movement_speed',
        magnitude: -15,
        magnitudeType: 'flat'
      });
      expect(latestWizardState.debuffConfig.hasSavingThrow).toBe(true);
      expect(latestWizardState.debuffConfig.savingThrow).toBe('agility');
      expect(latestWizardState.debuffConfig.difficultyClass).toBe(13);
      expect(latestWizardState.debuffConfig.saveOutcome).toBe('negates');
    });

    // 2. Build canonical record & compile through definitionFromWizard
    const galebindDraft = buildGalebindDartBaseDraft(JSON.parse(JSON.stringify(latestWizardState.debuffConfig)));
    const savedRecord = buildCanonicalSpellRecord({ wizardState: galebindDraft });
    expect(JSON.parse(savedRecord.serializedData)).toEqual(savedRecord.authoredDraft);

    const compiled = definitionFromWizard(savedRecord, { roomId: 'b21-room', classId: 'arcanoneer', definitionVersion: 1 });
    expect(compiled.ok).toBe(true);
    expect(compiled.definition).toMatchObject({
      schemaVersion: 3,
      capability: EFFECT_CAPABILITY,
      name: 'Galebind Dart',
      effects: {
        direct: { kind: 'damage', formula: '1d6+2', damageTypes: ['storm'] },
        condition: { kind: 'movement', feet: -15, label: 'Galebind Drag' },
        save: { scope: 'condition', ability: 'agility', dc: 13, outcome: 'negates' }
      },
      timing: {
        expiryPolicy: 'target-end-count',
        occurrences: 2,
        authoredDuration: { durationType: 'instant' }
      }
    });
    expect(saveDisclosureForRecord(savedRecord)).toMatchObject({
      executable: true,
      status: 'executable',
      label: 'Agility DC 13'
    });

    cleanup();

    // 3. Render real Step10Review (UnifiedSpellCard + ExecutionCompatibility + SpellBehaviorFlow)
    function ReviewHarness({ initialDraft }) {
      const dispatch = useSpellWizardDispatch();
      const [loaded, setLoaded] = useState(false);
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              dispatch(actionCreators.loadSpell({ ...initialDraft, editMode: false, editingSpellId: null }));
              setLoaded(true);
            }}
          >
            Load Into Review
          </button>
          {loaded && (
            <Step10Review
              stepNumber={10}
              totalSteps={10}
              isActive={true}
              isCompleted={false}
              onNext={() => {}}
              onPrevious={() => {}}
              onJumpToStep={() => {}}
            />
          )}
        </div>
      );
    }

    const reviewRender = render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <SpellWizardProvider>
            <ReviewHarness initialDraft={savedRecord.authoredDraft} />
          </SpellWizardProvider>
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Load Into Review'));
    });

    const previewEl = reviewRender.container.querySelector('.review-spell-preview');
    expect(previewEl).not.toBeNull();
    expect(previewEl.textContent).toContain('Galebind Drag');
    expect(previewEl.textContent).toContain('Agility DC 13');
    expect(previewEl.textContent).toContain("expires at the end of the target's 2nd upcoming turn");
    expect(previewEl.textContent).not.toContain('2 turns');
    expect(previewEl.textContent).not.toContain('2 target_turn_end');

    const saveDisclosureEl = previewEl.querySelector('[data-save-disclosure="executable"]');
    expect(saveDisclosureEl).not.toBeNull();
    expect(saveDisclosureEl.textContent).toContain('Agility DC 13');
    expect(saveDisclosureEl.textContent).toContain('only the rider "Galebind Drag" is negated');
    expect(saveDisclosureEl.textContent).toContain('direct damage part still applies on both outcomes');

    const compatSection = within(reviewRender.container).getByLabelText('Execution compatibility');
    expect(compatSection.textContent).toContain('Table rolls Agility DC 13; GM records outcome.');
    expect(compatSection.textContent).toContain('Applies Galebind Drag.');
    expect(compatSection.textContent).toContain('Direct damage still applies; only Galebind Drag is negated.');
    expect(compatSection.textContent).toContain('Galebind Drag: Movement −15 ft');
    expect(compatSection.textContent).toContain("expires at the end of the target's 2nd upcoming turn");

    cleanup();

    // Negative guard: no-save debuff must NOT fabricate "Constitution DC 15" or saveDisclosure on UnifiedSpellCard
    const noSaveDraft = buildGalebindDartBaseDraft({
      ...savedRecord.authoredDraft.debuffConfig,
      label: 'Weighted Ankles',
      hasSavingThrow: false
    });
    const noSaveRecord = buildCanonicalSpellRecord({ wizardState: noSaveDraft });
    const noSaveCard = render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <UnifiedSpellCard spell={noSaveRecord} variant="library" showActions={false} />
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );
    expect(noSaveCard.container.textContent).toContain('Weighted Ankles');
    expect(noSaveCard.container.textContent).not.toContain('Constitution DC 15');
    expect(noSaveCard.container.querySelector('[data-save-disclosure]')).toBeNull();

    cleanup();

    // SpellCompatibilityCard sanity check
    const compatCardRender = render(
      <SpellCompatibilityCard record={savedRecord} context={{ classId: 'arcanoneer', shared: true, gm: false }} />
    );
    const debuffRow = compatCardRender.container.querySelector('[data-compat-effect-row="debuff"]');
    expect(debuffRow).not.toBeNull();
    expect(debuffRow.textContent).toContain('Galebind Drag: Movement −15 ft');
    expect(debuffRow.textContent).toContain('Agility DC 13 save');
    expect(compatCardRender.container.querySelector('[data-compat-fact="ends"] dd').textContent).toMatch(/end of the target's 2nd upcoming turn/i);

    cleanup();

    // 4. Share (Export/Import AND Community download) -> Reopen into DebuffEffects -> Save Update -> Compile parity
    const exportedJson = exportLibrary({ spells: [savedRecord], categories: [] }, 'json');
    const importedLib = importLibrary(exportedJson);
    expect(importedLib?.spells).toHaveLength(1);

    const communityDoc = {
      ...importedLib.spells[0],
      id: 'community-galebind-doc',
      authorId: 'b21-author-tester',
      isPublic: true,
      createdAt: { toDate: () => new Date('2026-11-28T10:00:00.000Z') },
      updatedAt: { seconds: 1795860000, nanoseconds: 0 }
    };
    const downloadedCopy = buildDownloadedLibrarySpell(communityDoc, 'community-galebind-doc', '2026-11-28T12:00:00.000Z');
    const serialized = serializeSpell(downloadedCopy);
    const reopenedNorm = normalizeSpell(deserializeSpell(typeof serialized === 'string' ? serialized : JSON.stringify(serialized)));

    let reopenedWizardState = null;
    function ReopenHarness() {
      const state = useSpellWizardState();
      const dispatch = useSpellWizardDispatch();
      reopenedWizardState = state;
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              dispatch(actionCreators.loadSpell({ ...reopenedNorm, editMode: true, editingSpellId: reopenedNorm.id }));
            }}
          >
            Reopen Shared Spell
          </button>
          {state.debuffConfig && <DebuffEffects state={state} dispatch={dispatch} actionCreators={actionCreators} />}
        </div>
      );
    }

    render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <SpellWizardProvider>
            <ReopenHarness />
          </SpellWizardProvider>
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );

    await act(async () => {
      fireEvent.click(screen.getByText('Reopen Shared Spell'));
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Debuff effect label').value).toBe('Galebind Drag');
      expect(screen.getByLabelText('Debuff saving throw DC').value).toBe('13');
      expect(screen.getByLabelText('Debuff target turn count').value).toBe('2');
      expect(reopenedWizardState.debuffConfig.savingThrow).toBe('agility');
    });

    const updatedRecord = buildCanonicalSpellRecord({
      wizardState: reopenedWizardState,
      isEditing: true,
      editingSpellId: reopenedNorm.id,
      existingSpell: downloadedCopy
    });
    const recompiled = definitionFromWizard(updatedRecord, { roomId: 'b21-room', classId: 'arcanoneer', definitionVersion: 1 });
    expect(recompiled.ok).toBe(true);
    expect(recompiled.definition).toEqual(compiled.definition);

    // 5. N0E Control authored-effect:v1 reopen/normalize parity check (authoredAbility.js)
    const controlDraft = {
      authoredDefinitionId: '88888888-8888-4888-8888-888888888821',
      name: 'Rimebind Family Control Echo',
      description: 'Normalized Control timed-save spell preserves compile compatibility.',
      spellType: 'ACTION',
      typeConfig: { school: 'rime', castTimeType: 'IMMEDIATE' },
      effectTypes: ['damage', 'control'],
      effectsMap: { damage: true, control: true },
      damageConfig: { damageType: 'direct', elementType: 'rime', formula: '1d8+3', resolution: 'DICE' },
      controlConfig: {
        authoredCondition: {
          profile: EFFECT_CAPABILITY,
          effect: 'movement',
          movementFeet: -10,
          label: 'Rime Shackle Echo',
          expiryPolicy: 'target-next-end',
          durationText: "Until the end of the target's next turn",
          gmNote: 'GM records CON DC 12 save.',
          save: { ability: 'constitution', dc: 12, outcome: 'negates' }
        }
      },
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1 },
      resourceCost: { actionPoints: 1, mana: 2, resourceValues: { mana: 2 } },
      durationConfig: { durationType: 'instant' }
    };
    const normalizedControl = normalizeSpell(buildCanonicalSpellRecord({ wizardState: controlDraft }));
    const controlRecordAfterNormalize = buildCanonicalSpellRecord({ wizardState: normalizedControl });
    expect(controlRecordAfterNormalize.authoredDraft.durationConfig).toEqual({
      durationType: 'instant',
      durationValue: 0,
      durationUnit: 'instant'
    });
    const compiledControl = definitionFromWizard(controlRecordAfterNormalize, { roomId: 'b21-room', classId: 'arcanoneer', definitionVersion: 1 });
    expect(compiledControl.ok).toBe(true);
    expect(compiledControl.definition.timing.authoredDuration).toEqual({ durationType: 'instant' });
    expect(compiledControl.definition.effects.save).toEqual({ scope: 'condition', ability: 'constitution', dc: 12, outcome: 'negates' });

    const badDurationControl = buildCanonicalSpellRecord({
      wizardState: { ...controlDraft, durationConfig: { durationType: 'rounds', durationValue: 2 } }
    });
    expect(definitionFromWizard(badDurationControl, { roomId: 'b21-room', classId: 'arcanoneer' }).ok).toBe(false);
  });
});
