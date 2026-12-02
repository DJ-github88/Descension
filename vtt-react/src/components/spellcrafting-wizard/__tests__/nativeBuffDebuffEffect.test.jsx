/**
 * Proof suite for Native Step 3 Timed Buff & Debuff Composition + Review Language + Equipment DR Breakdown.
 *
 * Covers:
 * - Approved Wizard routes: Aegis Hymn (+3 Flat DR, target-start-count x2), Rimebind Bolt (-10 ft + CON DC 14 negates,
 *   target-end-count x2, 2-turn cooldown), Aether Focus (+2 INT), Leadfoot Hex (-10 ft)
 * - BuffEffects & DebuffEffects Wizard UI interaction dispatching exact { durationType: 'instant' }
 * - Simple Review language across SpellCompatibilityCard, ExecutionCompatibility, spellSavePresentation, and spellBehaviorPresentation
 *   (target, duration, eligible save, exact stat change, and removal — single Buff/Debuff row with no duplicate Control row)
 * - Preservation of old/legacy records (rounds, permanent, statusEffects, multi-stat, policy-blocked Ward/Cleanse fail closed)
 * - Equipment protection DR + active authored Flat DR composition in statCalculationBreakdown without mutating base stats/gear
 */
import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import BuffEffects from '../data/effects/BuffEffects';
import DebuffEffects from '../data/effects/DebuffEffects';
import SpellCompatibilityCard from '../components/common/SpellCompatibilityCard';
import { saveDisclosureForRecord } from '../components/common/spellSavePresentation';
import { buildSpellBehaviorModel } from '../components/common/spellBehaviorPresentation';
import { SpellLibraryProvider } from '../context/SpellLibraryContext';
import { SpellWizardProvider, useSpellWizardState, useSpellWizardDispatch, actionCreators } from '../context/spellWizardContext';
import { CreatureLibraryProvider } from '../../creature-wizard/context/CreatureLibraryContext.js';
import useSpellbookStore from '../../../store/spellbookStore';
import { showConfirm } from '../../../utils/dialogService';
import { definitionFromWizard, NATIVE_BUFF_DEBUFF_ADAPTER } from '../../../services/authoredAbility';
import { describeNativeBuffDebuffPolicy } from '../../../services/buffDebuffEffectAdapter';
import { EFFECT_PREFIX, makeDamageReductionRecord } from '../../../services/sharedConditionProfile';
import { getDerivedStatBreakdown } from '../../../utils/statCalculationBreakdown';
import { buildCanonicalSpellRecord } from '../utils/canonicalSpellSave';
import { explainExecution, authoredInventory, STATES } from '../utils/executionCompatibility';
import { serializeSpell, deserializeSpell } from '../core/utils/spellSerializer';
import { normalizeSpell } from '../core/utils/spellNormalizer';
import { TYPE as AUTHENTICATED_COOLDOWN_TYPE } from '../../../services/authoredCooldown';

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
  default: () => ({ user: { uid: 'r05-native-buff-debuff-tester' } })
}));

let latestWizardState = null;

function roundTripRecord(draft) {
  const saved = buildCanonicalSpellRecord({ wizardState: draft });
  const serialized = serializeSpell(saved);
  const deserialized = normalizeSpell(deserializeSpell(typeof serialized === 'string' ? serialized : JSON.stringify(serialized)));
  return buildCanonicalSpellRecord({ wizardState: { ...saved, ...deserialized } });
}

function makeRimebindBoltDraft(overrides = {}) {
  return {
    id: overrides.id || 'spell-rimebind-bolt-test',
    authoredDefinitionId: overrides.authoredDefinitionId || '22222222-2222-4222-8222-222222222201',
    definitionVersion: 1,
    name: 'Rimebind Bolt',
    description: 'Deals 1d8 + intelligence/3 rime damage and slows the target by 10 ft for 2 target turn ends unless a CON DC 14 save succeeds.',
    spellType: 'ACTION',
    typeConfig: { school: 'rime', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['damage', 'debuff'],
    effectsMap: { damage: true, debuff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['enemy'],
      maxTargets: 1
    },
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 3,
      resourceValues: { mana: 3 }
    },
    cooldownConfig: { cooldownType: AUTHENTICATED_COOLDOWN_TYPE, cooldownValue: 2 },
    damageConfig: {
      formula: '1d8 + intelligence/3',
      damageType: 'direct',
      resolution: 'DICE',
      elementType: 'rime',
      damageTypes: ['rime'],
      canCrit: false,
      savingThrow: false
    },
    debuffConfig: {
      debuffType: 'statReduction',
      label: 'Rimebind Chill',
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      restType: 'short',
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      maxStacks: 1,
      statPenalties: [
        { id: 'movement_speed', name: 'Movement Speed', category: 'utility', magnitude: -10, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      hasSavingThrow: true,
      difficultyClass: 14,
      savingThrow: 'constitution',
      saveOutcome: 'negates',
      effects: []
    },
    ...overrides
  };
}

function makeAegisHymnDraft(overrides = {}) {
  return {
    id: overrides.id || 'spell-aegis-hymn-test',
    authoredDefinitionId: overrides.authoredDefinitionId || '22222222-2222-4222-8222-222222222202',
    definitionVersion: 1,
    name: 'Aegis Hymn',
    description: 'Heals an ally for 1d6 + 2 HP and grants +3 Flat Damage Reduction for 2 target turn starts.',
    spellType: 'ACTION',
    typeConfig: { school: 'sacred', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['healing', 'buff'],
    effectsMap: { healing: true, buff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['ally'],
      maxTargets: 1
    },
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 2,
      resourceValues: { mana: 2 }
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    healingConfig: {
      formula: '1d6+2',
      healingType: 'direct',
      resolution: 'DICE',
      canCrit: false,
      savingThrow: false
    },
    buffConfig: {
      buffType: 'statEnhancement',
      label: 'Aegis Ward',
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_start',
      durationUnit: 'target_turn_start',
      stacks: 1,
      maxStacks: 1,
      dispelDifficulty: 'normal',
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      statModifiers: [
        { id: 'damage_reduction', name: 'Flat Damage Reduction', category: 'resistance', resistanceType: 'flat_dr', magnitude: 3, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      effects: []
    },
    ...overrides
  };
}

function makeAetherFocusDraft(overrides = {}) {
  return {
    id: overrides.id || 'spell-aether-focus-test',
    authoredDefinitionId: '22222222-2222-4222-8222-222222222203',
    definitionVersion: 1,
    name: 'Aether Focus',
    description: 'Grants an ally +2 Intelligence until the end of two target turns.',
    spellType: 'ACTION',
    typeConfig: { school: 'arcane', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['buff'],
    effectsMap: { buff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['ally'],
      maxTargets: 1
    },
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 1,
      resourceValues: { mana: 1 }
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    buffConfig: {
      buffType: 'statEnhancement',
      label: 'Aether Focus',
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      stacks: 1,
      maxStacks: 1,
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      statModifiers: [
        { id: 'intelligence', name: 'Intelligence', category: 'primary', magnitude: 2, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      effects: []
    },
    ...overrides
  };
}

function makeLeadfootHexDraft(overrides = {}) {
  return {
    id: overrides.id || 'spell-leadfoot-hex-test',
    authoredDefinitionId: '22222222-2222-4222-8222-222222222204',
    definitionVersion: 1,
    name: 'Leadfoot Hex',
    description: 'Inflicts -10 ft Movement Speed for 2 target turn ends.',
    spellType: 'ACTION',
    typeConfig: { school: 'blight', castTime: 0, castTimeType: 'IMMEDIATE' },
    effectTypes: ['debuff'],
    effectsMap: { debuff: true },
    durationConfig: { durationType: 'instant' },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      targetRestrictions: ['enemy'],
      maxTargets: 1
    },
    resourceCost: {
      actionPoints: 1,
      actionPointsSelected: true,
      mana: 1,
      resourceValues: { mana: 1 }
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    debuffConfig: {
      debuffType: 'statReduction',
      label: 'Leadfoot Hex',
      duration: 2,
      durationValue: 2,
      durationType: 'target_turn_end',
      durationUnit: 'target_turn_end',
      canBeDispelled: true,
      concentrationRequired: false,
      stackingRule: 'replace',
      maxStacks: 1,
      statPenalties: [
        { id: 'movement_speed', name: 'Movement Speed', category: 'utility', magnitude: -10, magnitudeType: 'flat' }
      ],
      statusEffects: [],
      isProgressive: false,
      progressiveStages: [],
      hasSavingThrow: false,
      difficultyClass: 15,
      savingThrow: 'constitution',
      saveOutcome: 'negates',
      effects: []
    },
    ...overrides
  };
}

beforeEach(() => {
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
  latestWizardState = null;
  showConfirm.mockReset();
  useSpellbookStore.setState({ activeTab: 'wizard', wizardEditRequest: null });
});

afterEach(() => {
  cleanup();
  useSpellbookStore.setState({ wizardEditRequest: null });
});

describe('Native Step 3 Timed Buff & Debuff Composition (MYTHRILL B03)', () => {
  jest.setTimeout(30000);

  test('exports adapter metadata and compiles both Wizard spells plus standalone buff/debuff across canonical save & serializer round-trip', () => {
    expect(NATIVE_BUFF_DEBUFF_ADAPTER).toBe('native-buff-debuff-adapter:v1');
    expect(describeNativeBuffDebuffPolicy().unlockedRows).toEqual([
      'effect:buff',
      'effect:debuff',
      'statMod.PRIMARY_STAT_MODIFIERS:agility',
      'statMod.PRIMARY_STAT_MODIFIERS:intelligence',
      'statMod.PRIMARY_STAT_MODIFIERS:spirit',
      'statMod.RESISTANCE_MODIFIERS:damage_reduction',
      'statMod.UTILITY_STAT_MODIFIERS:movement_speed'
    ]);

    const rimeRec = roundTripRecord(makeRimebindBoltDraft());
    const compiledRime = definitionFromWizard(rimeRec, { roomId: 'room-1', classId: 'arcanoneer' });
    expect(compiledRime.ok).toBe(true);
    expect(compiledRime.definition.timing.authoredDuration).toEqual({ durationType: 'instant' });
    expect(compiledRime.definition).toMatchObject({
      schemaVersion: 3,
      capability: 'authored-effect:v1',
      name: 'Rimebind Bolt',
      effects: {
        direct: { kind: 'damage', formula: '1d8 + intelligence/3', damageTypes: ['rime'] },
        condition: { kind: 'movement', feet: -10, label: 'Rimebind Chill' },
        save: { scope: 'condition', ability: 'constitution', dc: 14, outcome: 'negates' }
      },
      timing: {
        expiryPolicy: 'target-end-count',
        occurrences: 2
      },
      cooldown: { cooldownType: AUTHENTICATED_COOLDOWN_TYPE, cooldownValue: 2 }
    });
    const rimeCompat = explainExecution(rimeRec, { classId: 'arcanoneer' });
    expect(rimeCompat.state).toBe(STATES.PARTIAL);
    expect(authoredInventory(rimeRec).some((item) => item.key === 'save' && /negates the composed effect/i.test(item.label))).toBe(true);
    expect(authoredInventory(rimeRec).some((item) => item.key === 'debuff')).toBe(true);

    const aegisRec = roundTripRecord(makeAegisHymnDraft());
    const compiledAegis = definitionFromWizard(aegisRec, { roomId: 'room-1', classId: 'crusader' });
    expect(compiledAegis.ok).toBe(true);
    expect(compiledAegis.definition.timing.authoredDuration).toEqual({ durationType: 'instant' });
    expect(compiledAegis.definition).toMatchObject({
      schemaVersion: 3,
      capability: 'authored-effect:v1',
      name: 'Aegis Hymn',
      effects: {
        direct: { kind: 'healing', formula: '1d6+2' },
        condition: { kind: 'damageReduction', amount: 3, label: 'Aegis Ward' }
      },
      timing: {
        expiryPolicy: 'target-start-count',
        occurrences: 2
      }
    });
    expect(compiledAegis.definition.effects.save).toBeUndefined();
    const aegisCompat = explainExecution(aegisRec, { classId: 'crusader' });
    expect(aegisCompat.state).toBe(STATES.PARTIAL);
    expect(authoredInventory(aegisRec).some((item) => item.key === 'buff')).toBe(true);

    const aetherRec = roundTripRecord(makeAetherFocusDraft());
    const compiledAether = definitionFromWizard(aetherRec, { roomId: 'room-1', classId: 'arcanoneer' });
    expect(compiledAether.ok).toBe(true);
    expect(compiledAether.definition.effects).toEqual({
      direct: null,
      condition: { kind: 'attribute', attribute: 'intelligence', amount: 2, label: 'Aether Focus' }
    });
    expect(compiledAether.definition.timing.expiryPolicy).toBe('target-end-count');
    expect(compiledAether.definition.timing.occurrences).toBe(2);

    const leadfootRec = roundTripRecord(makeLeadfootHexDraft());
    const compiledLeadfoot = definitionFromWizard(leadfootRec, { roomId: 'room-1', classId: 'arcanoneer' });
    expect(compiledLeadfoot.ok).toBe(true);
    expect(compiledLeadfoot.definition.effects).toEqual({
      direct: null,
      condition: { kind: 'movement', feet: -10, label: 'Leadfoot Hex' }
    });
    expect(compiledLeadfoot.definition.effects.save).toBeUndefined();
  });

  test('Review language clearly shows target, duration, eligible save, exact stat change, and removal without duplicate Control/Buff rows', () => {
    const aegisRec = roundTripRecord(makeAegisHymnDraft());
    const rimeRec = roundTripRecord(makeRimebindBoltDraft());

    // 1. Save disclosure works natively for debuffConfig saves and stays absent for beneficial buffs
    const aegisSave = saveDisclosureForRecord(aegisRec);
    expect(aegisSave).toBeNull();
    const rimeSave = saveDisclosureForRecord(rimeRec);
    expect(rimeSave).toMatchObject({
      executable: true,
      status: 'executable',
      label: 'Constitution DC 14'
    });
    expect(rimeSave.text).toContain('Rimebind Chill');

    // 2. Simple Review card for Aegis Hymn (+3 Flat DR, 1 ally 30 ft, 2nd upcoming turn start, GM can remove early, no save)
    const aegisRender = render(
      <SpellCompatibilityCard record={aegisRec} context={{ classId: 'crusader', shared: true, gm: false }} />
    );
    const aegisCard = aegisRender.container.querySelector('.spell-compat-card');
    expect(aegisCard.querySelector('[data-compat-effect-row="control"]')).toBeNull();
    expect(aegisCard.querySelectorAll('[data-compat-effect-row="buff"]')).toHaveLength(1);
    const buffRow = aegisCard.querySelector('[data-compat-effect-row="buff"]');
    expect(within(buffRow).getByText(/Aegis Ward: Flat Damage Reduction \+3/)).toBeInTheDocument();
    expect(buffRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('1 ally, 30 ft');
    expect(buffRow.querySelector('[data-compat-effect-cell="trigger"]').textContent).toMatch(/No saving throw/i);
    expect(aegisCard.querySelector('[data-compat-fact="ends"] dd').textContent).toMatch(/2nd upcoming turn/i);
    expect(aegisCard.querySelector('[data-compat-fact="ends"] dd').textContent).toMatch(/GM can remove early/i);
    cleanup();

    // 3. Simple Review card & behavior model for Rimebind Bolt (-10 ft movement, CON DC 14 save negates, 1 enemy 30 ft, removal)
    const rimeRender = render(
      <SpellCompatibilityCard record={rimeRec} context={{ classId: 'arcanoneer', shared: true, gm: false }} />
    );
    const rimeCard = rimeRender.container.querySelector('.spell-compat-card');
    expect(rimeCard.querySelector('[data-compat-effect-row="control"]')).toBeNull();
    const debuffRow = rimeCard.querySelector('[data-compat-effect-row="debuff"]');
    expect(debuffRow).toBeInTheDocument();
    expect(within(debuffRow).getByText(/Rimebind Chill: Movement −10 ft/)).toBeInTheDocument();
    expect(debuffRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('1 enemy, 30 ft');
    expect(debuffRow.querySelector('[data-compat-effect-cell="trigger"]').textContent).toContain('Constitution DC 14 save');

    const behaviorModel = buildSpellBehaviorModel(aegisRec, { classId: 'crusader', shared: true });
    expect(behaviorModel.steps.find((s) => s.id === 'persistent')?.summary).toBe('Aegis Ward: Flat Damage Reduction +3');
    expect(behaviorModel.steps.find((s) => s.id === 'expiry')?.details.join(' ')).toMatch(/remove this exact instance manually/i);
  });

  test('BuffEffects authors Flat Damage Reduction with target_turn_start timing and minimal instant durationConfig', async () => {
    function BuffHarness() {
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
              dispatch(actionCreators.addEffectType('buff'));
              dispatch(actionCreators.updateEffectsMap({ buff: true }));
              dispatch(actionCreators.updateDurationConfig({ durationType: 'rounds', durationValue: 3 }));
              dispatch(actionCreators.updateBuffConfig({
                buffType: 'statEnhancement',
                label: '',
                duration: 3,
                durationValue: 3,
                durationType: 'rounds',
                durationUnit: 'rounds',
                stacks: 1,
                maxStacks: 1,
                stackingRule: 'replace',
                statModifiers: [],
                statusEffects: [],
                isProgressive: false,
                progressiveStages: [],
                effects: []
              }));
              setMounted(true);
            }}
          >
            Init Buff UI
          </button>
          {mounted && <BuffEffects state={state} dispatch={dispatch} actionCreators={actionCreators} />}
        </div>
      );
    }

    render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <SpellWizardProvider>
            <BuffHarness />
          </SpellWizardProvider>
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );

    await act(async () => { fireEvent.click(screen.getByText('Init Buff UI')); });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Buff effect label'), { target: { value: 'Aegis Ward' } });
      fireEvent.click(screen.getByRole('button', { name: 'Target Turn Start' }));
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Buff target turn count'), { target: { value: '2' } });
      fireEvent.click(screen.getByText('Resistances'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Flat Damage Reduction'));
    });

    await waitFor(() => {
      expect(latestWizardState.buffConfig.label).toBe('Aegis Ward');
      expect(latestWizardState.buffConfig.durationType).toBe('target_turn_start');
      expect(latestWizardState.buffConfig.durationValue).toBe(2);
      expect(latestWizardState.buffConfig.statModifiers).toHaveLength(1);
      expect(latestWizardState.buffConfig.statModifiers[0]).toMatchObject({
        id: 'damage_reduction',
        magnitude: 3,
        magnitudeType: 'flat'
      });
      expect(latestWizardState.durationConfig).toEqual({
        durationType: 'instant',
        durationValue: 0,
        durationUnit: 'instant'
      });
    });
  });

  test('DebuffEffects authors Movement Speed penalty, target_turn_end timing, and explicit saving throw toggle', async () => {
    function DebuffHarness() {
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

    render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <SpellWizardProvider>
            <DebuffHarness />
          </SpellWizardProvider>
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );

    await act(async () => { fireEvent.click(screen.getByText('Init Debuff UI')); });
    expect(screen.queryByLabelText('Debuff saving throw DC')).toBeNull();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Debuff effect label'), { target: { value: 'Rimebind Chill' } });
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
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Debuff saving throw DC'), { target: { value: '14' } });
    });

    await waitFor(() => {
      expect(latestWizardState.debuffConfig.label).toBe('Rimebind Chill');
      expect(latestWizardState.debuffConfig.durationType).toBe('target_turn_end');
      expect(latestWizardState.debuffConfig.durationValue).toBe(2);
      expect(latestWizardState.debuffConfig.statPenalties).toHaveLength(1);
      expect(latestWizardState.debuffConfig.statPenalties[0]).toMatchObject({
        id: 'movement_speed',
        magnitude: -10,
        magnitudeType: 'flat'
      });
      expect(latestWizardState.debuffConfig.hasSavingThrow).toBe(true);
      expect(latestWizardState.debuffConfig.difficultyClass).toBe(14);
      expect(latestWizardState.debuffConfig.savingThrow).toBe('constitution');
      expect(latestWizardState.debuffConfig.saveOutcome).toBe('negates');
      expect(latestWizardState.durationConfig).toEqual({
        durationType: 'instant',
        durationValue: 0,
        durationUnit: 'instant'
      });
    });
  });

  test('combines equipment DR and active authored Flat DR condition cleanly in statCalculationBreakdown and restores on removal', () => {
    const targetRef = {
      kind: 'character',
      roomId: 'room-1',
      mapId: 'default',
      tokenId: 'pc2',
      instanceId: 'pc2',
      ownerUid: 'uid-2',
      characterId: 'c2'
    };
    const sourceActorRef = {
      kind: 'character',
      roomId: 'room-1',
      mapId: 'default',
      tokenId: 'pc',
      instanceId: 'pc',
      ownerUid: 'uid-1',
      characterId: 'c'
    };
    const aegisCond = makeDamageReductionRecord(targetRef, '33333333-3333-4333-8333-333333333301', {
      sourceOccurrence: `${EFFECT_PREFIX}33333333-3333-4333-8333-333333333302`,
      timing: 'authored-target-start-count',
      occurrences: 2,
      authoredDuration: '2 target turn starts',
      amount: 3,
      label: 'Aegis Ward',
      sourceActor: sourceActorRef,
      effectDefinition: `authored:22222222-2222-4222-8222-222222222202:1:${'a'.repeat(64)}`
    });

    const equippedCharacter = {
      stats: { constitution: 12, intelligence: 12, spirit: 12, agility: 14 },
      equipment: {
        chest: {
          id: 'reinforced-plate',
          name: 'Reinforced Cuirass',
          type: 'armor',
          subtype: 'PLATE',
          effects: { damageReduction: 2 }
        }
      },
      conditions: [aegisCond]
    };

    const withBuff = getDerivedStatBreakdown('damage reduction', equippedCharacter);
    expect(withBuff.equipment).toBe(2);
    expect(withBuff.buffs).toBe(3);
    expect(withBuff.finalValue).toBe(5);
    expect(withBuff.details).toEqual(['Active flat DR: Aegis Ward (+3)']);

    const afterRemoval = getDerivedStatBreakdown('damage reduction', {
      ...equippedCharacter,
      conditions: []
    });
    expect(afterRemoval.equipment).toBe(2);
    expect(afterRemoval.buffs).toBe(0);
    expect(afterRemoval.finalValue).toBe(2);
    expect(afterRemoval.details).toBeUndefined();
  });

  test('old/legacy records remain untouched and policy-blocked Ward/Cleanse stay manual (fail closed)', () => {
    const rimeBase = makeRimebindBoltDraft({ cooldownConfig: { cooldownType: 'none', cooldownValue: 0 } });
    const aegisBase = makeAegisHymnDraft();
    const leadfootBase = makeLeadfootHexDraft();

    const blockedCases = [
      ['rounds duration on debuff', { ...rimeBase, debuffConfig: { ...rimeBase.debuffConfig, durationType: 'rounds', durationValue: 2 } }],
      ['turns duration on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, durationType: 'turns', durationValue: 2 } }],
      ['time duration on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, durationType: 'time', durationUnit: 'minutes', durationValue: 5 } }],
      ['rest duration on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, durationType: 'rest', restType: 'short' } }],
      ['permanent duration on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, durationType: 'permanent' } }],
      ['unsupported stat strength on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, statModifiers: [{ id: 'strength', magnitude: 2, magnitudeType: 'flat' }] } }],
      ['unsupported stat armor on debuff', { ...leadfootBase, debuffConfig: { ...leadfootBase.debuffConfig, statPenalties: [{ id: 'armor', magnitude: -2, magnitudeType: 'flat' }] } }],
      ['percentage modifier on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, statModifiers: [{ id: 'intelligence', magnitude: 10, magnitudeType: 'percentage' }] } }],
      ['multi-stat modifiers on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, statModifiers: [{ id: 'intelligence', magnitude: 2, magnitudeType: 'flat' }, { id: 'spirit', magnitude: 2, magnitudeType: 'flat' }] } }],
      ['statusEffects overlay on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, statusEffects: [{ id: 'inspired', level: 'minor' }] } }],
      ['concentrationRequired on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, concentrationRequired: true } }],
      ['isProgressive on debuff', { ...leadfootBase, debuffConfig: { ...leadfootBase.debuffConfig, isProgressive: true } }],
      ['maxStacks 2 on buff', { ...aegisBase, buffConfig: { ...aegisBase.buffConfig, maxStacks: 2 } }],
      ['halves_effects saveOutcome', { ...rimeBase, debuffConfig: { ...rimeBase.debuffConfig, saveOutcome: 'halves_effects' } }],
      ['standalone debuff save (no direct damage)', { ...leadfootBase, debuffConfig: { ...leadfootBase.debuffConfig, hasSavingThrow: true, savingThrow: 'constitution', difficultyClass: 13, saveOutcome: 'negates' } }],
      ['attribute debuff + save + cooldown', {
        ...rimeBase,
        cooldownConfig: { cooldownType: AUTHENTICATED_COOLDOWN_TYPE, cooldownValue: 2 },
        debuffConfig: {
          ...rimeBase.debuffConfig,
          statPenalties: [{ id: 'agility', magnitude: -2, magnitudeType: 'flat' }],
          hasSavingThrow: true,
          savingThrow: 'agility',
          difficultyClass: 13,
          saveOutcome: 'negates'
        }
      }],
      ['flat DR buff + M4A scaled healing', { ...aegisBase, healingConfig: { ...aegisBase.healingConfig, formula: '1d6 + spirit/2' } }],
      ['attribute buff + M4A scaled direct healing', {
        ...aegisBase,
        healingConfig: { ...aegisBase.healingConfig, formula: '1d6 + spirit/2' },
        buffConfig: { ...aegisBase.buffConfig, statModifiers: [{ id: 'spirit', magnitude: 2, magnitudeType: 'flat' }] }
      }],
      ['self target restriction', { ...aegisBase, targetingConfig: { ...aegisBase.targetingConfig, targetRestrictions: ['self'] } }],
      ['range 0 targeting', { ...aegisBase, targetingConfig: { ...aegisBase.targetingConfig, rangeDistance: 0 } }],
      ['contradictory non-instant top-level durationConfig', { ...aegisBase, durationConfig: { durationType: 'rounds', durationValue: 3 } }],
      ['policy-blocked Ward (hasShieldEffect)', {
        ...aegisBase,
        effectTypes: ['healing'],
        effectsMap: { healing: true },
        buffConfig: undefined,
        healingConfig: { formula: '2d6', healingType: 'direct', resolution: 'DICE', hasShieldEffect: true, shieldFormula: '1d8', shieldDuration: 3 }
      }],
      ['policy-blocked Cleanse (purificationConfig)', {
        id: 'blocked-cleanse-test',
        authoredDefinitionId: '22222222-2222-4222-8222-222222222299',
        name: 'Purify',
        description: 'Removes poisoned.',
        spellType: 'ACTION',
        typeConfig: { school: 'sacred', castTime: 0, castTimeType: 'IMMEDIATE' },
        effectTypes: ['purification'],
        effectsMap: { purification: true },
        targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['ally'], maxTargets: 1 },
        resourceCost: { actionPoints: 1, actionPointsSelected: true, mana: 2, resourceValues: { mana: 2 } },
        purificationConfig: { purificationType: 'curative', targetConditions: ['poisoned'] }
      }]
    ];

    for (const [label, draft] of blockedCases) {
      const rec = buildCanonicalSpellRecord({ wizardState: draft });
      const beforeSnapshot = JSON.stringify(rec.authoredDraft);
      const classId = draft.effectTypes.includes('buff') ? 'crusader' : 'arcanoneer';
      const compiled = definitionFromWizard(rec, { roomId: 'room-1', classId });
      expect({ label, ok: compiled.ok }).toEqual({ label, ok: false });
      expect(explainExecution(rec, { classId }).state).toBe(STATES.UNSUPPORTED);
      expect(JSON.stringify(rec.authoredDraft)).toBe(beforeSnapshot);
    }

    // Legacy round-trip record keeps its authored duration intact cleanly on Review
    const legacyRounds = buildCanonicalSpellRecord({
      wizardState: {
        ...aegisBase,
        durationConfig: { durationType: 'rounds', durationValue: 3 },
        buffConfig: { ...aegisBase.buffConfig, durationType: 'rounds', durationUnit: 'rounds', durationValue: 3 }
      }
    });
    const legacyRoundTripped = roundTripRecord(legacyRounds);
    expect(legacyRoundTripped.authoredDraft.buffConfig.durationType).toBe('rounds');
    expect(legacyRoundTripped.authoredDraft.buffConfig.durationValue).toBe(3);
  });
});
