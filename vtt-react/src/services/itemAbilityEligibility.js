/**
 * Pure item-granted ability eligibility & canonical projection (CommonJS).
 *
 * Shared between client UI/routing and server approval/confirmation checks.
 * Zero ES6 object/array spread syntax so Node and CRA CJS consumers can require() directly.
 */
const { canonical, sha256Hex } = require('./canonicalHash');
const authoredAbility = require('./authoredAbility');

const EQUIPMENT_SLOT_KEYS = Object.freeze([
  'head', 'neck', 'shoulders', 'back', 'chest', 'shirt', 'tabard', 'wrists',
  'mainHand', 'offHand', 'ranged', 'trinket1', 'trinket2', 'ring1', 'ring2',
  'feet', 'legs', 'waist', 'gloves'
]);

const EQUIPPABLE_ITEM_TYPES = Object.freeze([
  'weapon', 'armor', 'accessory', 'clothing'
]);

const ITEM_GRANT_INELIGIBLE_CODES = Object.freeze([
  'item_grant_required',
  'item_grant_ineligible',
  'item_not_equipped',
  'item_copy_mismatch',
  'item_broken',
  'item_slot_disabled',
  'item_ability_mismatch'
]);

const GRANT_KEYS = ['mode', 'itemId', 'slot', 'itemName', 'definitionId', 'contentHash'];
const PROJECTED_ABILITY_KEYS = ['schemaVersion', 'definitionId', 'contentHash', 'abilityName', 'capability'];
const SHA256_RE = /^[0-9a-f]{64}$/;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function own(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}

function isNonEmptyString(value, maxLen) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

function isEquippableItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const itemType = String(item.type || '').toLowerCase();
  if (EQUIPPABLE_ITEM_TYPES.indexOf(itemType) !== -1) return true;
  if (Array.isArray(item.slots) && item.slots.length > 0) return true;
  if (typeof item.slot === 'string' && EQUIPMENT_SLOT_KEYS.indexOf(item.slot) !== -1) return true;
  if (typeof item.weaponSlot === 'string' && item.weaponSlot.trim().length > 0) return true;
  return false;
}

function isItemBroken(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.broken === true) return true;
  if (item.durability === 0) return true;
  if (typeof item.durability === 'string' && item.durability.trim().toLowerCase() === 'broken') return true;
  return false;
}

function isTwoHandedWeaponItem(item) {
  if (!item || typeof item !== 'object') return false;
  const itemType = String(item.type || '').toLowerCase();
  if (itemType && itemType !== 'weapon') return false;
  const weaponSlot = item.weaponSlot;
  const weaponSlotLower = String(weaponSlot || '').toLowerCase();
  const subtype = String(item.subtype || '').toLowerCase();
  const name = String(item.name || '').toLowerCase();

  if (weaponSlot === 'RANGED' || weaponSlotLower === 'ranged') return false;
  if (subtype.indexOf('bow') !== -1 || subtype.indexOf('crossbow') !== -1 ||
      subtype.indexOf('wand') !== -1 || subtype.indexOf('thrown') !== -1 ||
      name.indexOf('bow') !== -1 || name.indexOf('crossbow') !== -1 ||
      name.indexOf('wand') !== -1 || name.indexOf('thrown') !== -1) {
    return false;
  }
  if (weaponSlot === 'TWO_HANDED' || weaponSlotLower === 'two_handed' ||
      weaponSlotLower === 'twohanded' || weaponSlotLower === 'two-handed') {
    return true;
  }
  if (itemType !== 'weapon') return false;
  if (subtype.indexOf('two') !== -1 || subtype.indexOf('great') !== -1 ||
      subtype.indexOf('staff') !== -1 || subtype.indexOf('polearm') !== -1 ||
      subtype.indexOf('halberd') !== -1 || subtype.indexOf('pike') !== -1 ||
      subtype.indexOf('glaive') !== -1 || subtype.indexOf('scythe') !== -1) {
    return true;
  }
  if (name.indexOf('two-handed') !== -1 || name.indexOf('greatsword') !== -1 ||
      name.indexOf('greataxe') !== -1 || name.indexOf('staff') !== -1 ||
      name.indexOf('polearm') !== -1 || name.indexOf('halberd') !== -1) {
    return true;
  }
  return false;
}

function isOffHandDisabled(equipment) {
  const mainHandItem = equipment && equipment.mainHand;
  return Boolean(mainHandItem && isTwoHandedWeaponItem(mainHandItem));
}

function canonicalAbilityContentHash(definition) {
  if (!definition || typeof definition !== 'object') return null;
  const normalized = Object.assign({}, definition, {
    scope: { roomId: 'item-grant-canonical' },
    definitionVersion: 1,
    binding: Object.assign({}, definition.binding || {}, { classId: 'canonical' })
  });
  return sha256Hex(canonical(normalized));
}

function projectItemAuthoredAbility(association) {
  if (!isPlainObject(association) || association.schemaVersion !== 1) return null;

  if (own(association, 'record') && association.record !== undefined && association.record !== null) {
    if (!isPlainObject(association.record) || !isNonEmptyString(association.record.authoredDefinitionId, 128)) {
      return null;
    }
    let mapped = authoredAbility.definitionFromWizard(association.record, {
      roomId: 'item-grant-canonical',
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    if (!mapped || !mapped.ok) {
      mapped = authoredAbility.definitionFromWizard(association.record, {
        roomId: 'item-grant-canonical',
        definitionVersion: 1,
        classId: 'hunter'
      });
    }
    if (!mapped || !mapped.ok || !mapped.definition) return null;
    const contentHash = canonicalAbilityContentHash(mapped.definition);
    if (!contentHash || !SHA256_RE.test(contentHash)) return null;
    return {
      schemaVersion: 1,
      definitionId: String(association.record.authoredDefinitionId),
      contentHash: contentHash,
      abilityName: String(mapped.definition.name || '').slice(0, 120),
      capability: String(mapped.definition.capability || authoredAbility.CAPABILITY).slice(0, 64)
    };
  }

  // Idempotent acceptance of an already-projected 5-field descriptor, stripping unknown keys.
  const keys = Object.keys(association);
  if (keys.some(function (k) { return PROJECTED_ABILITY_KEYS.indexOf(k) === -1; })) return null;
  if (PROJECTED_ABILITY_KEYS.some(function (k) { return !own(association, k); })) return null;
  if (!isNonEmptyString(association.definitionId, 128)) return null;
  if (typeof association.contentHash !== 'string' || !SHA256_RE.test(association.contentHash)) return null;
  if (typeof association.abilityName !== 'string' || association.abilityName.length > 120) return null;
  if (!isNonEmptyString(association.capability, 64)) return null;

  return {
    schemaVersion: 1,
    definitionId: association.definitionId,
    contentHash: association.contentHash,
    abilityName: association.abilityName,
    capability: association.capability
  };
}

function findEquippedSlotForItem(equipment, itemId) {
  if (!equipment || typeof equipment !== 'object' || !isNonEmptyString(itemId, 128)) return null;
  for (let i = 0; i < EQUIPMENT_SLOT_KEYS.length; i += 1) {
    const slot = EQUIPMENT_SLOT_KEYS[i];
    const entry = equipment[slot];
    if (entry && typeof entry === 'object' && entry.id === itemId) {
      return slot;
    }
  }
  return null;
}

function buildItemGrantForEquipped(item, slot) {
  if (!item || typeof item !== 'object' || EQUIPMENT_SLOT_KEYS.indexOf(slot) === -1) return null;
  if (!isNonEmptyString(item.id, 128)) return null;
  const projected = projectItemAuthoredAbility(item.authoredAbility);
  if (!projected) return null;
  const rawName = String(item.customName || item.name || 'Equipped item').trim() || 'Equipped item';
  return {
    mode: 'equipped',
    itemId: String(item.id),
    slot: slot,
    itemName: rawName.slice(0, 120),
    definitionId: projected.definitionId,
    contentHash: projected.contentHash
  };
}

function validateItemGrantShape(grant) {
  if (!isPlainObject(grant)) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Item grant must be a plain object.' };
  }
  const keys = Object.keys(grant);
  if (keys.some(function (k) { return GRANT_KEYS.indexOf(k) === -1; }) ||
      GRANT_KEYS.some(function (k) { return !own(grant, k); })) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Item grant has unexpected or missing fields.' };
  }
  if (grant.mode !== 'equipped') {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Unsupported item grant mode.' };
  }
  if (EQUIPMENT_SLOT_KEYS.indexOf(grant.slot) === -1) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Item grant slot is invalid.' };
  }
  if (!isNonEmptyString(grant.itemId, 128) ||
      !isNonEmptyString(grant.itemName, 120) ||
      !isNonEmptyString(grant.definitionId, 128) ||
      typeof grant.contentHash !== 'string' ||
      !SHA256_RE.test(grant.contentHash)) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Item grant identifiers are malformed.' };
  }
  return { ok: true };
}

function evaluateEquippedItemEligibility(params) {
  const equipment = params && params.equipment;
  const grant = params && params.grant;
  const canonicalDefinition = params && params.canonicalDefinition;

  const shape = validateItemGrantShape(grant);
  if (!shape.ok) {
    return { eligible: false, code: shape.code, reason: shape.reason, slot: null, itemId: null, projected: null };
  }

  const equipped = equipment && typeof equipment === 'object' ? equipment[grant.slot] : null;
  if (!equipped || typeof equipped !== 'object') {
    return {
      eligible: false,
      code: 'item_not_equipped',
      reason: grant.itemName + ' is no longer equipped in ' + grant.slot + '.',
      slot: grant.slot,
      itemId: grant.itemId,
      projected: null
    };
  }
  if (equipped.id !== grant.itemId) {
    return {
      eligible: false,
      code: 'item_copy_mismatch',
      reason: 'The item equipped in ' + grant.slot + ' is not the exact ' + grant.itemName + ' copy that granted this action.',
      slot: grant.slot,
      itemId: equipped.id || null,
      projected: null
    };
  }
  if (equipped.isEquipped === false) {
    return {
      eligible: false,
      code: 'item_not_equipped',
      reason: grant.itemName + ' is marked unequipped.',
      slot: grant.slot,
      itemId: equipped.id,
      projected: null
    };
  }
  if (isItemBroken(equipped)) {
    return {
      eligible: false,
      code: 'item_broken',
      reason: grant.itemName + ' is broken and cannot grant its ability until repaired.',
      slot: grant.slot,
      itemId: equipped.id,
      projected: null
    };
  }
  if (grant.slot === 'offHand' && isOffHandDisabled(equipment)) {
    return {
      eligible: false,
      code: 'item_slot_disabled',
      reason: 'Off-hand item ' + grant.itemName + ' is disabled while a two-handed weapon is equipped in the main hand.',
      slot: grant.slot,
      itemId: equipped.id,
      projected: null
    };
  }

  const projected = projectItemAuthoredAbility(equipped.authoredAbility);
  if (!projected || projected.definitionId !== grant.definitionId || projected.contentHash !== grant.contentHash) {
    return {
      eligible: false,
      code: 'item_ability_mismatch',
      reason: grant.itemName + ' does not carry the exact saved ability bound to this action.',
      slot: grant.slot,
      itemId: equipped.id,
      projected: projected
    };
  }

  if (canonicalDefinition) {
    const defHash = canonicalAbilityContentHash(canonicalDefinition);
    if (canonicalDefinition.definitionId !== grant.definitionId || defHash !== grant.contentHash) {
      return {
        eligible: false,
        code: 'item_ability_mismatch',
        reason: 'Admitted ability definition does not match the ability carried by ' + grant.itemName + '.',
        slot: grant.slot,
        itemId: equipped.id,
        projected: projected
      };
    }
  }

  return {
    eligible: true,
    code: null,
    reason: null,
    slot: grant.slot,
    itemId: equipped.id,
    projected: projected
  };
}

function evaluateClientItemAccess(params) {
  const item = params && params.item;
  const equipment = params && params.equipment;

  if (!item || typeof item !== 'object') {
    return {
      eligible: false,
      mode: 'owned',
      slot: null,
      grant: null,
      code: 'item_grant_ineligible',
      reason: 'Item copy is unavailable.'
    };
  }

  const projected = projectItemAuthoredAbility(item.authoredAbility);
  if (!projected) {
    return {
      eligible: false,
      mode: isEquippableItem(item) ? 'equipped' : 'owned',
      slot: null,
      grant: null,
      code: 'item_ability_mismatch',
      reason: 'This item does not carry a supported saved ability.'
    };
  }

  if (!isEquippableItem(item)) {
    return {
      eligible: true,
      mode: 'owned',
      slot: null,
      grant: null,
      code: null,
      reason: null,
      projected: projected
    };
  }

  const slot = findEquippedSlotForItem(equipment, item.id);
  if (!slot) {
    return {
      eligible: false,
      mode: 'equipped',
      slot: null,
      grant: null,
      code: 'item_not_equipped',
      reason: 'Equip this item to grant access to its ability.'
    };
  }

  const grant = buildItemGrantForEquipped(item, slot);
  if (!grant) {
    return {
      eligible: false,
      mode: 'equipped',
      slot: slot,
      grant: null,
      code: 'item_grant_ineligible',
      reason: 'Unable to bind this equipped item copy.'
    };
  }

  const res = evaluateEquippedItemEligibility({ equipment: equipment, grant: grant });
  return {
    eligible: res.eligible,
    mode: 'equipped',
    slot: slot,
    grant: res.eligible ? grant : null,
    code: res.code,
    reason: res.reason,
    projected: res.projected
  };
}

function projectEquipmentItemForSync(item) {
  if (!item || typeof item !== 'object') {
    return item;
  }
  const cloned = {};
  const keys = Object.keys(item);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (key === 'authoredAbility') {
      continue;
    }
    cloned[key] = item[key];
  }
  if (own(item, 'authoredAbility') && item.authoredAbility !== undefined) {
    const projectedAbility = projectItemAuthoredAbility(item.authoredAbility);
    if (projectedAbility) {
      cloned.authoredAbility = projectedAbility;
    }
  }
  return cloned;
}

function projectEquipmentForSync(equipment) {
  if (!equipment || typeof equipment !== 'object' || Array.isArray(equipment)) {
    return equipment;
  }
  const out = {};
  const keys = Object.keys(equipment);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    out[key] = projectEquipmentItemForSync(equipment[key]);
  }
  return out;
}

module.exports = {
  EQUIPMENT_SLOT_KEYS: EQUIPMENT_SLOT_KEYS,
  EQUIPPABLE_ITEM_TYPES: EQUIPPABLE_ITEM_TYPES,
  ITEM_GRANT_INELIGIBLE_CODES: ITEM_GRANT_INELIGIBLE_CODES,
  isEquippableItem: isEquippableItem,
  isItemBroken: isItemBroken,
  isTwoHandedWeaponItem: isTwoHandedWeaponItem,
  isOffHandDisabled: isOffHandDisabled,
  canonicalAbilityContentHash: canonicalAbilityContentHash,
  projectItemAuthoredAbility: projectItemAuthoredAbility,
  projectEquipmentItemForSync: projectEquipmentItemForSync,
  projectEquipmentForSync: projectEquipmentForSync,
  findEquippedSlotForItem: findEquippedSlotForItem,
  buildItemGrantForEquipped: buildItemGrantForEquipped,
  validateItemGrantShape: validateItemGrantShape,
  evaluateEquippedItemEligibility: evaluateEquippedItemEligibility,
  evaluateClientItemAccess: evaluateClientItemAccess
};
