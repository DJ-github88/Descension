import { BERSERKER_DATA } from '../../../../../data/classes/berserkerData';
import { missingHealthDisclosure, missingHealthDivisor, missingHealthFormula } from '../healthFormulaDisclosure';

const catalogue = require('../../../../../services/catalogueAbility.cjs');

const action = BERSERKER_DATA.spells.find(spell => spell.id === 'berserk_deaths_door_cleave');

describe('A35 signed Berserker missing-health action', () => {
  test('is an ordinary Berserker class action with the approved AP / 0 Mana price', () => {
    expect(action).toBeTruthy();
    expect(action.name).toBe("Death's Door Cleave");
    expect(action.damageConfig.formula).toBe('1d8 + caster_missing_health/4');
    expect(action.resourceCost).toMatchObject({ actionPoints: 1, mana: 0 });
    expect(action.resourceCost.resourceValues).toMatchObject({ mana: 0 });
    expect(BERSERKER_DATA.spellPools[1]).toContain(action.id);
  });

  test('compiles through the pinned catalogue route as authored-immediate:v3', () => {
    const compiled = catalogue.catalogueExecutable(action, 'berserker', {
      roomId: 'a35-test', definitionId: '00000000-0000-4000-8000-000000000000', definitionVersion: 1
    });
    expect(compiled.ok).toBe(true);
    expect(compiled.reason).toBeUndefined();
    expect(compiled.definition).toMatchObject({
      schemaVersion: 6,
      capability: 'authored-immediate:v3',
      resourceCost: { actionPoints: 1, mana: 0 },
      effect: { kind: 'damage', formula: '1d8 + caster_missing_health/4', damageTypes: ['slicing'] }
    });
  });

  test('tooltip names the caster base HP, the missing amount, temporary-HP exclusion and the price', () => {
    expect(missingHealthFormula(action)).toBe('1d8 + caster_missing_health/4');
    expect(missingHealthDivisor(action.damageConfig.formula)).toBe(4);
    const text = missingHealthDisclosure({ ...action, casterHealth: { current: 23, max: 40 } });
    expect(text).toContain('Current base HP 23/40');
    expect(text).toContain('missing 17 ÷ 4 = 4');
    expect(text).toContain('Temporary HP is excluded');
    expect(text).toContain('Approved cost: 1 AP · 0 Mana');
    expect(text).toContain('fresh approval with the same rolled faces');
    const second = missingHealthDisclosure({ ...action, casterHealth: { current: 19, max: 40 } });
    expect(second).toContain('missing 21 ÷ 4 = 5');
  });
});
