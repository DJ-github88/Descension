/** @jest-environment jsdom */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';

import ItemWizard from '../ItemWizard';
import ItemGeneration from '../ItemGeneration';
import InventoryWindow from '../../windows/InventoryWindow';
import useItemStore from '../../../store/itemStore';
import useInventoryStore from '../../../store/inventoryStore';
import useCharacterStore from '../../../store/characterStore';
import useConditionStore from '../../../store/conditionStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useCombatStore from '../../../store/combatStore';
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useLevelEditorStore from '../../../store/levelEditorStore';
import { registerStore, getStore } from '../../../store/storeRegistry';
import { assembleCharacterWorkingData } from '../../../store/characterHelpers';
import { STATS_MODEL } from '../../../utils/attributeProfile';
import { getAttributeBreakdown } from '../../../utils/statCalculationBreakdown';
import { resolveSkillCheck } from '../../../utils/canonicalStatCheck';
import { getCompatibleSlots } from '../../../utils/equipmentUtils';
import { combatAttributes } from '../../../services/combatAttributes';
import { supportStrike } from '../../../services/weaponStrike';
import { definitionFromWizard, actionId as toActionId } from '../../../services/authoredAbility';
import { replaceAuthoredRegistry, authoredSupport } from '../../../services/authoredAbilityRegistry';
import { compileDefinition } from '../../../../../server/services/installedDefinitionRegistry';

jest.mock('../../spellcrafting-wizard/components/library/AuthoredAdmission', () => () => <div data-testid="admission" />);

const ROOM_ID = 'room-a28-gear';
const OWNER_UID = 'user-a28-1';
const CHAR_ID = 'char-kaelen-a28';

const CONTROL_RING = {
  id: 'eq-nimble-ring',
  name: 'Ring of Nimble Step',
  type: 'accessory',
  subtype: 'ring',
  baseStats: {
    agility: { value: 2, isPercentage: false }
  }
};

const SHORT_BOW = {
  id: 'bow-a28',
  name: 'Short Bow',
  type: 'weapon',
  subtype: 'bow',
  weaponSlot: 'RANGED',
  weaponStats: {
    baseDamage: { diceCount: 1, diceType: 'd8', damageType: 'stabbing' }
  }
};

function makeCharacter(overrides = {}) {
  const baseStats = {
    strength: 10,
    agility: 12,
    constitution: 12,
    intelligence: 12,
    spirit: 10,
    charisma: 10,
    ...(overrides.baseStats || {})
  };
  const stats = {
    ...baseStats,
    ...(overrides.stats || {})
  };
  return {
    id: CHAR_ID,
    currentCharacterId: CHAR_ID,
    name: 'Kaelen',
    baseName: 'Kaelen',
    race: '',
    subrace: '',
    background: '',
    ancestry: null,
    class: 'Arcanoneer',
    level: 1,
    statsModel: STATS_MODEL,
    baseStats,
    stats,
    equipment: {
      head: null, neck: null, shoulders: null, back: null, chest: null,
      shirt: null, tabard: null, wrists: null, mainHand: null, offHand: null,
      ranged: SHORT_BOW, trinket1: null, trinket2: null, ring1: null, ring2: null,
      feet: null, legs: null, waist: null, gloves: null,
      ...(overrides.equipment || {})
    },
    levelUpHistory: {},
    talents: [],
    skillRanks: {
      acrobatics: 'TRAINED',
      ...(overrides.skillRanks || {})
    },
    skillProgress: {},
    exhaustionLevel: 0,
    activeBuffs: [],
    activeDebuffs: [],
    conditions: [],
    health: { current: 60, max: 60 },
    mana: { current: 60, max: 60 },
    actionPoints: { current: 3, max: 3 },
    inventory: { items: [], currency: { platinum: 0, gold: 0, silver: 0, copper: 0 }, encumbranceState: 'normal' },
    syncWithMultiplayer: () => {},
    syncResourcesWithMultiplayer: () => {},
    ...overrides
  };
}

function registerZephyrStep() {
  const draft = {
    name: 'Zephyr Step',
    description: 'Agility-scaled formula spell',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['healing'],
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['any']
    },
    resourceCost: {
      actionPoints: 1,
      resourceTypes: ['mana'],
      resourceValues: { mana: 2 }
    },
    healingConfig: {
      healingType: 'direct',
      resolution: 'DICE',
      formula: '1d8 + agility_modifier'
    }
  };
  const record = {
    ...JSON.parse(JSON.stringify(draft)),
    authoredDefinitionId: '30000000-0000-4000-8000-000000000a28',
    authoredDraft: draft
  };
  const mapped = definitionFromWizard(record, {
    roomId: ROOM_ID,
    definitionVersion: 1,
    classId: 'arcanoneer'
  });
  expect(mapped.ok).toBe(true);
  const compiled = compileDefinition(mapped.definition);
  expect(compiled.ok).toBe(true);
  replaceAuthoredRegistry(ROOM_ID, [{
    definitionRef: compiled.descriptor.definitionRef,
    canonicalDefinition: compiled.canonicalDefinition,
    descriptor: compiled.descriptor
  }]);
  return compiled;
}

function authorWindstepSignetThroughWizard() {
  const onComplete = jest.fn();
  render(<ItemWizard onComplete={onComplete} />);

  // Step 1: Item Type -> Accessory
  fireEvent.click(screen.getByRole('button', { name: /Accessory/i }));
  fireEvent.click(screen.getByRole('button', { name: /Next/i }));

  // Step 2: Basic Info -> Name
  fireEvent.change(screen.getByPlaceholderText('Enter item name...'), {
    target: { value: 'Windstep Signet' }
  });
  fireEvent.click(screen.getByRole('button', { name: /Next/i }));

  // Step 3: Slot & Size -> Ring
  const ringSlotOption = screen.getByText('Ring').closest('.slot-option');
  expect(ringSlotOption).toBeTruthy();
  fireEvent.click(ringSlotOption);
  fireEvent.click(screen.getByRole('button', { name: /Next/i }));

  // Step 4: Base Stats -> +2 Agility (flat)
  const agilityStatItem = screen.getByText('Agility').closest('.stat-item');
  const agilityInput = agilityStatItem.querySelector('input[type="number"]');
  fireEvent.change(agilityInput, { target: { value: '2' } });

  // Jump to Appearance step, select ring icon, and create item
  fireEvent.click(screen.getByRole('button', { name: /Appearance/i }));
  fireEvent.click(screen.getByText(/Jewelry/i));
  fireEvent.click(screen.getByRole('button', { name: /Signet Ring/i }));
  fireEvent.click(screen.getByRole('button', { name: /Create Item/i }));

  expect(onComplete).toHaveBeenCalledTimes(1);
  const authored = onComplete.mock.calls[0][0];
  cleanup();
  return authored;
}

function readCombatParitySnapshot(zephyrCompiled) {
  const state = useCharacterStore.getState();
  const sheetAgi = getAttributeBreakdown('agility', state);
  const acrobaticsCheck = resolveSkillCheck({ skillId: 'acrobatics', character: state });
  const combatAttrs = combatAttributes(state);
  const bowStrike = supportStrike({ id: 'ranged_standard_attack' }, state).weapon;
  const zephyrReading = authoredSupport(
    toActionId(zephyrCompiled.descriptor.definitionRef),
    ROOM_ID,
    'Arcanoneer',
    combatAttrs
  ).reading;

  return {
    agilityScore: sheetAgi.finalValue,
    agilityMod: sheetAgi.modifier,
    agilityEquipment: sheetAgi.equipment,
    acrobaticsMod: acrobaticsCheck.totalMod,
    combatAgility: combatAttrs.agility,
    strikeAgilityScore: bowStrike.score,
    strikeAgilityMod: bowStrike.modifier,
    zephyrModConstant: zephyrReading.constant
  };
}

describe('MYTHRILL A28 | Player-Made Gear That Works in Combat', () => {
  beforeAll(async () => {
    Object.defineProperty(global, 'crypto', {
      value: require('crypto').webcrypto,
      configurable: true
    });
    for (const store of [
      useCharacterStore,
      useConditionStore,
      useCharacterTokenStore,
      useCreatureStore,
      useGameStore,
      useAuthStore,
      useItemStore,
      useInventoryStore
    ]) {
      await store.persist?.rehydrate?.();
    }
    await new Promise(r => setTimeout(r, 0));
  });

  beforeEach(() => {
    [
      ['characterStore', useCharacterStore],
      ['conditionStore', useConditionStore],
      ['characterTokenStore', useCharacterTokenStore],
      ['creatureStore', useCreatureStore],
      ['inventoryStore', useInventoryStore],
      ['itemStore', useItemStore],
      ['gameStore', useGameStore],
      ['authStore', useAuthStore],
      ['levelEditorStore', useLevelEditorStore]
    ].forEach(([name, store]) => registerStore(name, store));
    registerStore('partyStore', { getState: () => ({ isInParty: false, partyMembers: [], updatePartyMember: jest.fn() }) });

    replaceAuthoredRegistry(ROOM_ID, []);
    useLevelEditorStore.getState().clearWeatherEffects?.();
    useCombatStore.getState().forceResetCombat();
    useCombatStore.getState().resetMovementState();
    useCombatStore.getState().initializeStore();
    useAuthStore.setState({ user: { uid: OWNER_UID }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: false,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: { id: 'sock-a28', connected: false, emit: jest.fn() },
      feetPerTile: 5
    });
    useConditionStore.setState({ activeBuffs: [], activeDebuffs: [], buffTimers: {}, debuffTimers: {} });
    useCreatureStore.setState({ creatureTokens: [], tokens: [] });
    useCharacterTokenStore.setState({ characterTokens: [] });
    useInventoryStore.getState().clearInventory?.();
    useInventoryStore.setState({ items: [] });
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
  });

  afterEach(() => {
    cleanup();
    replaceAuthoredRegistry(ROOM_ID, []);
  });

  test('1. Authoring Windstep Signet via ItemWizard produces canonical ring subtype, slot, flat +2 Agility, valid imageUrl, and compatible slots', () => {
    const saved = authorWindstepSignetThroughWizard();

    expect(saved).toMatchObject({
      name: 'Windstep Signet',
      type: 'accessory',
      subtype: 'RING',
      slots: ['ring'],
      iconId: 'Armor/Finger/finger-brown-stitched-ring',
      baseStats: expect.objectContaining({
        agility: { value: 2, isPercentage: false }
      })
    });
    expect(typeof saved.imageUrl).toBe('string');
    expect(saved.imageUrl.length).toBeGreaterThan(0);
    expect(saved.imageUrl).not.toMatch(/^getIconUrl\s*\(/i);
    expect(saved.imageUrl).toContain('finger-brown-stitched-ring');
    expect(getCompatibleSlots(saved)).toEqual(['ring1', 'ring2']);

    // Verify ItemWizard handleClose backfills canonical subtype when subtype is blank and sanitizes legacy getIconUrl(...) template strings
    cleanup();
    const legacyComplete = jest.fn();
    render(
      <ItemWizard
        onComplete={legacyComplete}
        initialData={{
          type: 'accessory',
          subtype: '',
          slots: ['ring'],
          name: 'Legacy Ring',
          iconId: 'Armor/Finger/finger-ancient-bronze-ring',
          imageUrl: "getIconUrl('Armor/Finger/finger-ancient-bronze-ring', 'items')"
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Appearance/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create Item/i }));
    const legacySaved = legacyComplete.mock.calls[0][0];
    expect(legacySaved.subtype).toBe('RING');
    expect(legacySaved.imageUrl).not.toMatch(/^getIconUrl\s*\(/i);
    expect(legacySaved.imageUrl).toContain('finger-ancient-bronze-ring');
  });

  test('2. Saving via addItem and generateItem preserves id/isCustom, categorizes into accessories-rings, and detaches owned inventory copies', () => {
    const wizardRing = authorWindstepSignetThroughWizard();

    // Path A: useItemStore.getState().addItem
    const addRing = {
      ...JSON.parse(JSON.stringify(wizardRing)),
      id: 'wizard-add-ring-1'
    };
    useItemStore.getState().addItem(addRing);
    const storedAfterAdd = useItemStore.getState().items.find(i => i.id === 'wizard-add-ring-1');
    expect(storedAfterAdd).toBeDefined();
    expect(storedAfterAdd.isCustom).toBe(true);
    expect(useItemStore.getState().itemCategories['wizard-add-ring-1']).toEqual(
      expect.arrayContaining(['accessories', 'accessories-rings'])
    );

    const ownedFromAddId = useInventoryStore.getState().addItemFromLibrary(storedAfterAdd, { quantity: 1 });
    expect(ownedFromAddId).toBeTruthy();
    const ownedFromAdd = useInventoryStore.getState().items.find(i => i.id === ownedFromAddId);
    expect(ownedFromAdd).toMatchObject({
      originalItemId: 'wizard-add-ring-1',
      originalItemStoreId: 'wizard-add-ring-1',
      isCustom: true,
      subtype: 'RING',
      slots: ['ring'],
      baseStats: expect.objectContaining({
        agility: { value: 2, isPercentage: false }
      })
    });

    // Mutate template after addItemFromLibrary -> owned copy must remain detached
    storedAfterAdd.baseStats.agility.value = 99;
    storedAfterAdd.slots.push('neck');
    const ownedAfterMutation = useInventoryStore.getState().items.find(i => i.id === ownedFromAddId);
    expect(ownedAfterMutation.baseStats.agility.value).toBe(2);
    expect(ownedAfterMutation.slots).toEqual(['ring']);

    // Path B: generateItem (ItemGeneration save path)
    const genRing = {
      ...JSON.parse(JSON.stringify(wizardRing)),
      id: 'wizard-gen-ring-2',
      subtype: 'ring' // also verify case-insensitive categorization
    };
    const generated = useItemStore.getState().generateItem(genRing);
    expect(generated.id).toBe('wizard-gen-ring-2');
    expect(generated.isCustom).toBe(true);
    expect(generated.createdBy).toBe(OWNER_UID);
    expect(useItemStore.getState().items.find(i => i.id === 'wizard-gen-ring-2')).toBeDefined();
    expect(useItemStore.getState().itemCategories['wizard-gen-ring-2']).toEqual(
      expect.arrayContaining(['accessories', 'accessories-rings'])
    );

    const ownedFromGenId = useInventoryStore.getState().addItemFromLibrary(generated, { quantity: 1 });
    expect(ownedFromGenId).toBeTruthy();
    const ownedFromGen = useInventoryStore.getState().items.find(i => i.id === ownedFromGenId);
    expect(ownedFromGen).toMatchObject({
      originalItemId: 'wizard-gen-ring-2',
      originalItemStoreId: 'wizard-gen-ring-2',
      isCustom: true
    });

    // Mutate generated template -> owned copy stays detached
    generated.baseStats.agility.value = 42;
    generated.slots.push('trinket');
    const ownedGenAfterMutation = useInventoryStore.getState().items.find(i => i.id === ownedFromGenId);
    expect(ownedGenAfterMutation.baseStats.agility.value).toBe(2);
    expect(ownedGenAfterMutation.slots).toEqual(['ring']);
  });

  test('3. Windstep Signet matches A14 control ring across sheet, skill, combat, Short Bow strike, Zephyr Step, save/reload, and unequip/reload', () => {
    const zephyrCompiled = registerZephyrStep();
    const wizardRing = authorWindstepSignetThroughWizard();
    const generated = useItemStore.getState().generateItem(wizardRing);
    const ownedId = useInventoryStore.getState().addItemFromLibrary(generated, { quantity: 1 });
    const ownedRing = useInventoryStore.getState().items.find(i => i.id === ownedId);

    // Baseline (no ring): AGI 12 (+1), Acrobatics +1
    const baselineChar = makeCharacter();
    useCharacterStore.setState({ ...baselineChar, characters: [baselineChar] });
    const baseline = readCombatParitySnapshot(zephyrCompiled);
    expect(baseline).toEqual({
      agilityScore: 12,
      agilityMod: 1,
      agilityEquipment: 0,
      acrobaticsMod: 1,
      combatAgility: 12,
      strikeAgilityScore: 12,
      strikeAgilityMod: 1,
      zephyrModConstant: 1
    });

    // Side-by-side: A14 catalogue control ring (Ring of Nimble Step, +2 AGI)
    const controlEquipResult = useCharacterStore.getState().equipItem(CONTROL_RING, 'ring1');
    expect(controlEquipResult.success).toBe(true);
    const controlSnapshot = readCombatParitySnapshot(zephyrCompiled);
    expect(controlSnapshot).toEqual({
      agilityScore: 14,
      agilityMod: 2,
      agilityEquipment: 2,
      acrobaticsMod: 2,
      combatAgility: 14,
      strikeAgilityScore: 14,
      strikeAgilityMod: 2,
      zephyrModConstant: 2
    });

    // Reset back to baseline and equip player-made Windstep Signet to ring1
    useCharacterStore.getState().unequipItem('ring1');
    expect(readCombatParitySnapshot(zephyrCompiled)).toEqual(baseline);

    const equipResult = useCharacterStore.getState().equipItem(ownedRing, 'ring1');
    expect(equipResult.success).toBe(true);
    useInventoryStore.getState().removeItem(ownedRing.id);

    const playerMadeSnapshot = readCombatParitySnapshot(zephyrCompiled);
    expect(playerMadeSnapshot).toEqual(controlSnapshot);

    // Save via assembleCharacterWorkingData and reload via loadCharacter
    const savedChar = assembleCharacterWorkingData(useCharacterStore.getState(), {
      items: useInventoryStore.getState().items,
      currency: { platinum: 0, gold: 0, silver: 0, copper: 0 },
      encumbranceState: 'normal'
    });
    useCharacterStore.setState({ characters: [savedChar], currentCharacterId: null });
    useCharacterStore.getState().loadCharacter(CHAR_ID);

    const reloadedEquipmentRing = useCharacterStore.getState().equipment.ring1;
    expect(reloadedEquipmentRing).toMatchObject({
      id: ownedRing.id,
      originalItemId: generated.id,
      name: 'Windstep Signet',
      subtype: 'RING',
      slots: ['ring'],
      isCustom: true,
      isEquipped: true,
      baseStats: expect.objectContaining({
        agility: { value: 2, isPercentage: false }
      })
    });
    // Single-counted +2 AGI after reload
    expect(readCombatParitySnapshot(zephyrCompiled)).toEqual(controlSnapshot);

    // Unequip ring1, return to inventory, save and reload
    const returnedItem = useCharacterStore.getState().unequipItem('ring1');
    expect(returnedItem).toMatchObject({
      id: ownedRing.id,
      originalItemId: generated.id,
      name: 'Windstep Signet',
      subtype: 'RING',
      slots: ['ring'],
      isCustom: true,
      isEquipped: false,
      baseStats: expect.objectContaining({
        agility: { value: 2, isPercentage: false }
      })
    });
    useInventoryStore.getState().addItem(returnedItem);
    expect(useCharacterStore.getState().equipment.ring1).toBeNull();
    expect(readCombatParitySnapshot(zephyrCompiled)).toEqual(baseline);

    const savedAfterUnequip = assembleCharacterWorkingData(useCharacterStore.getState(), {
      items: useInventoryStore.getState().items,
      currency: { platinum: 0, gold: 0, silver: 0, copper: 0 },
      encumbranceState: 'normal'
    });
    useCharacterStore.setState({ characters: [savedAfterUnequip], currentCharacterId: null });
    useCharacterStore.getState().loadCharacter(CHAR_ID);
    expect(useCharacterStore.getState().equipment.ring1).toBeNull();
    expect(readCombatParitySnapshot(zephyrCompiled)).toEqual(baseline);
  });

  test('4. InventoryWindow opens EquipmentContextMenu with Equip to Ring 1 and Equip to Ring 2 for both wizard-authored and legacy blank-subtype rings, matching A14 control ring', async () => {
    const previousCondition = getStore('conditionStore');
    registerStore('conditionStore', { getState: () => ({ getActiveEffects: () => [] }) });

    try {
      const wizardRing = authorWindstepSignetThroughWizard();
      cleanup();
      const char = makeCharacter();
      useCharacterStore.setState({ ...char, characters: [char] });

      const ringsToTest = [
        {
          label: 'wizard-authored ring',
          item: {
            ...wizardRing,
            id: 'inv-wizard-ring',
            width: 1,
            height: 1,
            quantity: 1,
            position: { row: 0, col: 0 }
          }
        },
        {
          label: 'legacy wizard ring (blank subtype)',
          item: {
            ...wizardRing,
            id: 'inv-legacy-wizard-ring',
            subtype: '',
            slots: ['ring'],
            width: 1,
            height: 1,
            quantity: 1,
            position: { row: 0, col: 0 }
          }
        },
        {
          label: 'A14 catalogue control ring',
          item: {
            ...CONTROL_RING,
            id: 'inv-control-ring',
            width: 1,
            height: 1,
            quantity: 1,
            position: { row: 0, col: 0 }
          }
        }
      ];

      for (const { item } of ringsToTest) {
        useCharacterStore.setState({ equipment: { ...char.equipment, ring1: null, ring2: null } });
        useInventoryStore.setState({ items: [JSON.parse(JSON.stringify(item))] });

        render(<InventoryWindow />);
        const draggableEl = document.querySelector('[draggable="true"]');
        expect(draggableEl).toBeTruthy();

        fireEvent.contextMenu(draggableEl);
        fireEvent.click(screen.getByText('Equip'));

        await waitFor(() => {
          expect(screen.getByText('Equip to Ring 1')).toBeInTheDocument();
          expect(screen.getByText('Equip to Ring 2')).toBeInTheDocument();
        });

        cleanup();
      }
    } finally {
      registerStore('conditionStore', previousCondition);
    }
  });
});
