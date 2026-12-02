import useCharacterStore from '../../store/characterStore';
import useConditionStore from '../../store/conditionStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import useCombatStore from '../../store/combatStore';
import useInventoryStore from '../../store/inventoryStore';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useLevelEditorStore from '../../store/levelEditorStore';
import { registerStore } from '../../store/storeRegistry';
import { assembleCharacterWorkingData } from '../../store/characterHelpers';
import { ENRICHED_ACCESSORIES } from '../../data/items/accessories/enrichedAccessories';
import { ACCESSORIES } from '../../data/items/accessories';
import { ENRICHED_WEAPONS } from '../../data/items/weapons/enrichedWeapons';
import { STATS_MODEL } from '../../utils/attributeProfile';
import { getAttributeBreakdown, getDerivedStatBreakdown } from '../../utils/statCalculationBreakdown';
import {
  resolveCanonicalAttribute,
  resolveSkillCheck,
  evaluateSkillRoll
} from '../../utils/canonicalStatCheck';
import { normalizeEquipment } from '../../utils/equipmentUtils';
import { resolveCharacterTokenSpeed } from '../../utils/conditionUtils';
import { combatAttributes, combatAttributeProfile } from '../combatAttributes';
import { supportStrike } from '../weaponStrike';
import { definitionFromWizard, actionId as toActionId } from '../authoredAbility';
import { replaceAuthoredRegistry, authoredSupport } from '../authoredAbilityRegistry';
import {
  evaluateEquippedItemEligibility,
  extractItemAttributeModifiers,
  collectEquippedAttributeModifiers,
  extractItemEffects,
  planEquipmentSettlement,
  settleEquipmentState,
  createEquipmentSettlementLedger
} from '../equipmentEffectAdapter';

const HASTE_SASH = ENRICHED_ACCESSORIES.find(i => i.id === 'haste-sash');
const ANCHOR_STONE = ACCESSORIES.find(i => i.id === 'anchor-stone');
const HASTENING_REGRET = ACCESSORIES.find(i => i.id === 'hastening-regret');
const CINDER_FANG = ENRICHED_WEAPONS.find(i => i.id === 'cinder-fang');

const ROOM_ID = 'room-a11-parity';
const OWNER_UID = 'user-a11-1';
const CHAR_ID = 'char-kaelen-a11';
const PC_REF = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: 'map-1',
  tokenId: 'tok-a11-1',
  instanceId: 'inst-a11-1',
  ownerUid: OWNER_UID,
  characterId: CHAR_ID
};

const NIMBLE_RING = {
  id: 'eq-nimble-ring',
  name: 'Ring of Nimble Step',
  type: 'accessory',
  subtype: 'ring',
  baseStats: {
    agility: { value: 2, isPercentage: false }
  }
};

const SPIRIT_RING = {
  id: 'eq-spirit-ring',
  name: 'Ring of Quiet Spirit',
  type: 'accessory',
  subtype: 'ring',
  baseStats: {
    spirit: { value: 2, isPercentage: false }
  }
};

const SHORT_BOW = {
  id: 'bow-a11',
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
      perception: 'TRAINED',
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

function registerAuthoredFormulaSpell({ defId, name, formula }) {
  const { compileDefinition } = require('../../../../server/services/installedDefinitionRegistry');
  const draft = {
    name,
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
      formula
    }
  };
  const record = {
    ...JSON.parse(JSON.stringify(draft)),
    authoredDefinitionId: defId,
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
  return compiled;
}

describe('MYTHRILL A11 | Equipment and Character Stat Parity', () => {
  beforeAll(async () => {
    for (const store of [
      useCharacterStore,
      useConditionStore,
      useCharacterTokenStore,
      useCreatureStore,
      useGameStore,
      useAuthStore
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
      multiplayerRoom: null,
      multiplayerSocket: { id: 'sock-a11', connected: false, emit: jest.fn() },
      feetPerTile: 5
    });
    useConditionStore.setState({ activeBuffs: [], activeDebuffs: [], buffTimers: {}, debuffTimers: {} });
    useCreatureStore.setState({ creatureTokens: [], tokens: [] });
    useCharacterTokenStore.setState({ characterTokens: [] });
    useInventoryStore.getState().clearInventory?.();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
  });

  afterEach(() => {
    delete window.gridSystem;
    replaceAuthoredRegistry(ROOM_ID, []);
  });

  test('1. Legacy ring/finger slots normalize through current eligibility and preserve all rejections', () => {
    // Legitimate old ring/finger slots map onto ring1 (or ring2 if ring1 is occupied)
    expect(evaluateEquippedItemEligibility(NIMBLE_RING, 'ring', { ring: NIMBLE_RING })).toMatchObject({
      eligible: true,
      slot: 'ring',
      canonicalSlot: 'ring1'
    });
    expect(evaluateEquippedItemEligibility(NIMBLE_RING, 'finger', { finger: NIMBLE_RING })).toMatchObject({
      eligible: true,
      slot: 'finger',
      canonicalSlot: 'ring1'
    });
    expect(evaluateEquippedItemEligibility(NIMBLE_RING, 'ring', { ring1: SPIRIT_RING, ring: NIMBLE_RING })).toMatchObject({
      eligible: true,
      slot: 'ring',
      canonicalSlot: 'ring2'
    });

    // Both ring1 and ring2 occupied -> fail-closed, never invent a 3rd ring slot
    expect(evaluateEquippedItemEligibility(NIMBLE_RING, 'ring', {
      ring1: SPIRIT_RING,
      ring2: HASTENING_REGRET,
      ring: NIMBLE_RING
    })).toMatchObject({
      eligible: false,
      reason: 'legacy-ring-slot-occupied',
      canonicalSlot: null
    });

    // Wrong slot (Haste-Sash in legacy ring slot or ring1) stays rejected
    expect(evaluateEquippedItemEligibility(HASTE_SASH, 'ring', { ring: HASTE_SASH })).toMatchObject({
      eligible: false,
      reason: 'incompatible-slot',
      canonicalSlot: 'ring1'
    });
    expect(evaluateEquippedItemEligibility(HASTE_SASH, 'ring1', { ring1: HASTE_SASH })).toMatchObject({
      eligible: false,
      reason: 'incompatible-slot'
    });

    // Unequipped or broken gear stays rejected in both legacy ring and current slots
    expect(evaluateEquippedItemEligibility({ ...NIMBLE_RING, isEquipped: false }, 'ring', {})).toMatchObject({
      eligible: false,
      reason: 'item-not-equipped'
    });
    expect(evaluateEquippedItemEligibility({ ...NIMBLE_RING, broken: true }, 'ring', {})).toMatchObject({
      eligible: false,
      reason: 'item-broken'
    });
    expect(evaluateEquippedItemEligibility({ ...NIMBLE_RING, durability: 'broken' }, 'ring', {})).toMatchObject({
      eligible: false,
      reason: 'item-broken'
    });
    expect(evaluateEquippedItemEligibility({ ...NIMBLE_RING, durability: 0 }, 'ring1', {})).toMatchObject({
      eligible: false,
      reason: 'item-broken'
    });

    // Two-handed restriction preserved
    const twoHandedStaff = { id: 'staff-1', name: 'Oak Staff', type: 'weapon', subtype: 'staff', weaponSlot: 'TWO_HANDED' };
    expect(evaluateEquippedItemEligibility(CINDER_FANG, 'offHand', { mainHand: twoHandedStaff, offHand: CINDER_FANG })).toMatchObject({
      eligible: false,
      reason: 'offhand-disabled-by-two-handed-weapon'
    });

    // Percentage primary attributes stay fail-closed
    const pctRing = {
      id: 'pct-ring',
      name: 'Pct Ring',
      type: 'accessory',
      subtype: 'ring',
      baseStats: { agility: { value: 20, isPercentage: true } }
    };
    expect(extractItemAttributeModifiers(pctRing)).toEqual({
      modifiers: [],
      unsupported: [{ attribute: 'agility', value: 20, reason: 'percentage-attribute-unsupported' }]
    });
    expect(collectEquippedAttributeModifiers({ ring: pctRing }).totals.agility).toBe(0);

    // normalizeEquipment preserves unequipped flag while migrating legacy ring into ring1
    const normalized = normalizeEquipment({
      ring: NIMBLE_RING,
      ring2: { ...SPIRIT_RING, isEquipped: false }
    });
    expect(normalized.ring1).toMatchObject({ id: NIMBLE_RING.id, isEquipped: true });
    expect(normalized.ring2).toMatchObject({ id: SPIRIT_RING.id, isEquipped: false });
    expect(normalized.ring).toBeUndefined();
    expect(collectEquippedAttributeModifiers(normalized).totals).toMatchObject({
      agility: 2,
      spirit: 0
    });
  });

  test('2. Sheet, ordinary skill roll, Wizard formula, and combat strike read the same equipped ring bonus across legacy equip, reload, replace, and unequip', () => {
    const agiModSpell = registerAuthoredFormulaSpell({
      defId: '30000000-0000-4000-8000-000000000a11',
      name: 'Zephyr Step',
      formula: '1d8 + agility_modifier'
    });
    const agiScoreSpell = registerAuthoredFormulaSpell({
      defId: '30000000-0000-4000-8000-000000000a12',
      name: 'Wind Surge',
      formula: '1d8 + agility'
    });
    replaceAuthoredRegistry(ROOM_ID, [agiModSpell, agiScoreSpell].map(c => ({
      definitionRef: c.descriptor.definitionRef,
      canonicalDefinition: c.canonicalDefinition,
      descriptor: c.descriptor
    })));

    const readParitySnapshot = (label) => {
      const state = useCharacterStore.getState();
      const sheetAgi = getAttributeBreakdown('agility', state);
      const sheetSpi = getAttributeBreakdown('spirit', state);
      const canonicalAgi = resolveCanonicalAttribute('agility', state);
      const acrobaticsCheck = resolveSkillCheck({ skillId: 'acrobatics', character: state });
      const acrobaticsRoll = evaluateSkillRoll({ check: acrobaticsCheck, rawRolls: [5], explode: false });
      const perceptionCheck = resolveSkillCheck({ skillId: 'perception', character: state });
      const combatAttrs = combatAttributes(state);
      const profileSnapshot = combatAttributeProfile(state);
      const modFormula = authoredSupport(toActionId(agiModSpell.descriptor.definitionRef), ROOM_ID, 'Arcanoneer', combatAttrs).reading;
      const scoreFormula = authoredSupport(toActionId(agiScoreSpell.descriptor.definitionRef), ROOM_ID, 'Arcanoneer', combatAttrs).reading;
      const profileFormula = profileSnapshot.evaluateFormula('1d8 + agility_modifier');
      const bowStrike = supportStrike({ id: 'ranged_standard_attack' }, state).weapon;

      return {
        label,
        agilityScore: sheetAgi.finalValue,
        agilityMod: sheetAgi.modifier,
        agilityEquipment: sheetAgi.equipment,
        spiritScore: sheetSpi.finalValue,
        canonicalAgilityScore: canonicalAgi.score,
        acrobaticsMod: acrobaticsCheck.totalMod,
        acrobaticsRolledOn5: acrobaticsRoll.total,
        perceptionMod: perceptionCheck.totalMod,
        combatAgility: combatAttrs.agility,
        wizardModConstant: modFormula.constant,
        wizardScoreConstant: scoreFormula.constant,
        profileModConstant: profileFormula.constant,
        strikeAgilityScore: bowStrike.score,
        strikeAgilityMod: bowStrike.modifier
      };
    };

    // Baseline (no ring): AGI 12 (+1), STR 10 (+0) -> Acrobatics TRAINED (+1) + floor((1+0)/2) = +1 (d8=5 -> 6)
    const baselineChar = makeCharacter();
    useCharacterStore.setState({
      ...baselineChar,
      characters: [baselineChar]
    });
    const baseline = readParitySnapshot('baseline');
    expect(baseline).toMatchObject({
      agilityScore: 12,
      agilityMod: 1,
      agilityEquipment: 0,
      spiritScore: 10,
      canonicalAgilityScore: 12,
      acrobaticsMod: 1,
      acrobaticsRolledOn5: 6,
      perceptionMod: 1,
      combatAgility: 12,
      wizardModConstant: 1,
      wizardScoreConstant: 12,
      profileModConstant: 1,
      strikeAgilityScore: 12,
      strikeAgilityMod: 1
    });

    // Equip legacy `ring` slot (+2 AGI) -> AGI 14 (+2) across sheet, ordinary roll, Wizard formula, strike, and plain saved record
    const withLegacyRing = makeCharacter({
      equipment: { ranged: SHORT_BOW, ring: NIMBLE_RING }
    });
    useCharacterStore.setState({
      ...withLegacyRing,
      characters: [withLegacyRing]
    });
    const equippedLegacy = readParitySnapshot('equipped-legacy-ring');
    expect(equippedLegacy).toMatchObject({
      agilityScore: 14,
      agilityMod: 2,
      agilityEquipment: 2,
      canonicalAgilityScore: 14,
      acrobaticsMod: 2,
      acrobaticsRolledOn5: 7,
      perceptionMod: 1,
      combatAgility: 14,
      wizardModConstant: 2,
      wizardScoreConstant: 14,
      profileModConstant: 2,
      strikeAgilityScore: 14,
      strikeAgilityMod: 2
    });
    // Plain record path (before live store methods) must agree identically
    expect(combatAttributes({ ...withLegacyRing, getTotalStatsWithEffects: undefined }).agility).toBe(14);
    expect(getAttributeBreakdown('agility', withLegacyRing).equipmentSources).toEqual([
      expect.objectContaining({ slot: 'ring1', rawSlot: 'ring', itemId: 'eq-nimble-ring', name: 'Ring of Nimble Step', value: 2 })
    ]);

    // Save + reload with legacy `ring` -> loadCharacter normalizes `ring` to `ring1`, keeps exact result once (no drop, no double-count)
    const savedWithLegacyRing = assembleCharacterWorkingData(useCharacterStore.getState(), {
      items: [],
      currency: { platinum: 0, gold: 0, silver: 0, copper: 0 },
      encumbranceState: 'normal'
    });
    expect(savedWithLegacyRing.equipment.ring).toMatchObject({ id: NIMBLE_RING.id });

    useCharacterStore.setState({
      characters: [savedWithLegacyRing],
      currentCharacterId: null
    });
    useCharacterStore.getState().loadCharacter(CHAR_ID);
    expect(useCharacterStore.getState().equipment.ring1).toMatchObject({ id: NIMBLE_RING.id, isEquipped: true });
    expect(useCharacterStore.getState().equipment.ring).toBeUndefined();
    const reloadedLegacy = readParitySnapshot('reloaded-legacy-ring');
    expect(reloadedLegacy).toMatchObject({
      agilityScore: 14,
      agilityMod: 2,
      agilityEquipment: 2,
      acrobaticsMod: 2,
      acrobaticsRolledOn5: 7,
      combatAgility: 14,
      wizardModConstant: 2,
      wizardScoreConstant: 14,
      profileModConstant: 2,
      strikeAgilityScore: 14,
      strikeAgilityMod: 2
    });

    // Replace ring1 with +2 Spirit ring -> removes +2 Agility once, applies +2 Spirit once
    const replaceResult = useCharacterStore.getState().equipItem(SPIRIT_RING, 'ring1');
    expect(replaceResult.success).toBe(true);
    expect(replaceResult.itemsToReturn[0]).toMatchObject({ id: NIMBLE_RING.id, isEquipped: false });
    const replaced = readParitySnapshot('replaced-ring1');
    expect(replaced).toMatchObject({
      agilityScore: 12,
      agilityMod: 1,
      agilityEquipment: 0,
      spiritScore: 12,
      acrobaticsMod: 1,
      acrobaticsRolledOn5: 6,
      perceptionMod: 2,
      combatAgility: 12,
      wizardModConstant: 1,
      wizardScoreConstant: 12,
      profileModConstant: 1,
      strikeAgilityScore: 12,
      strikeAgilityMod: 1
    });

    // Unequip ring1 and reload -> restores exact baseline across sheet, ordinary roll, Wizard formula, and strike
    const unequipped = useCharacterStore.getState().unequipItem('ring1');
    expect(unequipped).toMatchObject({ id: SPIRIT_RING.id, isEquipped: false });
    const afterUnequip = readParitySnapshot('unequipped-ring1');
    expect(afterUnequip).toMatchObject({
      agilityScore: 12,
      agilityMod: 1,
      agilityEquipment: 0,
      spiritScore: 10,
      acrobaticsMod: 1,
      acrobaticsRolledOn5: 6,
      perceptionMod: 1,
      combatAgility: 12,
      wizardModConstant: 1,
      wizardScoreConstant: 12,
      profileModConstant: 1,
      strikeAgilityScore: 12,
      strikeAgilityMod: 1
    });

    const savedAfterUnequip = assembleCharacterWorkingData(useCharacterStore.getState(), {
      items: [],
      currency: { platinum: 0, gold: 0, silver: 0, copper: 0 },
      encumbranceState: 'normal'
    });
    useCharacterStore.setState({ characters: [savedAfterUnequip], currentCharacterId: null });
    useCharacterStore.getState().loadCharacter(CHAR_ID);
    const reloadedAfterUnequip = readParitySnapshot('reloaded-after-unequip');
    expect(reloadedAfterUnequip).toMatchObject({
      agilityScore: 12,
      agilityMod: 1,
      agilityEquipment: 0,
      spiritScore: 10,
      acrobaticsMod: 1,
      acrobaticsRolledOn5: 6,
      perceptionMod: 1,
      combatAgility: 12,
      wizardModConstant: 1,
      wizardScoreConstant: 12,
      profileModConstant: 1,
      strikeAgilityScore: 12,
      strikeAgilityMod: 1
    });
  });

  test('3. Controls preserved: Haste-Sash movement + attributes, 0-ft movement clamp, legacy movement ring settlement, and deferred rules', () => {
    window.gridSystem = {
      worldToGrid: (x, y) => ({ x: Math.round(x / 50), y: Math.round(y / 50) }),
      getGridState: () => ({ gridSize: 50 })
    };

    const agiModSpell = registerAuthoredFormulaSpell({
      defId: '30000000-0000-4000-8000-000000000a13',
      name: 'Sash Surge',
      formula: '1d8 + agility_modifier'
    });
    replaceAuthoredRegistry(ROOM_ID, [{
      definitionRef: agiModSpell.descriptor.definitionRef,
      canonicalDefinition: agiModSpell.canonicalDefinition,
      descriptor: agiModSpell.descriptor
    }]);

    const char = makeCharacter();
    useCharacterStore.setState({ ...char, characters: [char] });

    const syncTokenFromSheet = () => {
      const s = useCharacterStore.getState();
      const token = {
        id: 'tok-a11-1',
        isPlayerToken: true,
        playerId: 'player-1',
        character: {
          id: CHAR_ID,
          name: s.name,
          stats: s.stats,
          equipment: s.equipment,
          derivedStats: s.derivedStats,
          movementSpeed: s.derivedStats.moveSpeed,
          actionPoints: s.actionPoints
        },
        state: { conditions: [] }
      };
      useCharacterTokenStore.setState({ characterTokens: [token] });
      return token;
    };

    // Baseline token & combat
    let token = syncTokenFromSheet();
    useCombatStore.getState().startCombat([token], []);
    expect(resolveCharacterTokenSpeed(token)).toBe(30);

    // Equip Haste-Sash (+10 ft movement, +3 Agility, -1 Constitution)
    useCharacterStore.getState().equipItem(HASTE_SASH, 'trinket1');
    let sheet = useCharacterStore.getState();
    expect(sheet.derivedStats.moveSpeed).toBe(40);
    expect(getDerivedStatBreakdown('movement', sheet).finalValue).toBe('40 ft');
    token = syncTokenFromSheet();
    expect(resolveCharacterTokenSpeed(token)).toBe(40);
    expect(useCombatStore.getState().validateMovement('tok-a11-1', { x: 0, y: 0 }, { x: 400, y: 0 }, [], 5)).toMatchObject({
      isValid: true,
      creatureSpeed: 40,
      currentMoveFeet: 40,
      additionalAPNeeded: 1
    });

    // Haste-Sash +3 Agility (12 -> 15, +2 mod) also aligns across sheet, ordinary roll, and Wizard formula
    expect(getAttributeBreakdown('agility', sheet).finalValue).toBe(15);
    expect(getAttributeBreakdown('constitution', sheet).finalValue).toBe(11);
    expect(resolveSkillCheck({ skillId: 'acrobatics', character: sheet }).totalMod).toBe(2);
    expect(authoredSupport(toActionId(agiModSpell.descriptor.definitionRef), ROOM_ID, 'Arcanoneer', combatAttributes(sheet)).reading.constant).toBe(2);

    // Heavy Anchor (-40 ft) 0-ft movement control preserved
    const heavyAnchor = {
      id: 'heavy-anchor-ctrl',
      name: 'Heavy Anchor',
      type: 'accessory',
      subtype: 'TRINKET',
      slots: ['trinket'],
      utilityStats: { movementSpeed: { value: -40, isPercentage: false } }
    };
    useCharacterStore.getState().equipItem(heavyAnchor, 'trinket1');
    sheet = useCharacterStore.getState();
    expect(sheet.derivedStats.moveSpeed).toBe(0);
    expect(getDerivedStatBreakdown('movement', sheet).finalValue).toBe('0 ft');
    expect(sheet.getTotalStatsWithEffects().movementSpeed).toBe(0);
    token = syncTokenFromSheet();
    expect(useCombatStore.getState().validateMovement('tok-a11-1', { x: 0, y: 0 }, { x: 50, y: 0 }, [], 5)).toMatchObject({
      isValid: false,
      creatureSpeed: 0,
      reason: 'Effective movement speed is zero'
    });

    // Unequip heavy anchor -> restores 30 ft and baseline Agility 12 (+1 mod)
    useCharacterStore.getState().unequipItem('trinket1');
    sheet = useCharacterStore.getState();
    expect(sheet.derivedStats.moveSpeed).toBe(30);
    expect(resolveSkillCheck({ skillId: 'acrobatics', character: sheet }).totalMod).toBe(1);
    expect(authoredSupport(toActionId(agiModSpell.descriptor.definitionRef), ROOM_ID, 'Arcanoneer', combatAttributes(sheet)).reading.constant).toBe(1);

    // Legacy movement ring settlement (Hastening Regret in legacy `ring` slot) settles & restores cleanly
    const ledger = createEquipmentSettlementLedger(0);
    const planAdd = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: {},
      nextEquipment: { ring: { ...HASTENING_REGRET, isEquipped: true } },
      commandId: 'cmd-a11-ring-1',
      expectedRevision: 0
    });
    expect(planAdd.ops).toHaveLength(1);
    expect(planAdd.ops[0]).toMatchObject({
      op: 'add',
      slot: 'ring1',
      itemId: 'hastening-regret',
      condition: { kind: 'movement', feet: 10, label: 'Hastening Regret' }
    });
    const settledAdd = settleEquipmentState(ledger, planAdd);
    expect(settledAdd.receipt.afterTotalFeet).toBe(10);

    const planRemove = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: { ring: { ...HASTENING_REGRET, isEquipped: true } },
      nextEquipment: {},
      commandId: 'cmd-a11-ring-2',
      expectedRevision: 1
    });
    const settledRemove = settleEquipmentState(ledger, planRemove);
    expect(settledRemove.receipt.afterTotalFeet).toBe(0);

    // Deferred condition/DR/COH policies remain fail-closed
    expect(extractItemEffects(HASTE_SASH).deferredEffects.map(d => d.openRule)).toEqual([
      'D-ATTR-1:equipment-attribute-condition-adapter-deferred',
      'D-ATTR-1:equipment-attribute-condition-adapter-deferred'
    ]);
    expect(ANCHOR_STONE.utilityStats.movementSpeed.value).toBe(-5);
  });
});
