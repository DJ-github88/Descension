/**
 * B42 player-facing cast component feedback.
 *
 * Turns the shared spellMaterialPolicy results into the exact reason plus one
 * concrete next step for the caster. It never invents a different rule: material
 * availability comes from `evaluatePrivateHoldingsForMaterials` and verbal/somatic
 * decisions come from `checkVerbalSomaticRequirements`.
 */

import spellMaterialPolicy from './spellMaterialPolicy';

const VSM_COMPONENTS = spellMaterialPolicy.VSM_COMPONENTS;
const MAX_NAME = 120;

const text = (value, fallback = '') => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
const idToken = (value) => {
  if (value === undefined || value === null) return null;
  return text(String(value));
};

function normalizeMaterial(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const definitionId = idToken(raw.definitionId ?? raw.id);
  if (!definitionId) return null;
  if (typeof raw.consumeOnCast !== 'boolean') return null;
  const quantity = Number(raw.quantityPerCast);
  const quantityPerCast = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 100 ? quantity : 1;
  return {
    definitionId,
    name: text(raw.name, definitionId).slice(0, MAX_NAME),
    consumeOnCast: raw.consumeOnCast,
    quantityPerCast
  };
}

function materialList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    const normalized = normalizeMaterial(entry);
    if (!normalized || seen.has(normalized.definitionId)) continue;
    seen.add(normalized.definitionId);
    out.push(normalized);
  }
  return out;
}

/**
 * Reads explicit B42 linked materials from a spell/card/definition without
 * changing legacy GM-managed prose into an enforced requirement.
 */
export function materialsFromSpell(spell) {
  if (!spell || typeof spell !== 'object') return [];
  const candidates = [
    spell.resourceCost?.materials,
    spell.materials,
    spell.authoredDraft?.resourceCost?.materials,
    spell.catalogueSource?.record?.resourceCost?.materials
  ];
  for (const candidate of candidates) {
    const found = materialList(candidate);
    if (found.length) return found;
  }

  const refCandidates = [
    spell.resourceCost?.materialComponentRefs,
    spell.materialComponentRefs,
    spell.authoredDraft?.resourceCost?.materialComponentRefs,
    spell.catalogueSource?.record?.resourceCost?.materialComponentRefs,
    spell.resourceCost?.materialComponents,
    spell.materialComponents,
    spell.authoredDraft?.resourceCost?.materialComponents
  ];
  for (const candidate of refCandidates) {
    if (!Array.isArray(candidate)) continue;
    const explicit = candidate.filter((entry) => (
      entry && typeof entry === 'object' &&
      typeof entry.consumeOnCast === 'boolean' &&
      entry.modeDefaulted !== true
    ));
    const found = materialList(explicit);
    if (found.length) return found;
  }
  return [];
}

function materialNextStep(material, missing) {
  const name = text(missing?.name, material.name || 'the required material');
  const required = Number.isSafeInteger(missing?.required) ? missing.required : material.quantityPerCast;
  const available = Number.isSafeInteger(missing?.available) ? missing.available : 0;
  const consumeOnCast = typeof missing?.consumeOnCast === 'boolean' ? missing.consumeOnCast : material.consumeOnCast;
  const shortfall = Math.max(1, required - available);

  if (consumeOnCast === false) {
    return `Add ${shortfall === 1 ? 'one copy' : `${shortfall} copies`} of ${name} (the required reusable focus) to your private inventory or equip it, then reopen this confirmation. A reusable focus stays owned after the cast.`;
  }
  const amount = available > 0
    ? (shortfall === 1 ? 'one more' : `${shortfall} more`)
    : (shortfall === 1 ? 'one' : `${shortfall}`);
  return `Add ${amount} ${name} (the required consumed ingredient) to your private inventory (${required} required per cast, ${available} currently owned), then reopen this confirmation.`;
}

function verbalSomaticNextStep(code, reason) {
  if (code === 'verbal_component_blocked') {
    return 'Remove Silenced, then reopen this confirmation.';
  }
  if (code === 'somatic_component_blocked') {
    return 'Remove Bound Hands or free a casting hand, then reopen this confirmation.';
  }
  const both = /Silenced/i.test(reason) && /Bound Hands/i.test(reason);
  if (both) return 'Remove Silenced and Bound Hands (or free a casting hand), then reopen this confirmation.';
  return 'Remove the condition that blocks this spell’s verbal or somatic component, then reopen this confirmation.';
}

/**
 * Evaluates one spell against the actual B42 policy.
 *
 * @returns {{ok: boolean, blockers: Array, materials: Array, components: Array, hasRequirements: boolean}}
 */
export function buildSpellComponentFeedback({
  spell = null,
  materials = undefined,
  components = undefined,
  conditions = [],
  holdingsItems = [],
  equipment = null,
  stage = 'approval'
} = {}) {
  const definition = spell?.authoredDraft || spell || null;
  const materialSpecs = Array.isArray(materials) ? materialList(materials) : materialsFromSpell(spell);
  const componentList = components !== undefined
    ? spellMaterialPolicy.normalizeComponents(components)
    : spellMaterialPolicy.componentsOf(definition);
  const vsm = componentList.filter((component) => VSM_COMPONENTS.includes(component));

  const blockers = [];
  const materialResults = [];

  for (const material of materialSpecs) {
    const result = spellMaterialPolicy.evaluatePrivateHoldingsForMaterials({
      materials: [material],
      holdingsItems,
      equipment
    });
    materialResults.push({ material, result });
    if (result.ok) continue;
    const missing = result.missing || {};
    blockers.push({
      id: `material:${material.definitionId}`,
      kind: 'material',
      code: result.code || 'material_requirement_unmet',
      reason: result.reason || `Missing required material: ${material.name}.`,
      nextStep: materialNextStep(material, missing),
      definitionId: material.definitionId,
      name: material.name,
      consumeOnCast: material.consumeOnCast,
      required: Number.isSafeInteger(missing.required) ? missing.required : material.quantityPerCast,
      available: Number.isSafeInteger(missing.available) ? missing.available : 0
    });
  }

  if (vsm.length) {
    const check = spellMaterialPolicy.checkVerbalSomaticRequirements({
      components: componentList,
      definition,
      sourceToken: null,
      conditions,
      stage
    });
    if (!check.ok) {
      const code = check.code || 'component_requirement_unmet';
      blockers.push({
        id: `component:${code}`,
        kind: 'component',
        code,
        reason: check.reason || 'The spell’s verbal or somatic component requirement is not met.',
        nextStep: verbalSomaticNextStep(code, check.reason || ''),
        checked: check.checked || vsm
      });
    }
  }

  return {
    ok: blockers.length === 0,
    blockers,
    materials: materialResults,
    components: vsm,
    hasRequirements: materialSpecs.length > 0 || vsm.length > 0
  };
}

export default buildSpellComponentFeedback;
