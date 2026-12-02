'use strict';

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

const CREATURE_RECIPE = Object.freeze({
  id: 'ashfang-stalker',
  name: 'Ashfang Stalker',
  type: 'beast',
  size: 'medium',
  description: 'Custom ember-tainted predator used in X04 creature playtests.',
  stats: Object.freeze({
    maxHp: 45,
    currentHp: 45,
    maxMana: 12,
    currentMana: 12,
    maxActionPoints: 4,
    currentActionPoints: 4,
    armorClass: 13
  }),
  printedAttack: Object.freeze({
    id: 'raking-claw',
    name: 'Raking Claw',
    description: 'Vicious slicing rake within 10 ft.',
    icon: 'Slashing/Axe Slash',
    school: 'slicing',
    rangeType: 'melee',
    rangeDistance: 10,
    actionPoints: 1,
    mana: 0,
    formula: '1d8+2',
    damageType: 'direct',
    elementType: 'slicing'
  }),
  authoredAbility: Object.freeze({
    name: 'Cinder Lance',
    description: 'Hurls an ember lance up to 30 ft.',
    school: 'ember',
    castTimeType: 'IMMEDIATE',
    targetingType: 'single',
    rangeType: 'ranged',
    rangeDistance: 30,
    maxTargets: 1,
    targetRestrictions: Object.freeze(['any']),
    actionPoints: 2,
    mana: 3,
    damageType: 'direct',
    elementType: 'ember',
    formula: '1d6+2',
    resolution: 'DICE'
  })
});

function buildPrintedAttackRecord(id = CREATURE_RECIPE.printedAttack.id) {
  const p = CREATURE_RECIPE.printedAttack;
  return {
    id,
    name: p.name,
    description: p.description,
    icon: p.icon,
    spellType: 'ACTION',
    effectTypes: ['damage'],
    typeConfig: {
      school: p.school,
      icon: p.icon,
      tags: []
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: p.rangeType,
      rangeDistance: p.rangeDistance
    },
    resourceCost: {
      actionPoints: p.actionPoints,
      resourceTypes: [],
      resourceValues: {}
    },
    castingConfig: {
      actionPointCost: p.actionPoints,
      castingTime: 'action'
    },
    resolution: 'DICE',
    tags: [],
    damageConfig: {
      formula: p.formula,
      damageType: p.damageType,
      elementType: p.elementType
    }
  };
}

function buildAuthoredDraft() {
  const a = CREATURE_RECIPE.authoredAbility;
  return {
    name: a.name,
    description: a.description,
    spellType: 'ACTION',
    typeConfig: {
      castTimeType: a.castTimeType,
      school: a.school
    },
    effectTypes: ['damage'],
    targetingConfig: {
      targetingType: a.targetingType,
      rangeType: a.rangeType,
      rangeDistance: a.rangeDistance,
      maxTargets: a.maxTargets,
      targetRestrictions: clone(a.targetRestrictions)
    },
    resourceCost: {
      actionPoints: a.actionPoints,
      mana: a.mana
    },
    damageConfig: {
      damageType: a.damageType,
      elementType: a.elementType,
      formula: a.formula,
      resolution: a.resolution
    }
  };
}

function buildAuthoredAbilityAssociation(authoredDefinitionId) {
  const draft = buildAuthoredDraft();
  const record = {
    ...clone(draft),
    authoredDraft: clone(draft),
    authoredDefinitionId
  };
  return {
    schemaVersion: 1,
    record,
    librarySpellId: null
  };
}

function buildCreatureTemplate({
  id = CREATURE_RECIPE.id,
  name = CREATURE_RECIPE.name,
  authoredDefinitionId = null,
  printedAttackId = CREATURE_RECIPE.printedAttack.id
} = {}) {
  const stats = clone(CREATURE_RECIPE.stats);
  return {
    id,
    name,
    type: CREATURE_RECIPE.type,
    size: CREATURE_RECIPE.size,
    description: CREATURE_RECIPE.description,
    isCustom: true,
    stats,
    abilities: [buildPrintedAttackRecord(printedAttackId)],
    authoredAbility: authoredDefinitionId ? buildAuthoredAbilityAssociation(authoredDefinitionId) : null
  };
}

module.exports = {
  CREATURE_RECIPE,
  buildPrintedAttackRecord,
  buildAuthoredDraft,
  buildAuthoredAbilityAssociation,
  buildCreatureTemplate
};
