/* global module */
/**
 * Shared Spell Component & Private Material Holdings Policy (MYTHRILL B42)
 *
 * Implements INT-40=D_MATERIAL_LINKED_ATOMIC alongside the approved V/S lane:
 * - Reusable Focus (`consumeOnCast: false`): owned in private holdings or non-broken equipment; stays owned.
 * - Consumed Ingredient (`consumeOnCast: true`): owned in private holdings; deducted atomically with AP/Mana/classPayment/effects.
 * - One validated quantity contract (`MIN_QUANTITY_PER_CAST..MAX_QUANTITY_PER_CAST`, `validateMaterialQuantity`,
 *   `normalizeMaterialQuantity`) shared across editor, compiler, and settlement.
 * - Approved V/S checker seam (`registerVerbalSomaticChecker`, `checkVerbalSomaticRequirements`).
 *
 * Pure CommonJS with zero ES6 object/array spread syntax so both Node and CRA webpack CJS builds load cleanly.
 */

var CONTRACT = 'spell-components:v1';
var CONTRACT_VERSION = CONTRACT;
var INVENTORY_CONTRACT_VERSION = 'private-inventory-holdings:v1';

var VERBAL = 'verbal';
var SOMATIC = 'somatic';
var MATERIAL = 'material';
var COMPONENT_ORDER = Object.freeze([VERBAL, SOMATIC, MATERIAL]);
var COMPONENT_KINDS = COMPONENT_ORDER;
var VSM_COMPONENTS = Object.freeze([VERBAL, SOMATIC]);
var COMPONENT_ALIASES = Object.freeze({
  v: VERBAL,
  verbal: VERBAL,
  s: SOMATIC,
  somatic: SOMATIC,
  m: MATERIAL,
  material: MATERIAL
});

var SILENCED_KEYS = Object.freeze(['silenced', 'silence', 'gagged', 'gag', 'muted']);
var BOUND_HANDS_KEYS = Object.freeze(['boundhands', 'boundarms', 'handsbound', 'handsboundtogether', 'handstied']);
var SILENCED_REASON = 'Silenced: the caster cannot speak, so a spell with a verbal component cannot be cast.';
var BOUND_HANDS_REASON = 'Bound Hands: the caster cannot form the required gestures, so a spell with a somatic component cannot be cast.';
var CHECKER_ERROR = 'The verbal/somatic checker did not return a decision. Nothing was cast, paid or applied.';

var INT40_POLICY = Object.freeze({
  rulingId: 'INT-40',
  mode: 'D_MATERIAL_LINKED_ATOMIC',
  focusRule: 'reusable_when_consumeOnCast_false',
  ingredientRule: 'consume_in_ap_mana_class_effect_commit_idempotent',
  creatorApproval: Object.freeze({
    reference: 'INT-40=D_MATERIAL_LINKED_ATOMIC',
    scope: 'linked_material_components_and_private_holdings'
  })
});

var MAX_MATERIALS_PER_SPELL = 8;
var MIN_QUANTITY_PER_CAST = 1;
var MAX_QUANTITY_PER_CAST = 100;
var MAX_COMPONENT_TEXT_LENGTH = 500;
var MATERIAL_ENTRY_KEYS = Object.freeze(['definitionId', 'name', 'consumeOnCast', 'quantityPerCast']);
var RESOURCE_COST_KEYS = Object.freeze(['actionPoints', 'mana', 'components', 'materials']);

var MATERIAL_REFUSAL_CODES = Object.freeze([
  'material_requirement_unmet',
  'material_invalid_spec',
  'material_unlinked_manual',
  'verbal_component_blocked',
  'somatic_component_blocked',
  'component_requirement_unmet'
]);

var testMaterialApprovalOverride = undefined;
var activeChecker = null;

function setMaterialApprovalForTest(override) {
  testMaterialApprovalOverride = override;
}

function isMaterialExecutionApproved() {
  if (testMaterialApprovalOverride !== undefined) {
    return Boolean(testMaterialApprovalOverride);
  }
  return Boolean(
    INT40_POLICY.creatorApproval &&
    typeof INT40_POLICY.creatorApproval.reference === 'string' &&
    INT40_POLICY.creatorApproval.reference.trim().length > 0
  );
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  var proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function own(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

function normalizeToken(value) {
  return String(value === undefined || value === null ? '' : value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeIdToken(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  var trimmed = String(raw).trim();
  if (!trimmed || trimmed.length > 128 || /\s/.test(trimmed)) return null;
  return trimmed;
}

function getOwnedItemDefinitionId(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.definitionId !== undefined && item.definitionId !== null) {
    return normalizeIdToken(item.definitionId);
  }
  if (item.originalItemStoreId !== undefined && item.originalItemStoreId !== null) {
    return normalizeIdToken(item.originalItemStoreId);
  }
  if (item.originalItemId !== undefined && item.originalItemId !== null) {
    return normalizeIdToken(item.originalItemId);
  }
  return normalizeIdToken(item.id);
}

function isItemBroken(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.broken === true) return true;
  if (item.durability === 0) return true;
  if (typeof item.durability === 'string' && item.durability.trim().toLowerCase() === 'broken') return true;
  return false;
}

/**
 * Single validated quantity contract shared across editor, compiler, and settlement.
 * Strict mode (default) requires a safe integer in [MIN_QUANTITY_PER_CAST, MAX_QUANTITY_PER_CAST].
 * Editor inputs may opt into `allowNumericString: true` to validate base-10 integer strings.
 */
function validateMaterialQuantity(raw, options) {
  var opts = options && typeof options === 'object' ? options : {};
  var label = typeof opts.label === 'string' && opts.label ? 'Material "' + opts.label + '" quantityPerCast' : 'Material quantityPerCast';
  if (raw === undefined || raw === null) {
    if (opts.allowDefault === true) {
      return { ok: true, quantity: MIN_QUANTITY_PER_CAST };
    }
    return {
      ok: false,
      code: 'material_invalid_spec',
      reason: label + ' must be a whole number from ' + MIN_QUANTITY_PER_CAST + ' to ' + MAX_QUANTITY_PER_CAST + '.'
    };
  }
  var parsed = raw;
  if (opts.allowNumericString === true && typeof raw === 'string') {
    var trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        code: 'material_invalid_spec',
        reason: label + ' must be a whole number from ' + MIN_QUANTITY_PER_CAST + ' to ' + MAX_QUANTITY_PER_CAST + '.'
      };
    }
    parsed = Number(trimmed);
  }
  if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed) || parsed < MIN_QUANTITY_PER_CAST || parsed > MAX_QUANTITY_PER_CAST) {
    return {
      ok: false,
      code: 'material_invalid_spec',
      reason: label + ' must be a whole number from ' + MIN_QUANTITY_PER_CAST + ' to ' + MAX_QUANTITY_PER_CAST + '.'
    };
  }
  return { ok: true, quantity: parsed };
}

/**
 * Normalizes an editor-side quantity input into the shared [MIN_QUANTITY_PER_CAST, MAX_QUANTITY_PER_CAST]
 * integer range using the same contract bounds.
 */
function normalizeMaterialQuantity(raw) {
  var checked = validateMaterialQuantity(raw, { allowNumericString: true });
  if (checked.ok) return checked.quantity;
  var parsed = typeof raw === 'string' && raw.trim() !== '' ? Number(raw.trim()) : raw;
  if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed)) {
    return MIN_QUANTITY_PER_CAST;
  }
  if (parsed < MIN_QUANTITY_PER_CAST) return MIN_QUANTITY_PER_CAST;
  if (parsed > MAX_QUANTITY_PER_CAST) return MAX_QUANTITY_PER_CAST;
  return parsed;
}

function normalizeComponents(value) {
  var found = [];
  var add = function (raw) {
    var mapped = COMPONENT_ALIASES[normalizeToken(raw)];
    if (mapped && found.indexOf(mapped) === -1) { found.push(mapped); }
  };
  if (Array.isArray(value)) {
    value.forEach(add);
  } else if (typeof value === 'string') {
    value.split(/[,;/|]+/).forEach(add);
  } else if (value && typeof value === 'object') {
    Object.keys(value).forEach(function (key) {
      var flag = value[key];
      if (flag === true || flag === 1 || flag === 'true') { add(key); }
    });
  }
  return COMPONENT_ORDER.filter(function (component) { return found.indexOf(component) !== -1; });
}

function componentsOf(definition) {
  if (!definition || typeof definition !== 'object') { return []; }
  var cost = definition.resourceCost && typeof definition.resourceCost === 'object' ? definition.resourceCost : null;
  if (cost && cost.components !== undefined) { return normalizeComponents(cost.components); }
  var ownComps = normalizeComponents(definition.components);
  if (ownComps.length) { return ownComps; }
  var record = definition.catalogueSource && definition.catalogueSource.record;
  if (record && typeof record === 'object') {
    var sourceCost = record.resourceCost && typeof record.resourceCost === 'object' ? record.resourceCost : null;
    if (sourceCost && sourceCost.components !== undefined) { return normalizeComponents(sourceCost.components); }
    return normalizeComponents(record.components);
  }
  return [];
}

/** Strict canonical list for definitions: unique, known, in canonical order. */
function validComponents(value) {
  if (value === undefined || value === null) { return { ok: true, components: [] }; }
  if (Array.isArray(value) && value.length === 0) { return { ok: true, components: [] }; }
  if (!Array.isArray(value) || value.length > COMPONENT_ORDER.length) {
    return { ok: false, code: 'UNSUPPORTED_SHAPE', reason: 'resourceCost.components must be an array of unique verbal/somatic/material components.' };
  }
  var seen = {};
  for (var i = 0; i < value.length; i += 1) {
    var c = value[i];
    if (COMPONENT_ORDER.indexOf(c) === -1 || own(seen, c)) {
      return { ok: false, code: 'UNSUPPORTED_SHAPE', reason: 'resourceCost.components must be a unique subset of verbal, somatic and material.' };
    }
    seen[c] = true;
  }
  return {
    ok: true,
    components: COMPONENT_ORDER.filter(function (component) { return value.indexOf(component) !== -1; })
  };
}

function buildRefMap(rawRefs) {
  var map = {};
  if (rawRefs === undefined || rawRefs === null) {
    return { ok: true, map: map };
  }
  if (!Array.isArray(rawRefs)) {
    return { ok: false, code: 'material_invalid_spec', reason: 'resourceCost.materialComponentRefs must be an array.' };
  }
  for (var i = 0; i < rawRefs.length; i += 1) {
    var raw = rawRefs[i];
    if (!isPlainObject(raw)) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Each materialComponentRefs entry must be an object.' };
    }
    var rawDefId = raw.definitionId !== undefined ? raw.definitionId : raw.id;
    var defId = normalizeIdToken(rawDefId);
    if (!defId) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Each materialComponentRefs entry requires a valid non-whitespace definitionId.' };
    }
    if (own(map, defId)) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Duplicate materialComponentRefs entry for definitionId "' + defId + '".' };
    }
    map[defId] = raw;
  }
  return { ok: true, map: map };
}

function buildCanonicalMaterialEntry(defId, primaryEntry, refEntry) {
  var src = primaryEntry || {};
  var ref = refEntry || {};

  var name = null;
  if (src.name !== undefined) {
    if (typeof src.name !== 'string' || !src.name.trim() || src.name.trim().length > 120) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material name for "' + defId + '" must be 1..120 non-whitespace characters.' };
    }
    name = src.name.trim();
  } else if (ref.name !== undefined) {
    if (typeof ref.name !== 'string' || !ref.name.trim() || ref.name.trim().length > 120) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material name for "' + defId + '" must be 1..120 non-whitespace characters.' };
    }
    name = ref.name.trim();
  } else {
    name = 'Linked material item';
  }

  var srcExplicit = own(src, 'consumeOnCast') && src.modeDefaulted !== true;
  var refExplicit = own(ref, 'consumeOnCast') && ref.modeDefaulted !== true;
  if (srcExplicit && refExplicit && src.consumeOnCast !== ref.consumeOnCast) {
    return { ok: false, code: 'material_invalid_spec', reason: 'Conflicting consumeOnCast flags for material "' + name + '".' };
  }
  var consumeOnCast = srcExplicit ? src.consumeOnCast : (refExplicit ? ref.consumeOnCast : undefined);
  if (typeof consumeOnCast !== 'boolean') {
    return {
      ok: false,
      code: 'material_invalid_spec',
      reason: 'Linked material "' + name + '" must explicitly declare consumeOnCast (true for consumed ingredient, false for reusable focus).'
    };
  }

  var hasSrcQty = own(src, 'quantityPerCast');
  var hasRefQty = own(ref, 'quantityPerCast');
  if (hasSrcQty && hasRefQty && src.quantityPerCast !== ref.quantityPerCast) {
    return { ok: false, code: 'material_invalid_spec', reason: 'Conflicting quantityPerCast values for material "' + name + '".' };
  }
  var rawQty = hasSrcQty ? src.quantityPerCast : (hasRefQty ? ref.quantityPerCast : undefined);
  var qtyCheck = validateMaterialQuantity(rawQty, { allowDefault: true, label: name });
  if (!qtyCheck.ok) {
    return qtyCheck;
  }

  return {
    ok: true,
    entry: {
      definitionId: defId,
      name: name,
      consumeOnCast: consumeOnCast,
      quantityPerCast: qtyCheck.quantity
    }
  };
}

function normalizeWizardMaterialCost(cost) {
  if (!cost || typeof cost !== 'object' || Array.isArray(cost)) {
    return { ok: false, code: 'material_invalid_spec', reason: 'resourceCost must be an object.' };
  }

  var textKeys = ['verbalText', 'somaticText', 'materialText'];
  for (var ti = 0; ti < textKeys.length; ti += 1) {
    var tk = textKeys[ti];
    if (cost[tk] !== undefined && cost[tk] !== null) {
      if (typeof cost[tk] !== 'string' || cost[tk].length > MAX_COMPONENT_TEXT_LENGTH) {
        return { ok: false, code: 'material_invalid_spec', reason: tk + ' must be a string up to ' + MAX_COMPONENT_TEXT_LENGTH + ' characters.' };
      }
    }
  }

  var explicitComponents = false;
  var componentSet = {};
  if (cost.components !== undefined && cost.components !== null) {
    if (!Array.isArray(cost.components)) {
      return { ok: false, code: 'material_invalid_spec', reason: 'resourceCost.components must be an array.' };
    }
    explicitComponents = true;
    for (var ci = 0; ci < cost.components.length; ci += 1) {
      var comp = cost.components[ci];
      if (typeof comp !== 'string' || COMPONENT_KINDS.indexOf(comp) === -1) {
        return { ok: false, code: 'material_invalid_spec', reason: 'Unsupported spell component "' + String(comp) + '".' };
      }
      if (own(componentSet, comp)) {
        return { ok: false, code: 'material_invalid_spec', reason: 'Duplicate spell component "' + comp + '".' };
      }
      componentSet[comp] = true;
    }
  }

  var refRes = buildRefMap(cost.materialComponentRefs);
  if (!refRes.ok) return refRes;
  var refMap = refRes.map;

  var rawMc = cost.materialComponents;
  var materials = [];
  var seenDefIds = {};
  var hasRawMc = rawMc !== undefined && rawMc !== null && rawMc !== '';

  if (hasRawMc) {
    if (typeof rawMc === 'string') {
      var parts = rawMc.split(',');
      var tokens = [];
      for (var pi = 0; pi < parts.length; pi += 1) {
        var trimmed = parts[pi].trim();
        if (trimmed) tokens.push(trimmed);
      }
      if (tokens.length === 0) {
        return { ok: false, code: 'material_unlinked_manual', reason: 'Material component requires a linked item definitionId.' };
      }
      for (var k = 0; k < tokens.length; k += 1) {
        var tok = tokens[k];
        if (/\s/.test(tok)) {
          return { ok: false, code: 'material_unlinked_manual', reason: 'Free-text material component prose without a linked item definitionId stays GM-manual.' };
        }
        var defToken = normalizeIdToken(tok);
        if (!defToken) {
          return { ok: false, code: 'material_invalid_spec', reason: 'Invalid linked material definitionId.' };
        }
        if (own(seenDefIds, defToken)) {
          return { ok: false, code: 'material_invalid_spec', reason: 'Duplicate linked material definitionId "' + defToken + '".' };
        }
        seenDefIds[defToken] = true;
        var builtFromStr = buildCanonicalMaterialEntry(defToken, null, refMap[defToken] || null);
        if (!builtFromStr.ok) return builtFromStr;
        materials.push(builtFromStr.entry);
      }
    } else if (Array.isArray(rawMc)) {
      for (var ai = 0; ai < rawMc.length; ai += 1) {
        var elem = rawMc[ai];
        if (typeof elem === 'string') {
          var elemTrimmed = elem.trim();
          if (!elemTrimmed) {
            return { ok: false, code: 'material_invalid_spec', reason: 'Empty material component entry is not allowed.' };
          }
          if (/\s/.test(elemTrimmed)) {
            return { ok: false, code: 'material_unlinked_manual', reason: 'Free-text material component prose without a linked item definitionId stays GM-manual.' };
          }
          var strDefId = normalizeIdToken(elemTrimmed);
          if (!strDefId) {
            return { ok: false, code: 'material_invalid_spec', reason: 'Invalid linked material definitionId.' };
          }
          if (own(seenDefIds, strDefId)) {
            return { ok: false, code: 'material_invalid_spec', reason: 'Duplicate linked material definitionId "' + strDefId + '".' };
          }
          seenDefIds[strDefId] = true;
          var builtArrStr = buildCanonicalMaterialEntry(strDefId, null, refMap[strDefId] || null);
          if (!builtArrStr.ok) return builtArrStr;
          materials.push(builtArrStr.entry);
        } else if (isPlainObject(elem)) {
          var objRawId = elem.definitionId !== undefined ? elem.definitionId : elem.id;
          var objDefId = normalizeIdToken(objRawId);
          if (!objDefId) {
            return { ok: false, code: 'material_invalid_spec', reason: 'Each structured materialComponents entry requires a valid definitionId.' };
          }
          if (own(seenDefIds, objDefId)) {
            return { ok: false, code: 'material_invalid_spec', reason: 'Duplicate linked material definitionId "' + objDefId + '".' };
          }
          seenDefIds[objDefId] = true;
          var builtArrObj = buildCanonicalMaterialEntry(objDefId, elem, refMap[objDefId] || null);
          if (!builtArrObj.ok) return builtArrObj;
          materials.push(builtArrObj.entry);
        } else {
          return { ok: false, code: 'material_invalid_spec', reason: 'Unsupported entry type in resourceCost.materialComponents.' };
        }
      }
    } else {
      return { ok: false, code: 'material_invalid_spec', reason: 'resourceCost.materialComponents must be an ID string or array.' };
    }
  }

  if (materials.length > MAX_MATERIALS_PER_SPELL) {
    return {
      ok: false,
      code: 'material_invalid_spec',
      reason: 'At most ' + MAX_MATERIALS_PER_SPELL + ' linked material items are supported per spell.'
    };
  }

  var refKeys = Object.keys(refMap);
  if (materials.length === 0 && refKeys.length > 0) {
    return { ok: false, code: 'material_invalid_spec', reason: 'resourceCost.materialComponentRefs requires matching materialComponents.' };
  }
  for (var ri = 0; ri < refKeys.length; ri += 1) {
    if (!own(seenDefIds, refKeys[ri])) {
      return { ok: false, code: 'material_invalid_spec', reason: 'resourceCost.materialComponentRefs contains unlinked entry "' + refKeys[ri] + '".' };
    }
  }

  if (componentSet.material === true && materials.length === 0) {
    return {
      ok: false,
      code: 'material_unlinked_manual',
      reason: 'Material component requires at least one linked item definition (free-text material requirements stay GM-manual).'
    };
  }

  if (materials.length > 0) {
    if (explicitComponents && componentSet.material !== true) {
      return {
        ok: false,
        code: 'material_invalid_spec',
        reason: 'resourceCost.components must include "material" when materialComponents are linked.'
      };
    }
    componentSet.material = true;
  }

  var canonicalComponents = [];
  for (var ord = 0; ord < COMPONENT_KINDS.length; ord += 1) {
    var ck = COMPONENT_KINDS[ord];
    if (componentSet[ck] === true) {
      canonicalComponents.push(ck);
    }
  }

  if (materials.length > 0 && !isMaterialExecutionApproved()) {
    return {
      ok: false,
      code: 'material_unlinked_manual',
      reason: 'Spell material execution is currently disabled by policy.'
    };
  }

  return {
    ok: true,
    components: canonicalComponents.length > 0 ? canonicalComponents : null,
    materials: materials.length > 0 ? materials : null
  };
}

function validateMaterialSnapshotShape(materials) {
  if (!Array.isArray(materials) || materials.length < 1 || materials.length > MAX_MATERIALS_PER_SPELL) {
    return { ok: false, code: 'material_invalid_spec', reason: 'Materials list must contain 1..' + MAX_MATERIALS_PER_SPELL + ' entries.' };
  }
  var seen = {};
  for (var i = 0; i < materials.length; i += 1) {
    var entry = materials[i];
    if (!isPlainObject(entry)) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material entry must be a plain object.' };
    }
    var keys = Object.keys(entry);
    if (keys.length !== MATERIAL_ENTRY_KEYS.length) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material entry has unexpected or missing keys.' };
    }
    for (var ki = 0; ki < MATERIAL_ENTRY_KEYS.length; ki += 1) {
      if (!own(entry, MATERIAL_ENTRY_KEYS[ki])) {
        return { ok: false, code: 'material_invalid_spec', reason: 'Material entry is missing "' + MATERIAL_ENTRY_KEYS[ki] + '".' };
      }
    }
    var defId = normalizeIdToken(entry.definitionId);
    if (!defId || own(seen, defId)) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material definitionId must be a unique non-whitespace token.' };
    }
    seen[defId] = true;
    if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim() !== entry.name || entry.name.length > 120) {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material name must be a trimmed string (1..120 chars).' };
    }
    if (typeof entry.consumeOnCast !== 'boolean') {
      return { ok: false, code: 'material_invalid_spec', reason: 'Material consumeOnCast must be a boolean.' };
    }
    var qtyCheck = validateMaterialQuantity(entry.quantityPerCast, { allowDefault: false, label: entry.name });
    if (!qtyCheck.ok) {
      return qtyCheck;
    }
  }
  return { ok: true };
}

function validateCanonicalResourceCost(resourceCost) {
  if (!isPlainObject(resourceCost)) {
    return { ok: false, code: 'invalid_definition', reason: 'resourceCost must be a plain object.' };
  }
  var keys = Object.keys(resourceCost);
  for (var i = 0; i < keys.length; i += 1) {
    if (RESOURCE_COST_KEYS.indexOf(keys[i]) === -1) {
      return { ok: false, code: 'invalid_definition', reason: 'Unexpected resourceCost key: ' + keys[i] };
    }
  }
  if (!Number.isSafeInteger(resourceCost.actionPoints) || resourceCost.actionPoints < 0 || resourceCost.actionPoints > 20) {
    return { ok: false, code: 'invalid_definition', reason: 'Invalid actionPoints in resourceCost.' };
  }
  if (!Number.isSafeInteger(resourceCost.mana) || resourceCost.mana < 0 || resourceCost.mana > 10000) {
    return { ok: false, code: 'invalid_definition', reason: 'Invalid mana in resourceCost.' };
  }

  var hasMaterialComp = false;
  if (own(resourceCost, 'components')) {
    if (!Array.isArray(resourceCost.components) || resourceCost.components.length === 0) {
      return { ok: false, code: 'invalid_definition', reason: 'resourceCost.components must be a non-empty array when present.' };
    }
    var lastIdx = -1;
    var seenComp = {};
    for (var ci = 0; ci < resourceCost.components.length; ci += 1) {
      var c = resourceCost.components[ci];
      var ordIdx = COMPONENT_KINDS.indexOf(c);
      if (ordIdx === -1 || own(seenComp, c) || ordIdx <= lastIdx) {
        return { ok: false, code: 'invalid_definition', reason: 'resourceCost.components must be unique and canonically ordered.' };
      }
      seenComp[c] = true;
      lastIdx = ordIdx;
      if (c === 'material') hasMaterialComp = true;
    }
  }

  if (own(resourceCost, 'materials')) {
    if (!hasMaterialComp) {
      return { ok: false, code: 'invalid_definition', reason: 'resourceCost.materials requires "material" in resourceCost.components.' };
    }
    var matCheck = validateMaterialSnapshotShape(resourceCost.materials);
    if (!matCheck.ok) return matCheck;
  } else if (hasMaterialComp) {
    return { ok: false, code: 'invalid_definition', reason: 'resourceCost.components with "material" requires resourceCost.materials.' };
  }

  return { ok: true };
}

function cloneItems(items) {
  var out = [];
  if (!Array.isArray(items)) return out;
  for (var i = 0; i < items.length; i += 1) {
    var item = items[i];
    if (!item || typeof item !== 'object') continue;
    var cloned = {
      instanceId: String(item.instanceId || item.id || ''),
      definitionId: getOwnedItemDefinitionId(item),
      name: typeof item.name === 'string' ? item.name : '',
      quantity: Number(item.quantity !== undefined && item.quantity !== null ? item.quantity : 1)
    };
    if (isItemBroken(item)) {
      cloned.broken = true;
    }
    out.push(cloned);
  }
  return out;
}

function evaluatePrivateHoldingsForMaterials(params) {
  var materials = params && params.materials;
  var holdingsItems = params && params.holdingsItems;
  var equipment = params && params.equipment;

  if (!Array.isArray(materials) || materials.length === 0) {
    return {
      ok: true,
      checked: [],
      consumed: [],
      deductions: [],
      nextItems: cloneItems(holdingsItems),
      changed: false
    };
  }

  var shape = validateMaterialSnapshotShape(materials);
  if (!shape.ok) return shape;

  var working = cloneItems(holdingsItems).filter(function (entry) {
    return entry.instanceId && entry.definitionId && Number.isSafeInteger(entry.quantity) && entry.quantity > 0;
  });
  working.sort(function (a, b) {
    return a.instanceId < b.instanceId ? -1 : (a.instanceId > b.instanceId ? 1 : 0);
  });

  var workingInstanceIds = {};
  for (var wi = 0; wi < working.length; wi += 1) {
    workingInstanceIds[working[wi].instanceId] = true;
  }

  var equippedEntries = [];
  if (equipment && typeof equipment === 'object') {
    var eqValues = Object.values(equipment);
    for (var ei = 0; ei < eqValues.length; ei += 1) {
      var slotVal = eqValues[ei];
      if (!slotVal || typeof slotVal !== 'object') continue;
      if (slotVal.isEquipped === false || isItemBroken(slotVal)) continue;
      var eqDefId = getOwnedItemDefinitionId(slotVal);
      if (!eqDefId) continue;
      var eqInstId = normalizeIdToken(slotVal.instanceId || slotVal.id);
      if (eqInstId && workingInstanceIds[eqInstId]) continue;
      var eqQty = slotVal.quantity === undefined || slotVal.quantity === null ? 1 : Number(slotVal.quantity);
      if (!Number.isSafeInteger(eqQty) || eqQty < 1) continue;
      equippedEntries.push({ definitionId: eqDefId, quantity: eqQty });
    }
  }

  var checked = [];
  var consumed = [];
  var deductions = [];
  var changed = false;

  for (var mi = 0; mi < materials.length; mi += 1) {
    var req = materials[mi];
    if (req.consumeOnCast === false) {
      var focusAvailable = 0;
      for (var hfi = 0; hfi < working.length; hfi += 1) {
        if (!working[hfi].broken && working[hfi].definitionId === req.definitionId) {
          focusAvailable += working[hfi].quantity;
        }
      }
      for (var efi = 0; efi < equippedEntries.length; efi += 1) {
        if (equippedEntries[efi].definitionId === req.definitionId) {
          focusAvailable += equippedEntries[efi].quantity;
        }
      }
      if (focusAvailable < req.quantityPerCast) {
        return {
          ok: false,
          code: 'material_requirement_unmet',
          reason: 'Missing required focus: ' + req.name + (req.quantityPerCast > 1 ? ' (×' + req.quantityPerCast + ')' : '') + '.',
          missing: {
            definitionId: req.definitionId,
            name: req.name,
            required: req.quantityPerCast,
            available: focusAvailable,
            consumeOnCast: false
          }
        };
      }
      checked.push({
        definitionId: req.definitionId,
        name: req.name,
        consumeOnCast: false,
        quantityPerCast: req.quantityPerCast,
        availableBefore: focusAvailable
      });
      continue;
    }

    var matchingIndices = [];
    var ingredientAvailable = 0;
    for (var hi = 0; hi < working.length; hi += 1) {
      if (working[hi].definitionId === req.definitionId && working[hi].quantity > 0) {
        matchingIndices.push(hi);
        ingredientAvailable += working[hi].quantity;
      }
    }
    if (ingredientAvailable < req.quantityPerCast) {
      return {
        ok: false,
        code: 'material_requirement_unmet',
        reason: 'Missing required reagent: ' + req.name + ' (×' + req.quantityPerCast + ').',
        missing: {
          definitionId: req.definitionId,
          name: req.name,
          required: req.quantityPerCast,
          available: ingredientAvailable,
          consumeOnCast: true
        }
      };
    }

    var remaining = req.quantityPerCast;
    for (var idx = 0; idx < matchingIndices.length && remaining > 0; idx += 1) {
      var stack = working[matchingIndices[idx]];
      var beforeQty = stack.quantity;
      var deduct = Math.min(beforeQty, remaining);
      stack.quantity = beforeQty - deduct;
      remaining -= deduct;
      changed = true;
      deductions.push({
        instanceId: stack.instanceId,
        definitionId: req.definitionId,
        name: req.name,
        deducted: deduct,
        beforeQuantity: beforeQty,
        afterQuantity: stack.quantity
      });
    }

    checked.push({
      definitionId: req.definitionId,
      name: req.name,
      consumeOnCast: true,
      quantityPerCast: req.quantityPerCast,
      availableBefore: ingredientAvailable
    });
    consumed.push({
      definitionId: req.definitionId,
      name: req.name,
      quantity: req.quantityPerCast
    });
  }

  var nextItems = working.filter(function (entry) {
    return entry.quantity > 0;
  });

  return {
    ok: true,
    checked: checked,
    consumed: consumed,
    deductions: deductions,
    nextItems: nextItems,
    changed: changed
  };
}

function conditionNames(conditions) {
  var names = new Set();
  var add = function (value) {
    var token = normalizeToken(value);
    if (token) { names.add(token); }
  };
  var visit = function (value, depth) {
    if (!value || depth > 5) { return; }
    if (Array.isArray(value)) {
      value.forEach(function (item) { visit(item, depth + 1); });
      return;
    }
    if (typeof value !== 'object') { return; }
    ['id', 'conditionKey', 'name', 'originalName', 'condition', 'controlType'].forEach(function (key) {
      if (typeof value[key] === 'string') { add(value[key]); }
    });
    ['effects', 'effect', 'config', 'condition', 'statusEffects', 'debuffs', 'buffs'].forEach(function (key) {
      if (value[key] !== undefined) { visit(value[key], depth + 1); }
    });
  };
  visit(conditions, 0);
  return names;
}

function hasAny(names, keys) {
  return keys.some(function (key) { return names.has(key); });
}

function checkVerbalSomatic(input) {
  var p = input || {};
  var required = normalizeComponents(p.components).filter(function (component) {
    return VSM_COMPONENTS.indexOf(component) !== -1;
  });
  if (!required.length) { return { ok: true, checked: [] }; }
  var names = conditionNames(p.conditions);
  var reasons = [];
  var code = null;
  if (required.indexOf(VERBAL) !== -1 && hasAny(names, SILENCED_KEYS)) {
    reasons.push(SILENCED_REASON);
    code = 'verbal_component_blocked';
  }
  if (required.indexOf(SOMATIC) !== -1 && hasAny(names, BOUND_HANDS_KEYS)) {
    reasons.push(BOUND_HANDS_REASON);
    if (!code) { code = 'somatic_component_blocked'; }
  }
  if (!reasons.length) { return { ok: true, checked: required }; }
  return {
    ok: false,
    code: reasons.length > 1 ? 'component_requirement_unmet' : code,
    reason: reasons.join(' '),
    checked: required
  };
}

function advisoryChecker(input) {
  var p = input || {};
  var checked = normalizeComponents(p.components).filter(function (component) {
    return VSM_COMPONENTS.indexOf(component) !== -1;
  });
  return { ok: true, checked: checked, advisory: true };
}

function defaultVerbalSomaticChecker(input) {
  return checkVerbalSomatic(input);
}

function registerVerbalSomaticChecker(checker) {
  if (checker === null || checker === undefined) {
    activeChecker = defaultVerbalSomaticChecker;
    return activeChecker;
  }
  if (typeof checker !== 'function') {
    throw Error('registerVerbalSomaticChecker requires a function.');
  }
  activeChecker = checker;
  return checker;
}

function clearVerbalSomaticChecker() {
  activeChecker = null;
}

function checkVerbalSomaticRequirements(input) {
  var p = input || {};
  var components = p.components !== undefined
    ? normalizeComponents(p.components)
    : componentsOf(p.definition);
  var sourceToken = p.sourceToken || null;
  var conditions = p.conditions !== undefined
    ? p.conditions
    : (sourceToken && sourceToken.state ? sourceToken.state.conditions : []);
  var checker = activeChecker || advisoryChecker;
  var result;
  try {
    result = checker({
      components: components,
      definition: p.definition || null,
      sourceToken: sourceToken,
      conditions: conditions,
      stage: p.stage === 'commit' ? 'commit' : 'approval'
    });
  } catch (error) {
    return {
      ok: false,
      code: 'component_requirement_unmet',
      reason: error && error.message ? error.message : CHECKER_ERROR
    };
  }
  if (!result || typeof result !== 'object') {
    return { ok: false, code: 'component_requirement_unmet', reason: CHECKER_ERROR };
  }
  if (result.ok === true) {
    var checked = result.checked !== undefined
      ? normalizeComponents(result.checked)
      : components.filter(function (component) { return VSM_COMPONENTS.indexOf(component) !== -1; });
    return Object.assign({}, result, { checked: checked });
  }
  return Object.assign({}, result, {
    code: result.code || 'component_requirement_unmet',
    reason: result.reason || CHECKER_ERROR
  });
}

// Approved V/S policy registered by default; tests may replace via registerVerbalSomaticChecker.
registerVerbalSomaticChecker(function (input) { return checkVerbalSomatic(input); });

module.exports = {
  CONTRACT: CONTRACT,
  CONTRACT_VERSION: CONTRACT_VERSION,
  INVENTORY_CONTRACT_VERSION: INVENTORY_CONTRACT_VERSION,
  INT40_POLICY: INT40_POLICY,
  VERBAL: VERBAL,
  SOMATIC: SOMATIC,
  MATERIAL: MATERIAL,
  COMPONENT_ORDER: COMPONENT_ORDER,
  COMPONENT_KINDS: COMPONENT_KINDS,
  VSM_COMPONENTS: VSM_COMPONENTS,
  SILENCED_KEYS: SILENCED_KEYS,
  BOUND_HANDS_KEYS: BOUND_HANDS_KEYS,
  SILENCED_REASON: SILENCED_REASON,
  BOUND_HANDS_REASON: BOUND_HANDS_REASON,
  MAX_MATERIALS_PER_SPELL: MAX_MATERIALS_PER_SPELL,
  MIN_QUANTITY_PER_CAST: MIN_QUANTITY_PER_CAST,
  MAX_QUANTITY_PER_CAST: MAX_QUANTITY_PER_CAST,
  MATERIAL_REFUSAL_CODES: MATERIAL_REFUSAL_CODES,
  isMaterialExecutionApproved: isMaterialExecutionApproved,
  setMaterialApprovalForTest: setMaterialApprovalForTest,
  normalizeToken: normalizeToken,
  normalizeIdToken: normalizeIdToken,
  getOwnedItemDefinitionId: getOwnedItemDefinitionId,
  validateMaterialQuantity: validateMaterialQuantity,
  normalizeMaterialQuantity: normalizeMaterialQuantity,
  normalizeComponents: normalizeComponents,
  componentsOf: componentsOf,
  validComponents: validComponents,
  normalizeWizardMaterialCost: normalizeWizardMaterialCost,
  validateMaterialSnapshotShape: validateMaterialSnapshotShape,
  validateCanonicalResourceCost: validateCanonicalResourceCost,
  evaluatePrivateHoldingsForMaterials: evaluatePrivateHoldingsForMaterials,
  conditionNames: conditionNames,
  checkVerbalSomatic: checkVerbalSomatic,
  registerVerbalSomaticChecker: registerVerbalSomaticChecker,
  clearVerbalSomaticChecker: clearVerbalSomaticChecker,
  checkVerbalSomaticRequirements: checkVerbalSomaticRequirements
};
