import {
  isEquippableItem,
  isItemBroken,
  isOffHandDisabled,
  canonicalAbilityContentHash,
  projectItemAuthoredAbility,
  projectEquipmentForSync,
  findEquippedSlotForItem,
  buildItemGrantForEquipped,
  validateItemGrantShape,
  evaluateEquippedItemEligibility,
  evaluateClientItemAccess
} from '../itemAbilityEligibility';
import { newItemAbility, editItemAbility } from '../itemAuthoredAbility';
import { definitionFromWizard } from '../authoredAbility';

const DEF_ID = '11111111-1111-4111-8111-111111111111';
const EMBER_VALUES = {
  name: 'Ember Pulse',
  description: 'Fire pulse',
  kind: 'damage',
  formula: '1d6+2',
  damageType: 'ember',
  ap: 1,
  mana: 2,
  range: 30,
  restriction: 'enemy'
};

describe('itemAbilityEligibility', () => {
  const association = editItemAbility(newItemAbility(DEF_ID), EMBER_VALUES);
  const ring = {
    id: 'copy-ring-1',
    name: 'Emberbrand Signet',
    type: 'accessory',
    subtype: 'RING',
    slots: ['ring'],
    durability: 'd8',
    maxDurability: 'd8',
    isEquipped: true,
    authoredAbility: association
  };

  test('classifies equippable items vs non-equippable items', () => {
    expect(isEquippableItem(ring)).toBe(true);
    expect(isEquippableItem({ id: 'w1', type: 'weapon', weaponSlot: 'MAIN_HAND' })).toBe(true);
    expect(isEquippableItem({ id: 's1', slots: ['offHand'] })).toBe(true);
    expect(isEquippableItem({ id: 'm1', type: 'miscellaneous', name: 'Rune Stone' })).toBe(false);
    expect(isEquippableItem({ id: 'u1', name: 'Untyped Wand' })).toBe(false);
  });

  test('projects authoredAbility cleanly and idempotently, dropping unsupported records', () => {
    const projected = projectItemAuthoredAbility(association);
    expect(projected).toEqual({
      schemaVersion: 1,
      definitionId: DEF_ID,
      contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      abilityName: 'Ember Pulse',
      capability: 'authored-immediate:v1'
    });
    expect(projectItemAuthoredAbility(projected)).toEqual(projected);
    expect(projectItemAuthoredAbility({ ...projected, extra: 'drop-me' })).toBeNull();

    const mapped = definitionFromWizard(association.record, { roomId: 'room-x', definitionVersion: 3, classId: 'arcanoneer' });
    expect(canonicalAbilityContentHash(mapped.definition)).toBe(projected.contentHash);

    const unsupported = newItemAbility(DEF_ID);
    unsupported.record.authoredDraft.effectTypes.push('debuff');
    unsupported.record.effectTypes.push('debuff');
    expect(projectItemAuthoredAbility(unsupported)).toBeNull();
  });

  test('evaluateClientItemAccess requires equip for equippable items and preserves owned access for non-equippable items', () => {
    expect(evaluateClientItemAccess({ item: ring, equipment: {} })).toMatchObject({
      eligible: false,
      mode: 'equipped',
      code: 'item_not_equipped'
    });

    const equippedAccess = evaluateClientItemAccess({ item: ring, equipment: { ring1: ring } });
    expect(equippedAccess.eligible).toBe(true);
    expect(equippedAccess.mode).toBe('equipped');
    expect(equippedAccess.slot).toBe('ring1');
    expect(equippedAccess.grant).toEqual({
      mode: 'equipped',
      itemId: 'copy-ring-1',
      slot: 'ring1',
      itemName: 'Emberbrand Signet',
      definitionId: DEF_ID,
      contentHash: projectItemAuthoredAbility(association).contentHash
    });

    const untypedOwned = { id: 'wand-1', name: 'Wand', authoredAbility: association };
    expect(evaluateClientItemAccess({ item: untypedOwned, equipment: {} })).toMatchObject({
      eligible: true,
      mode: 'owned',
      grant: null
    });
  });

  test('evaluateEquippedItemEligibility enforces exact copy, equipped flag, durability, offHand two-handed rule, and ability hash', () => {
    const grant = buildItemGrantForEquipped(ring, 'ring1');
    expect(validateItemGrantShape(grant).ok).toBe(true);
    expect(findEquippedSlotForItem({ ring1: ring }, 'copy-ring-1')).toBe('ring1');

    expect(evaluateEquippedItemEligibility({ equipment: { ring1: ring }, grant }).eligible).toBe(true);
    expect(evaluateEquippedItemEligibility({ equipment: {}, grant }).code).toBe('item_not_equipped');
    expect(evaluateEquippedItemEligibility({ equipment: { ring1: { ...ring, id: 'other-copy' } }, grant }).code).toBe('item_copy_mismatch');
    expect(evaluateEquippedItemEligibility({ equipment: { ring1: { ...ring, isEquipped: false } }, grant }).code).toBe('item_not_equipped');

    expect(isItemBroken({ durability: 'broken' })).toBe(true);
    expect(evaluateEquippedItemEligibility({ equipment: { ring1: { ...ring, durability: 'broken' } }, grant }).code).toBe('item_broken');

    const editedAssociation = editItemAbility(association, { ...EMBER_VALUES, formula: '2d6+2' });
    expect(evaluateEquippedItemEligibility({
      equipment: { ring1: { ...ring, authoredAbility: editedAssociation } },
      grant
    }).code).toBe('item_ability_mismatch');

    const shield = { ...ring, id: 'shield-1', type: 'armor', subtype: 'SHIELD', slots: ['offHand'] };
    const shieldGrant = buildItemGrantForEquipped(shield, 'offHand');
    const twoHandedEq = {
      mainHand: { id: 'gs-1', name: 'Greatsword', type: 'weapon', subtype: 'GREATSWORD', weaponSlot: 'TWO_HANDED' },
      offHand: shield
    };
    expect(isOffHandDisabled(twoHandedEq)).toBe(true);
    expect(evaluateEquippedItemEligibility({ equipment: twoHandedEq, grant: shieldGrant }).code).toBe('item_slot_disabled');
  });

  test('projectEquipmentForSync projects raw authoredAbility without mutating input and preserves other keys', () => {
    const rawRing = {
      ...ring,
      actionPoints: 99,
      authoredAbility: {
        schemaVersion: 1,
        definitionId: DEF_ID,
        capability: 'authored-immediate:v1',
        abilityName: 'Ember Pulse',
        record: association.record
      }
    };
    const projected = projectEquipmentForSync({ ring1: rawRing, mainHand: null });
    expect(projected.mainHand).toBeNull();
    expect(projected.ring1.id).toBe(rawRing.id);
    expect(projected.ring1.actionPoints).toBe(99);
    expect(projected.ring1.authoredAbility).toEqual(projectItemAuthoredAbility(association));
    expect(projected.ring1.authoredAbility.record).toBeUndefined();
    expect(rawRing.authoredAbility.record).toBeDefined();
  });
});
