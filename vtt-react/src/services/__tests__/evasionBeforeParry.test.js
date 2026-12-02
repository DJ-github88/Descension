import {
  RULE_ID,
  ATTACK_KINDS,
  PARRY_REACTION_ID,
  PARRY_AP_COST,
  OPEN_RULES,
  validateAttack,
  validateDefense,
  evaluateEvasionBeforeParry,
  compareOrdinaryAndWizard
} from '../evasionBeforeParry';

const READY_PARRY = { available: true, actionPoints: 2, hasWeapon: true, stunned: false };

describe('evasionBeforeParry — confirmed Prism Evasion-before-Parry rule', () => {
  test('published Laws d6 baseline: E+0, E+1, E+2 miss thresholds and Parry gating', () => {
    // E+0: 1 misses (natural-1), 2+ lands and opens Parry
    const e0Miss = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [1], modifier: 1, damageType: 'slicing' },
      defense: { evasion: 0, parry: READY_PARRY }
    });
    expect(e0Miss).toMatchObject({
      ruleId: RULE_ID,
      status: 'resolved',
      attackLanded: false,
      outcome: 'miss',
      missReason: 'natural-1',
      evasion: {
        applied: true,
        value: 0,
        missedFaces: [1],
        confirmedThreshold: 1,
        uncappedThreshold: 1,
        halfDieCap: 3,
        fumbleStatus: 'confirmed-natural-1'
      },
      parry: {
        stage: 'skipped',
        momentOpens: false,
        defenderEligible: false,
        apCost: 0,
        reactionId: PARRY_REACTION_ID
      },
      damage: { unmitigatedProposed: 0, needsExplosionRoll: false, mitigationApplied: false },
      openRules: [],
      gmPrompt: null
    });

    const e0Hit = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [2], modifier: 1, damageType: 'slicing' },
      defense: { evasion: 0, parry: READY_PARRY }
    });
    expect(e0Hit).toMatchObject({
      status: 'resolved',
      attackLanded: true,
      outcome: 'hit',
      missReason: null,
      parry: { stage: 'open-opportunity', momentOpens: true, defenderEligible: true, apCost: PARRY_AP_COST },
      damage: { unmitigatedProposed: 3, mitigationApplied: false }
    });

    // E+1 on d6: 1 natural-1 miss; 2 Evasion miss; 3-5 hit (Parry opens); 6 critical (Parry opens)
    const e1Nat1 = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [1], modifier: 1 },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(e1Nat1.missReason).toBe('natural-1');
    expect(e1Nat1.evasion.missedFaces).toEqual([1, 2]);

    const e1EvasionMiss = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [2], modifier: 1 },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(e1EvasionMiss).toMatchObject({
      status: 'resolved',
      attackLanded: false,
      outcome: 'miss',
      missReason: 'evasion',
      evasion: {
        applied: true,
        value: 1,
        missedFaces: [1, 2],
        confirmedThreshold: 2,
        uncappedThreshold: 2,
        fumbleStatus: 'open-gm-ruling'
      },
      parry: { stage: 'skipped', momentOpens: false, defenderEligible: false, apCost: 0 },
      damage: { unmitigatedProposed: 0, mitigationApplied: false },
      openRules: [OPEN_RULES.EVASION_EXTRA_FUMBLE]
    });
    expect(e1EvasionMiss.gmPrompt).toMatch(/fumble/);

    for (const face of [3, 4, 5]) {
      const hit = evaluateEvasionBeforeParry({
        attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [face], modifier: 1 },
        defense: { evasion: 1, parry: READY_PARRY }
      });
      expect(hit.attackLanded).toBe(true);
      expect(hit.outcome).toBe('hit');
      expect(hit.parry).toMatchObject({ stage: 'open-opportunity', momentOpens: true, defenderEligible: true, apCost: 1 });
      expect(hit.damage.unmitigatedProposed).toBe(face + 1);
    }

    const e1Crit = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [6], modifier: 1 },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(e1Crit).toMatchObject({
      status: 'resolved',
      attackLanded: true,
      outcome: 'critical',
      parry: { stage: 'open-opportunity', momentOpens: true, defenderEligible: true, apCost: 1 },
      damage: { unmitigatedProposed: null, needsExplosionRoll: true, mitigationApplied: false }
    });
    expect(e1Crit.openRules).toContain(OPEN_RULES.CRITICAL_MODIFIER);

    // E+2 on d6: 1-3 miss (1 natural-1, 2-3 Evasion), 4-6 land
    for (const face of [2, 3]) {
      const miss = evaluateEvasionBeforeParry({
        attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [face], modifier: 0 },
        defense: { evasion: 2, parry: READY_PARRY }
      });
      expect(miss.attackLanded).toBe(false);
      expect(miss.missReason).toBe('evasion');
      expect(miss.parry.momentOpens).toBe(false);
      expect(miss.parry.apCost).toBe(0);
    }
    for (const face of [4, 5, 6]) {
      const land = evaluateEvasionBeforeParry({
        attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [face], modifier: 0 },
        defense: { evasion: 2, parry: READY_PARRY }
      });
      expect(land.attackLanded).toBe(true);
      expect(land.parry.momentOpens).toBe(true);
    }
  });

  test('Evasion-before-Parry separates moment opening from defender Parry eligibility', () => {
    // Miss via Evasion: Parry never opens even when defender has 2 AP + weapon
    const missed = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 8 }, faces: [2], modifier: 3 },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(missed.parry.momentOpens).toBe(false);
    expect(missed.parry.defenderEligible).toBe(false);
    expect(missed.parry.apCost).toBe(0);

    // Landed hit: Parry moment opens, eligibility checks AP, weapon, Stunned, and availability
    const noAp = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 8 }, faces: [4], modifier: 3 },
      defense: { evasion: 1, parry: { available: true, actionPoints: 0, hasWeapon: true, stunned: false } }
    });
    expect(noAp.parry.momentOpens).toBe(true);
    expect(noAp.parry.defenderEligible).toBe(false);
    expect(noAp.parry.defenderIneligibleReasons).toEqual(['Insufficient AP for Parry (requires 1 AP).']);

    const noWeapon = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 8 }, faces: [4], modifier: 3 },
      defense: { evasion: 1, parry: { available: true, actionPoints: 2, hasWeapon: false, stunned: false } }
    });
    expect(noWeapon.parry.momentOpens).toBe(true);
    expect(noWeapon.parry.defenderEligible).toBe(false);
    expect(noWeapon.parry.defenderIneligibleReasons).toEqual(['Parry requires an equipped weapon.']);

    const stunned = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 8 }, faces: [4], modifier: 3 },
      defense: { evasion: 1, parry: { available: true, actionPoints: 2, hasWeapon: true, stunned: true } }
    });
    expect(stunned.parry.momentOpens).toBe(true);
    expect(stunned.parry.defenderEligible).toBe(false);
    expect(stunned.parry.defenderIneligibleReasons).toEqual(['Defender is Stunned and cannot take reactions.']);

    const omittedParry = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 8 }, faces: [4], modifier: 3 },
      defense: { evasion: 1 }
    });
    expect(omittedParry.parry.momentOpens).toBe(true);
    expect(omittedParry.parry.defenderEligible).toBeNull();
  });

  test('exploding critical ordinary attack records total when chained and flags open rules', () => {
    const exploded = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [6, 4], modifier: 2, damageType: 'slicing' },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(exploded).toMatchObject({
      status: 'resolved',
      attackLanded: true,
      outcome: 'critical',
      parry: { stage: 'open-opportunity', momentOpens: true, defenderEligible: true, apCost: 1 },
      damage: { unmitigatedProposed: 12 - 2, needsExplosionRoll: false, mitigationApplied: false }
    });
    expect(exploded.damage.unmitigatedProposed).toBe(10);
    expect(exploded.openRules).toEqual([
      OPEN_RULES.PARRY_COMPARISON,
      OPEN_RULES.CRITICAL_MODIFIER,
      OPEN_RULES.MITIGATION_ORDER,
      OPEN_RULES.EQUIPMENT_DR_NON_PHYSICAL,
      OPEN_RULES.CRITICAL_VS_SHIELD
    ]);
  });

  test('worked example: exact same inputs for ordinary attack vs Wizard attack', () => {
    const missComparison = compareOrdinaryAndWizard({
      dice: { count: 1, sides: 6 },
      faces: [2],
      modifier: 1,
      damageType: 'slicing',
      ordinaryLabel: 'Goblin Shortsword',
      wizardLabel: 'Wizard Slicing Bolt',
      defense: { evasion: 1, parry: READY_PARRY }
    });

    expect(missComparison.sharedInputs).toMatchObject({
      dice: { count: 1, sides: 6 },
      faces: [2],
      modifier: 1,
      damageType: 'slicing'
    });
    expect(missComparison.ordinary).toMatchObject({
      status: 'resolved',
      attackKind: 'ordinary',
      attackLanded: false,
      outcome: 'miss',
      missReason: 'evasion',
      parry: { stage: 'skipped', momentOpens: false, defenderEligible: false, apCost: 0 },
      damage: { unmitigatedProposed: 0, mitigationApplied: false }
    });
    expect(missComparison.wizard).toMatchObject({
      status: 'open-gm-ruling',
      attackKind: 'wizard',
      attackLanded: null,
      outcome: 'gm-ruling-required',
      missReason: null,
      parry: { stage: 'awaiting-gm-hit-ruling', momentOpens: null },
      damage: { unmitigatedProposed: 3, mitigationApplied: false }
    });
    expect(missComparison.wizard.openRules).toContain(OPEN_RULES.FORMULA_AND_WIZARD_EVASION);
    expect(missComparison.wizard.openRules).toContain(OPEN_RULES.MITIGATION_ORDER);
    expect(missComparison.wizard.openRules).toContain(OPEN_RULES.EQUIPMENT_DR_NON_PHYSICAL);
    expect(missComparison.wizard.openRules).toContain(OPEN_RULES.CRITICAL_VS_SHIELD);
    expect(missComparison.wizard.gmPrompt).toMatch(/Evasion \+1/);
    expect(missComparison.wizard.gmPrompt).toMatch(/D-F2/);

    // Same inputs when roll is [5]: ordinary lands and opens Parry; Wizard stays D-F2 GM ruling
    const hitComparison = compareOrdinaryAndWizard({
      dice: { count: 1, sides: 6 },
      faces: [5],
      modifier: 1,
      damageType: 'slicing',
      ordinaryLabel: 'Goblin Shortsword',
      wizardLabel: 'Wizard Slicing Bolt',
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(hitComparison.ordinary).toMatchObject({
      status: 'resolved',
      attackLanded: true,
      outcome: 'hit',
      parry: { stage: 'open-opportunity', momentOpens: true, defenderEligible: true, apCost: 1 },
      damage: { unmitigatedProposed: 6, mitigationApplied: false }
    });
    expect(hitComparison.wizard).toMatchObject({
      status: 'open-gm-ruling',
      attackLanded: null,
      outcome: 'gm-ruling-required',
      parry: { stage: 'awaiting-gm-hit-ruling', momentOpens: null },
      damage: { unmitigatedProposed: 6, mitigationApplied: false }
    });

    // Same inputs at face [1] with E+0: ordinary misses on natural 1; Wizard does NOT auto-miss
    const nat1Comparison = compareOrdinaryAndWizard({
      dice: { count: 1, sides: 6 },
      faces: [1],
      modifier: 1,
      damageType: 'slicing',
      defense: { evasion: 0, parry: READY_PARRY }
    });
    expect(nat1Comparison.ordinary).toMatchObject({
      status: 'resolved',
      attackLanded: false,
      outcome: 'miss',
      missReason: 'natural-1',
      parry: { stage: 'skipped', momentOpens: false, apCost: 0 }
    });
    expect(nat1Comparison.wizard).toMatchObject({
      status: 'open-gm-ruling',
      attackLanded: null,
      outcome: 'gm-ruling-required',
      damage: { unmitigatedProposed: 2 }
    });
  });

  test('unresolved D-F2 formula-die and zero-dice Wizard attacks stay open', () => {
    const featherSlash = evaluateEvasionBeforeParry({
      attack: { kind: 'formula', dice: { count: 2, sides: 8 }, faces: [1, 2], modifier: 5, damageType: 'slicing', label: 'Feather Slash' },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(featherSlash).toMatchObject({
      status: 'open-gm-ruling',
      attackLanded: null,
      outcome: 'gm-ruling-required',
      parry: { stage: 'awaiting-gm-hit-ruling', momentOpens: null },
      damage: { unmitigatedProposed: 8, mitigationApplied: false }
    });
    expect(featherSlash.openRules).toContain(OPEN_RULES.FORMULA_AND_WIZARD_EVASION);

    const ordinaryMultiDie = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 2, sides: 6 }, faces: [1, 1], modifier: 3, damageType: 'smashing' },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(ordinaryMultiDie.status).toBe('open-gm-ruling');
    expect(ordinaryMultiDie.openRules).toContain(OPEN_RULES.FORMULA_AND_WIZARD_EVASION);
    expect(ordinaryMultiDie.damage.unmitigatedProposed).toBe(5);

    const deterministicWizard = evaluateEvasionBeforeParry({
      attack: { kind: 'wizard', dice: { count: 0, sides: null }, faces: [], modifier: 7, damageType: 'arcane', label: 'Prism Pulse' },
      defense: { evasion: 1, parry: READY_PARRY }
    });
    expect(deterministicWizard).toMatchObject({
      status: 'open-gm-ruling',
      attackLanded: null,
      outcome: 'gm-ruling-required',
      damage: { unmitigatedProposed: 7 }
    });
    expect(deterministicWizard.gmPrompt).toMatch(/no dice \(deterministic\)/);
  });

  test('unresolved D-F1 cap, top-face, and multi-source stacking stay open', () => {
    // d6 with E+3: half-die cap = 3, uncapped threshold = 4
    expect(evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [1], modifier: 0 },
      defense: { evasion: 3, parry: READY_PARRY }
    }).missReason).toBe('natural-1');

    for (const face of [2, 3]) {
      const confirmedMiss = evaluateEvasionBeforeParry({
        attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [face], modifier: 0 },
        defense: { evasion: 3, parry: READY_PARRY }
      });
      expect(confirmedMiss.status).toBe('resolved');
      expect(confirmedMiss.missReason).toBe('evasion');
      expect(confirmedMiss.parry.momentOpens).toBe(false);
    }

    const capContested = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [4], modifier: 2 },
      defense: { evasion: 3, parry: READY_PARRY }
    });
    expect(capContested).toMatchObject({
      status: 'open-gm-ruling',
      attackLanded: null,
      outcome: 'gm-ruling-required',
      parry: { stage: 'awaiting-gm-hit-ruling', momentOpens: null },
      damage: { unmitigatedProposed: 6 }
    });
    expect(capContested.openRules).toContain(OPEN_RULES.EVASION_CAP);
    expect(capContested.openRules).not.toContain(OPEN_RULES.EVASION_TOP_FACE);

    for (const face of [5, 6]) {
      const landed = evaluateEvasionBeforeParry({
        attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [face], modifier: 2 },
        defense: { evasion: 3, parry: READY_PARRY }
      });
      expect(landed.status).toBe('resolved');
      expect(landed.attackLanded).toBe(true);
      expect(landed.parry.momentOpens).toBe(true);
    }

    // d4 with E+3 and top face 4: contested cap AND contested top-face-always-hits
    const topFaceContested = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 4 }, faces: [4], modifier: 2 },
      defense: { evasion: 3, parry: READY_PARRY }
    });
    expect(topFaceContested.status).toBe('open-gm-ruling');
    expect(topFaceContested.openRules).toContain(OPEN_RULES.EVASION_CAP);
    expect(topFaceContested.openRules).toContain(OPEN_RULES.EVASION_TOP_FACE);
    expect(topFaceContested.openRules).toContain(OPEN_RULES.CRITICAL_MODIFIER);

    // Multi-source Evasion stacking: natural 1 still misses; face 2 holds for GM stacking ruling
    const multiNat1 = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [1], modifier: 1 },
      defense: { evasionSources: [{ source: 'cloak', value: 1 }, { source: 'stance', value: 1 }], parry: READY_PARRY }
    });
    expect(multiNat1).toMatchObject({ status: 'resolved', attackLanded: false, missReason: 'natural-1', parry: { stage: 'skipped', apCost: 0 } });

    const multiFace2 = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [2], modifier: 1 },
      defense: { evasionSources: [{ source: 'cloak', value: 1 }, { source: 'stance', value: 1 }], parry: READY_PARRY }
    });
    expect(multiFace2.status).toBe('open-gm-ruling');
    expect(multiFace2.evasion.value).toBeNull();
    expect(multiFace2.openRules).toContain(OPEN_RULES.EVASION_STACKING);

    // One positive + one zero source does NOT trigger stacking conflict
    const singlePositiveSource = evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [2], modifier: 1 },
      defense: { evasionSources: [{ source: 'cloak', value: 1 }, { source: 'ring', value: 0 }], parry: READY_PARRY }
    });
    expect(singlePositiveSource).toMatchObject({ status: 'resolved', attackLanded: false, missReason: 'evasion', evasion: { value: 1 } });
  });

  test('unresolved mitigation rules remain open and unapplied on both physical and non-physical hits', () => {
    for (const damageType of ['slicing', 'ember']) {
      const hit = evaluateEvasionBeforeParry({
        attack: { kind: 'ordinary', dice: { count: 1, sides: 8 }, faces: [5], modifier: 2, damageType },
        defense: { evasion: 1, parry: READY_PARRY }
      });
      expect(hit.damage.unmitigatedProposed).toBe(7);
      expect(hit.damage.mitigationApplied).toBe(false);
      expect(hit.openRules).toEqual(expect.arrayContaining([
        OPEN_RULES.PARRY_COMPARISON,
        OPEN_RULES.MITIGATION_ORDER,
        OPEN_RULES.EQUIPMENT_DR_NON_PHYSICAL,
        OPEN_RULES.CRITICAL_VS_SHIELD
      ]));
    }
  });

  test('input validation rejects malformed attacks and defenses', () => {
    expect(ATTACK_KINDS).toEqual(['ordinary', 'wizard', 'formula']);
    expect(() => validateAttack(null)).toThrow();
    expect(() => validateAttack({ kind: 'spell', dice: { count: 1, sides: 6 }, faces: [2] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 1, sides: 1 }, faces: [1] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 0, sides: 6 }, faces: [] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [7] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [3, 4] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [1, 2] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [6, 6] })).toThrow();
    expect(() => validateAttack({ kind: 'wizard', dice: { count: 1, sides: 6 }, faces: [6, 2] })).toThrow();
    expect(() => validateAttack({ kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [3], modifier: 1.5 })).toThrow();

    expect(() => validateDefense({ evasion: -1 })).toThrow();
    expect(() => validateDefense({ evasion: 1.5 })).toThrow();
    expect(() => validateDefense({ evasion: 1, evasionSources: [1] })).toThrow();
    expect(() => validateDefense({ evasionSources: [{ source: '', value: 1 }] })).toThrow();
    expect(() => validateDefense({ parry: { actionPoints: -1 } })).toThrow();
  });

  test('pure CommonJS require() works directly in Node without ESM helpers', () => {
    const cjs = require('../evasionBeforeParry');
    expect(cjs.RULE_ID).toBe(RULE_ID);
    const result = cjs.evaluateEvasionBeforeParry({
      attack: { kind: 'ordinary', dice: { count: 1, sides: 6 }, faces: [2], modifier: 1 },
      defense: { evasion: 1 }
    });
    expect(result.missReason).toBe('evasion');
    expect(result.parry.apCost).toBe(0);
  });
});
