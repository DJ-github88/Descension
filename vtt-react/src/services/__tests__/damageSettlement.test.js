import {
  CONTRACT,
  SIGNED_DEFENSE_ORDER,
  OPEN_RULE_GAPS,
  afterTier,
  applyEquipmentDr,
  applyFlatDr,
  deriveEquipmentWear,
  settleHpPools,
  classifyTypedDefenses,
  calculateDamageBreakdown,
  formatDamageBreakdownText,
  breakdownFromReceipt
} from '../damageSettlement';
import {
  buildApproval as buildStrikeApproval,
  classifyDefenses as classifyStrikeDefenses,
  planStrikeCommand,
  acceptedText as strikeAcceptedText
} from '../weaponStrike';
import {
  classifySpellDefenses,
  planSpellCommand
} from '../spellConsequence';
import { CAPABILITY, actionId } from '../authoredAbility';

const ROOM = 'room-a05';
const MAP = 'default';
const pcRef = (tokenId = 'pc') => ({ kind: 'character', roomId: ROOM, mapId: MAP, tokenId, instanceId: `inst-${tokenId}`, ownerUid: 'owner-1', characterId: 'char-1' });
const foeRef = (tokenId = 'foe') => ({ kind: 'creature', roomId: ROOM, mapId: MAP, tokenId, instanceId: `inst-${tokenId}` });

function makePc(hpCurrent = 30, hpTemp = 0, ap = 6, mod = 3) {
  return {
    id: 'pc',
    mapId: MAP,
    ownerUserId: 'owner-1',
    character: {
      id: 'char-1',
      name: 'Kaelen',
      class: 'Mageblade',
      stats: { strength: 10 + mod * 2, intelligence: 16 },
      health: { current: hpCurrent, max: 30 },
      tempHealth: hpTemp,
      actionPoints: { current: ap, max: 6 },
      tempActionPoints: 0,
      mana: { current: 20, max: 20 },
      tempMana: 0,
      equipment: {
        mainHand: {
          id: 'sword-1',
          name: 'Iron Longsword',
          weaponSlot: 'mainHand',
          subtype: 'sword',
          weaponStats: { baseDamage: { diceCount: 1, diceType: 'd8', damageType: 'smashing' } }
        }
      },
      skills: {}
    },
    state: {
      conditions: [],
      actorContract: { version: 1, kind: 'character', roomId: ROOM, mapId: MAP, tokenId: 'pc', instanceId: 'inst-pc', ownerUid: 'owner-1', characterId: 'char-1', revision: 1, primary: true }
    }
  };
}

function makeFoe({ id = 'foe', creatureId = 'c-1', currentHp = 30, tempHealth = 0, resistances = {}, vulnerabilities = {}, conditions = [] } = {}) {
  return {
    id,
    mapId: MAP,
    name: 'Stone Sentinel',
    creatureId,
    stats: { maxHp: 30, maxMana: 0, maxAP: 4, resistances, vulnerabilities },
    state: {
      currentHp,
      tempHealth,
      conditions,
      actorContract: { version: 1, kind: 'creature', roomId: ROOM, mapId: MAP, tokenId: id, instanceId: `inst-${id}`, revision: 2 }
    }
  };
}

describe('A05 Shared Damage Settlement — typed calculation, open gaps, and breakdown', () => {
  test('Laws tier rounding (resistance floors, vulnerability ceils), flat DR, and temp HP pool depletion', () => {
    expect(afterTier(15, 'resistance', 25)).toBe(11);
    expect(afterTier(15, 'resistance', 50)).toBe(7);
    expect(afterTier(15, 'resistance', 100)).toBe(0);
    expect(afterTier(15, 'vulnerability', 25)).toBe(19);
    expect(afterTier(15, 'vulnerability', 50)).toBe(23);
    expect(afterTier(15, 'vulnerability', 100)).toBe(30);

    expect(applyFlatDr(11, 4)).toBe(7);
    expect(applyFlatDr(3, 5)).toBe(0);

    const absorbed = settleHpPools({ current: 20, temp: 6 }, 6);
    expect(absorbed).toMatchObject({
      tempHpAbsorbed: 6,
      baseHpLost: 0,
      absorbedOnly: true,
      qualifiesDamageTrigger: false,
      final: { current: 20, temp: 0 }
    });

    const overflow = settleHpPools({ current: 20, temp: 6 }, 11);
    expect(overflow).toMatchObject({
      tempHpAbsorbed: 6,
      baseHpLost: 5,
      absorbedOnly: false,
      qualifiesDamageTrigger: true,
      final: { current: 15, temp: 0 }
    });
  });

  test('Ordinary weapon strike: published tier, temp HP absorption, and single receipt parity', () => {
    const pc = makePc(30, 0, 6, 3);
    const foe = makeFoe({ currentHp: 25, tempHealth: 4, resistances: { smashing: 50 } });
    const libDef = { id: 'c-1', resistances: { smashing: 50 }, vulnerabilities: {} };
    const approval = buildStrikeApproval({
      support: {
        supported: true,
        needsType: false,
        weapon: { slot: 'mainHand', name: 'Iron Longsword', weaponType: 'sword', die: 8, damageType: 'smashing', attribute: 'strength', score: 16, modifier: 3 },
        proficiency: { weaponType: 'sword', rank: 'UNTRAINED', rankSource: 'default', die: 4, table: 'sword' }
      },
      source: pcRef(),
      target: foeRef(),
      actionEpoch: 1,
      baseCommitSequence: 0,
      approvalId: 'strike-1',
      roll: { mode: 'digital', faces: [6] }, // 6 + 3 = 9 proposed
      proficiencyRoll: { mode: 'digital', faces: [2] }
    });

    const defense = classifyStrikeDefenses({ approval, target: foe, loaded: libDef, bundled: libDef, abilities: [] });
    expect(defense).toEqual({ automated: { kind: 'resistance', percent: 50 }, afterDefense: 4, manual: [], obsolete: [] });

    const plan = planStrikeCommand({
      approval,
      contentHash: 'a'.repeat(64),
      tokens: [pc, foe],
      defense,
      choice: { kind: 'deferred' },
      verdict: '',
      finalAmount: 4,
      reason: ''
    });

    // 9 proposed -> Resistant (-50%) -> 4 applied -> 4 temp HP absorbed, 0 base HP lost (absorbed hit)
    expect(plan.breakdown.contract).toBe(CONTRACT);
    expect(plan.breakdown.settlement).toEqual({
      proposed: 9,
      afterDefense: 4,
      appliedAmount: 4,
      tempHpAbsorbed: 4,
      baseHpLost: 0,
      beforeHp: { current: 25, temp: 4 },
      finalHp: { current: 25, temp: 0 }
    });
    expect(plan.breakdown.absorbedOnly).toBe(true);
    expect(plan.breakdown.qualifiesDamageTrigger).toBe(false);

    const text = formatDamageBreakdownText(plan.breakdown);
    expect(text).toContain('Roll 9 smashing');
    expect(text).toContain('Resistant (−50%) -> 4');
    expect(text).toContain('4 temp HP absorbed');
    expect(text).toContain('0 base HP lost');

    const receiptResult = {
      receipt: {
        commandId: 'cmd-1',
        authorization: { kind: 'owner-approval-gm' },
        adjudication: plan.extra.adjudication
      }
    };
    expect(strikeAcceptedText(receiptResult)).toContain('4 temp HP absorbed, 0 base HP lost');
    expect(breakdownFromReceipt(receiptResult)).toMatchObject({
      route: 'weapon-strike',
      proposed: 9,
      afterDefense: 4,
      appliedAmount: 4,
      tempHpAbsorbed: 4,
      baseHpLost: 0,
      absorbedOnly: true,
      qualifiesDamageTrigger: false
    });
  });

  test('Wizard spell: lone flat DR + direct save ordering (Laws rounding before save, before temp HP)', () => {
    const pc = makePc();
    const foe = makeFoe({
      currentHp: 18,
      tempHealth: 3,
      conditions: [{ id: 'ward-1', recordId: 'ward-1', name: 'Arcane Ward', effects: { damageReduction: 3 } }]
    });
    const libDef = { id: 'c-1', resistances: {}, vulnerabilities: {} };
    const approval = {
      version: 1,
      roomId: ROOM,
      approvalId: 'spell-1',
      actionEpoch: 1,
      baseCommitSequence: 0,
      source: pcRef(),
      target: foeRef(),
      spell: { definitionId: actionId({ source: 'library', definitionId: 'arc_bolt', definitionVersion: 1 }), definitionHash: `${CAPABILITY}/hash-1`, name: 'Ember Bolt', kind: 'damage', damageTypes: ['ember'] },
      roll: { mode: 'digital', dice: [{ sides: 12, faces: [11] }], constant: 0, total: 11, reading: '11' },
      price: { ap: 1, mana: 2 },
      classPayment: null,
      saveTerms: { scope: 'direct', ability: 'agility', dc: 14, outcome: 'halves' }
    };

    const defense = classifySpellDefenses({ approval, target: foe, loaded: libDef, bundled: libDef, abilities: [], bundledDataLoaded: true });
    expect(defense.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'ward-1' });
    expect(defense.afterDefense).toBe(8);

    // Overriding back to roll.total (11) without explaining change from afterDefense (8) refuses
    expect(() => planSpellCommand({
      approval,
      contentHash: 'hash-c',
      tokens: [pc, foe],
      roomId: ROOM,
      mapId: MAP,
      finalAmount: 11,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense
    })).toThrow(/Explain the adjustment/);

    // Accepting automated afterDefense (8) on a saved halves spell: 8 -> floor(8/2)=4 -> 3 temp absorbed + 1 base HP lost
    const plan = planSpellCommand({
      approval,
      contentHash: 'hash-c',
      tokens: [pc, foe],
      roomId: ROOM,
      mapId: MAP,
      finalAmount: 8,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense
    });

    expect(plan.breakdown.settlement).toEqual({
      proposed: 11,
      afterDefense: 8,
      appliedAmount: 4,
      tempHpAbsorbed: 3,
      baseHpLost: 1,
      beforeHp: { current: 18, temp: 3 },
      finalHp: { current: 17, temp: 0 }
    });
    expect(plan.breakdown.qualifiesDamageTrigger).toBe(true);
    const chosen = JSON.parse(plan.extra.adjudication.chosenResult);
    expect(chosen.defense).toMatchObject({ damageType: 'ember', automated: { kind: 'flatDr', amount: 3, recordId: 'ward-1' }, afterDefense: 8 });
    expect(chosen.settlement).toEqual(plan.breakdown.settlement);

    const text = formatDamageBreakdownText(plan.breakdown);
    expect(text).toContain('Roll 11 ember');
    expect(text).toContain('Flat DR 3 -> 8');
    expect(text).toContain('Saved (halved) -> 4');
    expect(text).toContain('3 temp HP absorbed');
    expect(text).toContain('1 base HP lost');
  });

  test('Signed order & fail-closed boundaries: off-tier D-A, signed coexistence, physical-by-default equipment, critical vs flat DR, and mixed damage', () => {
    const lib75 = { id: 'c-1', resistances: { ember: 75 }, vulnerabilities: {} };
    const offTier = classifyTypedDefenses({
      proposed: 12,
      damageTypes: ['ember'],
      target: makeFoe({ resistances: { ember: 75 } }),
      loaded: lib75,
      bundled: lib75,
      bundledDataLoaded: true
    });
    expect(offTier.automated).toBeNull();
    expect(offTier.afterDefense).toBe(12);
    expect(offTier.manual.some(m => m.source === 'library')).toBe(true);

    // Signed defense order: flat DR (+3) applies before published 25% resistance tier: 15 - 3 = 12 -> floor(12 * 0.75) = 9
    const lib25 = { id: 'c-1', resistances: { smashing: 25 }, vulnerabilities: {} };
    const tierPlusDr = classifyTypedDefenses({
      proposed: 15,
      damageTypes: ['smashing'],
      target: makeFoe({
        resistances: { smashing: 25 },
        conditions: [{ id: 'w1', recordId: 'w1', name: 'Ward', effects: { damageReduction: 3 } }]
      }),
      loaded: lib25,
      bundled: lib25,
      bundledDataLoaded: true
    });
    expect(tierPlusDr.automated).toEqual({
      kind: 'signedOrder',
      steps: [
        { kind: 'flatDr', amount: 3, recordId: 'w1' },
        { kind: 'resistance', percent: 25 }
      ]
    });
    expect(tierPlusDr.afterDefense).toBe(9);
    expect(tierPlusDr.manual).toEqual([]);

    // Physical-by-default: equipment does NOT reduce non-physical damage by default
    const nonPhysEquip = classifyTypedDefenses({
      proposed: 10,
      damageTypes: ['ember'],
      target: makeFoe(),
      loaded: { id: 'c-1', resistances: {}, vulnerabilities: {} },
      bundled: { id: 'c-1', resistances: {}, vulnerabilities: {} },
      equipmentBlock: { kind: 'shield', name: 'Iron Shield', amount: 4 },
      bundledDataLoaded: true
    });
    expect(nonPhysEquip.automated).toBeNull();
    expect(nonPhysEquip.afterDefense).toBe(10);
    expect(nonPhysEquip.manual).toEqual([]);
    expect(nonPhysEquip.equipmentStatus).toMatchObject({ eligible: false, reason: 'non-physical-default', amount: 0 });

    // D-D: critical hit + flat DR stays GM-ruled (does not assume armor bypass extends to flat DR)
    const critFlatDr = classifyTypedDefenses({
      proposed: 14,
      damageTypes: ['smashing'],
      rollOutcome: 'critical',
      target: makeFoe({ conditions: [{ id: 'w1', recordId: 'w1', name: 'Ward', effects: { damageReduction: 4 } }] }),
      loaded: { id: 'c-1', resistances: {}, vulnerabilities: {} },
      bundled: { id: 'c-1', resistances: {}, vulnerabilities: {} },
      bundledDataLoaded: true
    });
    expect(critFlatDr.automated).toBeNull();
    expect(critFlatDr.manual.some(m => m.source === 'condition')).toBe(true);

    // MIXED_DAMAGE: multi-type spell/strike fails closed
    const mixed = classifyTypedDefenses({
      proposed: 16,
      damageTypes: ['smashing', 'stabbing', 'slicing'],
      target: makeFoe({ resistances: { smashing: 50 } }),
      loaded: lib25,
      bundled: lib25,
      bundledDataLoaded: true
    });
    expect(mixed.mixedDamage).toBe(true);
    expect(mixed.automated).toBeNull();
    expect(mixed.afterDefense).toBe(16);
    expect(mixed.manual).toEqual([
      { source: 'mixed-damage', name: 'Mixed damage types (composition uncovered)', text: OPEN_RULE_GAPS.MIXED_DAMAGE }
    ]);
  });

  test('Miss outcome and calculateDamageBreakdown consistency', () => {
    const breakdown = calculateDamageBreakdown({
      route: 'weapon-strike',
      damageTypes: ['smashing'],
      rollOutcome: 'miss',
      proposed: 0,
      defense: { automated: null, afterDefense: 0, manual: [], obsolete: [] },
      gmFinalAmount: 0,
      beforeHp: { current: 20, temp: 5 }
    });
    expect(breakdown.appliedAmount).toBe(0);
    expect(breakdown.tempHpAbsorbed).toBe(0);
    expect(breakdown.baseHpLost).toBe(0);
    expect(breakdown.qualifiesDamageTrigger).toBe(false);
    expect(formatDamageBreakdownText(breakdown)).toContain('Miss -> 0 damage');
  });

  test('Signed flat DR before manual/unverified resistances: lone flat DR automates first while off-tier, all, custom/0, and unverified resistances remain GM-ruled', () => {
    const ward = { id: 'aegis-ward', recordId: 'aegis-ward', name: 'Aegis Ward', effects: { damageReduction: 3 } };

    // 1. Off-tier D-A (smashing: 75%) + Aegis Ward (+3) on both weapon strike and Wizard spell: flat DR automates first (9 -> 6); off-tier 75% stays manual
    const offTierLib = { id: 'jotkall', resistances: { smashing: 75 }, vulnerabilities: {} };
    const foeOffTier = makeFoe({ creatureId: 'jotkall', currentHp: 30, tempHealth: 2, resistances: { smashing: 75 }, conditions: [ward] });
    const strikeApproval = buildStrikeApproval({
      support: {
        supported: true,
        needsType: false,
        weapon: { slot: 'mainHand', name: 'Iron Longsword', weaponType: 'sword', die: 8, damageType: 'smashing', attribute: 'strength', score: 16, modifier: 3 },
        proficiency: { weaponType: 'sword', rank: 'UNTRAINED', rankSource: 'default', die: 4, table: 'sword' }
      },
      source: pcRef(),
      target: foeRef(),
      actionEpoch: 1,
      baseCommitSequence: 0,
      approvalId: 'strike-db',
      roll: { mode: 'digital', faces: [6] }, // 6 + 3 = 9
      proficiencyRoll: { mode: 'digital', faces: [2] }
    });
    const strikeDef = classifyStrikeDefenses({ approval: strikeApproval, target: foeOffTier, loaded: offTierLib, bundled: offTierLib, abilities: [] });
    expect(strikeDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(strikeDef.afterDefense).toBe(6);
    expect(strikeDef.manual.some(m => m.source === 'library')).toBe(true);
    expect(strikeDef.manual.some(m => m.source === 'condition')).toBe(false);

    const smashSpellApproval = {
      version: 1,
      roomId: ROOM,
      approvalId: 'spell-db',
      actionEpoch: 1,
      baseCommitSequence: 0,
      source: pcRef(),
      target: foeRef(),
      spell: { definitionId: actionId({ source: 'library', definitionId: 'smash_lance', definitionVersion: 1 }), definitionHash: `${CAPABILITY}/hash-db`, name: 'Shatter Lance', kind: 'damage', damageTypes: ['smashing'] },
      roll: { mode: 'digital', dice: [{ sides: 10, faces: [9] }], constant: 0, total: 9, reading: '9' },
      price: { ap: 1, mana: 2 },
      classPayment: null
    };
    const spellDef = classifySpellDefenses({ approval: smashSpellApproval, target: foeOffTier, loaded: offTierLib, bundled: offTierLib, abilities: [], bundledDataLoaded: true });
    expect(spellDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(spellDef.afterDefense).toBe(6);
    expect(spellDef.manual.some(m => m.source === 'library')).toBe(true);
    expect(spellDef.manual.some(m => m.source === 'condition')).toBe(false);

    // 2. 'all' resistance + Aegis Ward (+3): flat DR automates first (12 -> 9); 'all' stays manual
    const allLib = { id: 'c-all', resistances: { all: 25 }, vulnerabilities: {} };
    const foeAll = makeFoe({ creatureId: 'c-all', resistances: { all: 25 }, conditions: [ward] });
    const allDef = classifyTypedDefenses({ proposed: 12, damageTypes: ['ember'], target: foeAll, loaded: allLib, bundled: allLib, bundledDataLoaded: true });
    expect(allDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(allDef.afterDefense).toBe(9);
    expect(allDef.manual.some(m => m.source === 'library')).toBe(true);

    // 3. Edited / custom creature resistance including numeric 0 (D-I Immune) + Aegis Ward (+3)
    const foeCustomZero = makeFoe({ creatureId: 'custom-wisp', resistances: { ember: 0 }, conditions: [ward] });
    const customZeroDef = classifyTypedDefenses({
      proposed: 12,
      damageTypes: ['ember'],
      target: foeCustomZero,
      loaded: { id: 'custom-wisp', resistances: { ember: 0 }, vulnerabilities: {} },
      bundled: null,
      bundledDataLoaded: true
    });
    expect(customZeroDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(customZeroDef.afterDefense).toBe(9);
    expect(customZeroDef.manual.some(m => m.source === 'custom')).toBe(true);

    // 4. bundledDataLoaded: false (projected stats.resistances) + Aegis Ward (+3)
    const unverifiedDef = classifySpellDefenses({
      approval: smashSpellApproval,
      target: foeOffTier,
      loaded: null,
      bundled: null,
      abilities: [],
      bundledDataLoaded: false
    });
    expect(unverifiedDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(unverifiedDef.afterDefense).toBe(6);
    expect(unverifiedDef.manual.some(m => m.source === 'library')).toBe(true);

    // 5. Unrelated resistance (arcane vs ember) automates flat DR cleanly
    const arcaneLib = { id: 'c-arc', resistances: { arcane: 25 }, vulnerabilities: {} };
    const foeArcane = makeFoe({ creatureId: 'c-arc', resistances: { arcane: 25 }, conditions: [ward] });
    const unrelatedDef = classifyTypedDefenses({ proposed: 11, damageTypes: ['ember'], target: foeArcane, loaded: arcaneLib, bundled: arcaneLib, bundledDataLoaded: true });
    expect(unrelatedDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(unrelatedDef.afterDefense).toBe(8);

    // 6. Custom creature with empty resistances {} + Aegis Ward (+3) automates flat DR cleanly
    const customEmptyDef = classifyTypedDefenses({
      proposed: 11,
      damageTypes: ['ember'],
      target: makeFoe({ creatureId: 'custom-blank', resistances: {}, conditions: [ward] }),
      loaded: { id: 'custom-blank', resistances: {}, vulnerabilities: {} },
      bundled: null,
      bundledDataLoaded: true
    });
    expect(customEmptyDef.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(customEmptyDef.afterDefense).toBe(8);
  });

  test('Same-roll comparison (Ember Bolt 11 ember, Agi DC 14 saved, 3 temp HP) with vs without Aegis Ward (+3 flat DR)', () => {
    const pc = makePc(30, 0, 6, 3);
    const emberBolt = {
      version: 1,
      roomId: ROOM,
      approvalId: 'spell-cmp',
      actionEpoch: 1,
      baseCommitSequence: 0,
      source: pcRef(),
      target: foeRef(),
      spell: { definitionId: actionId({ source: 'library', definitionId: 'ember_bolt', definitionVersion: 1 }), definitionHash: `${CAPABILITY}/hash-cmp`, name: 'Ember Bolt', kind: 'damage', damageTypes: ['ember'] },
      roll: { mode: 'digital', dice: [{ sides: 12, faces: [11] }], constant: 0, total: 11, reading: '11' },
      price: { ap: 1, mana: 2 },
      classPayment: null,
      saveTerms: { scope: 'direct', ability: 'agility', dc: 14, outcome: 'halves' }
    };
    const libNone = { id: 'c-1', resistances: {}, vulnerabilities: {} };

    // Control without Aegis Ward: 11 -> Saved (halved, floor) 5 -> 3 temp HP absorbed, 2 base HP lost
    const foeNoWard = makeFoe({ currentHp: 18, tempHealth: 3 });
    const defNoWard = classifySpellDefenses({ approval: emberBolt, target: foeNoWard, loaded: libNone, bundled: libNone, bundledDataLoaded: true });
    expect(defNoWard.automated).toBeNull();
    expect(defNoWard.afterDefense).toBe(11);
    const planNoWard = planSpellCommand({
      approval: emberBolt,
      contentHash: 'hash-c',
      tokens: [pc, foeNoWard],
      roomId: ROOM,
      mapId: MAP,
      finalAmount: 11,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense: defNoWard
    });
    expect(planNoWard.breakdown.settlement).toEqual({
      proposed: 11,
      afterDefense: 11,
      appliedAmount: 5,
      tempHpAbsorbed: 3,
      baseHpLost: 2,
      beforeHp: { current: 18, temp: 3 },
      finalHp: { current: 16, temp: 0 }
    });

    // With Aegis Ward (+3 flat DR): 11 -> Flat DR 3 -> 8 -> Saved (halved) 4 -> 3 temp HP absorbed, 1 base HP lost
    const foeWard = makeFoe({
      currentHp: 18,
      tempHealth: 3,
      conditions: [{ id: 'aegis-ward', recordId: 'aegis-ward', name: 'Aegis Ward', effects: { damageReduction: 3 } }]
    });
    const defWard = classifySpellDefenses({ approval: emberBolt, target: foeWard, loaded: libNone, bundled: libNone, bundledDataLoaded: true });
    expect(defWard.automated).toEqual({ kind: 'flatDr', amount: 3, recordId: 'aegis-ward' });
    expect(defWard.afterDefense).toBe(8);
    const planWard = planSpellCommand({
      approval: emberBolt,
      contentHash: 'hash-c',
      tokens: [pc, foeWard],
      roomId: ROOM,
      mapId: MAP,
      finalAmount: 8,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense: defWard
    });
    expect(planWard.breakdown.settlement).toEqual({
      proposed: 11,
      afterDefense: 8,
      appliedAmount: 4,
      tempHpAbsorbed: 3,
      baseHpLost: 1,
      beforeHp: { current: 18, temp: 3 },
      finalHp: { current: 17, temp: 0 }
    });
  });

  test('A43 signed defense order (same-roll comparison): 10 damage with 3 armor DR, 3 ward DR, and 50% resistance leaves 2 damage on both weapon strike and Wizard hit; preview agrees with settled result', () => {
    expect(SIGNED_DEFENSE_ORDER).toEqual(['equipmentDr', 'flatDr', 'tier', 'tempHp', 'baseHp']);
    expect(applyEquipmentDr(10, 3)).toBe(7);

    const pc = makePc(30, 0, 6, 3);
    const ward = { id: 'aegis-ward', recordId: 'aegis-ward', name: 'Aegis Ward', effects: { damageReduction: 3 } };
    const lib50 = { id: 'c-1', resistances: { smashing: 50 }, vulnerabilities: {} };
    const armorBlock = { kind: 'armor', name: 'Weathered Hide', amount: 3, die: 'd8', face: 3, defending: false };

    const strikeApproval = buildStrikeApproval({
      support: {
        supported: true,
        needsType: false,
        weapon: { slot: 'mainHand', name: 'Iron Longsword', weaponType: 'sword', die: 8, damageType: 'smashing', attribute: 'strength', score: 16, modifier: 3 },
        proficiency: { weaponType: 'sword', rank: 'UNTRAINED', rankSource: 'default', die: 4, table: 'sword' }
      },
      source: pcRef(),
      target: foeRef(),
      actionEpoch: 1,
      baseCommitSequence: 0,
      approvalId: 'a43-strike-10',
      roll: { mode: 'digital', faces: [7] }, // 7 + 3 = 10 smashing
      proficiencyRoll: { mode: 'digital', faces: [2] }
    });

    const spellApproval = {
      version: 1,
      roomId: ROOM,
      approvalId: 'a43-spell-10',
      actionEpoch: 1,
      baseCommitSequence: 0,
      source: pcRef(),
      target: foeRef(),
      spell: { definitionId: actionId({ source: 'library', definitionId: 'earth_maul', definitionVersion: 1 }), definitionHash: `${CAPABILITY}/hash-a43`, name: 'Earth Maul', kind: 'damage', damageTypes: ['smashing'] },
      roll: { mode: 'digital', dice: [{ sides: 10, faces: [7] }], constant: 3, total: 10, reading: '1d10 + 3' },
      price: { ap: 1, mana: 2 },
      classPayment: null
    };

    const runParity = (tempHealth, expectedTempAbsorbed, expectedBaseLost, expectedFinalHp) => {
      const foe = makeFoe({
        currentHp: 20,
        tempHealth,
        resistances: { smashing: 50 },
        conditions: [ward]
      });
      const expectedAutomated = {
        kind: 'signedOrder',
        steps: [
          { kind: 'equipmentDr', amount: 3, pieceKind: 'armor' },
          { kind: 'flatDr', amount: 3, recordId: 'aegis-ward' },
          { kind: 'resistance', percent: 50 }
        ]
      };

      const strikeDef = classifyStrikeDefenses({ approval: strikeApproval, target: foe, loaded: lib50, bundled: lib50, abilities: [], equipmentBlock: armorBlock });
      const spellDef = classifySpellDefenses({ approval: spellApproval, target: foe, loaded: lib50, bundled: lib50, abilities: [], equipmentBlock: armorBlock, bundledDataLoaded: true });
      expect(strikeDef.automated).toEqual(expectedAutomated);
      expect(spellDef.automated).toEqual(expectedAutomated);
      expect(strikeDef.afterDefense).toBe(2);
      expect(spellDef.afterDefense).toBe(2);
      expect(strikeDef.manual).toEqual([]);
      expect(spellDef.manual).toEqual([]);

      const strikePreview = calculateDamageBreakdown({
        route: 'weapon-strike',
        damageTypes: ['smashing'],
        rollOutcome: 'hit',
        proposed: 10,
        defense: strikeDef,
        gmFinalAmount: strikeDef.afterDefense,
        beforeHp: { current: 20, temp: tempHealth }
      });
      const spellPreview = calculateDamageBreakdown({
        route: 'wizard-spell',
        damageTypes: ['smashing'],
        rollOutcome: 'hit',
        proposed: 10,
        defense: spellDef,
        gmFinalAmount: spellDef.afterDefense,
        beforeHp: { current: 20, temp: tempHealth }
      });

      const strikePlan = planStrikeCommand({
        approval: strikeApproval,
        contentHash: 'a'.repeat(64),
        tokens: [pc, foe],
        defense: strikeDef,
        choice: { kind: 'deferred' },
        verdict: '',
        finalAmount: 2,
        reason: ''
      });
      const spellPlan = planSpellCommand({
        approval: spellApproval,
        contentHash: 'b'.repeat(64),
        tokens: [pc, foe],
        roomId: ROOM,
        mapId: MAP,
        finalAmount: 2,
        reason: '',
        adjudicated: true,
        defense: spellDef
      });

      const strikeSettled = breakdownFromReceipt({
        receipt: { commandId: 'cmd-strike', authorization: { kind: 'owner-approval-gm' }, adjudication: strikePlan.extra.adjudication }
      });
      const spellSettled = breakdownFromReceipt({
        receipt: { commandId: 'cmd-spell', authorization: { kind: 'owner-approval-gm' }, adjudication: spellPlan.extra.adjudication }
      });

      const expectedSettlement = {
        proposed: 10,
        afterDefense: 2,
        appliedAmount: 2,
        tempHpAbsorbed: expectedTempAbsorbed,
        baseHpLost: expectedBaseLost,
        beforeHp: { current: 20, temp: tempHealth },
        finalHp: expectedFinalHp
      };

      expect(strikePreview.settlement).toEqual(expectedSettlement);
      expect(spellPreview.settlement).toEqual(expectedSettlement);
      expect(strikePlan.breakdown.settlement).toEqual(expectedSettlement);
      expect(spellPlan.breakdown.settlement).toEqual(expectedSettlement);
      expect(strikeSettled.settlement).toEqual(expectedSettlement);
      expect(spellSettled.settlement).toEqual(expectedSettlement);
      expect(strikeSettled.automatedSteps).toEqual(strikePreview.automatedSteps);
      expect(spellSettled.automatedSteps).toEqual(spellPreview.automatedSteps);
      expect(formatDamageBreakdownText(strikeSettled)).toBe(formatDamageBreakdownText(strikePreview));
      expect(formatDamageBreakdownText(spellSettled)).toBe(formatDamageBreakdownText(spellPreview));
      expect(formatDamageBreakdownText(strikePreview)).toContain('Roll 10 smashing | Armor DR 3 -> 7 | Flat DR 3 -> 4 | Resistant (−50%) -> 2');
    };

    runParity(0, 0, 2, { current: 18, temp: 0 });
    runParity(1, 1, 1, { current: 19, temp: 0 });
    runParity(3, 2, 0, { current: 20, temp: 1 });

    // Same-roll ladder comparison (10 proposed): unmitigated -> armor DR -> armor+ward -> armor+ward+50% resist, plus vulnerability
    const foePlain = makeFoe({ currentHp: 20, tempHealth: 0 });
    expect(classifySpellDefenses({ approval: spellApproval, target: foePlain, loaded: { id: 'c-1', resistances: {}, vulnerabilities: {} }, bundled: { id: 'c-1', resistances: {}, vulnerabilities: {} }, bundledDataLoaded: true }).afterDefense).toBe(10);
    expect(classifySpellDefenses({ approval: spellApproval, target: foePlain, loaded: { id: 'c-1', resistances: {}, vulnerabilities: {} }, bundled: { id: 'c-1', resistances: {}, vulnerabilities: {} }, equipmentBlock: armorBlock, bundledDataLoaded: true }).afterDefense).toBe(7);
    expect(classifySpellDefenses({ approval: spellApproval, target: makeFoe({ conditions: [ward] }), loaded: { id: 'c-1', resistances: {}, vulnerabilities: {} }, bundled: { id: 'c-1', resistances: {}, vulnerabilities: {} }, equipmentBlock: armorBlock, bundledDataLoaded: true }).afterDefense).toBe(4);
    expect(classifyTypedDefenses({
      proposed: 10,
      damageTypes: ['smashing'],
      target: makeFoe({ vulnerabilities: { smashing: 50 }, conditions: [ward] }),
      loaded: { id: 'c-1', resistances: {}, vulnerabilities: { smashing: 50 } },
      bundled: { id: 'c-1', resistances: {}, vulnerabilities: { smashing: 50 } },
      equipmentBlock: armorBlock,
      bundledDataLoaded: true
    }).afterDefense).toBe(6); // (10 - 3 - 3) * 1.5 = 6
    expect(classifyTypedDefenses({
      proposed: 11,
      damageTypes: ['smashing'],
      target: makeFoe({ vulnerabilities: { smashing: 50 }, conditions: [ward] }),
      loaded: { id: 'c-1', resistances: {}, vulnerabilities: { smashing: 50 } },
      bundled: { id: 'c-1', resistances: {}, vulnerabilities: { smashing: 50 } },
      equipmentBlock: armorBlock,
      bundledDataLoaded: true
    }).afterDefense).toBe(8); // ceil((11 - 3 - 3) * 1.5) = ceil(7.5) = 8

    // Physical-by-default: 10 ember with 3 armor DR, 3 ward DR, and 50% ember resistance skips armor DR -> 10 - 3 = 7 -> floor(7 * 0.5) = 3
    const emberLib50 = { id: 'c-1', resistances: { ember: 50 }, vulnerabilities: {} };
    const emberRes = classifyTypedDefenses({
      proposed: 10,
      damageTypes: ['ember'],
      target: makeFoe({ resistances: { ember: 50 }, conditions: [ward] }),
      loaded: emberLib50,
      bundled: emberLib50,
      equipmentBlock: armorBlock,
      bundledDataLoaded: true
    });
    expect(emberRes.equipmentStatus).toMatchObject({ eligible: false, reason: 'non-physical-default', amount: 0 });
    expect(emberRes.automated).toEqual({
      kind: 'signedOrder',
      steps: [
        { kind: 'flatDr', amount: 3, recordId: 'aegis-ward' },
        { kind: 'resistance', percent: 50 }
      ]
    });
    expect(emberRes.afterDefense).toBe(3);

    // Criticals bypass armor (0 DR, no wear) while eligible shields apply usual DR (face, 2x if Defending) and wear (1 wears d8->d6, 2+ unworn)
    const critArmor = classifyTypedDefenses({
      proposed: 12,
      damageTypes: ['smashing'],
      rollOutcome: 'critical',
      target: makeFoe({ resistances: { smashing: 50 } }),
      loaded: lib50,
      bundled: lib50,
      equipmentBlock: { kind: 'armor', name: 'Weathered Hide', amount: 3, die: 'd8', face: 1, defending: false },
      bundledDataLoaded: true
    });
    expect(critArmor.equipmentStatus).toMatchObject({ eligible: false, reason: 'critical-bypasses-armor', amount: 0, wear: null });
    expect(critArmor.automated).toEqual({ kind: 'resistance', percent: 50 });
    expect(critArmor.afterDefense).toBe(6);

    const critShieldWear = classifyTypedDefenses({
      proposed: 12,
      damageTypes: ['smashing'],
      rollOutcome: 'critical',
      target: makeFoe({ resistances: { smashing: 50 } }),
      loaded: lib50,
      bundled: lib50,
      equipmentBlock: { kind: 'shield', name: 'Oaken Bulwark', amount: 1, die: 'd8', face: 1, defending: false },
      bundledDataLoaded: true
    });
    expect(critShieldWear.equipmentStatus).toMatchObject({
      eligible: true,
      reason: 'critical-shield',
      pieceKind: 'shield',
      amount: 1,
      wear: { beforeDie: 'd8', afterDie: 'd6', worn: true, broken: false, preventedByDefending: false }
    });
    expect(critShieldWear.automated).toEqual({
      kind: 'signedOrder',
      steps: [
        { kind: 'equipmentDr', amount: 1, pieceKind: 'shield' },
        { kind: 'resistance', percent: 50 }
      ]
    });
    expect(critShieldWear.afterDefense).toBe(5); // floor((12 - 1) * 0.5) = 5

    expect(deriveEquipmentWear('shield', 'd8', 2, false)).toMatchObject({ afterDie: 'd8', worn: false, broken: false });
    expect(deriveEquipmentWear('shield', 'd8', 1, true)).toMatchObject({ afterDie: 'd8', worn: false, preventedByDefending: true });
  });
});
