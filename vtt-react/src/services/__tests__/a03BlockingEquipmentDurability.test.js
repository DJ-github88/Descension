import { ARMOR } from '../../data/items/armor/index';
import { ENRICHED_ARMOR } from '../../data/items/armor/enrichedArmor';
import { getActionsForSlot } from '../../data/weaponActionSpells';
import useCharacterStore from '../../store/characterStore';
import useConditionStore from '../../store/conditionStore';
import useInventoryStore from '../../store/inventoryStore';
import { registerStore } from '../../store/storeRegistry';
import { calculateEquipmentBonuses } from '../../utils/characterUtils';
import { isItemBroken, validateEquipment } from '../../utils/equipmentUtils';
import {
  PROTECTION_RESULT_SCHEMA,
  A03_RULE_REFERENCES,
  eligiblePieces,
  declarationEntry,
  firstAvailable,
  deriveWear,
  buildAttack,
  buildEquipmentProtectionResult
} from '../equipmentBlocking';
import {
  makeDefendingRecord,
  makeDamageReductionRecord,
  blockingReduction,
  preventsBlockingWear
} from '../sharedConditionProfile';

const byId = (list, id) => {
  const item = list.find(entry => entry.id === id);
  if (!item) throw Error(`Missing catalog item: ${id}`);
  return JSON.parse(JSON.stringify(item));
};

const ref = () => ({
  kind: 'character',
  roomId: 'room-a03',
  mapId: 'default',
  tokenId: 'pc-1',
  ownerUid: 'owner-1',
  characterId: 'char-1',
  instanceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'
});

describe('MYTHRILL A03 | Blocking Equipment and Durability (real catalog setup)', () => {
  beforeAll(() => {
    registerStore('conditionStore', useConditionStore);
    registerStore('inventoryStore', useInventoryStore);
  });

  beforeEach(() => {
    useCharacterStore.setState({ equipment: {} });
  });

  test('favored & backup selection on real catalog items, wear faces, and backup fallback', () => {
    const threadbare = byId(ARMOR, 'threadbare-sorrow'); // chest, CLOTH, d4
    const bulwark = byId(ARMOR, 'oaken-bulwark');        // offHand, SHIELD, d8
    const equipment = { chest: threadbare, offHand: bulwark };

    const eligible = eligiblePieces(equipment);
    expect(eligible.map(p => ({ slot: p.slot, itemId: p.itemId, kind: p.kind, currentDie: p.currentDie }))).toEqual([
      { slot: 'chest', itemId: 'threadbare-sorrow', kind: 'armor', currentDie: 'd4' },
      { slot: 'offHand', itemId: 'oaken-bulwark', kind: 'shield', currentDie: 'd8' }
    ]);

    const declared = declarationEntry(0, 'block', eligible);
    const declaration = { version: 1, revision: 1, mode: declared.mode, pieces: declared.pieces.map(p => ({ ...p, broken: false })) };
    const attack = buildAttack({
      source: { kind: 'creature', roomId: 'room-a03', mapId: 'default', tokenId: 'foe-1' },
      target: ref(),
      sourceRevision: 1,
      ability: { id: null, name: 'Cleaver Blow' },
      roll: { mode: 'digital', dice: '2d6+2', faces: [5, 5] },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 12,
      apCost: 1
    });

    // 1. Favored armor wears on natural 1-2 (not 3); d4 face 2 breaks armor -> broken.
    expect(deriveWear('armor', 'd8', 3, false)).toEqual({ afterDie: 'd8', broken: false });
    expect(deriveWear('armor', 'd8', 2, false)).toEqual({ afterDie: 'd6', broken: false });

    const favoredResult = buildEquipmentProtectionResult({
      declaration,
      equipment,
      attack,
      face: 2,
      rollMode: 'digital',
      defending: false
    });
    expect(favoredResult.schema).toBe(PROTECTION_RESULT_SCHEMA);
    expect(favoredResult.selection.role).toBe('favored');
    expect(favoredResult.selection.selectedPiece).toMatchObject({
      slot: 'chest',
      itemId: 'threadbare-sorrow',
      kind: 'armor',
      currentDie: 'd4'
    });
    expect(favoredResult.roll).toMatchObject({ die: 'd4', naturalFace: 2, equipmentDr: 2, doubled: false });
    expect(favoredResult.wear).toMatchObject({
      applied: true,
      slot: 'chest',
      beforeDie: 'd4',
      afterDie: 'broken',
      worn: true,
      broken: true,
      wearFaces: [1, 2]
    });
    expect(favoredResult.damageHandoff).toMatchObject({ proposedDamage: 12, equipmentDr: 2, afterEquipmentBlock: 10 });

    // 2. After favored breaks, next hit automatically selects backup shield (oaken-bulwark d8); shield wears only on 1.
    const nextDeclaration = {
      ...declaration,
      pieces: declaration.pieces.map(p => (p.slot === 'chest' ? { ...p, currentDie: 'broken', broken: true } : p))
    };
    expect(firstAvailable(nextDeclaration, equipment)?.slot).toBe('offHand');
    expect(deriveWear('shield', 'd8', 2, false)).toEqual({ afterDie: 'd8', broken: false });
    expect(deriveWear('shield', 'd8', 1, false)).toEqual({ afterDie: 'd6', broken: false });

    const backupResult = buildEquipmentProtectionResult({
      declaration: nextDeclaration,
      equipment,
      attack,
      face: 1,
      rollMode: 'digital',
      defending: false
    });
    expect(backupResult.selection.role).toBe('backup');
    expect(backupResult.selection.selectedPiece).toMatchObject({
      slot: 'offHand',
      itemId: 'oaken-bulwark',
      kind: 'shield',
      currentDie: 'd8',
      declaredIndex: 1
    });
    expect(backupResult.wear).toMatchObject({
      applied: true,
      slot: 'offHand',
      beforeDie: 'd8',
      afterDie: 'd6',
      worn: true,
      broken: false,
      wearFaces: [1]
    });

    // 3. When both declared pieces are unavailable/broken, result reports unavailable without guessing.
    const allUnavailable = buildEquipmentProtectionResult({
      declaration: nextDeclaration,
      equipment: { chest: { ...threadbare, durability: 'broken', broken: true }, offHand: null },
      attack
    });
    expect(allUnavailable.selection).toMatchObject({
      role: 'none',
      selectedPiece: null,
      unavailableReason: 'all-declared-pieces-unavailable'
    });
    expect(allUnavailable.roll.equipmentDr).toBe(0);
    expect(allUnavailable.wear.applied).toBe(false);
    expect(allUnavailable.damageHandoff.afterEquipmentBlock).toBe(12);
  });

  test('Gap 1 fix: broken real equipment cannot be re-equipped and becomes inert when left in slot (full pack)', () => {
    const rimeVest = byId(ENRICHED_ARMOR, 'rime-scale-vest'); // +2 CON, +1 AGI, +6 rime flat DR, frozen adv, d10
    const bulwark = byId(ARMOR, 'oaken-bulwark');              // +1 CON, -1 AGI, d8

    // Healthy real items grant bonuses & pass validateEquipment.
    expect(validateEquipment(rimeVest, 'chest', {}).isValid).toBe(true);
    const healthyBonuses = calculateEquipmentBonuses({ chest: rimeVest, offHand: bulwark });
    expect(healthyBonuses.con).toBe(3);
    expect(healthyBonuses.agi).toBe(0);
    expect(healthyBonuses.flatDamageReductions.rime).toBe(6);
    expect(healthyBonuses.conditionModifiers.frozen?.modifier).toBe('advantage');

    // Broken rime-scale-vest (whether broken:true or durability:'broken') cannot be re-equipped.
    const brokenVest = { ...rimeVest, durability: 'broken', broken: true };
    const brokenBulwark = { ...bulwark, durability: 'broken', broken: false };
    expect(isItemBroken(brokenVest)).toBe(true);
    expect(isItemBroken(brokenBulwark)).toBe(true);

    const vestValidation = validateEquipment(brokenVest, 'chest', {});
    expect(vestValidation.isValid).toBe(false);
    expect(vestValidation.reason).toMatch(/broken/i);
    expect(vestValidation.reason).toMatch(/d4/i);

    expect(validateEquipment(brokenBulwark, 'offHand', {}).isValid).toBe(false);

    const equipAttempt = useCharacterStore.getState().equipItem(brokenVest, 'chest');
    expect(equipAttempt).toMatchObject({ success: false, blocked: true, equipmentItem: null, itemsToReturn: [] });
    expect(useCharacterStore.getState().equipment.chest ?? null).toBeNull();

    // Full-pack breakage: item stays in slot, but all stats/resistances/enchantments are nullified.
    const fullPackBonuses = calculateEquipmentBonuses({ chest: brokenVest, offHand: bulwark });
    expect(fullPackBonuses.con).toBe(1);   // only bulwark (+1 CON) remains active
    expect(fullPackBonuses.agi).toBe(-1);  // only bulwark (-1 AGI) remains active
    expect(fullPackBonuses.flatDamageReductions).toEqual({});
    expect(fullPackBonuses.conditionModifiers).toEqual({});
    expect(eligiblePieces({ chest: brokenVest, offHand: bulwark }).map(p => p.itemId)).toEqual(['oaken-bulwark']);

    // Mending back to d4 restores re-equip eligibility and bonuses.
    const mendedVest = { ...brokenVest, durability: 'd4', broken: false };
    expect(isItemBroken(mendedVest)).toBe(false);
    expect(validateEquipment(mendedVest, 'chest', {}).isValid).toBe(true);
    const mendedEquip = useCharacterStore.getState().equipItem(mendedVest, 'chest');
    expect(mendedEquip.success).toBe(true);
    expect(calculateEquipmentBonuses({ chest: mendedVest }).con).toBe(2);
    expect(calculateEquipmentBonuses({ chest: mendedVest }).flatDamageReductions.rime).toBe(6);
  });

  test('Gap 2 fix: real shield actions preserve Defend as 1 AP Action and Keep Raise Shield [Open] without 5/5 numeric fallback', () => {
    const bulwark = byId(ARMOR, 'oaken-bulwark'); // d8/d8
    const actions = getActionsForSlot('offHand', { offHand: bulwark });
    const raiseShield = actions.find(a => a.id === 'oh_raise_shield');
    const defend = actions.find(a => a.id === 'oh_defend');

    expect(raiseShield).toBeDefined();
    expect(raiseShield.spellType).toBe('REACTION');
    expect(raiseShield.resourceCost.actionPoints).toBe(1);
    expect(raiseShield.description).toContain('d8/d8');
    expect(raiseShield.description).not.toContain('5/5');
    expect(raiseShield.description).toMatch(/\[Open:.*D13-4/);

    expect(defend).toBeDefined();
    expect(defend.spellType).toBe('ACTION');
    expect(defend.categoryIds).toEqual(['general_actions']);
    expect(defend.resourceCost.actionPoints).toBe(1);
    expect(defend.description).toContain('until the start of your next turn');
    expect(defend.description).toContain('d8/d8');
    expect(defend.description).not.toContain('5/5');
  });

  test('B03 coexistence & structured A05 handoff under Defending + positive flat DR', () => {
    const weatheredHide = byId(ARMOR, 'weathered-hide');
    const bulwark = byId(ARMOR, 'oaken-bulwark');
    const equipment = { chest: weatheredHide, offHand: bulwark };
    const declaration = {
      version: 1,
      revision: 2,
      mode: 'block',
      pieces: [
        { slot: 'offHand', itemId: 'oaken-bulwark', name: 'Oaken Bulwark', kind: 'shield', currentDie: 'd8', broken: false },
        { slot: 'chest', itemId: 'weathered-hide', name: 'Weathered Hide', kind: 'armor', currentDie: 'd8', broken: false }
      ]
    };

    const targetRef = ref();
    const defendRec = makeDefendingRecord(targetRef, '11111111-1111-4111-8111-111111111111', 'defend-action');
    const wardRec = makeDamageReductionRecord(targetRef, '22222222-2222-4222-8222-222222222222', {
      sourceOccurrence: 'authored-effect:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      effectDefinition: `authored:50000000-0000-4000-8000-000000000005:1:${'b'.repeat(64)}`,
      sourceActor: {
        kind: 'character',
        roomId: 'room-a03',
        mapId: 'default',
        tokenId: 'caster-1',
        instanceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
        ownerUid: 'caster-u',
        characterId: 'c-2'
      },
      timing: 'authored-target-next-start',
      authoredDuration: 'Until next turn start',
      amount: 3,
      label: 'Aegis Ward'
    });
    expect(defendRec.conditionKey).toBe('defending');
    expect(blockingReduction(2, true)).toBe(4);
    expect(preventsBlockingWear(true)).toBe(true);

    const attack = buildAttack({
      source: { kind: 'creature', roomId: 'room-a03', mapId: 'default', tokenId: 'foe-1' },
      target: targetRef,
      sourceRevision: 4,
      ability: { id: null, name: 'Crushing Mace' },
      roll: { mode: 'physical', dice: '2d8+2', faces: [6, 4] },
      outcome: 'hit',
      damageType: 'smashing',
      proposedDamage: 12,
      apCost: 1
    });

    const handoff = buildEquipmentProtectionResult({
      declaration,
      equipment,
      attack,
      face: 2,
      rollMode: 'physical',
      defending: true,
      activeFlatDrRecords: [wardRec],
      manual: [{ category: 'flat-dr', note: 'Aegis Ward +3 flat DR applied once after equipment DR' }],
      finalAmount: 5
    });

    expect(handoff.schema).toBe(PROTECTION_RESULT_SCHEMA);
    expect(handoff.owner).toBe('A03');
    expect(handoff.handoffTo).toBe('A05');
    expect(handoff.selection.role).toBe('favored');
    expect(handoff.roll).toMatchObject({
      die: 'd8',
      naturalFace: 2,
      defending: true,
      defendDuration: 'until-next-own-turn-start',
      multiplier: 2,
      doubled: true,
      equipmentDr: 4
    });
    expect(handoff.wear).toMatchObject({
      beforeDie: 'd8',
      afterDie: 'd8',
      worn: false,
      broken: false,
      preventedByDefending: true
    });
    expect(handoff.spellProtectionCoexistence).toMatchObject({
      flatDrTotal: 3,
      doubledByDefend: false,
      wearsEquipment: false,
      autoSubtractedInAfterBlock: false,
      gmManualRulingRequired: true,
      flatDrRulingApplied: true,
      openRule: 'D-B:mitigation-order'
    });
    expect(handoff.damageHandoff).toMatchObject({
      proposedDamage: 12,
      equipmentDr: 4,
      afterEquipmentBlock: 8,
      flatDrTotal: 3,
      afterEquipmentAndFlatDrPreview: 5,
      finalAmount: 5
    });
    expect(handoff.openRules).toEqual(['D-B:mitigation-order']);
    expect(handoff.ruleReferences).toEqual(A03_RULE_REFERENCES);
  });
});
