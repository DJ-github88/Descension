import { ENRICHED_ACCESSORIES } from '../../data/items/accessories/enrichedAccessories';
import { ACCESSORIES } from '../../data/items/accessories';
import { ENRICHED_WEAPONS } from '../../data/items/weapons/enrichedWeapons';
import useCharacterStore from '../../store/characterStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCombatStore from '../../store/combatStore';
import useGameStore from '../../store/gameStore';
import useMapStore from '../../store/mapStore';
import useLevelEditorStore from '../../store/levelEditorStore';
import { registerStore } from '../../store/storeRegistry';
import { getDerivedStatBreakdown } from '../../utils/statCalculationBreakdown';
import { buildCharacterResourceSnapshot } from '../../utils/characterResourceSnapshot';
import { resolveCharacterTokenSpeed } from '../../utils/conditionUtils';
import { calculateEquipmentBonuses, calculateDerivedStats } from '../../utils/characterUtils';
import { getCompatibleSlots } from '../../utils/equipmentUtils';
import { evaluateEvasionBeforeParry } from '../evasionBeforeParry';
import { definitionFromWizard, EFFECT_CAPABILITY } from '../authoredAbility';
import { recordFor } from '../authoredEffect';
import {
  ADAPTER_ID,
  APPROVED_EQUIPMENT_EVENTS,
  COH_EQUIPMENT_POLICY,
  evaluateEquippedItemEligibility,
  extractItemMovementEffect,
  extractItemEffects,
  collectEquippedMovementEffects,
  calculateEquipmentMovementFeet,
  buildEquipmentMovementRecord,
  evaluateEquipmentMovementBreakdown,
  compareEquipmentAndWizardMovement,
  createEquipmentSettlementLedger,
  planEquipmentSettlement,
  settleEquipmentState,
  buildApprovedEquipmentEvents,
  evaluateEquipmentOnHit
} from '../equipmentEffectAdapter';

jest.mock('../../services/subscriptionService', () => ({
  __esModule: true,
  default: {
    getSubscriptionStatus: jest.fn(async () => ({ tier: 'free' })),
    canCreateCharacter: jest.fn(async () => ({ canCreate: true, tierName: 'Free', limit: 10, currentCount: 0, isUnlimited: true }))
  }
}));

jest.mock('../../services/actorConsequenceService', () => ({
  inSharedRoom: jest.fn(() => false),
  refOf: jest.fn(() => null),
  roomResourceProjection: jest.fn(() => null),
  refreshActorSnapshot: jest.fn(async () => ({ success: true })),
  reconcileOwner: jest.fn(),
  routeTokenState: jest.fn(() => false)
}));

const HASTE_SASH = ENRICHED_ACCESSORIES.find(i => i.id === 'haste-sash');
const ANCHOR_STONE = ACCESSORIES.find(i => i.id === 'anchor-stone');
const HASTENING_REGRET = ACCESSORIES.find(i => i.id === 'hastening-regret');
const CINDER_FANG = ENRICHED_WEAPONS.find(i => i.id === 'cinder-fang');

const PC_REF = {
  kind: 'character',
  roomId: 'room-1',
  mapId: 'map-1',
  tokenId: 'tok-pc-1',
  instanceId: 'inst-pc-1',
  ownerUid: 'owner-1',
  characterId: 'char-1'
};

const WIZARD_DEF_ID = 'authored:60000000-0000-4000-8000-000000000006:1:' + 'a'.repeat(64);
const WIZARD_APPROVAL_ID = '60000000-0000-4000-8000-000000000010';
const WIZARD_SOURCE = {
  kind: 'character',
  roomId: 'room-1',
  mapId: 'map-1',
  tokenId: 'tok-wizard-1',
  instanceId: 'inst-wizard-1',
  ownerUid: 'owner-2',
  characterId: 'char-2'
};

const baseCharacterState = () => ({
  currentCharacterId: null,
  name: 'Kaelen',
  race: '',
  subrace: '',
  ancestry: null,
  class: 'Arcanoneer',
  level: 1,
  statsModel: 'base+earned@1',
  stats: {
    strength: 10,
    agility: 10,
    constitution: 10,
    intelligence: 10,
    spirit: 10,
    charisma: 10
  },
  equipment: {
    head: null, neck: null, shoulders: null, back: null, chest: null,
    shirt: null, tabard: null, wrists: null, mainHand: null, offHand: null,
    ranged: null, trinket1: null, trinket2: null, ring1: null, ring2: null,
    feet: null, legs: null, waist: null, gloves: null
  },
  health: { current: 50, max: 50 },
  mana: { current: 50, max: 50 },
  actionPoints: { current: 3, max: 3 },
  exhaustionLevel: 0,
  inventory: { items: [], currency: { platinum: 0, gold: 0, silver: 0, copper: 0 }, encumbranceState: 'normal' },
  syncWithMultiplayer: () => {},
  syncResourcesWithMultiplayer: () => {}
});

describe('MYTHRILL A07: Equipment and Enchantments Through Prism', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    registerStore('characterStore', useCharacterStore);
    registerStore('characterTokenStore', useCharacterTokenStore);
    registerStore('gameStore', useGameStore);
    registerStore('mapStore', useMapStore);
    registerStore('levelEditorStore', useLevelEditorStore);
    registerStore('authStore', { getState: () => ({ user: { uid: 'owner-1' } }) });
    registerStore('creatureStore', { getState: () => ({ tokens: [], creatures: [] }) });
    registerStore('partyStore', { getState: () => ({ partyMembers: [], updatePartyMember: jest.fn() }) });
    registerStore('conditionStore', { getState: () => ({ decrementRoundBasedConditions: jest.fn(), getActiveEffects: () => ({}) }) });
    registerStore('inventoryStore', { getState: () => ({ encumbranceState: 'normal' }) });

    useLevelEditorStore.getState().clearWeatherEffects?.();
    useCombatStore.getState().forceResetCombat();
    useCombatStore.getState().resetMovementState();
    useCombatStore.getState().initializeStore();
    useCharacterTokenStore.setState({ characterTokens: [] });
    useCharacterStore.setState(baseCharacterState());
    useGameStore.setState({
      isInMultiplayer: false,
      multiplayerRoom: null,
      multiplayerSocket: { id: 'sock-1', connected: false, emit: jest.fn() },
      currentPlayer: { id: 'player-1', name: 'Player 1' },
      feetPerTile: 5
    });
  });

  afterEach(() => {
    delete window.gridSystem;
  });

  test('1. Real item audit: Haste-Sash, Anchor Stone, Hastening Regret, and Cinder-Fang slot/eligibility rules', () => {
    expect(HASTE_SASH).toBeTruthy();
    expect(HASTE_SASH.slots).toEqual(['trinket']);
    expect(HASTE_SASH.baseStats).toEqual({
      agility: { value: 3, isPercentage: false },
      constitution: { value: -1, isPercentage: false }
    });
    expect(HASTE_SASH.utilityStats).toEqual({
      movementSpeed: { value: 10, isPercentage: false }
    });

    expect(getCompatibleSlots(HASTE_SASH)).toEqual(['trinket1', 'trinket2']);
    expect(getCompatibleSlots(HASTENING_REGRET)).toEqual(['ring1', 'ring2']);

    const extracted = extractItemMovementEffect(HASTE_SASH);
    expect(extracted).toMatchObject({
      present: true,
      supported: true,
      feet: 10,
      trigger: 'passive-while-equipped',
      duration: { policy: 'while-equipped', expiryPolicy: 'gm-manual', durationText: 'While equipped' },
      condition: { kind: 'movement', feet: 10, label: 'Haste-Sash' }
    });

    const classified = extractItemEffects(HASTE_SASH);
    expect(classified.supportedEffects).toHaveLength(1);
    expect(classified.supportedEffects[0].family).toBe('movement');
    expect(classified.deferredEffects.map(d => d.openRule)).toEqual([
      'D-ATTR-1:equipment-attribute-condition-adapter-deferred',
      'D-ATTR-1:equipment-attribute-condition-adapter-deferred'
    ]);

    // Eligible only when properly equipped in trinket1/trinket2
    expect(evaluateEquippedItemEligibility(HASTE_SASH, 'trinket1', { trinket1: HASTE_SASH }).eligible).toBe(true);
    expect(evaluateEquippedItemEligibility(HASTE_SASH, 'trinket2', { trinket2: HASTE_SASH }).eligible).toBe(true);

    // Ineligible cases: backpack (isEquipped: false), wrong slot, broken, off-hand disabled by 2H weapon
    expect(evaluateEquippedItemEligibility({ ...HASTE_SASH, isEquipped: false }, 'trinket1', {})).toMatchObject({
      eligible: false,
      reason: 'item-not-equipped'
    });
    expect(evaluateEquippedItemEligibility(HASTE_SASH, 'ring1', { ring1: HASTE_SASH })).toMatchObject({
      eligible: false,
      reason: 'incompatible-slot'
    });
    expect(evaluateEquippedItemEligibility({ ...HASTE_SASH, broken: true }, 'trinket1', {})).toMatchObject({
      eligible: false,
      reason: 'item-broken'
    });
    expect(evaluateEquippedItemEligibility({ ...HASTE_SASH, durability: 'broken' }, 'trinket1', {})).toMatchObject({
      eligible: false,
      reason: 'item-broken'
    });

    const twoHandedStaff = { id: 'staff-1', name: 'Oak Staff', type: 'weapon', subtype: 'staff', weaponSlot: 'TWO_HANDED' };
    expect(evaluateEquippedItemEligibility(CINDER_FANG, 'offHand', { mainHand: twoHandedStaff, offHand: CINDER_FANG })).toMatchObject({
      eligible: false,
      reason: 'offhand-disabled-by-two-handed-weapon'
    });

    // Percentage and non-Prism movement stay fail-closed
    expect(extractItemMovementEffect({ id: 'pct-boots', name: 'Pct Boots', utilityStats: { movementSpeed: { value: 20, isPercentage: true } } })).toMatchObject({
      present: true,
      supported: false,
      reason: 'percentage-movement-unsupported'
    });
    expect(extractItemMovementEffect({ id: 'odd-boots', name: 'Odd Boots', utilityStats: { movementSpeed: { value: 7, isPercentage: false } } })).toMatchObject({
      present: true,
      supported: false,
      reason: 'movement-outside-prism-bounds'
    });
  });

  test('2. Live Sheet-to-Combat parity: Haste-Sash (+10 ft), Anchor Stone (-5 ft) replacement, unequip, break, and 0 ft floor', () => {
    window.gridSystem = {
      worldToGrid: (x, y) => ({ x: Math.round(x / 50), y: Math.round(y / 50) }),
      getGridState: () => ({ gridSize: 50 })
    };

    const syncTokenFromSheet = () => {
      const s = useCharacterStore.getState();
      const token = {
        id: 'tok-pc-1',
        isPlayerToken: true,
        playerId: 'player-1',
        character: {
          id: 'char-1',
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

    // Baseline unequipped: sheet 30 ft, combat 30 ft, 40 ft move takes 2 AP
    useCharacterStore.getState().updateEquipment('trinket1', null);
    let sheet = useCharacterStore.getState();
    expect(getDerivedStatBreakdown('movement', sheet).finalValue).toBe('30 ft');
    expect(sheet.derivedStats.moveSpeed).toBe(30);
    expect(sheet.getTotalStatsWithEffects().movementSpeed).toBe(30);

    let token = syncTokenFromSheet();
    expect(resolveCharacterTokenSpeed(token)).toBe(30);
    useCombatStore.getState().startCombat([token], []);
    expect(useCombatStore.getState().validateMovement('tok-pc-1', { x: 0, y: 0 }, { x: 400, y: 0 }, [], 5)).toMatchObject({
      isValid: true,
      creatureSpeed: 30,
      currentMoveFeet: 40,
      additionalAPNeeded: 2
    });

    // Equip Haste-Sash (+10 ft) to trinket1 -> 40 ft on BOTH sheet and combat (no double-counting!)
    useCharacterStore.getState().equipItem(HASTE_SASH, 'trinket1');
    sheet = useCharacterStore.getState();
    const sashBonuses = calculateEquipmentBonuses(sheet.equipment);
    expect(sashBonuses.moveSpeed).toBe(10);
    expect(sashBonuses.movementSpeed).toBeUndefined();
    expect(getDerivedStatBreakdown('movement', sheet)).toMatchObject({
      equipment: 10,
      finalValue: '40 ft'
    });
    expect(sheet.derivedStats.moveSpeed).toBe(40);
    expect(sheet.getTotalStatsWithEffects().movementSpeed).toBe(40);
    expect(buildCharacterResourceSnapshot(sheet).derivedStats.moveSpeed).toBe(40);

    token = syncTokenFromSheet();
    expect(resolveCharacterTokenSpeed(token)).toBe(40);
    expect(resolveCharacterTokenSpeed({ id: 'tok-raw', character: { stats: sheet.stats, equipment: sheet.equipment } })).toBe(40);
    expect(useCombatStore.getState().validateMovement('tok-pc-1', { x: 0, y: 0 }, { x: 400, y: 0 }, [], 5)).toMatchObject({
      isValid: true,
      creatureSpeed: 40,
      currentMoveFeet: 40,
      additionalAPNeeded: 1
    });

    // Replace Haste-Sash with Anchor Stone (-5 ft) in trinket1 -> returns Haste-Sash and drops speed to 25 ft
    const equipResult = useCharacterStore.getState().equipItem(ANCHOR_STONE, 'trinket1');
    expect(equipResult.itemsToReturn).toHaveLength(1);
    expect(equipResult.itemsToReturn[0]).toMatchObject({ id: 'haste-sash', isEquipped: false });

    sheet = useCharacterStore.getState();
    expect(getDerivedStatBreakdown('movement', sheet)).toMatchObject({
      equipment: -5,
      finalValue: '25 ft'
    });
    expect(sheet.derivedStats.moveSpeed).toBe(25);
    expect(sheet.getTotalStatsWithEffects().movementSpeed).toBe(25);

    token = syncTokenFromSheet();
    expect(useCombatStore.getState().validateMovement('tok-pc-1', { x: 0, y: 0 }, { x: 300, y: 0 }, [], 5)).toMatchObject({
      isValid: true,
      creatureSpeed: 25,
      currentMoveFeet: 30,
      additionalAPNeeded: 2
    });

    // Unequip trinket1 -> cleanly restores 30 ft
    const unequipped = useCharacterStore.getState().unequipItem('trinket1');
    expect(unequipped).toMatchObject({ id: 'anchor-stone', isEquipped: false });
    sheet = useCharacterStore.getState();
    expect(getDerivedStatBreakdown('movement', sheet).finalValue).toBe('30 ft');
    expect(sheet.derivedStats.moveSpeed).toBe(30);
    token = syncTokenFromSheet();
    expect(useCombatStore.getState().validateMovement('tok-pc-1', { x: 0, y: 0 }, { x: 400, y: 0 }, [], 5)).toMatchObject({
      creatureSpeed: 30,
      additionalAPNeeded: 2
    });

    // Breaking an equipped Haste-Sash immediately revokes its +10 ft in both sheet and combat
    useCharacterStore.getState().equipItem(HASTE_SASH, 'trinket1');
    expect(useCharacterStore.getState().derivedStats.moveSpeed).toBe(40);
    useCharacterStore.getState().updateEquippedItemDurability('haste-sash', 'broken', true);
    sheet = useCharacterStore.getState();
    expect(getDerivedStatBreakdown('movement', sheet).finalValue).toBe('30 ft');
    expect(sheet.derivedStats.moveSpeed).toBe(30);
    token = syncTokenFromSheet();
    expect(useCombatStore.getState().validateMovement('tok-pc-1', { x: 0, y: 0 }, { x: 400, y: 0 }, [], 5).creatureSpeed).toBe(30);

    // Signed negative equipment clamping: never goes below 0 ft and never snaps back to 30 ft via `|| 30`
    const heavyAnchor = {
      id: 'heavy-anchor',
      name: 'Heavy Anchor',
      type: 'accessory',
      subtype: 'TRINKET',
      slots: ['trinket'],
      utilityStats: { movementSpeed: { value: -40, isPercentage: false } }
    };
    useCharacterStore.getState().equipItem(heavyAnchor, 'trinket1');
    sheet = useCharacterStore.getState();
    expect(sheet.derivedStats.moveSpeed).toBe(0);
    expect(sheet.getTotalStatsWithEffects().movementSpeed).toBe(0);
    expect(getDerivedStatBreakdown('movement', sheet).finalValue).toBe('0 ft');
    token = syncTokenFromSheet();
    expect(useCombatStore.getState().validateMovement('tok-pc-1', { x: 0, y: 0 }, { x: 50, y: 0 }, [], 5)).toMatchObject({
      isValid: false,
      creatureSpeed: 0,
      reason: 'Effective movement speed is zero'
    });
    expect(calculateDerivedStats(sheet.stats, { moveSpeed: -40 }).moveSpeed).toBe(0);
  });

  test('3. A05-aligned once-only settlement, replay/conflict guards, replacement/unequip, and B02 approved events', () => {
    const ledger = createEquipmentSettlementLedger(0);
    const emptyEq = {};
    const equippedSash = { trinket1: { ...HASTE_SASH, isEquipped: true } };
    const equippedAnchor = { trinket1: { ...ANCHOR_STONE, isEquipped: true } };

    // 1. Equip Haste-Sash -> settles once (revision 0 -> 1)
    const equipPlan = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: emptyEq,
      nextEquipment: equippedSash,
      commandId: 'cmd-equip-1',
      expectedRevision: 0
    });
    expect(equipPlan.ops).toHaveLength(1);
    expect(equipPlan.ops[0]).toMatchObject({
      op: 'add',
      slot: 'trinket1',
      itemId: 'haste-sash',
      condition: { kind: 'movement', feet: 10, label: 'Haste-Sash' }
    });

    const settled1 = settleEquipmentState(ledger, equipPlan);
    expect(settled1).toMatchObject({
      settled: true,
      replayed: false,
      revision: 1,
      receipt: {
        adapterId: ADAPTER_ID,
        commandId: 'cmd-equip-1',
        beforeRevision: 0,
        afterRevision: 1,
        beforeTotalFeet: 0,
        afterTotalFeet: 10
      }
    });

    // Exact replay with same commandId: idempotent, no double-stack, revision stays 1
    const replayed = settleEquipmentState(ledger, equipPlan);
    expect(replayed.replayed).toBe(true);
    expect(replayed.revision).toBe(1);
    expect(Object.keys(replayed.activeEffects)).toHaveLength(1);

    // Conflicting commandId fails closed
    const conflictingPlan = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: emptyEq,
      nextEquipment: equippedAnchor,
      commandId: 'cmd-equip-1',
      expectedRevision: 0
    });
    expect(() => settleEquipmentState(ledger, conflictingPlan)).toThrow(/conflict/i);

    // Stale expectedRevision fails closed
    const stalePlan = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: equippedSash,
      nextEquipment: equippedAnchor,
      commandId: 'cmd-stale',
      expectedRevision: 0
    });
    expect(() => settleEquipmentState(ledger, stalePlan)).toThrow(/stale/i);

    // No-op settlement leaves revision unchanged
    const noopPlan = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: equippedSash,
      nextEquipment: equippedSash,
      commandId: 'cmd-noop',
      expectedRevision: 1
    });
    expect(noopPlan.ops).toEqual([]);
    const noopResult = settleEquipmentState(ledger, noopPlan);
    expect(noopResult.revision).toBe(1);

    // 2. Replace Haste-Sash -> Anchor Stone atomically (remove + add in 1 receipt, 10 -> -5 ft)
    const replacePlan = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: equippedSash,
      nextEquipment: equippedAnchor,
      commandId: 'cmd-replace-1',
      expectedRevision: 1
    });
    expect(replacePlan.ops.map(o => [o.op, o.itemId])).toEqual([
      ['remove', 'haste-sash'],
      ['add', 'anchor-stone']
    ]);
    const settled2 = settleEquipmentState(ledger, replacePlan);
    expect(settled2.revision).toBe(2);
    expect(settled2.receipt.beforeTotalFeet).toBe(10);
    expect(settled2.receipt.afterTotalFeet).toBe(-5);

    // B02 approved events only
    const events = buildApprovedEquipmentEvents({
      roomId: 'room-1',
      characterId: 'char-1',
      slot: 'trinket1',
      item: equippedAnchor.trinket1,
      equipment: equippedAnchor,
      settlement: settled2
    });
    expect(events.map(e => e.event)).toEqual(['character_equipment_updated', 'actor_consequence']);
    for (const evt of events) {
      expect(APPROVED_EQUIPMENT_EVENTS).toContain(evt.event);
    }

    // 3. Unequip Anchor Stone -> removes remaining active effect (2 -> 3, -5 -> 0 ft)
    const unequipPlan = planEquipmentSettlement({
      actorRef: PC_REF,
      previousEquipment: equippedAnchor,
      nextEquipment: emptyEq,
      commandId: 'cmd-unequip-1',
      expectedRevision: 2
    });
    const settled3 = settleEquipmentState(ledger, unequipPlan);
    expect(settled3.revision).toBe(3);
    expect(settled3.activeEffects).toEqual({});
    expect(settled3.receipt.afterTotalFeet).toBe(0);
  });

  test('4. Shared contract parity vs legal Wizard authored-effect:v1 movement spell', () => {
    const draft = {
      name: 'Fleet Step',
      description: 'Grants +10 ft movement speed.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE' },
      effectTypes: ['control'],
      controlConfig: {
        authoredCondition: {
          profile: EFFECT_CAPABILITY,
          effect: 'movement',
          movementFeet: 10,
          label: 'Fleet Step',
          expiryPolicy: 'gm-manual',
          durationText: 'Until removed',
          gmNote: 'GM removes'
        }
      },
      targetingConfig: {
        targetingType: 'single',
        rangeType: 'ranged',
        rangeDistance: 30,
        maxTargets: 1,
        targetRestrictions: ['any']
      },
      resourceCost: { actionPoints: 1, mana: 2 }
    };
    const wizardRecord = {
      ...JSON.parse(JSON.stringify(draft)),
      authoredDraft: draft,
      authoredDefinitionId: '60000000-0000-4000-8000-000000000006'
    };

    const compiled = definitionFromWizard(wizardRecord, {
      roomId: 'room-1',
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    expect(compiled.ok).toBe(true);
    expect(compiled.definition.capability).toBe(EFFECT_CAPABILITY);
    expect(compiled.definition.effects.condition).toEqual({
      kind: 'movement',
      feet: 10,
      label: 'Fleet Step'
    });

    const wizardConditionRecord = recordFor({
      approvalId: WIZARD_APPROVAL_ID,
      source: WIZARD_SOURCE,
      target: PC_REF,
      spell: { definitionId: WIZARD_DEF_ID, name: 'Fleet Step' },
      effectTerms: {
        direct: null,
        condition: compiled.definition.effects.condition,
        timing: compiled.definition.timing
      }
    });

    const itemMovement = extractItemMovementEffect(HASTE_SASH);
    expect(itemMovement.condition.kind).toBe(compiled.definition.effects.condition.kind);
    expect(itemMovement.condition.feet).toBe(compiled.definition.effects.condition.feet);

    const equipRecord = buildEquipmentMovementRecord(PC_REF, 'trinket1', HASTE_SASH);
    expect(equipRecord.conditionKey).toBe(wizardConditionRecord.conditionKey);
    expect(equipRecord.effects).toEqual(wizardConditionRecord.effects);

    // Side-by-side comparison: identical 40 ft speed alone, and additive +20 ft (50 ft) together
    const cmp = compareEquipmentAndWizardMovement({
      baseSpeed: 30,
      equipment: { trinket1: HASTE_SASH },
      wizardConditionRecord
    });
    expect(cmp.sameResultWhenAlone).toBe(true);
    expect(cmp.sameTotalDeltaWhenAlone).toBe(true);
    expect(cmp.equipmentOnly.result).toBe(40);
    expect(cmp.wizardOnly.result).toBe(40);
    expect(cmp.combined.result).toBe(50);

    // Stacking with Slowed multiplier + Stunned zeroing behaves identically
    const slowedCmp = compareEquipmentAndWizardMovement({
      baseSpeed: 30,
      equipment: { trinket1: HASTE_SASH },
      wizardConditionRecord,
      otherConditions: [{ id: 'slowed', name: 'Slowed' }]
    });
    expect(slowedCmp.sameResultWhenAlone).toBe(true);
    expect(slowedCmp.equipmentOnly.result).toBe(25);
    expect(slowedCmp.wizardOnly.result).toBe(25);
    expect(slowedCmp.combined.result).toBe(35);

    const stunnedCmp = compareEquipmentAndWizardMovement({
      baseSpeed: 30,
      equipment: { trinket1: HASTE_SASH },
      wizardConditionRecord,
      otherConditions: [{ id: 'stunned', name: 'Stunned' }]
    });
    expect(stunnedCmp.equipmentOnly.result).toBe(0);
    expect(stunnedCmp.wizardOnly.result).toBe(0);
    expect(stunnedCmp.combined.result).toBe(0);

    // Also prove additive stacking of two distinct equipped items (Haste-Sash +10 + Hastening Regret +10 = +20 ft -> 50 ft)
    expect(calculateEquipmentMovementFeet({ trinket1: HASTE_SASH, ring1: HASTENING_REGRET })).toBe(20);
    expect(collectEquippedMovementEffects({ trinket1: HASTE_SASH, ring1: HASTENING_REGRET }).effects).toHaveLength(2);
  });

  test('5. A04 hit-result consumer + fail-closed COH gate (Cinder-Fang)', () => {
    expect(COH_EQUIPMENT_POLICY.approved).toBe(false);
    expect(CINDER_FANG.combatStats.onHitEffects.enabled).toBe(true);

    const eq = { mainHand: CINDER_FANG };

    // Natural 1 miss -> no trigger
    const nat1Hit = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 4 }, faces: [1], modifier: 2, damageType: 'stabbing' },
      defense: { evasion: 0 }
    });
    expect(evaluateEquipmentOnHit({ item: CINDER_FANG, slot: 'mainHand', equipment: eq, hitResult: nat1Hit })).toMatchObject({
      status: 'resolved-no-trigger',
      triggered: false,
      reason: 'attack-missed',
      missReason: 'natural-1'
    });

    // Evasion miss -> no trigger
    const evadedHit = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [2], modifier: 2, damageType: 'stabbing' },
      defense: { evasion: 1 }
    });
    expect(evaluateEquipmentOnHit({ item: CINDER_FANG, slot: 'mainHand', equipment: eq, hitResult: evadedHit })).toMatchObject({
      status: 'resolved-no-trigger',
      triggered: false,
      reason: 'attack-missed',
      missReason: 'evasion'
    });

    // Open D-F1 hit ruling -> awaiting GM hit ruling
    const openHit = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [3], modifier: 2, damageType: 'stabbing' },
      defense: { evasionSources: [{ source: 'cloak', value: 1 }, { source: 'ring', value: 1 }] }
    });
    expect(evaluateEquipmentOnHit({ item: CINDER_FANG, slot: 'mainHand', equipment: eq, hitResult: openHit })).toMatchObject({
      status: 'awaiting-hit-ruling',
      triggered: false,
      reason: 'hit-ruling-open'
    });

    // Landed hit -> fails closed on COH:equipment-on-hit-unapproved while preserving raw proc metadata for GM
    const landedHit = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 4 }, faces: [3], modifier: 2, damageType: 'stabbing' },
      defense: { evasion: 0 }
    });
    expect(landedHit.attackLanded).toBe(true);
    const cohResult = evaluateEquipmentOnHit({ item: CINDER_FANG, slot: 'mainHand', equipment: eq, hitResult: landedHit });
    expect(cohResult).toMatchObject({
      status: 'open-gm-ruling',
      triggered: false,
      eligible: true,
      reason: 'coh-unapproved',
      openRules: ['COH:equipment-on-hit-unapproved'],
      recordedProc: {
        enabled: true,
        procType: 'dice',
        diceThreshold: 17,
        effect: { effectType: 'damage', effectConfig: { formula: '1d6', damageType: 'ember' } }
      }
    });

    // Unequipped Cinder-Fang -> ineligible regardless of hitResult
    expect(evaluateEquipmentOnHit({
      item: { ...CINDER_FANG, isEquipped: false },
      slot: 'mainHand',
      equipment: {},
      hitResult: landedHit
    })).toMatchObject({
      status: 'ineligible',
      triggered: false,
      reason: 'item-not-equipped'
    });
  });
});
