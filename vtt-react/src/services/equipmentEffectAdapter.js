/**
 * Pure Prism Equipment & Enchantment Adapter (CommonJS).
 *
 * Bridges equipped items / enchantments onto the shared Prism execution and
 * settlement contracts:
 *  - Active slot & equipped-state eligibility (canonical 19 slots, not broken,
 *    not marked unequipped, not offHand disabled by a two-handed weapon).
 *  - Shared effect extraction using the exact same `authored-effect:v1` /
 *    `sharedConditionProfile.MOVEMENT` contract (`kind: 'movement'`, nonzero
 *    multiples of 5 ft in [-60, +60], additive stacking, >= 0 ft floor).
 *  - A05-aligned once-only settlement ledger (`commandId` idempotency,
 *    `command_id_conflict`, `expectedRevision` CAS) and B02-approved event
 *    emission (`character_equipment_updated`, `actor_consequence`, `actor_snapshot`).
 *  - A04 hit-result consumer (`prism-evasion-before-parry:v1`) with fail-closed
 *    chance-on-hit (COH) gating (`COH:equipment-on-hit-unapproved`) because no
 *    COH creator ruling currently covers equipment sources.
 *
 * Pure data/arithmetic with zero object/array spread syntax so both Node and
 * CRA CommonJS consumers can require() it directly.
 */

const { canonical, sha256Hex } = require('./canonicalHash');
const conditionProfile = require('./sharedConditionProfile');
const evasionBeforeParry = require('./evasionBeforeParry');

const ADAPTER_ID = 'prism-equipment-effect:v1';
const EQUIPMENT_EFFECT_PREFIX = 'equipment-effect:';
const EQUIPMENT_MOVEMENT_ORIGIN = 'equipment-effect:movement-modifier:v1';

const APPROVED_EQUIPMENT_EVENTS = Object.freeze([
  'character_equipment_updated',
  'actor_consequence',
  'actor_snapshot'
]);

const COH_EQUIPMENT_POLICY = Object.freeze({
  approved: false,
  openRule: 'COH:equipment-on-hit-unapproved',
  reason: 'No Prism chance-on-hit (COH) ruling covers equipment sources; keep equipment on-hit procs GM-adjudicated.'
});

const EQUIPMENT_SLOT_KEYS = Object.freeze([
  'head', 'neck', 'shoulders', 'back', 'chest', 'shirt', 'tabard', 'wrists',
  'mainHand', 'offHand', 'ranged', 'trinket1', 'trinket2', 'ring1', 'ring2',
  'feet', 'legs', 'waist', 'gloves'
]);

const PRIMARY_ATTRIBUTE_KEYS = Object.freeze([
  'strength', 'agility', 'constitution', 'intelligence', 'spirit', 'charisma'
]);

const LEGACY_SLOT_MAP = Object.freeze({
  weapon: 'mainHand',
  armor: 'chest',
  shield: 'offHand',
  main_hand: 'mainHand',
  off_hand: 'offHand',
  hands: 'gloves',
  hand: 'gloves'
});

function resolveCanonicalEquipmentSlot(rawSlot, equipment) {
  if (typeof rawSlot !== 'string' || !rawSlot.trim()) return null;
  const s = rawSlot.trim();
  if (EQUIPMENT_SLOT_KEYS.indexOf(s) !== -1) return s;
  if (Object.prototype.hasOwnProperty.call(LEGACY_SLOT_MAP, s)) {
    return LEGACY_SLOT_MAP[s];
  }
  if (s === 'ring' || s === 'finger') {
    const eq = isPlainObject(equipment) ? equipment : null;
    if (!eq || !isPlainObject(eq.ring1)) return 'ring1';
    if (!isPlainObject(eq.ring2)) return 'ring2';
    return null;
  }
  return s;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function itemKeyFor(item, slot) {
  if (typeof item?.instanceId === 'string' && item.instanceId) {
    return item.instanceId;
  }
  if (typeof item?.id === 'string' && UUID_RE.test(item.id)) {
    return item.id;
  }
  return String(slot) + ':' + String(item?.id || item?.name || 'unknown');
}

function isTwoHandedWeaponItem(item) {
  if (!item || String(item.type || '').toLowerCase() !== 'weapon') return false;
  const weaponSlotLower = String(item.weaponSlot || '').toLowerCase();
  const subtype = String(item.subtype || '').toLowerCase();
  const name = String(item.name || '').toLowerCase();

  if (weaponSlotLower === 'ranged') return false;
  if (subtype.indexOf('bow') !== -1 || subtype.indexOf('crossbow') !== -1 ||
      subtype.indexOf('wand') !== -1 || subtype.indexOf('thrown') !== -1 ||
      name.indexOf('bow') !== -1 || name.indexOf('crossbow') !== -1 ||
      name.indexOf('wand') !== -1 || name.indexOf('thrown') !== -1) {
    return false;
  }
  if (weaponSlotLower === 'two_handed' || weaponSlotLower === 'twohanded' || weaponSlotLower === 'two-handed') {
    return true;
  }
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

function normalizeDeclaredSlot(rawSlot) {
  if (typeof rawSlot !== 'string' || !rawSlot.trim()) return [];
  const s = rawSlot.trim();
  if (s === 'off_hand') return ['offHand'];
  if (s === 'main_hand') return ['mainHand'];
  if (s === 'ring1' || s === 'ring2') return [s];
  if (s === 'trinket1' || s === 'trinket2') return [s];
  if (s === 'trinket') return ['trinket1', 'trinket2'];
  if (s === 'ring' || s === 'finger') return ['ring1', 'ring2'];
  if (s === 'hands' || s === 'hand') return ['gloves'];
  return [s];
}

function compatibleSlotsForItem(item) {
  if (!isPlainObject(item)) return [];
  if (Array.isArray(item.slots) && item.slots.length > 0) {
    const mapped = [];
    for (let i = 0; i < item.slots.length; i += 1) {
      const next = normalizeDeclaredSlot(item.slots[i]);
      for (let j = 0; j < next.length; j += 1) {
        if (mapped.indexOf(next[j]) === -1) mapped.push(next[j]);
      }
    }
    return mapped;
  }

  const itemType = String(item.type || '').toLowerCase();
  const subtype = String(item.subtype || '').toLowerCase();
  const weaponSlotNorm = String(item.weaponSlot || '').toUpperCase().replace(/[\s_-]/g, '');
  const handNorm = String(item.hand || '').toUpperCase().replace(/[\s_-]/g, '');

  if (itemType === 'weapon') {
    if (isTwoHandedWeaponItem(item) || weaponSlotNorm === 'TWOHANDED') return ['mainHand'];
    if (weaponSlotNorm === 'RANGED') return ['ranged'];
    if (weaponSlotNorm === 'MAINHAND') return ['mainHand'];
    if (weaponSlotNorm === 'OFFHAND') return ['offHand'];
    if (weaponSlotNorm === 'ONEHANDED') {
      if (handNorm === 'MAINHAND') return ['mainHand'];
      if (handNorm === 'OFFHAND') return ['offHand'];
      return ['mainHand', 'offHand'];
    }
    if (subtype.indexOf('bow') !== -1 || subtype.indexOf('crossbow') !== -1 ||
        subtype.indexOf('wand') !== -1 || subtype.indexOf('thrown') !== -1) {
      return ['ranged'];
    }
    if (subtype.indexOf('shield') !== -1) return ['offHand'];
    if (subtype.indexOf('staff') !== -1 || subtype.indexOf('polearm') !== -1 ||
        subtype.indexOf('greatsword') !== -1 || subtype.indexOf('greataxe') !== -1 ||
        subtype.indexOf('maul') !== -1 || subtype.indexOf('halberd') !== -1) {
      return ['mainHand'];
    }
    return ['mainHand', 'offHand'];
  }

  if (itemType === 'armor') {
    if (subtype === 'shield') return ['offHand'];
    if (subtype.indexOf('helmet') !== -1 || subtype.indexOf('head') !== -1 || subtype.indexOf('hat') !== -1) return ['head'];
    if (subtype.indexOf('shoulder') !== -1 || subtype.indexOf('pauldron') !== -1) return ['shoulders'];
    if (subtype.indexOf('chest') !== -1 || subtype.indexOf('breastplate') !== -1 || subtype.indexOf('robe') !== -1 || subtype.indexOf('tunic') !== -1 || subtype.indexOf('vest') !== -1) return ['chest'];
    if (subtype.indexOf('leg') !== -1 || subtype.indexOf('pants') !== -1 || subtype.indexOf('greaves') !== -1 || subtype.indexOf('leggings') !== -1) return ['legs'];
    if (subtype.indexOf('boot') !== -1 || subtype.indexOf('feet') !== -1 || subtype.indexOf('shoes') !== -1 || subtype.indexOf('sandals') !== -1) return ['feet'];
    if (subtype.indexOf('glove') !== -1 || subtype.indexOf('gauntlet') !== -1 || subtype.indexOf('hand') !== -1) return ['gloves'];
    if (subtype.indexOf('belt') !== -1 || subtype.indexOf('waist') !== -1 || subtype.indexOf('girdle') !== -1) return ['waist'];
    if (subtype.indexOf('bracer') !== -1 || subtype.indexOf('wrist') !== -1 || subtype.indexOf('bracelet') !== -1) return ['wrists'];
    if (subtype.indexOf('cloak') !== -1 || subtype.indexOf('cape') !== -1 || subtype.indexOf('back') !== -1 || subtype.indexOf('mantle') !== -1) return ['back'];
    if (subtype.indexOf('neck') !== -1 || subtype.indexOf('necklace') !== -1 || subtype.indexOf('amulet') !== -1) return ['neck'];
    if (subtype.indexOf('ring') !== -1) return ['ring1', 'ring2'];
  }

  if (itemType === 'accessory') {
    if (subtype.indexOf('ring') !== -1) return ['ring1', 'ring2'];
    if (subtype.indexOf('necklace') !== -1 || subtype.indexOf('amulet') !== -1 || subtype.indexOf('neck') !== -1) return ['neck'];
    if (subtype.indexOf('trinket') !== -1 || subtype.indexOf('charm') !== -1) return ['trinket1', 'trinket2'];
    const name = String(item.name || '').toLowerCase();
    if (name.indexOf('ring') !== -1) return ['ring1', 'ring2'];
    if (name.indexOf('necklace') !== -1 || name.indexOf('amulet') !== -1) return ['neck'];
    return ['trinket1', 'trinket2'];
  }

  if (itemType === 'clothing') {
    if (subtype.indexOf('shirt') !== -1) return ['shirt'];
    if (subtype.indexOf('tabard') !== -1) return ['tabard'];
  }

  if (typeof item.slot === 'string' && item.slot.trim()) {
    return normalizeDeclaredSlot(item.slot);
  }
  return [];
}

function isBrokenItem(item) {
  if (!isPlainObject(item)) return false;
  if (item.broken === true) return true;
  if (item.durability === 0) return true;
  if (typeof item.durability === 'string' && item.durability.trim().toLowerCase() === 'broken') return true;
  return false;
}

/**
 * Determine whether an item stored at `slot` inside `equipment` is legally
 * equipped and eligible to contribute active Prism effects.
 */
function evaluateEquippedItemEligibility(item, slot, equipment, options) {
  const opts = isPlainObject(options) ? options : {};
  const allowMinimalMock = opts.allowMinimalMock === true;

  if (!isPlainObject(item)) {
    return { eligible: false, reason: 'item-missing', slot: slot || null, canonicalSlot: null };
  }

  const eq = isPlainObject(equipment) ? equipment : null;
  const rawSlot = typeof slot === 'string' ? slot : null;
  const trimmedSlot = rawSlot ? rawSlot.trim() : null;
  const canonicalSlot = resolveCanonicalEquipmentSlot(rawSlot, eq);
  if ((trimmedSlot === 'ring' || trimmedSlot === 'finger') && !canonicalSlot) {
    return { eligible: false, reason: 'legacy-ring-slot-occupied', slot: rawSlot, canonicalSlot: null };
  }
  if (!canonicalSlot || EQUIPMENT_SLOT_KEYS.indexOf(canonicalSlot) === -1) {
    return { eligible: false, reason: 'invalid-equipment-slot', slot: rawSlot, canonicalSlot };
  }

  if (item.isEquipped === false) {
    return { eligible: false, reason: 'item-not-equipped', slot: rawSlot, canonicalSlot };
  }

  if (isBrokenItem(item)) {
    return { eligible: false, reason: 'item-broken', slot: rawSlot, canonicalSlot };
  }

  if (canonicalSlot === 'offHand' && eq) {
    const mainHandItem = eq.mainHand || eq.weapon || eq.main_hand;
    if (mainHandItem && isTwoHandedWeaponItem(mainHandItem)) {
      return { eligible: false, reason: 'offhand-disabled-by-two-handed-weapon', slot: rawSlot, canonicalSlot };
    }
  }

  const compatible = compatibleSlotsForItem(item);
  if (compatible.length > 0) {
    if (compatible.indexOf(canonicalSlot) === -1) {
      return {
        eligible: false,
        reason: 'incompatible-slot',
        slot: rawSlot,
        canonicalSlot,
        compatibleSlots: compatible
      };
    }
  } else if (!allowMinimalMock) {
    return { eligible: false, reason: 'slot-metadata-missing', slot: rawSlot, canonicalSlot };
  }

  return {
    eligible: true,
    reason: null,
    slot: rawSlot,
    canonicalSlot,
    itemKey: itemKeyFor(item, canonicalSlot)
  };
}

function collectEligibleEquipment(equipment, options) {
  if (!isPlainObject(equipment)) return [];
  const entries = Object.entries(equipment);
  const out = [];
  for (let i = 0; i < entries.length; i += 1) {
    const slot = entries[i][0];
    const item = entries[i][1];
    if (!isPlainObject(item)) continue;
    const check = evaluateEquippedItemEligibility(item, slot, equipment, options);
    if (check.eligible) {
      out.push({
        slot: check.canonicalSlot,
        rawSlot: slot,
        itemKey: check.itemKey,
        item
      });
    }
  }
  out.sort(function (a, b) {
    return String(a.slot).localeCompare(String(b.slot)) || String(a.itemKey).localeCompare(String(b.itemKey));
  });
  return out;
}

function readRawMovementStat(item) {
  if (!isPlainObject(item)) return null;
  const sources = [
    item.utilityStats && item.utilityStats.movementSpeed,
    item.utilityStats && item.utilityStats.moveSpeed,
    item.effects && item.effects.movementSpeed,
    item.effects && item.effects.moveSpeed
  ];
  for (let i = 0; i < sources.length; i += 1) {
    const raw = sources[i];
    if (raw === undefined || raw === null) continue;
    if (typeof raw === 'number') {
      return { value: raw, isPercentage: false };
    }
    if (isPlainObject(raw) && typeof raw.value === 'number') {
      return { value: raw.value, isPercentage: raw.isPercentage === true };
    }
  }
  return null;
}

/**
 * Extract the Prism movement effect from an item using the exact same bounds as
 * Wizard `authored-effect:v1` (`sharedConditionProfile.validMovementFeet`).
 */
function extractItemMovementEffect(item) {
  const raw = readRawMovementStat(item);
  if (!raw || raw.value === 0) {
    return { present: false, supported: false, feet: 0, reason: null, condition: null };
  }
  if (raw.isPercentage) {
    return {
      present: true,
      supported: false,
      feet: 0,
      reason: 'percentage-movement-unsupported',
      condition: null
    };
  }
  if (!conditionProfile.validMovementFeet(raw.value)) {
    return {
      present: true,
      supported: false,
      feet: 0,
      reason: 'movement-outside-prism-bounds',
      condition: null
    };
  }
  const label = typeof item.name === 'string' && item.name.trim()
    ? item.name.trim().slice(0, 60)
    : String(item.id || 'Equipped Item').slice(0, 60);

  return {
    present: true,
    supported: true,
    feet: raw.value,
    reason: null,
    trigger: 'passive-while-equipped',
    duration: {
      policy: 'while-equipped',
      expiryPolicy: 'gm-manual',
      durationText: 'While equipped'
    },
    stackingRule: conditionProfile.MOVEMENT.combinationPolicy,
    condition: {
      kind: 'movement',
      feet: raw.value,
      label
    }
  };
}

/**
 * Inspect an item's recorded effects and classify supported Prism effects vs.
 * deferred/open families (attribute D-ATTR-1, flat DR D-DR-1, COH unapproved).
 */
function extractItemEffects(item) {
  if (!isPlainObject(item)) {
    return { supportedEffects: [], deferredEffects: [] };
  }
  const supportedEffects = [];
  const deferredEffects = [];

  const move = extractItemMovementEffect(item);
  if (move.present && move.supported) {
    supportedEffects.push({
      family: 'movement',
      trigger: move.trigger,
      duration: move.duration,
      stackingRule: move.stackingRule,
      condition: move.condition
    });
  } else if (move.present) {
    deferredEffects.push({
      family: 'movement',
      openRule: move.reason,
      raw: readRawMovementStat(item)
    });
  }

  if (isPlainObject(item.baseStats)) {
    const attrEntries = Object.entries(item.baseStats);
    for (let i = 0; i < attrEntries.length; i += 1) {
      const attr = attrEntries[i][0];
      const val = isPlainObject(attrEntries[i][1]) ? attrEntries[i][1].value : attrEntries[i][1];
      if (typeof val === 'number' && val !== 0) {
        deferredEffects.push({
          family: 'attribute',
          openRule: 'D-ATTR-1:equipment-attribute-condition-adapter-deferred',
          attribute: attr,
          amount: val
        });
      }
    }
  }

  if (isPlainObject(item.combatStats)) {
    if (item.combatStats.damageReduction !== undefined || isPlainObject(item.combatStats.resistances)) {
      const flatRes = isPlainObject(item.combatStats.resistances)
        ? Object.entries(item.combatStats.resistances).filter(function (entry) {
          return isPlainObject(entry[1]) && typeof entry[1].value === 'number' && entry[1].isPercentage !== true;
        })
        : [];
      if (item.combatStats.damageReduction !== undefined || flatRes.length > 0) {
        deferredEffects.push({
          family: 'damageReduction',
          openRule: 'D-DR-1:equipment-flat-dr-adapter-deferred'
        });
      }
    }
    if (isPlainObject(item.combatStats.onHitEffects) && item.combatStats.onHitEffects.enabled === true) {
      deferredEffects.push({
        family: 'onHit',
        openRule: COH_EQUIPMENT_POLICY.openRule,
        procType: item.combatStats.onHitEffects.procType || null
      });
    }
  }

  return { supportedEffects, deferredEffects };
}

function collectEquippedMovementEffects(equipment, options) {
  const eligibleItems = collectEligibleEquipment(equipment, options);
  const effects = [];
  let totalFeet = 0;

  for (let i = 0; i < eligibleItems.length; i += 1) {
    const entry = eligibleItems[i];
    const extracted = extractItemMovementEffect(entry.item);
    if (!extracted.supported) continue;
    totalFeet += extracted.feet;
    effects.push({
      slot: entry.slot,
      rawSlot: entry.rawSlot,
      itemId: entry.item.id || null,
      itemKey: entry.itemKey,
      name: extracted.condition.label,
      feet: extracted.feet,
      trigger: extracted.trigger,
      duration: extracted.duration,
      stackingRule: extracted.stackingRule,
      condition: extracted.condition,
      effectKey: entry.slot + ':' + entry.itemKey + ':movement'
    });
  }

  return {
    totalFeet,
    effects
  };
}

function calculateEquipmentMovementFeet(equipment, options) {
  return collectEquippedMovementEffects(equipment, options).totalFeet;
}

/**
 * Extract flat non-percentage primary attribute modifiers from an item's `baseStats`
 * through the reusable equipment stat contract. Percentage attributes stay fail-closed.
 */
function extractItemAttributeModifiers(item) {
  if (!isPlainObject(item) || !isPlainObject(item.baseStats)) {
    return { modifiers: [], unsupported: [] };
  }
  const label = typeof item.name === 'string' && item.name.trim()
    ? item.name.trim().slice(0, 60)
    : String(item.id || 'Equipped Item').slice(0, 60);
  const modifiers = [];
  const unsupported = [];

  for (let i = 0; i < PRIMARY_ATTRIBUTE_KEYS.length; i += 1) {
    const attr = PRIMARY_ATTRIBUTE_KEYS[i];
    const raw = item.baseStats[attr];
    if (raw === undefined || raw === null) continue;

    if (typeof raw === 'number') {
      if (Number.isFinite(raw) && raw !== 0) {
        modifiers.push({ attribute: attr, amount: raw, label });
      }
      continue;
    }

    if (isPlainObject(raw) && typeof raw.value === 'number') {
      if (!Number.isFinite(raw.value) || raw.value === 0) continue;
      if (raw.isPercentage === true) {
        unsupported.push({
          attribute: attr,
          value: raw.value,
          reason: 'percentage-attribute-unsupported'
        });
        continue;
      }
      modifiers.push({ attribute: attr, amount: raw.value, label });
    }
  }

  return { modifiers, unsupported };
}

function collectEquippedAttributeModifiers(equipment, options) {
  const totals = {};
  const sources = {};
  for (let i = 0; i < PRIMARY_ATTRIBUTE_KEYS.length; i += 1) {
    const attr = PRIMARY_ATTRIBUTE_KEYS[i];
    totals[attr] = 0;
    sources[attr] = [];
  }
  const effects = [];
  const eligibleItems = collectEligibleEquipment(equipment, options);

  for (let i = 0; i < eligibleItems.length; i += 1) {
    const entry = eligibleItems[i];
    const extracted = extractItemAttributeModifiers(entry.item);
    for (let j = 0; j < extracted.modifiers.length; j += 1) {
      const mod = extracted.modifiers[j];
      totals[mod.attribute] += mod.amount;
      sources[mod.attribute].push({
        slot: entry.slot,
        rawSlot: entry.rawSlot,
        itemId: entry.item.id || null,
        itemKey: entry.itemKey,
        name: mod.label,
        value: mod.amount
      });
      effects.push({
        slot: entry.slot,
        rawSlot: entry.rawSlot,
        itemId: entry.item.id || null,
        itemKey: entry.itemKey,
        name: mod.label,
        attribute: mod.attribute,
        amount: mod.amount,
        effectKey: entry.slot + ':' + entry.itemKey + ':attribute:' + mod.attribute
      });
    }
  }

  return { totals, sources, effects };
}

function calculateEquipmentAttributeBonuses(equipment, options) {
  return collectEquippedAttributeModifiers(equipment, options).totals;
}

function buildEquipmentMovementRecord(targetRef, slot, item) {
  const eligibility = evaluateEquippedItemEligibility(item, slot, { [slot]: item });
  if (!eligibility.eligible) {
    throw Error('Cannot build equipment movement record for ineligible item (' + eligibility.reason + ').');
  }
  const extracted = extractItemMovementEffect(item);
  if (!extracted.supported) {
    throw Error('Item does not carry a supported Prism flat movement effect.');
  }
  const feet = extracted.feet;
  const label = extracted.condition.label;
  const key = eligibility.itemKey;
  const recordId = EQUIPMENT_EFFECT_PREFIX + eligibility.canonicalSlot + ':' + key + ':movement';
  const signed = (feet > 0 ? '+' : '−') + Math.abs(feet) + ' ft';

  return {
    version: 1,
    id: recordId,
    recordId,
    conditionKey: conditionProfile.MOVEMENT.conditionKey,
    originalName: label,
    name: label,
    type: feet > 0 ? 'buff' : 'debuff',
    kind: 'effect',
    target: targetRef ? cloneJson(targetRef) : null,
    targetId: targetRef ? targetRef.tokenId : null,
    targetType: targetRef ? targetRef.kind : null,
    slot: eligibility.canonicalSlot,
    itemId: item.id || null,
    itemKey: key,
    source: 'equipment-effect:movement',
    sourceEntityId: EQUIPMENT_EFFECT_PREFIX + eligibility.canonicalSlot + ':' + key,
    effectOrigin: EQUIPMENT_MOVEMENT_ORIGIN,
    description: 'Movement speed ' + signed + '. While equipped (' + eligibility.canonicalSlot + ').',
    effectSummary: 'While equipped (' + eligibility.canonicalSlot + ')',
    icon: feet > 0 ? conditionProfile.MOVEMENT.buffIcon : conditionProfile.MOVEMENT.debuffIcon,
    color: feet > 0 ? conditionProfile.MOVEMENT.buffColor : conditionProfile.MOVEMENT.debuffColor,
    effects: { movementSpeed: feet },
    isMagical: false,
    stackable: false,
    hasOverTimeEffect: false,
    sharedTiming: 'manual',
    durationType: 'manual',
    clockBoundary: 'manual',
    trigger: 'passive-while-equipped'
  };
}

/**
 * Evaluate effective movement speed using the exact same condition ordering and
 * `sharedConditionProfile.movementBreakdown` math as Wizard-authored spells.
 */
function evaluateEquipmentMovementBreakdown(input) {
  const params = isPlainObject(input) ? input : {};
  const baseSpeed = Number.isFinite(params.baseSpeed) ? params.baseSpeed : 30;
  const equipment = isPlainObject(params.equipment) ? params.equipment : {};
  const conditions = Array.isArray(params.conditions) ? params.conditions : [];
  const options = params.options;

  const conditionIds = conditions.map(function (c) {
    return (c && (c.id || (typeof c.name === 'string' ? c.name.toLowerCase() : ''))) || '';
  });

  if (conditionIds.indexOf('stunned') !== -1 || conditionIds.indexOf('paralyzed') !== -1) {
    const zeroedBy = conditionIds.indexOf('stunned') !== -1 ? 'stunned' : 'paralyzed';
    return {
      base: baseSpeed,
      zeroedBy,
      before: 0,
      equipmentEffects: [],
      conditionEffects: [],
      equipmentTotal: 0,
      conditionTotal: 0,
      total: 0,
      result: 0,
      clamped: false
    };
  }

  let speedAfterMultipliers = baseSpeed;
  if (conditionIds.indexOf('hasted') !== -1) speedAfterMultipliers *= 2;
  if (conditionIds.indexOf('slowed') !== -1) speedAfterMultipliers *= 0.5;
  if (conditionIds.indexOf('restrained') !== -1) speedAfterMultipliers *= 0.5;
  if (conditionIds.indexOf('exhausted') !== -1) speedAfterMultipliers *= 0.5;

  const authored = conditionProfile.movementBreakdown(speedAfterMultipliers, conditions);
  const equip = collectEquippedMovementEffects(equipment, options);
  const raw = speedAfterMultipliers + authored.total + equip.totalFeet;

  return {
    base: baseSpeed,
    zeroedBy: null,
    before: speedAfterMultipliers,
    equipmentEffects: equip.effects,
    conditionEffects: authored.effects,
    equipmentTotal: equip.totalFeet,
    conditionTotal: authored.total,
    total: authored.total + equip.totalFeet,
    result: Math.max(0, Math.floor(raw)),
    clamped: raw < 0
  };
}

function compareEquipmentAndWizardMovement(input) {
  const params = isPlainObject(input) ? input : {};
  const baseSpeed = Number.isFinite(params.baseSpeed) ? params.baseSpeed : 30;
  const equipment = isPlainObject(params.equipment) ? params.equipment : {};
  const wizardConditionRecord = params.wizardConditionRecord || null;
  const otherConditions = Array.isArray(params.otherConditions) ? params.otherConditions : [];

  const equipmentOnly = evaluateEquipmentMovementBreakdown({
    baseSpeed,
    equipment,
    conditions: otherConditions
  });
  const wizardOnly = evaluateEquipmentMovementBreakdown({
    baseSpeed,
    equipment: {},
    conditions: wizardConditionRecord ? otherConditions.concat([wizardConditionRecord]) : otherConditions
  });
  const combined = evaluateEquipmentMovementBreakdown({
    baseSpeed,
    equipment,
    conditions: wizardConditionRecord ? otherConditions.concat([wizardConditionRecord]) : otherConditions
  });

  return {
    equipmentOnly,
    wizardOnly,
    combined,
    sameResultWhenAlone: equipmentOnly.result === wizardOnly.result,
    sameTotalDeltaWhenAlone: equipmentOnly.total === wizardOnly.total
  };
}

// ---------------------------------------------------------------------------
// A05-aligned once-only settlement & B02 approved event emission
// ---------------------------------------------------------------------------

function createEquipmentSettlementLedger(initialRevision) {
  return {
    version: 1,
    revision: Number.isSafeInteger(initialRevision) && initialRevision >= 0 ? initialRevision : 0,
    activeEffects: {},
    receipts: []
  };
}

function mapEffectsByKey(effects) {
  const out = {};
  for (let i = 0; i < effects.length; i += 1) {
    out[effects[i].effectKey] = effects[i];
  }
  return out;
}

function planEquipmentSettlement(input) {
  if (!isPlainObject(input)) throw Error('Settlement input must be a plain object.');
  const actorRef = input.actorRef || null;
  const previousEquipment = isPlainObject(input.previousEquipment) ? input.previousEquipment : {};
  const nextEquipment = isPlainObject(input.nextEquipment) ? input.nextEquipment : {};
  const commandId = input.commandId;
  const expectedRevision = input.expectedRevision;

  if (typeof commandId !== 'string' || !commandId.trim()) {
    const err = Error('A commandId is required for once-only equipment settlement.');
    err.code = 'invalid_consequence';
    throw err;
  }
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    const err = Error('expectedRevision must be a non-negative integer.');
    err.code = 'invalid_consequence';
    throw err;
  }

  const prevCollected = collectEquippedMovementEffects(previousEquipment, input.options);
  const nextCollected = collectEquippedMovementEffects(nextEquipment, input.options);
  const prevMap = mapEffectsByKey(prevCollected.effects);
  const nextMap = mapEffectsByKey(nextCollected.effects);

  const ops = [];
  const prevKeys = Object.keys(prevMap).sort();
  for (let i = 0; i < prevKeys.length; i += 1) {
    const key = prevKeys[i];
    if (!Object.prototype.hasOwnProperty.call(nextMap, key)) {
      ops.push({
        op: 'remove',
        effectKey: key,
        slot: prevMap[key].slot,
        itemId: prevMap[key].itemId,
        condition: cloneJson(prevMap[key].condition)
      });
    }
  }

  const nextKeys = Object.keys(nextMap).sort();
  for (let i = 0; i < nextKeys.length; i += 1) {
    const key = nextKeys[i];
    if (!Object.prototype.hasOwnProperty.call(prevMap, key)) {
      const sourceSlot = nextMap[key].rawSlot || nextMap[key].slot;
      const sourceItem = nextEquipment[sourceSlot] || nextEquipment[nextMap[key].slot];
      ops.push({
        op: 'add',
        effectKey: key,
        slot: nextMap[key].slot,
        itemId: nextMap[key].itemId,
        record: actorRef ? buildEquipmentMovementRecord(actorRef, sourceSlot, sourceItem) : null,
        condition: cloneJson(nextMap[key].condition)
      });
    }
  }

  const payload = {
    adapterId: ADAPTER_ID,
    commandId,
    expectedRevision,
    actorRef: actorRef ? cloneJson(actorRef) : null,
    ops,
    beforeTotalFeet: prevCollected.totalFeet,
    afterTotalFeet: nextCollected.totalFeet
  };
  const contentHash = sha256Hex(canonical(payload));

  return Object.assign({}, payload, { contentHash });
}

function settleEquipmentState(ledger, plan) {
  if (!isPlainObject(ledger) || !Array.isArray(ledger.receipts) || !isPlainObject(ledger.activeEffects)) {
    throw Error('Valid settlement ledger required.');
  }
  if (!isPlainObject(plan) || typeof plan.commandId !== 'string' || typeof plan.contentHash !== 'string') {
    throw Error('Valid settlement plan required.');
  }

  const existing = ledger.receipts.find(function (r) { return r.commandId === plan.commandId; });
  if (existing) {
    if (existing.contentHash !== plan.contentHash) {
      const conflict = Error('Equipment settlement commandId conflict with different payload.');
      conflict.code = 'command_id_conflict';
      throw conflict;
    }
    return {
      settled: true,
      replayed: true,
      receipt: cloneJson(existing),
      activeEffects: cloneJson(ledger.activeEffects),
      revision: ledger.revision
    };
  }

  if (plan.expectedRevision !== ledger.revision) {
    const stale = Error('Stale actor revision for equipment settlement.');
    stale.code = 'stale_actor_revision';
    throw stale;
  }

  const beforeRevision = ledger.revision;
  for (let i = 0; i < plan.ops.length; i += 1) {
    const op = plan.ops[i];
    if (op.op === 'remove') {
      delete ledger.activeEffects[op.effectKey];
    } else if (op.op === 'add') {
      ledger.activeEffects[op.effectKey] = cloneJson(op.record || op.condition);
    }
  }

  const changed = plan.ops.length > 0;
  if (changed) {
    ledger.revision = beforeRevision + 1;
  }

  const receipt = {
    version: 1,
    adapterId: ADAPTER_ID,
    commandId: plan.commandId,
    contentHash: plan.contentHash,
    actorRef: plan.actorRef ? cloneJson(plan.actorRef) : null,
    beforeRevision,
    afterRevision: ledger.revision,
    ops: cloneJson(plan.ops),
    beforeTotalFeet: plan.beforeTotalFeet,
    afterTotalFeet: plan.afterTotalFeet
  };
  ledger.receipts.push(receipt);

  return {
    settled: true,
    replayed: false,
    receipt: cloneJson(receipt),
    activeEffects: cloneJson(ledger.activeEffects),
    revision: ledger.revision
  };
}

function buildApprovedEquipmentEvents(input) {
  const params = isPlainObject(input) ? input : {};
  const events = [
    {
      event: 'character_equipment_updated',
      payload: {
        roomId: params.roomId || null,
        characterId: params.characterId || null,
        slot: params.slot || null,
        item: params.item ? cloneJson(params.item) : null,
        equipment: isPlainObject(params.equipment) ? cloneJson(params.equipment) : {}
      }
    }
  ];

  const settlement = params.settlement;
  if (settlement && settlement.receipt && Array.isArray(settlement.receipt.ops) && settlement.receipt.ops.length > 0) {
    events.push({
      event: 'actor_consequence',
      payload: {
        roomId: params.roomId || null,
        commandId: settlement.receipt.commandId,
        beforeRevision: settlement.receipt.beforeRevision,
        afterRevision: settlement.receipt.afterRevision,
        ops: cloneJson(settlement.receipt.ops)
      }
    });
  }

  return events;
}

// ---------------------------------------------------------------------------
// A04 hit-result consumer & fail-closed COH gate
// ---------------------------------------------------------------------------

/**
 * Evaluate whether an equipped item's chance-on-hit proc may execute from an
 * A04 (`prism-evasion-before-parry:v1`) hit result.
 *
 * Always checks equipped-state eligibility and A04 hit outcome first, and
 * fails closed (`open-gm-ruling`) on landed hits until a COH creator ruling
 * explicitly covers equipment sources.
 */
function evaluateEquipmentOnHit(input) {
  if (!isPlainObject(input)) {
    throw Error('Input must be a plain object { item, slot, equipment, hitResult }.');
  }
  const eligibility = evaluateEquippedItemEligibility(input.item, input.slot, input.equipment);
  if (!eligibility.eligible) {
    return {
      adapterId: ADAPTER_ID,
      status: 'ineligible',
      triggered: false,
      eligible: false,
      reason: eligibility.reason,
      openRules: [],
      recordedProc: null,
      gmPrompt: null
    };
  }

  const onHit = input.item && input.item.combatStats && input.item.combatStats.onHitEffects;
  if (!isPlainObject(onHit) || onHit.enabled !== true) {
    return {
      adapterId: ADAPTER_ID,
      status: 'no-on-hit-effect',
      triggered: false,
      eligible: true,
      reason: null,
      openRules: [],
      recordedProc: null,
      gmPrompt: null
    };
  }

  const hitResult = input.hitResult;
  if (!isPlainObject(hitResult) || hitResult.ruleId !== evasionBeforeParry.RULE_ID) {
    throw Error('A valid A04 hitResult (ruleId: ' + evasionBeforeParry.RULE_ID + ') is required.');
  }

  if (hitResult.status === 'open-gm-ruling' || hitResult.attackLanded === null) {
    return {
      adapterId: ADAPTER_ID,
      status: 'awaiting-hit-ruling',
      triggered: false,
      eligible: true,
      reason: 'hit-ruling-open',
      openRules: Array.isArray(hitResult.openRules) ? hitResult.openRules.slice() : [],
      recordedProc: cloneJson(onHit),
      gmPrompt: hitResult.gmPrompt || 'Hit/miss awaits GM ruling before any equipment on-hit effect can be considered.'
    };
  }

  if (hitResult.attackLanded === false) {
    return {
      adapterId: ADAPTER_ID,
      status: 'resolved-no-trigger',
      triggered: false,
      eligible: true,
      reason: 'attack-missed',
      missReason: hitResult.missReason || null,
      openRules: [],
      recordedProc: null,
      gmPrompt: null
    };
  }

  if (!COH_EQUIPMENT_POLICY.approved) {
    return {
      adapterId: ADAPTER_ID,
      status: 'open-gm-ruling',
      triggered: false,
      eligible: true,
      reason: 'coh-unapproved',
      openRules: [COH_EQUIPMENT_POLICY.openRule],
      recordedProc: cloneJson(onHit),
      gmPrompt: String(input.item.name || input.item.id) + ' landed a hit, but ' + COH_EQUIPMENT_POLICY.reason
    };
  }

  return {
    adapterId: ADAPTER_ID,
    status: 'resolved',
    triggered: true,
    eligible: true,
    reason: null,
    openRules: [],
    recordedProc: cloneJson(onHit),
    gmPrompt: null
  };
}

module.exports = {
  ADAPTER_ID,
  EQUIPMENT_EFFECT_PREFIX,
  EQUIPMENT_MOVEMENT_ORIGIN,
  APPROVED_EQUIPMENT_EVENTS,
  COH_EQUIPMENT_POLICY,
  EQUIPMENT_SLOT_KEYS,
  PRIMARY_ATTRIBUTE_KEYS,
  itemKeyFor,
  isTwoHandedWeaponItem,
  resolveCanonicalEquipmentSlot,
  compatibleSlotsForItem,
  isBrokenItem,
  evaluateEquippedItemEligibility,
  collectEligibleEquipment,
  extractItemMovementEffect,
  extractItemAttributeModifiers,
  collectEquippedAttributeModifiers,
  calculateEquipmentAttributeBonuses,
  extractItemEffects,
  collectEquippedMovementEffects,
  calculateEquipmentMovementFeet,
  buildEquipmentMovementRecord,
  evaluateEquipmentMovementBreakdown,
  compareEquipmentAndWizardMovement,
  createEquipmentSettlementLedger,
  planEquipmentSettlement,
  settleEquipmentState,
  buildApprovedEquipmentEvents,
  evaluateEquipmentOnHit
};
