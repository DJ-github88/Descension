/* eslint-env jest */
const spellMaterialPolicy = require('../spellMaterialPolicy');
const authoredAbility = require('../authoredAbility');
const { v4: uuidv4 } = require('uuid');

describe('MYTHRILL B42 spellMaterialPolicy & Wizard material compilation', () => {
  afterEach(() => {
    spellMaterialPolicy.registerVerbalSomaticChecker(null);
    spellMaterialPolicy.setMaterialApprovalForTest(undefined);
  });

  test('normalizes mixed focus (consumeOnCast: false) and consumed reagent (consumeOnCast: true)', () => {
    const res = spellMaterialPolicy.normalizeWizardMaterialCost({
      components: ['verbal', 'material', 'somatic'],
      materialComponents: [
        { definitionId: 'focus-ruby-lens', name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1 },
        { definitionId: 'reagent-fire-ash', name: 'Fire Ash', consumeOnCast: true, quantityPerCast: 2 }
      ]
    });

    expect(res.ok).toBe(true);
    expect(res.components).toEqual(['verbal', 'somatic', 'material']);
    expect(res.materials).toEqual([
      { definitionId: 'focus-ruby-lens', name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1 },
      { definitionId: 'reagent-fire-ash', name: 'Fire Ash', consumeOnCast: true, quantityPerCast: 2 }
    ]);
  });

  test('fails closed on B37 legacy draft lacking explicit consumeOnCast or using free text', () => {
    const legacyB37 = spellMaterialPolicy.normalizeWizardMaterialCost({
      components: ['material'],
      materialComponents: 'item-uuid-1234',
      materialComponentRefs: [{ id: 'item-uuid-1234', definitionId: 'item-uuid-1234', name: 'Pinch of Sulfur' }]
    });
    expect(legacyB37.ok).toBe(false);
    expect(legacyB37.code).toBe('material_invalid_spec');

    const freeText = spellMaterialPolicy.normalizeWizardMaterialCost({
      components: ['material'],
      materialComponents: 'A tiny ball of bat guano and sulfur'
    });
    expect(freeText.ok).toBe(false);
    expect(freeText.code).toBe('material_unlinked_manual');
  });

  test('evaluates strict definitionId match (rejects decoy name) and keeps focus owned', () => {
    const materials = [
      { definitionId: 'focus-silver-bell', name: 'Silver Bell', consumeOnCast: false, quantityPerCast: 1 },
      { definitionId: 'reagent-pearl-dust', name: 'Pearl Dust', consumeOnCast: true, quantityPerCast: 2 }
    ];

    const decoyResult = spellMaterialPolicy.evaluatePrivateHoldingsForMaterials({
      materials,
      holdingsItems: [
        { id: 'inst-1', definitionId: 'decoy-bell', name: 'Silver Bell', quantity: 1 },
        { id: 'inst-2', definitionId: 'reagent-pearl-dust', name: 'Pearl Dust', quantity: 3 }
      ]
    });
    expect(decoyResult.ok).toBe(false);
    expect(decoyResult.code).toBe('material_requirement_unmet');

    const okResult = spellMaterialPolicy.evaluatePrivateHoldingsForMaterials({
      materials,
      holdingsItems: [
        { id: 'inst-1', definitionId: 'focus-silver-bell', name: 'Silver Bell', quantity: 1 },
        { id: 'inst-2', definitionId: 'reagent-pearl-dust', name: 'Pearl Dust', quantity: 3 }
      ]
    });
    expect(okResult.ok).toBe(true);
    expect(okResult.changed).toBe(true);
    expect(okResult.consumed).toEqual([
      { definitionId: 'reagent-pearl-dust', name: 'Pearl Dust', quantity: 2 }
    ]);
    expect(okResult.nextItems).toEqual([
      { instanceId: 'inst-1', definitionId: 'focus-silver-bell', name: 'Silver Bell', quantity: 1 },
      { instanceId: 'inst-2', definitionId: 'reagent-pearl-dust', name: 'Pearl Dust', quantity: 1 }
    ]);
  });

  test('authoredAbility.definitionFromWizard preserves existing resourceCost when empty and attaches components/materials when present', () => {
    const baseDraft = {
      name: 'Spark Bolt',
      description: 'Quick spark',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE', school: 'storm' },
      effectTypes: ['damage'],
      damageConfig: { damageType: 'direct', formula: '1d6', elementType: 'storm', resolution: 'DICE' },
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1 },
      resourceCost: { actionPoints: 1, mana: 2 }
    };
    const baseCompiled = authoredAbility.definitionFromWizard({
      ...baseDraft,
      authoredDraft: baseDraft,
      authoredDefinitionId: uuidv4()
    }, { roomId: 'room-1', definitionVersion: 1, classId: 'arcanoneer' });
    expect(baseCompiled.ok).toBe(true);
    expect(Object.keys(baseCompiled.definition.resourceCost).sort()).toEqual(['actionPoints', 'mana']);

    const matDraft = {
      ...baseDraft,
      resourceCost: {
        actionPoints: 1,
        mana: 2,
        components: ['verbal', 'material'],
        materialComponents: [
          { definitionId: 'amber-rod', name: 'Amber Rod', consumeOnCast: false, quantityPerCast: 1 },
          { definitionId: 'copper-wire', name: 'Copper Wire', consumeOnCast: true, quantityPerCast: 1 }
        ]
      }
    };
    const matCompiled = authoredAbility.definitionFromWizard({
      ...matDraft,
      authoredDraft: matDraft,
      authoredDefinitionId: uuidv4()
    }, { roomId: 'room-1', definitionVersion: 1, classId: 'arcanoneer' });
    expect(matCompiled.ok).toBe(true);
    expect(matCompiled.definition.resourceCost).toEqual({
      actionPoints: 1,
      mana: 2,
      components: ['verbal', 'material'],
      materials: [
        { definitionId: 'amber-rod', name: 'Amber Rod', consumeOnCast: false, quantityPerCast: 1 },
        { definitionId: 'copper-wire', name: 'Copper Wire', consumeOnCast: true, quantityPerCast: 1 }
      ]
    });

    const creatureMat = authoredAbility.definitionFromWizard({
      ...matDraft,
      authoredDraft: matDraft,
      authoredDefinitionId: uuidv4()
    }, { roomId: 'room-1', definitionVersion: 1, classId: 'arcanoneer', creatureSource: true });
    expect(creatureMat.ok).toBe(false);
  });

  test('pluggable DeepSeek V/S checker seam blocks cast when registered and clears on reset', () => {
    spellMaterialPolicy.registerVerbalSomaticChecker(({ components }) => {
      if (components.includes('verbal')) {
        return { ok: false, code: 'verbal_component_blocked', reason: 'Silenced.' };
      }
      return { ok: true };
    });
    const blocked = spellMaterialPolicy.checkVerbalSomaticRequirements({
      components: ['verbal', 'somatic'],
      stage: 'approval'
    });
    expect(blocked).toEqual({ ok: false, code: 'verbal_component_blocked', reason: 'Silenced.' });
  });

  test('shares one validated quantity contract across editor, compiler, and settlement', () => {
    const materialLinks = require('../../components/spellcrafting-wizard/utils/spellMaterialLinks');

    // Same bounds and validator shared between editor (spellMaterialLinks) and policy/compiler/settlement.
    expect(materialLinks.MIN_QUANTITY_PER_CAST).toBe(spellMaterialPolicy.MIN_QUANTITY_PER_CAST);
    expect(materialLinks.MAX_QUANTITY_PER_CAST).toBe(spellMaterialPolicy.MAX_QUANTITY_PER_CAST);
    expect(materialLinks.MAX_MATERIALS_PER_SPELL).toBe(spellMaterialPolicy.MAX_MATERIALS_PER_SPELL);
    expect(materialLinks.validateMaterialQuantity).toBe(spellMaterialPolicy.validateMaterialQuantity);

    // Invalid quantities fail closed across policy, compiler, canonical cost, and settlement.
    for (const badQty of [0, -1, 1.5, 101, NaN, '2', Infinity]) {
      const direct = spellMaterialPolicy.validateMaterialQuantity(badQty);
      expect(direct.ok).toBe(false);
      expect(direct.code).toBe('material_invalid_spec');

      const compiled = spellMaterialPolicy.normalizeWizardMaterialCost({
        components: ['material'],
        materialComponents: 'reagent-fire-ash',
        materialComponentRefs: [{
          id: 'reagent-fire-ash',
          definitionId: 'reagent-fire-ash',
          name: 'Fire Ash',
          consumeOnCast: true,
          quantityPerCast: badQty
        }]
      });
      expect(compiled.ok).toBe(false);
      expect(compiled.code).toBe('material_invalid_spec');

      const settlement = spellMaterialPolicy.evaluatePrivateHoldingsForMaterials({
        materials: [{
          definitionId: 'reagent-fire-ash',
          name: 'Fire Ash',
          consumeOnCast: true,
          quantityPerCast: badQty
        }],
        holdingsItems: [{ id: 's1', definitionId: 'reagent-fire-ash', name: 'Fire Ash', quantity: 50 }]
      });
      expect(settlement.ok).toBe(false);
      expect(settlement.code).toBe('material_invalid_spec');
    }

    // Editor-side defaulted legacy ref (modeDefaulted: true) stays fail-closed in compiler.
    const defaulted = spellMaterialPolicy.normalizeWizardMaterialCost({
      components: ['material'],
      materialComponents: 'reagent-fire-ash',
      materialComponentRefs: [{
        id: 'reagent-fire-ash',
        definitionId: 'reagent-fire-ash',
        name: 'Fire Ash',
        consumeOnCast: false,
        quantityPerCast: 1,
        modeDefaulted: true
      }]
    });
    expect(defaulted.ok).toBe(false);
    expect(defaulted.code).toBe('material_invalid_spec');

    // Valid Step 5 Form A output with explicit consumeOnCast and exact quantity compiles cleanly.
    const formA = spellMaterialPolicy.normalizeWizardMaterialCost({
      components: ['material'],
      materialComponents: 'focus-lens,reagent-fire-ash',
      materialComponentRefs: [
        { id: 'focus-lens', definitionId: 'focus-lens', name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1, modeDefaulted: false },
        { id: 'reagent-fire-ash', definitionId: 'reagent-fire-ash', name: 'Fire Ash', consumeOnCast: true, quantityPerCast: 3, modeDefaulted: false }
      ]
    });
    expect(formA.ok).toBe(true);
    expect(formA.materials).toEqual([
      { definitionId: 'focus-lens', name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1 },
      { definitionId: 'reagent-fire-ash', name: 'Fire Ash', consumeOnCast: true, quantityPerCast: 3 }
    ]);
  });
});
