/**
 * MYTHRILL B20 — Timed Stat Buffs That Change Real Rolls (Client Wizard + Sheet + Cast Preview + Reload Proof)
 *
 * Covers end-to-end client behavior for:
 *   1. Authoring Aether Focus (+2 Intelligence, target_turn_end x2) via BuffEffects UI + canonical save/round-trip,
 *      plus Arcane Lance (1d8 + intelligence_modifier) via canonical save/round-trip & saved JSON record parity.
 *   2. CharacterPanel (with Fix 1 reload/context subscription), CharacterStats, canonicalStatCheck,
 *      combatAttributes (with Fix 2 shared A06/A14 resolver routing), and real SpellConsequencePanel cast preview
 *      holding the exact same physical die [5] across:
 *        - Before buff (INT 14, +2 mod -> [5] + 2 = 7)
 *        - Active Aether Focus (INT 16, +3 mod -> [5] + 3 = 8; stored stats/pools untouched)
 *        - Reload while buff active (attachment initially unselected -> selectOwnerAttachment updates CharacterPanel,
 *          CharacterStats, combatAttributes, and SpellConsequencePanel to INT 16 / +3 / total 8)
 *        - After automatic expiry (INT 14, +2 mod -> [5] + 2 = 7)
 */
import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import BuffEffects from '../../components/spellcrafting-wizard/data/effects/BuffEffects';
import SpellCompatibilityCard from '../../components/spellcrafting-wizard/components/common/SpellCompatibilityCard';
import { SpellLibraryProvider } from '../../components/spellcrafting-wizard/context/SpellLibraryContext';
import { SpellWizardProvider, useSpellWizardState, useSpellWizardDispatch, actionCreators } from '../../components/spellcrafting-wizard/context/spellWizardContext';
import { CreatureLibraryProvider } from '../../components/creature-wizard/context/CreatureLibraryContext';
import { buildCanonicalSpellRecord } from '../../components/spellcrafting-wizard/utils/canonicalSpellSave';
import { serializeSpell, deserializeSpell } from '../../components/spellcrafting-wizard/core/utils/spellSerializer';
import { normalizeSpell } from '../../components/spellcrafting-wizard/core/utils/spellNormalizer';
import { explainExecution, STATES } from '../../components/spellcrafting-wizard/utils/executionCompatibility';

import CharacterPanel from '../../components/character-sheet/CharacterPanel';
import CharacterStats from '../../components/character-sheet/CharacterStats';
import SpellConsequenceHost from '../../components/hud/SpellConsequencePanel';

import useCharacterStore from '../../store/characterStore';
import useConditionStore from '../../store/conditionStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useInventoryStore from '../../store/inventoryStore';
import useLevelEditorStore from '../../store/levelEditorStore';
import useChatStore from '../../store/chatStore';
import useSpellbookStore from '../../store/spellbookStore';
import { registerStore } from '../../store/storeRegistry';

import { hydrateActorConditions, selectOwnerAttachment, reconcileOwner } from '../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../services/authoredAbilityRegistry';
import { routeSpellCast } from '../../services/spellConsequenceService';
import { definitionFromWizard, actionId, FORMULA_CAPABILITY, EFFECT_CAPABILITY } from '../../services/authoredAbility';
import { makeAttributeRecord, EFFECT_PREFIX } from '../../services/sharedConditionProfile';
import { combatAttributes } from '../../services/combatAttributes';
import { resolveCanonicalAttribute } from '../canonicalStatCheck';
import { getAttributeBreakdown } from '../statCalculationBreakdown';

const aetherFocusJson = require('../../../../handoff/b20-timed-stat-buffs-real-rolls-20261128/spells/aether-focus.json');
const arcaneLanceJson = require('../../../../handoff/b20-timed-stat-buffs-real-rolls-20261128/spells/arcane-lance.json');

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
  Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
}

if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = function () {
    return {
      clearRect: () => {}, fillRect: () => {}, strokeRect: () => {},
      beginPath: () => {}, closePath: () => {}, moveTo: () => {}, lineTo: () => {}, arc: () => {},
      fill: () => {}, stroke: () => {}, save: () => {}, restore: () => {},
      translate: () => {}, scale: () => {}, fillText: () => {}, measureText: () => ({ width: 0 }), setLineDash: () => {}
    };
  };
}

let mockPersisted = null;
jest.mock('../../persistence/spellLibraryScopedStorage', () => ({
  loadSpellLibraryData: () => mockPersisted,
  saveSpellLibraryData: (data) => { mockPersisted = JSON.parse(JSON.stringify(data)); },
  loadCustomSpells: () => [],
  saveCustomSpells: () => {},
  loadDeletedSpellIds: () => [],
  saveDeletedSpellIds: () => {}
}));
jest.mock('../../services/firebase/userSpellService', () => ({
  loadUserSpells: () => Promise.resolve([]),
  saveUserSpell: () => Promise.resolve({ success: true })
}));
jest.mock('../../utils/assetManager', () => ({
  getIconUrl: () => 'test-icon.png',
  getAbilityIconUrl: () => 'test-icon.png',
  getCustomIconUrl: () => 'test-icon.png',
  getWowIconUrl: () => 'test-icon.png',
  getItemFallbackIcon: () => 'test-icon.png',
  getCreatureTokenIconUrl: () => 'test-icon.png'
}));
jest.mock('../../contexts/InspectionContext', () => ({
  useInspectionCharacter: () => null
}));
jest.mock('../../utils/hardwareDetector', () => ({
  detectHardwareProfile: () => ({ tier: 'high', webGlSupported: false, maxTextureSize: 4096 }),
  applyPerformanceTier: () => {}
}));
jest.mock('../../components/hud/TriggerOfferPanel', () => () => null);
jest.mock('../../components/hud/PassiveActivationPanel', () => () => null);
jest.mock('../../components/hud/PlacedEffectPanel', () => () => null);

const ROOM_ID = 'room-b20';
const OWNER_UID = 'uid-b20-caster';
const CHAR_ID = 'char-b20-caster';
const CASTER_REF = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'pc-caster',
  instanceId: 'pc-caster',
  ownerUid: OWNER_UID,
  characterId: CHAR_ID
};
const ALLY_REF = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'pc-ally',
  instanceId: 'pc-ally',
  ownerUid: 'uid-b20-ally',
  characterId: 'char-b20-ally'
};
const FOE_REF = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'foe',
  instanceId: 'foe'
};
const AETHER_COND_ID = 'b2000000-0000-4000-8000-0000000000aa';

function makeCasterCharacter(extra = {}) {
  const baseStats = { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 };
  return {
    id: CHAR_ID,
    currentCharacterId: CHAR_ID,
    name: 'Lyra Vale',
    class: 'Arcanoneer',
    level: 1,
    statsModel: 'base+earned@1',
    baseStats,
    stats: { ...baseStats },
    levelUpHistory: {},
    race: null,
    subrace: null,
    background: null,
    talents: [],
    equipment: {},
    health: { current: 24, max: 24 },
    mana: { current: 20, max: 20 },
    actionPoints: { current: 6, max: 6 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    exhaustionLevel: 0,
    conditions: [],
    activeEffects: {},
    traitConditions: {},
    ...extra
  };
}

function makeAetherFocusCondition() {
  const full = makeAttributeRecord(CASTER_REF, AETHER_COND_ID, {
    sourceOccurrence: `${EFFECT_PREFIX}${AETHER_COND_ID}`,
    timing: 'authored-target-end-count',
    occurrences: 2,
    authoredDuration: '2 target turn ends',
    attribute: 'intelligence',
    amount: 2,
    label: 'Aether Focus',
    sourceActor: ALLY_REF,
    effectDefinition: `authored:${aetherFocusJson.authoredDefinitionId}:1:${'a'.repeat(64)}`
  });
  const { sourceActor, effectDefinition, ...publicRecord } = full;
  return publicRecord;
}

function makeRoomSocket() {
  return {
    connected: true,
    emit: (event, payload, cb) => {
      if (event === 'actor_relationship_list') {
        cb?.({ success: true, relationship: 'enemy', revision: 1 });
        return;
      }
      cb?.({ success: true });
    }
  };
}

function registerStores() {
  [
    ['characterStore', useCharacterStore],
    ['conditionStore', useConditionStore],
    ['characterTokenStore', useCharacterTokenStore],
    ['creatureStore', useCreatureStore],
    ['gameStore', useGameStore],
    ['authStore', useAuthStore],
    ['inventoryStore', useInventoryStore],
    ['levelEditorStore', useLevelEditorStore],
    ['chatStore', useChatStore],
    ['spellbookStore', useSpellbookStore]
  ].forEach(([name, store]) => registerStore(name, store));
}

function clearAttachmentState() {
  useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null });
  reconcileOwner();
  useConditionStore.setState({ activeBuffs: [], activeDebuffs: [] });
  useCharacterTokenStore.setState({ characterTokens: [] });
  useCharacterStore.setState({ roomActorProjection: null });
}

describe('MYTHRILL B20 — Client Wizard, Sheet, Resolver, and Cast Preview Proof', () => {
  jest.setTimeout(20000);
  beforeAll(async () => {
    for (const store of [
      useCharacterStore, useConditionStore, useCharacterTokenStore,
      useCreatureStore, useGameStore, useAuthStore, useInventoryStore
    ]) {
      await store.persist?.rehydrate?.();
    }
    await new Promise(r => setTimeout(r, 0));
  });

  beforeEach(() => {
    mockPersisted = null;
    registerStores();
    clearAttachmentState();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
    useAuthStore.setState({ user: { uid: OWNER_UID }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: makeRoomSocket(),
      gridSize: 40,
      feetPerTile: 5
    });
    const caster = makeCasterCharacter();
    useCharacterStore.setState({ ...caster, characters: [caster] });
    useCreatureStore.setState({
      creatures: [],
      creatureTokens: [{
        id: 'foe',
        name: 'Arcane Target',
        mapId: 'default',
        position: { x: 80, y: 0 },
        state: { currentHp: 40, maxHp: 40, conditions: [], actorContract: { version: 1, ...FOE_REF, revision: 1, primary: false } },
        stats: { maxHp: 40, resistances: {} }
      }],
      tokens: []
    });
  });

  afterEach(() => {
    cleanup();
    clearAttachmentState();
    replaceAuthoredRegistry(ROOM_ID, []);
  });

  test('1. Wizard authors Aether Focus (+2 INT, target_turn_end x2) and Arcane Lance (1d8 + intelligence_modifier), round-trips canonically, and admits cleanly', async () => {
    let latestState = null;
    function BuffAuthorHarness() {
      const state = useSpellWizardState();
      const dispatch = useSpellWizardDispatch();
      const [ready, setReady] = useState(false);
      latestState = state;
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              dispatch(actionCreators.setName('Aether Focus'));
              dispatch(actionCreators.setDescription("Sharpens an ally's arcane cognition, granting +2 Intelligence for 2 target turn ends."));
              dispatch(actionCreators.setSpellType('ACTION'));
              dispatch(actionCreators.updateTypeConfig({ school: 'arcane', castTime: 0, castTimeType: 'IMMEDIATE' }));
              dispatch(actionCreators.addEffectType('buff'));
              dispatch(actionCreators.updateEffectsMap({ buff: true }));
              dispatch(actionCreators.updateTargetingConfig({
                targetingType: 'single',
                rangeType: 'ranged',
                rangeDistance: 30,
                maxTargets: 1,
                targetRestrictions: ['ally']
              }));
              dispatch(actionCreators.updateResourceCost({ actionPoints: 1, mana: 1 }));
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
              setReady(true);
            }}
          >
            Init Buff Wizard
          </button>
          {ready && <BuffEffects state={state} dispatch={dispatch} actionCreators={actionCreators} />}
        </div>
      );
    }

    render(
      <CreatureLibraryProvider>
        <SpellLibraryProvider>
          <SpellWizardProvider>
            <BuffAuthorHarness />
          </SpellWizardProvider>
        </SpellLibraryProvider>
      </CreatureLibraryProvider>
    );

    await act(async () => { fireEvent.click(screen.getByText('Init Buff Wizard')); });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Buff effect label'), { target: { value: 'Aether Focus' } });
      fireEvent.click(screen.getByRole('button', { name: 'Target Turn End' }));
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Buff target turn count'), { target: { value: '2' } });
      fireEvent.click(screen.getByText('Primary Stats'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Intelligence'));
    });

    await waitFor(() => {
      expect(latestState.buffConfig.label).toBe('Aether Focus');
      expect(latestState.buffConfig.durationType).toBe('target_turn_end');
      expect(latestState.buffConfig.durationValue).toBe(2);
      expect(latestState.buffConfig.statModifiers).toHaveLength(1);
      expect(latestState.buffConfig.statModifiers[0].id).toBe('intelligence');
    });

    const roundTrip = (saved) => {
      const serialized = serializeSpell(saved);
      const deserialized = deserializeSpell(typeof serialized === 'string' ? serialized : JSON.stringify(serialized));
      return buildCanonicalSpellRecord({ wizardState: { ...saved, ...deserialized } });
    };

    const uiSavedBuff = buildCanonicalSpellRecord({ wizardState: { ...latestState, authoredDefinitionId: aetherFocusJson.authoredDefinitionId } });
    const roundTrippedBuff = roundTrip(uiSavedBuff);

    for (const candidate of [roundTrippedBuff, aetherFocusJson]) {
      const mapped = definitionFromWizard(candidate, { roomId: ROOM_ID, classId: 'arcanoneer', definitionVersion: 1 });
      expect(mapped.ok).toBe(true);
      expect(mapped.definition.capability).toBe(EFFECT_CAPABILITY);
      expect(mapped.definition.effects.condition).toEqual({
        kind: 'attribute',
        attribute: 'intelligence',
        amount: 2,
        label: 'Aether Focus'
      });
      const compat = explainExecution(candidate, { roomId: ROOM_ID, shared: true, gm: false });
      expect(compat.state).toBe(STATES.PARTIAL);
    }

    // Verify Step 10 review badge for reusable Aether Focus record
    const { container } = render(<SpellCompatibilityCard record={aetherFocusJson} />);
    expect(container.textContent).toMatch(/Intelligence \+2/i);

    // Author Arcane Lance through canonical save + serializer round-trip + JSON record check
    const lanceDraft = {
      authoredDefinitionId: arcaneLanceJson.authoredDefinitionId,
      name: 'Arcane Lance',
      description: 'Projects a lance of focused force dealing 1d8 + intelligence_modifier arcane damage.',
      level: 1,
      spellType: 'ACTION',
      typeConfig: { school: 'arcane', castTime: 0, castTimeType: 'IMMEDIATE' },
      effectTypes: ['damage'],
      effectsMap: { damage: true },
      durationConfig: { durationType: 'instant' },
      targetingConfig: {
        targetingType: 'single',
        rangeType: 'ranged',
        rangeDistance: 30,
        maxTargets: 1,
        targetRestrictions: ['enemy']
      },
      resourceCost: { actionPoints: 1, mana: 2 },
      damageConfig: {
        damageType: 'direct',
        elementType: 'arcane',
        damageTypes: ['arcane'],
        formula: '1d8 + intelligence_modifier',
        resolution: 'DICE',
        canCrit: false,
        savingThrow: false
      },
      cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
    };
    const roundTrippedLance = roundTrip(buildCanonicalSpellRecord({ wizardState: lanceDraft }));
    for (const candidate of [roundTrippedLance, arcaneLanceJson]) {
      const mapped = definitionFromWizard(candidate, { roomId: ROOM_ID, classId: 'arcanoneer', definitionVersion: 1 });
      expect(mapped.ok).toBe(true);
      expect(mapped.definition.capability).toBe(FORMULA_CAPABILITY);
      expect(mapped.definition.effect.formula).toBe('1d8 + intelligence_modifier');
      const compat = explainExecution(candidate, { roomId: ROOM_ID, shared: true, gm: false });
      expect(compat.state).toBe(STATES.EXECUTABLE);
    }
  });

  test('2. Sheet (CharacterPanel + CharacterStats), shared resolver (combatAttributes), and live Cast Preview match across baseline, active buff, reload while active, and expiry on same die [5]', async () => {
    const { compileDefinition } = require('../../../../server/services/installedDefinitionRegistry');
    const mappedLance = definitionFromWizard(arcaneLanceJson, { roomId: ROOM_ID, classId: 'arcanoneer', definitionVersion: 1 });
    expect(mappedLance.ok).toBe(true);
    const compiledLance = compileDefinition(mappedLance.definition);
    expect(compiledLance.ok).toBe(true);
    const lanceActionId = actionId(compiledLance.descriptor.definitionRef);

    replaceAuthoredRegistry(ROOM_ID, [{
      definitionRef: compiledLance.descriptor.definitionRef,
      canonicalDefinition: compiledLance.canonicalDefinition,
      descriptor: compiledLance.descriptor
    }]);

    const setRoomTokens = (conditions) => {
      const char = makeCasterCharacter();
      useCharacterTokenStore.setState({
        characterTokens: [{
          id: 'pc-caster',
          name: 'Lyra Vale',
          ownerUserId: OWNER_UID,
          mapId: 'default',
          position: { x: 0, y: 0 },
          character: { id: CHAR_ID, class: 'Arcanoneer', stats: char.stats, health: char.health, mana: char.mana, actionPoints: char.actionPoints },
          state: { conditions, actorContract: { version: 1, ...CASTER_REF, revision: 1, primary: true } }
        }]
      });
    };

    setRoomTokens([]);
    expect(selectOwnerAttachment(CASTER_REF).success).toBe(true);
    hydrateActorConditions();

    const { container } = render(
      <SpellLibraryProvider>
        <div>
          <CharacterPanel />
          <CharacterStats />
          <SpellConsequenceHost />
        </div>
      </SpellLibraryProvider>
    );

    await act(async () => {
      expect(routeSpellCast({ id: lanceActionId })).toBe(true);
    });

    const getIntCardValues = () => {
      const cards = Array.from(container.querySelectorAll('.wow-base-stat-card'));
      const intCard = cards.find(card => card.querySelector('.wow-base-stat-label')?.textContent === 'INT');
      expect(intCard).toBeTruthy();
      return {
        score: intCard.querySelector('.wow-base-stat-value')?.textContent,
        mod: intCard.querySelector('.wow-base-stat-mod')?.textContent
      };
    };

    const getStatsSectionInt = () => {
      const sheetState = useCharacterStore.getState();
      return getAttributeBreakdown('intelligence', {
        ...sheetState,
        buffEffects: useConditionStore.getState().getActiveEffects('buff'),
        debuffEffects: useConditionStore.getState().getActiveEffects('debuff'),
        includeEncumbrance: false
      });
    };

    const enterSameDieFive = async () => {
      const targetSelect = screen.getByLabelText(/Target/);
      await act(async () => {
        fireEvent.change(targetSelect, { target: { value: targetSelect.options[1].value } });
      });
      const dieInput = screen.getByLabelText('d8 face 1');
      await act(async () => {
        fireEvent.change(dieInput, { target: { value: '5' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Record physical roll' }));
      });
    };

    // ── PHASE 1: BEFORE BUFF ──
    expect(getIntCardValues()).toEqual({ score: '14', mod: '+2' });
    expect(getStatsSectionInt().finalValue).toBe(14);
    expect(combatAttributes(useCharacterStore.getState()).intelligence).toBe(14);
    expect(screen.getByText(/1d8 \+ intelligence_modifier → 1d8 \+ 2 \(INT modifier, score 14\)/)).toBeInTheDocument();

    await enterSameDieFive();
    expect(screen.getByText(/Recorded physical roll: \[5\] \+ 2 =/)).toHaveTextContent('[5] + 2 = 7');

    // ── PHASE 2: ACTIVE AETHER FOCUS (+2 INT) ──
    const aetherCond = makeAetherFocusCondition();
    await act(async () => {
      setRoomTokens([aetherCond]);
      hydrateActorConditions();
    });

    expect(getIntCardValues()).toEqual({ score: '16', mod: '+3' });
    expect(getStatsSectionInt().finalValue).toBe(16);
    expect(combatAttributes(useCharacterStore.getState()).intelligence).toBe(16);
    expect(screen.getByText(/1d8 \+ intelligence_modifier → 1d8 \+ 3 \(INT modifier, score 16\)/)).toBeInTheDocument();
    // Stale recorded draft [5] + 2 fails reading match; clicking Update button re-evaluates retained face [5] to +3 = 8!
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Review changed scores with retained faces/i }));
    });
    expect(screen.getByText(/Recorded physical roll: \[5\] \+ 3 =/)).toHaveTextContent('[5] + 3 = 8');

    // Stored attributes & pools remain untouched
    expect(useCharacterStore.getState().stats.intelligence).toBe(14);
    expect(useCharacterStore.getState().health).toEqual({ current: 24, max: 24 });
    expect(useCharacterStore.getState().mana).toEqual({ current: 20, max: 20 });

    // ── PHASE 3: SIMULATED RELOAD WHILE BUFF ACTIVE (Fix 1 & Cast Preview) ──
    cleanup();
    clearAttachmentState();

    // Rejoin room fresh: room token holds Aether Focus with 1 occurrence remaining, hydrated BEFORE owner attachment selected
    const reloadedCaster = makeCasterCharacter();
    useCharacterStore.setState({ ...reloadedCaster, roomActorProjection: null, characters: [reloadedCaster] });
    useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: ROOM_ID }, multiplayerSocket: makeRoomSocket() });
    setRoomTokens([{ ...aetherCond, effectLifecycle: { mode: 'target-turn-end', remainingOccurrences: 1 } }]);
    hydrateActorConditions();

    const reloadedRender = render(
      <SpellLibraryProvider>
        <div>
          <CharacterPanel />
          <CharacterStats />
          <SpellConsequenceHost />
        </div>
      </SpellLibraryProvider>
    );

    const readReloadedIntCard = () => {
      const cards = Array.from(reloadedRender.container.querySelectorAll('.wow-base-stat-card'));
      const intCard = cards.find(card => card.querySelector('.wow-base-stat-label')?.textContent === 'INT');
      return {
        score: intCard.querySelector('.wow-base-stat-value')?.textContent,
        mod: intCard.querySelector('.wow-base-stat-mod')?.textContent
      };
    };

    // Before attachment selection on reload, panel renders baseline without stale leak
    expect(readReloadedIntCard()).toEqual({ score: '14', mod: '+2' });

    // Bind owner attachment -> CharacterPanel (Fix 1) + CharacterStats + combatAttributes + SpellConsequencePanel all reflect INT 16 (+3)
    await act(async () => {
      expect(selectOwnerAttachment(CASTER_REF).success).toBe(true);
      expect(routeSpellCast({ id: lanceActionId })).toBe(true);
    });

    expect(readReloadedIntCard()).toEqual({ score: '16', mod: '+3' });
    expect(getStatsSectionInt().finalValue).toBe(16);
    expect(combatAttributes(useCharacterStore.getState()).intelligence).toBe(16);
    expect(screen.getByText(/1d8 \+ intelligence_modifier → 1d8 \+ 3 \(INT modifier, score 16\)/)).toBeInTheDocument();
    // Retained same-die draft updated against reloaded active score
    expect(screen.getByText(/Recorded physical roll: \[5\] \+ 3 =/)).toHaveTextContent('[5] + 3 = 8');

    // ── PHASE 4: AFTER EXPIRY ──
    await act(async () => {
      setRoomTokens([]);
      hydrateActorConditions();
    });

    expect(readReloadedIntCard()).toEqual({ score: '14', mod: '+2' });
    expect(getStatsSectionInt().finalValue).toBe(14);
    expect(combatAttributes(useCharacterStore.getState()).intelligence).toBe(14);
    expect(screen.getByText(/1d8 \+ intelligence_modifier → 1d8 \+ 2 \(INT modifier, score 14\)/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Review changed scores with retained faces/i }));
    });
    expect(screen.getByText(/Recorded physical roll: \[5\] \+ 2 =/)).toHaveTextContent('[5] + 2 = 7');
  });

  test('3. Fix 2 parity: combatAttributes matches resolveCanonicalAttribute on live talent records and plain snapshots with active conditions', () => {
    const withTalent = makeCasterCharacter({
      talents: [{ id: 'arc-insight', name: 'Arcane Insight', statModifiers: { intelligence: 1 } }]
    });
    useCharacterStore.setState({ ...withTalent, characters: [withTalent] });
    const liveCanonical = resolveCanonicalAttribute('intelligence', useCharacterStore.getState(), { includeLiveConditions: true });
    expect(combatAttributes(useCharacterStore.getState()).intelligence).toBe(liveCanonical.score);
    expect(liveCanonical.score).toBe(15);

    const plainSnapshot = {
      ...makeCasterCharacter({ talents: [{ id: 't1', statModifiers: { intelligence: 1 } }] }),
      conditions: [makeAetherFocusCondition()]
    };
    const plainCanonical = resolveCanonicalAttribute('intelligence', plainSnapshot, { includeLiveConditions: false });
    expect(combatAttributes(plainSnapshot).intelligence).toBe(plainCanonical.score);
    expect(plainCanonical.score).toBe(17);
  });
});
