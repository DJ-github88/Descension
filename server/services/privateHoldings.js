/**
 * Server-Authoritative Owner-Private Inventory Holdings (MYTHRILL B42)
 *
 * Implements INT-40=D_MATERIAL_LINKED_ATOMIC storage, privacy projection, H14 GM share checks,
 * owner mutations, and atomic ingredient consumption inside the actor_consequence commit boundary.
 *
 * Holdings live exclusively under `room.gameState.privateHoldings[characterId]` and are stripped
 * by `roomAccessService.projectGameStateForClient` from public room_state / game_state_sync.
 */

const checkpoint = require('./roomCheckpoint');
const spellMaterialPolicy = require('../shared/services/spellMaterialPolicy');

const CONTRACT_VERSION = spellMaterialPolicy.INVENTORY_CONTRACT_VERSION;
const MAX_HOLDINGS_ITEMS = 500;
const MAX_ITEM_QUANTITY = 100000;

const OPTIONAL_STRING_FIELDS = ['type', 'subtype', 'iconId', 'quality', 'description', 'durability'];
const OPTIONAL_NUMBER_FIELDS = ['maxStackSize', 'width', 'height', 'rotation', 'weight', 'value'];

function fail(code, message = code, details = null) {
  const error = new Error(message);
  error.code = code;
  if (details && typeof details === 'object') {
    error.details = details;
  }
  throw error;
}

function own(obj, key) {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeCharacterId(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 160 || /\s/.test(raw)) return null;
  return raw.trim();
}

function sanitizePosition(pos) {
  if (!isPlainObject(pos)) return null;
  const x = pos.x !== undefined ? Number(pos.x) : (pos.col !== undefined ? Number(pos.col) : null);
  const y = pos.y !== undefined ? Number(pos.y) : (pos.row !== undefined ? Number(pos.row) : null);
  if (!Number.isSafeInteger(x) || x < 0 || x > 500 || !Number.isSafeInteger(y) || y < 0 || y > 500) {
    return null;
  }
  return { row: y, col: x };
}

function normalizeItemEntry(raw, { strict = true } = {}) {
  if (!isPlainObject(raw)) {
    if (strict) fail('invalid_inventory_item', 'Inventory item must be a plain object.');
    return null;
  }
  const instanceId = spellMaterialPolicy.normalizeIdToken(raw.instanceId !== undefined ? raw.instanceId : raw.id);
  const definitionId = spellMaterialPolicy.getOwnedItemDefinitionId(raw);
  if (!instanceId || !definitionId) {
    if (strict) fail('invalid_inventory_item', 'Inventory item requires valid non-whitespace id/instanceId and definitionId.');
    return null;
  }

  const rawQty = raw.quantity === undefined || raw.quantity === null ? 1 : Number(raw.quantity);
  if (!Number.isSafeInteger(rawQty) || rawQty < 0 || rawQty > MAX_ITEM_QUANTITY) {
    if (strict) fail('invalid_inventory_item', 'Inventory item quantity must be a whole number from 0 to ' + MAX_ITEM_QUANTITY + '.');
    return null;
  }
  if (rawQty === 0) {
    return null;
  }

  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 120)
    : definitionId;

  const entry = {
    id: spellMaterialPolicy.normalizeIdToken(raw.id) || instanceId,
    instanceId,
    definitionId,
    name,
    quantity: rawQty
  };

  if (typeof raw.broken === 'boolean') {
    entry.broken = raw.broken;
  }
  if (raw.originalItemId !== undefined && raw.originalItemId !== null) {
    const orig = spellMaterialPolicy.normalizeIdToken(raw.originalItemId);
    if (orig) entry.originalItemId = orig;
  }
  if (raw.originalItemStoreId !== undefined && raw.originalItemStoreId !== null) {
    const storeId = spellMaterialPolicy.normalizeIdToken(raw.originalItemStoreId);
    if (storeId) entry.originalItemStoreId = storeId;
  }

  for (const field of OPTIONAL_STRING_FIELDS) {
    if (typeof raw[field] === 'string' && raw[field].length <= 500) {
      entry[field] = raw[field];
    } else if (field === 'durability' && Number.isSafeInteger(raw.durability) && raw.durability >= 0) {
      entry.durability = raw.durability;
    }
  }
  for (const field of OPTIONAL_NUMBER_FIELDS) {
    if (typeof raw[field] === 'number' && Number.isFinite(raw[field]) && raw[field] >= 0 && raw[field] <= 1000000) {
      entry[field] = raw[field];
    }
  }
  if (raw.position !== undefined && raw.position !== null) {
    const pos = sanitizePosition(raw.position);
    if (pos) entry.position = pos;
  }

  return entry;
}

function normalizeHoldingsItems(rawItems, options = {}) {
  const { strict = true } = options;
  if (!Array.isArray(rawItems)) {
    if (strict) fail('invalid_inventory_payload', 'Inventory items must be an array.');
    return [];
  }
  if (rawItems.length > MAX_HOLDINGS_ITEMS) {
    fail('inventory_capacity_exceeded', `Private inventory holds at most ${MAX_HOLDINGS_ITEMS} stacks.`);
  }
  const seenInstances = new Set();
  const normalized = [];
  for (const raw of rawItems) {
    const item = normalizeItemEntry(raw, { strict });
    if (!item) continue;
    if (seenInstances.has(item.instanceId)) {
      if (strict) {
        fail('invalid_inventory_item', `Duplicate inventory stack instanceId "${item.instanceId}".`);
      }
      continue;
    }
    seenInstances.add(item.instanceId);
    normalized.push(item);
  }
  return normalized;
}

function getHoldings(room, characterId, fallbackOwnerUid = null) {
  const cid = normalizeCharacterId(characterId);
  if (!cid) fail('invalid_character_id', 'Invalid characterId.');
  const existing = room?.gameState?.privateHoldings?.[cid];
  if (existing && isPlainObject(existing)) {
    return {
      characterId: cid,
      ownerUserId: typeof existing.ownerUserId === 'string' ? existing.ownerUserId : (fallbackOwnerUid || null),
      revision: Number.isSafeInteger(existing.revision) && existing.revision >= 0 ? existing.revision : 0,
      updatedAt: Number.isFinite(existing.updatedAt) ? existing.updatedAt : null,
      updatedByUid: typeof existing.updatedByUid === 'string' ? existing.updatedByUid : null,
      items: Array.isArray(existing.items) ? clone(existing.items) : []
    };
  }
  return {
    characterId: cid,
    ownerUserId: fallbackOwnerUid || null,
    revision: 0,
    updatedAt: null,
    updatedByUid: null,
    items: []
  };
}

function hasActiveGmShare(room, characterId, viewerUid, ownerUid = null) {
  const cid = normalizeCharacterId(characterId);
  if (!cid || !room || !viewerUid || room.gmId !== viewerUid) return false;
  if (room.gmDisconnectedAt !== null && room.gmDisconnectedAt !== undefined) return false;
  const share = room.inventoryShares?.[cid];
  if (!share || !isPlainObject(share)) return false;
  if (ownerUid && share.ownerUserId && share.ownerUserId !== ownerUid) return false;
  if (share.gmUserId !== viewerUid) return false;
  if (share.roomId !== room.id) return false;
  if (!share.sessionId || share.sessionId !== room.gmSessionId) return false;
  return true;
}

function canViewHoldings(room, characterId, ownerUid, viewerUid) {
  const cid = normalizeCharacterId(characterId);
  if (!cid || !viewerUid) {
    return { allowed: false, code: 'PRIVATE_DATA_FORBIDDEN' };
  }
  if (ownerUid && viewerUid === ownerUid) {
    return { allowed: true, mode: 'owner' };
  }
  if (hasActiveGmShare(room, cid, viewerUid, ownerUid)) {
    return { allowed: true, mode: 'shared-gm' };
  }
  return { allowed: false, code: 'PRIVATE_DATA_FORBIDDEN' };
}

function projectHoldingsForViewer(room, characterId, ownerUid, viewerUid) {
  const access = canViewHoldings(room, characterId, ownerUid, viewerUid);
  if (!access.allowed) {
    fail(access.code, 'Access to private inventory holdings is forbidden.');
  }
  const holdings = getHoldings(room, characterId, ownerUid);
  return {
    contractVersion: CONTRACT_VERSION,
    characterId: holdings.characterId,
    ownerUserId: ownerUid || holdings.ownerUserId,
    revision: holdings.revision,
    updatedAt: holdings.updatedAt,
    items: clone(holdings.items),
    accessMode: access.mode,
    readOnly: access.mode !== 'owner'
  };
}

function stageOwnerMutation(room, nextGameState, { characterId, ownerUid, actorUid, items, expectedRevision = undefined }) {
  const cid = normalizeCharacterId(characterId);
  if (!cid) fail('invalid_character_id', 'Invalid characterId.');
  if (!actorUid || !ownerUid || actorUid !== ownerUid) {
    fail('forbidden', 'Only the character owner may mutate private inventory holdings.');
  }
  if (!nextGameState || typeof nextGameState !== 'object') {
    fail('invalid_game_state', 'nextGameState must be an object.');
  }

  const prior = getHoldings(room, cid, ownerUid);
  if (expectedRevision !== undefined && expectedRevision !== null) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== prior.revision) {
      fail('revision_conflict', 'Private inventory revision mismatch; refresh holdings and retry.');
    }
  }

  const normalizedItems = normalizeHoldingsItems(items, { strict: true });
  const changed = checkpoint.canonicalHash(prior.items) !== checkpoint.canonicalHash(normalizedItems) ||
    prior.ownerUserId !== ownerUid ||
    prior.revision === 0;

  if (!nextGameState.privateHoldings || !isPlainObject(nextGameState.privateHoldings)) {
    nextGameState.privateHoldings = {};
  }

  const nextRecord = {
    characterId: cid,
    ownerUserId: ownerUid,
    revision: prior.revision + 1,
    updatedAt: Date.now(),
    updatedByUid: actorUid,
    items: normalizedItems
  };
  nextGameState.privateHoldings[cid] = nextRecord;

  return {
    holdings: clone(nextRecord),
    changed
  };
}

function applyLegacyInventoryUpdate(room, actorUid, characterId, inventoryData) {
  const cid = normalizeCharacterId(characterId);
  if (!cid || !room?.gameState || !inventoryData || !isPlainObject(inventoryData)) {
    return { holdings: null, changed: false };
  }
  const rawItems = Array.isArray(inventoryData.items)
    ? inventoryData.items
    : (Array.isArray(inventoryData.inventory?.items) ? inventoryData.inventory.items : null);
  if (!rawItems) {
    return { holdings: null, changed: false };
  }

  const normalizedItems = normalizeHoldingsItems(rawItems, { strict: false });
  const prior = getHoldings(room, cid, actorUid);
  const changed = checkpoint.canonicalHash(prior.items) !== checkpoint.canonicalHash(normalizedItems) ||
    prior.ownerUserId !== actorUid ||
    prior.revision === 0;

  if (!changed) {
    return { holdings: prior, changed: false };
  }

  if (!room.gameState.privateHoldings || !isPlainObject(room.gameState.privateHoldings)) {
    room.gameState.privateHoldings = {};
  }

  const nextRecord = {
    characterId: cid,
    ownerUserId: actorUid,
    revision: prior.revision + 1,
    updatedAt: Date.now(),
    updatedByUid: actorUid,
    items: normalizedItems
  };
  room.gameState.privateHoldings[cid] = nextRecord;
  return { holdings: clone(nextRecord), changed: true };
}

function resolveEquipmentForActor(room, sourceRef, sourceToken) {
  if (sourceToken?.character?.equipment && isPlainObject(sourceToken.character.equipment)) {
    return sourceToken.character.equipment;
  }
  if (sourceToken?.equipment && isPlainObject(sourceToken.equipment)) {
    return sourceToken.equipment;
  }
  const cid = sourceRef?.characterId;
  if (cid && room?.players) {
    for (const member of room.players.values()) {
      if (member?.character?.id === cid && member.character.equipment && isPlainObject(member.character.equipment)) {
        return member.character.equipment;
      }
    }
  }
  return null;
}

function evaluateForActor(room, sourceRef, sourceToken, materials, holdingsOverride = null) {
  if (!Array.isArray(materials) || materials.length === 0) {
    return {
      ok: true,
      checked: [],
      consumed: [],
      deductions: [],
      nextItems: Array.isArray(holdingsOverride) ? clone(holdingsOverride) : [],
      changed: false
    };
  }
  if (!sourceRef || sourceRef.kind !== 'character') {
    return {
      ok: false,
      code: 'unsupported_source_route',
      reason: 'Material component transactions require a primary owner PC source.'
    };
  }
  const cid = normalizeCharacterId(sourceRef.characterId);
  if (!cid) {
    return {
      ok: false,
      code: 'material_requirement_unmet',
      reason: 'Primary character identifier required for private inventory check.'
    };
  }

  const holdingsItems = Array.isArray(holdingsOverride)
    ? holdingsOverride
    : getHoldings(room, cid, sourceRef.ownerUid).items;
  const equipment = resolveEquipmentForActor(room, sourceRef, sourceToken);

  return spellMaterialPolicy.evaluatePrivateHoldingsForMaterials({
    materials,
    holdingsItems,
    equipment
  });
}

function applyDeductionsToFullItems(items, deductions) {
  if (!Array.isArray(deductions) || deductions.length === 0) {
    return clone(items || []);
  }
  const deductionByInstance = new Map();
  for (const d of deductions) {
    deductionByInstance.set(d.instanceId, (deductionByInstance.get(d.instanceId) || 0) + d.deducted);
  }
  const out = [];
  for (const item of clone(items || [])) {
    const instId = spellMaterialPolicy.normalizeIdToken(item.instanceId || item.id);
    const dec = deductionByInstance.get(instId) || 0;
    if (dec > 0) {
      deductionByInstance.delete(instId);
      const baseQty = item.quantity !== undefined && item.quantity !== null ? Number(item.quantity) : 1;
      const remaining = baseQty - dec;
      if (remaining > 0) {
        item.quantity = remaining;
        out.push(item);
      }
    } else {
      out.push(item);
    }
  }
  return out;
}

function applySpellMaterialCommit(room, nextGameState, approval, sourceToken) {
  const materials = Array.isArray(approval?.materials) ? approval.materials : [];
  if (materials.length === 0) {
    return { ok: true, transaction: null, update: null };
  }
  if (!spellMaterialPolicy.isMaterialExecutionApproved()) {
    return { ok: false, code: 'material_policy_unapproved', reason: 'Material component execution policy is not approved.' };
  }
  if (!approval?.source || approval.source.kind !== 'character') {
    return { ok: false, code: 'unsupported_source_route', reason: 'Material component transactions require a primary owner PC source.' };
  }
  const cid = normalizeCharacterId(approval.source.characterId);
  if (!cid) {
    return { ok: false, code: 'material_requirement_unmet', reason: 'Primary character identifier required for material commit.' };
  }

  const stagedExisting = nextGameState?.privateHoldings?.[cid];
  const prior = stagedExisting && isPlainObject(stagedExisting)
    ? {
      characterId: cid,
      ownerUserId: typeof stagedExisting.ownerUserId === 'string' ? stagedExisting.ownerUserId : approval.source.ownerUid,
      revision: Number.isSafeInteger(stagedExisting.revision) && stagedExisting.revision >= 0 ? stagedExisting.revision : 0,
      updatedAt: Number.isFinite(stagedExisting.updatedAt) ? stagedExisting.updatedAt : null,
      updatedByUid: typeof stagedExisting.updatedByUid === 'string' ? stagedExisting.updatedByUid : null,
      items: Array.isArray(stagedExisting.items) ? clone(stagedExisting.items) : []
    }
    : getHoldings(room, cid, approval.source.ownerUid);

  const evalResult = evaluateForActor(room, approval.source, sourceToken, materials, prior.items);
  if (!evalResult.ok) {
    return evalResult;
  }

  const beforeRevision = prior.revision;
  let afterRevision = beforeRevision;
  let updatedHoldings = prior;

  if (evalResult.changed) {
    if (!nextGameState.privateHoldings || !isPlainObject(nextGameState.privateHoldings)) {
      nextGameState.privateHoldings = {};
    }
    afterRevision = beforeRevision + 1;
    updatedHoldings = {
      characterId: cid,
      ownerUserId: approval.source.ownerUid,
      revision: afterRevision,
      updatedAt: Date.now(),
      updatedByUid: approval.source.ownerUid,
      items: applyDeductionsToFullItems(prior.items, evalResult.deductions)
    };
    nextGameState.privateHoldings[cid] = updatedHoldings;
  }

  return {
    ok: true,
    transaction: {
      contractVersion: CONTRACT_VERSION,
      characterId: cid,
      ownerUserId: approval.source.ownerUid,
      checked: clone(evalResult.checked),
      consumed: clone(evalResult.consumed),
      deductions: clone(evalResult.deductions),
      beforeRevision,
      afterRevision
    },
    update: {
      characterId: cid,
      ownerUserId: approval.source.ownerUid,
      changed: Boolean(evalResult.changed),
      holdings: clone(updatedHoldings)
    }
  };
}

function publicMaterialsConsumed(materialTransaction) {
  if (!materialTransaction || !Array.isArray(materialTransaction.consumed) || materialTransaction.consumed.length === 0) {
    return null;
  }
  return materialTransaction.consumed.map(entry => ({
    definitionId: entry.definitionId,
    name: entry.name,
    quantityConsumed: entry.quantity
  }));
}

module.exports = {
  CONTRACT_VERSION,
  MAX_HOLDINGS_ITEMS,
  MAX_ITEM_QUANTITY,
  own,
  normalizeCharacterId,
  normalizeItemEntry,
  normalizeHoldingsItems,
  getHoldings,
  hasActiveGmShare,
  canViewHoldings,
  projectHoldingsForViewer,
  stageOwnerMutation,
  applyLegacyInventoryUpdate,
  evaluateForActor,
  applySpellMaterialCommit,
  publicMaterialsConsumed
};
