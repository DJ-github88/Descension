/**
 * Pure Spell Material Link & Owned-Inventory Matcher (MYTHRILL B37/B42)
 *
 * Keeps spell material links bound strictly to stable item definition IDs
 * (originalItemStoreId || originalItemId || id), preserves human-readable item
 * metadata and the B42 per-item `consumeOnCast` / `quantityPerCast` choice across
 * export/import, and matches caster-owned inventory copies strictly by definition
 * ID (never by item name).
 *
 * Pure module: zero React, zero Zustand store imports.
 */

import spellMaterialPolicy from '../../../services/spellMaterialPolicy';

export const UNRESOLVED_MATERIAL_LABEL = 'Unresolved material (not in item catalogue)';

export const GM_MANAGED_MATERIAL_STATUS_NOTE = 'GM-managed (not auto-consumed)';

export const MATERIAL_MODE = Object.freeze({
  FOCUS: 'focus',
  CONSUMED: 'consumed'
});

export const MATERIAL_MODE_LABELS = Object.freeze({
  [MATERIAL_MODE.FOCUS]: 'Reusable focus',
  [MATERIAL_MODE.CONSUMED]: 'Consumed ingredient'
});

export const MAX_MATERIALS_PER_SPELL = spellMaterialPolicy.MAX_MATERIALS_PER_SPELL;
export const MIN_QUANTITY_PER_CAST = spellMaterialPolicy.MIN_QUANTITY_PER_CAST;
export const MAX_QUANTITY_PER_CAST = spellMaterialPolicy.MAX_QUANTITY_PER_CAST;
export const validateMaterialQuantity = spellMaterialPolicy.validateMaterialQuantity;

export const formatUnresolvedMaterialLabel = (count = 1) => (
  count > 1
    ? `${count} unresolved materials (not in item catalogue)`
    : UNRESOLVED_MATERIAL_LABEL
);

export const isItemIdToken = (token) => (
  typeof token === 'string' &&
  token.length > 0 &&
  !/\s/.test(token)
);

const normalizeIdValue = (raw) => {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
};

const hasOwn = (obj, key) => Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);

export const normalizeMaterialQuantity = (raw) => spellMaterialPolicy.normalizeMaterialQuantity(raw);

export const normalizeConsumeOnCast = (raw) => raw === true;

export const getMaterialMode = (consumeOnCast) => (
  normalizeConsumeOnCast(consumeOnCast) ? MATERIAL_MODE.CONSUMED : MATERIAL_MODE.FOCUS
);

export const getMaterialModeLabel = (consumeOnCast) => (
  MATERIAL_MODE_LABELS[getMaterialMode(consumeOnCast)]
);

export const formatMaterialRequirementLabel = ({ consumeOnCast, quantityPerCast } = {}) => {
  const modeLabel = getMaterialModeLabel(consumeOnCast);
  const quantity = normalizeMaterialQuantity(quantityPerCast);
  return quantity > 1 ? `${modeLabel} ×${quantity}` : modeLabel;
};

/**
 * Resolves the stable definition ID of a catalogue or wizard item.
 */
export const getItemDefinitionId = (item) => {
  if (!item || typeof item !== 'object') return null;
  return normalizeIdValue(
    item.definitionId ||
    item.originalItemStoreId ||
    item.originalItemId ||
    item.id
  );
};

/**
 * Resolves the stable definition ID of an owned inventory or equipped item.
 * Never reads or falls back to `item.name`.
 */
export const getOwnedItemDefinitionId = (ownedItem) => {
  if (!ownedItem || typeof ownedItem !== 'object') return null;
  return normalizeIdValue(
    ownedItem.definitionId ||
    ownedItem.originalItemStoreId ||
    ownedItem.originalItemId ||
    ownedItem.id
  );
};

/**
 * Collects all positive-quantity owned items across inventory, nested containers,
 * and equipped slots without duplicating instances that appear in both views.
 */
export const collectOwnedItems = (inventoryItems = [], equipment = null) => {
  const collected = [];
  const seenObjects = new WeakSet();
  const seenInstanceIds = new Set();

  const visit = (item) => {
    if (!item || typeof item !== 'object') return;
    if (seenObjects.has(item)) return;
    seenObjects.add(item);

    const qty = item.quantity === undefined || item.quantity === null
      ? 1
      : Number(item.quantity);
    if (Number.isFinite(qty) && qty > 0) {
      const instanceId = normalizeIdValue(item.id);
      if (!instanceId || !seenInstanceIds.has(instanceId)) {
        if (instanceId) {
          seenInstanceIds.add(instanceId);
        }
        collected.push(item);
      }
    }

    const nested = item.containerProperties?.items;
    if (Array.isArray(nested)) {
      nested.forEach(visit);
    }
  };

  if (Array.isArray(inventoryItems)) {
    inventoryItems.forEach(visit);
  }
  if (equipment && typeof equipment === 'object') {
    Object.values(equipment).forEach((equipped) => {
      if (Array.isArray(equipped)) {
        equipped.forEach(visit);
      } else {
        visit(equipped);
      }
    });
  }

  return collected;
};

/**
 * Parses `materialComponents` into ordered item definition ID tokens independently
 * of any local item catalogue. Whitespace-containing strings are treated as legacy
 * prose notes rather than item IDs.
 */
export const parseMaterialComponentIds = (materialComponents) => {
  if (!materialComponents) {
    return { ids: [], legacyText: null };
  }

  if (Array.isArray(materialComponents)) {
    const ids = [];
    const seen = new Set();
    const proseParts = [];

    materialComponents.forEach((entry) => {
      if (entry && typeof entry === 'object' && (entry.definitionId !== undefined || entry.id !== undefined)) {
        const id = normalizeIdValue(entry.definitionId ?? entry.id);
        if (id && !seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      } else if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (!trimmed) return;
        if (isItemIdToken(trimmed)) {
          if (!seen.has(trimmed)) {
            seen.add(trimmed);
            ids.push(trimmed);
          }
        } else {
          proseParts.push(trimmed);
        }
      }
    });

    return {
      ids,
      legacyText: ids.length === 0 && proseParts.length > 0 ? proseParts.join(', ') : null
    };
  }

  if (typeof materialComponents === 'string') {
    const trimmed = materialComponents.trim();
    if (!trimmed) {
      return { ids: [], legacyText: null };
    }

    const tokens = trimmed.split(',').map((t) => t.trim()).filter(Boolean);
    if (tokens.length > 0 && tokens.every(isItemIdToken)) {
      return {
        ids: Array.from(new Set(tokens)),
        legacyText: null
      };
    }

    return {
      ids: [],
      legacyText: trimmed
    };
  }

  return { ids: [], legacyText: null };
};

/**
 * Builds a canonical portable reference object for an item linked in a spell.
 * B42 adds the explicit focus/ingredient choice and quantity per cast.
 */
export const buildMaterialComponentRef = (item, existingRef = null) => {
  const definitionId = getItemDefinitionId(item) || normalizeIdValue(existingRef?.definitionId ?? existingRef?.id);
  if (!definitionId) return null;

  const name = (
    (typeof item?.name === 'string' && item.name.trim()) ||
    (typeof existingRef?.name === 'string' && existingRef.name.trim()) ||
    UNRESOLVED_MATERIAL_LABEL
  );
  const hasExplicitMode = hasOwn(item, 'consumeOnCast') || hasOwn(existingRef, 'consumeOnCast');
  const consumeOnCast = hasOwn(item, 'consumeOnCast')
    ? normalizeConsumeOnCast(item.consumeOnCast)
    : (hasOwn(existingRef, 'consumeOnCast') ? normalizeConsumeOnCast(existingRef.consumeOnCast) : false);
  const quantityPerCast = normalizeMaterialQuantity(
    hasOwn(item, 'quantityPerCast') ? item.quantityPerCast : existingRef?.quantityPerCast
  );

  const ref = {
    id: definitionId,
    definitionId,
    name: String(name).trim().slice(0, 120),
    consumeOnCast,
    quantityPerCast
  };
  if (!hasExplicitMode || existingRef?.modeDefaulted === true) {
    ref.modeDefaulted = true;
  }
  const itemHasRealName = typeof item?.name === 'string' && item.name.trim() && item.name.trim() !== UNRESOLVED_MATERIAL_LABEL;
  const existingHasRealName = typeof existingRef?.name === 'string' && existingRef.name.trim() && existingRef.name.trim() !== UNRESOLVED_MATERIAL_LABEL;
  if ((item?.placeholder === true || existingRef?.placeholder === true) && !itemHasRealName && !existingHasRealName) {
    ref.placeholder = true;
  }
  const type = item?.type || existingRef?.type;
  const subtype = item?.subtype || existingRef?.subtype;
  const quality = item?.quality || existingRef?.quality;
  const iconId = item?.iconId || existingRef?.iconId;
  if (type) ref.type = String(type);
  if (subtype) ref.subtype = String(subtype);
  if (quality) ref.quality = String(quality);
  if (iconId) ref.iconId = String(iconId);
  return ref;
};

/**
 * Cleans and deduplicates an array of materialComponentRefs by definitionId.
 * Every returned ref carries an explicit B42 focus/ingredient boolean and
 * quantityPerCast (1..100); missing legacy values default to a reusable focus ×1.
 */
export const normalizeMaterialComponentRefs = (refs) => {
  if (!Array.isArray(refs) || refs.length === 0) return undefined;
  const normalized = [];
  const seen = new Set();

  refs.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const definitionId = normalizeIdValue(raw.definitionId ?? raw.id);
    if (!definitionId || seen.has(definitionId)) return;
    seen.add(definitionId);
    const ref = buildMaterialComponentRef(raw, raw);
    if (ref) normalized.push(ref);
  });

  return normalized.length > 0 ? normalized : undefined;
};

/**
 * Keeps materialComponentRefs synchronized in the exact order of `orderedIds`,
 * enriching from local `catalogItems` when present and preserving imported names,
 * modes, and quantities from `existingRefs` when absent locally.
 */
export const syncMaterialComponentRefs = (orderedIds = [], existingRefs = [], catalogItems = []) => {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return undefined;
  }

  const catalogById = new Map();
  if (Array.isArray(catalogItems)) {
    catalogItems.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const directId = normalizeIdValue(item.id);
      const defId = getItemDefinitionId(item);
      if (directId && !catalogById.has(directId)) catalogById.set(directId, item);
      if (defId && !catalogById.has(defId)) catalogById.set(defId, item);
    });
  }

  const existingById = new Map();
  const normalizedExisting = normalizeMaterialComponentRefs(existingRefs) || [];
  normalizedExisting.forEach((ref) => {
    existingById.set(ref.definitionId, ref);
  });

  const synced = [];
  const seen = new Set();
  orderedIds.forEach((rawId) => {
    const id = normalizeIdValue(typeof rawId === 'object' ? (rawId.definitionId ?? rawId.id) : rawId);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const catItem = catalogById.get(id);
    const prevRef = existingById.get(id);
    const ref = buildMaterialComponentRef(
      catItem || prevRef || { id, name: UNRESOLVED_MATERIAL_LABEL, placeholder: true },
      prevRef
    );
    if (ref) synced.push(ref);
  });

  return synced.length > 0 ? synced : undefined;
};

/**
 * Normalizes the Wizard-authored material input into B42 Form A:
 * ordered ID tokens plus explicit per-item refs. Structured Form B entries are
 * enriched in place with the same explicit fields. Legacy prose is left alone.
 */
export const normalizeResourceCostMaterialLinks = (resourceCost) => {
  if (!resourceCost || typeof resourceCost !== 'object' || Array.isArray(resourceCost)) {
    return resourceCost;
  }

  const cost = JSON.parse(JSON.stringify(resourceCost));
  const canonicalMaterials = Array.isArray(cost.materials) ? cost.materials : null;
  const rawComponents = cost.materialComponents;
  const parsed = parseMaterialComponentIds(rawComponents);
  const materialIds = parsed.ids.length > 0
    ? parsed.ids
    : (canonicalMaterials ? canonicalMaterials.map((entry) => normalizeIdValue(entry?.definitionId ?? entry?.id)).filter(Boolean) : []);

  if (materialIds.length === 0) {
    return cost;
  }

  const existingRefs = normalizeMaterialComponentRefs(cost.materialComponentRefs) || [];
  const canonicalRefs = normalizeMaterialComponentRefs(canonicalMaterials) || [];
  const structuredRefs = Array.isArray(rawComponents)
    ? normalizeMaterialComponentRefs(rawComponents) || []
    : [];
  const refsById = new Map();
  [...canonicalRefs, ...structuredRefs, ...existingRefs].forEach((ref) => {
    refsById.set(ref.definitionId, { ...(refsById.get(ref.definitionId) || {}), ...ref });
  });

  const isRawExplicitMode = (raw) => Boolean(
    raw &&
    typeof raw === 'object' &&
    typeof raw.consumeOnCast === 'boolean' &&
    raw.modeDefaulted !== true
  );
  const explicitIds = new Set();
  const rawRefSources = [
    cost.materialComponentRefs,
    canonicalMaterials,
    Array.isArray(rawComponents) ? rawComponents : []
  ];
  rawRefSources.forEach((source) => {
    if (!Array.isArray(source)) return;
    source.forEach((raw) => {
      const id = normalizeIdValue(raw?.definitionId ?? raw?.id);
      if (id && isRawExplicitMode(raw)) explicitIds.add(id);
    });
  });

  const syncedRefs = syncMaterialComponentRefs(materialIds, [...refsById.values()], []);
  if (syncedRefs) {
    cost.materialComponentRefs = syncedRefs.map((ref) => (
      explicitIds.has(ref.definitionId) ? ref : { ...ref, modeDefaulted: true }
    ));
  } else {
    delete cost.materialComponentRefs;
  }

  if (Array.isArray(rawComponents)) {
    cost.materialComponents = rawComponents.map((entry) => {
      if (entry && typeof entry === 'object') {
        const id = normalizeIdValue(entry.definitionId ?? entry.id);
        const ref = syncedRefs?.find((r) => r.definitionId === id);
        return ref ? { ...entry, ...ref } : entry;
      }
      return entry;
    });
  } else if (typeof rawComponents === 'string' && rawComponents.trim()) {
    cost.materialComponents = rawComponents;
  } else {
    cost.materialComponents = materialIds.join(',');
  }

  if (Array.isArray(cost.components) && cost.components.includes('material') === false) {
    cost.components = [...cost.components, 'material'];
  } else if (!Array.isArray(cost.components) && canonicalMaterials) {
    cost.components = ['material'];
  }

  if (canonicalMaterials) {
    delete cost.materials;
  }

  return cost;
};

const isExplicitModeRef = (rawRef) => (
  Boolean(rawRef) &&
  typeof rawRef === 'object' &&
  Object.prototype.hasOwnProperty.call(rawRef, 'consumeOnCast') &&
  typeof rawRef.consumeOnCast === 'boolean' &&
  rawRef.modeDefaulted !== true
);

const formatOwnedStatusLabel = (entry) => {
  if (entry.owned) {
    return `In owned inventory (×${entry.ownedQuantity})`;
  }
  if (entry.hasSameNameDecoy) {
    return 'Missing from owned inventory (same-name item does not match linked ID)';
  }
  return 'Missing from owned inventory';
};

/**
 * Resolves spell material links against the local catalogue, preserved
 * `materialComponentRefs`, and the caster's owned inventory/equipment strictly by
 * stable item definition ID.
 */
export const resolveSpellMaterialLinks = ({
  materialComponents,
  materialComponentRefs,
  materials,
  resolvedRefs,
  materialText,
  catalogItems = [],
  inventoryItems = [],
  equipment = null
} = {}) => {
  const catalogById = new Map();
  if (Array.isArray(catalogItems)) {
    catalogItems.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const directId = normalizeIdValue(item.id);
      const defId = getItemDefinitionId(item);
      if (directId && !catalogById.has(directId)) catalogById.set(directId, item);
      if (defId && !catalogById.has(defId)) catalogById.set(defId, item);
    });
  }

  const rawRefsById = new Map();
  if (Array.isArray(materialComponentRefs)) {
    materialComponentRefs.forEach((raw) => {
      const id = normalizeIdValue(raw?.definitionId ?? raw?.id);
      if (id) rawRefsById.set(id, raw);
    });
  }
  const normalizedRefs = normalizeMaterialComponentRefs(
    resolvedRefs !== undefined ? resolvedRefs : materialComponentRefs
  ) || [];
  const refsById = new Map(normalizedRefs.map((ref) => [ref.definitionId, ref]));

  const ownedPool = collectOwnedItems(inventoryItems, equipment);
  const ownedByDefId = new Map();
  ownedPool.forEach((ownedItem) => {
    const defId = getOwnedItemDefinitionId(ownedItem);
    if (!defId) return;
    if (!ownedByDefId.has(defId)) {
      ownedByDefId.set(defId, []);
    }
    ownedByDefId.get(defId).push(ownedItem);
  });

  const buildEntry = ({ defId, fallbackItem = null, inlineEntry = null }) => {
    const catalogItem = catalogById.get(defId) || null;
    const savedRef = refsById.get(defId) || null;
    const inlineRef = inlineEntry && typeof inlineEntry === 'object' ? inlineEntry : null;
    const rawModeRef = rawRefsById.get(defId) || inlineRef;
    const consumeOnCastExplicit = isExplicitModeRef(rawModeRef);
    const consumeOnCast = normalizeConsumeOnCast(
      savedRef?.consumeOnCast ?? inlineRef?.consumeOnCast
    );
    const quantityPerCast = normalizeMaterialQuantity(
      savedRef?.quantityPerCast ?? inlineRef?.quantityPerCast
    );
    const modeLabel = getMaterialModeLabel(consumeOnCast);
    const requirementLabel = formatMaterialRequirementLabel({ consumeOnCast, quantityPerCast });

    const matchedOwnedItems = ownedByDefId.get(defId) || [];
    const ownedQuantity = matchedOwnedItems.reduce(
      (sum, item) => sum + Math.max(1, Number(item?.quantity ?? 1) || 1),
      0
    );
    const owned = ownedQuantity > 0;
    const usableName = (value, source) => (
      source?.placeholder === true ? '' : (typeof value === 'string' ? value.trim() : '')
    );
    const knownName = (
      (typeof catalogItem?.name === 'string' && catalogItem.name.trim()) ||
      (typeof matchedOwnedItems[0]?.name === 'string' && matchedOwnedItems[0].name.trim()) ||
      usableName(savedRef?.name, savedRef) ||
      usableName(inlineRef?.name, inlineRef) ||
      usableName(fallbackItem?.name, fallbackItem) ||
      ''
    );
    const hasKnownName = Boolean(knownName);
    const displayName = hasKnownName ? knownName : UNRESOLVED_MATERIAL_LABEL;
    const hasSameNameDecoy = Boolean(
      !owned &&
      hasKnownName &&
      ownedPool.some((item) => (
        typeof item?.name === 'string' &&
        item.name.trim().toLowerCase() === knownName.toLowerCase() &&
        getOwnedItemDefinitionId(item) !== defId
      ))
    );

    const entry = {
      id: defId,
      definitionId: defId,
      resolved: hasKnownName,
      item: catalogItem || matchedOwnedItems[0] || savedRef || inlineRef || fallbackItem || null,
      displayName,
      owned,
      ownedQuantity,
      matchedOwnedItemIds: matchedOwnedItems.map((i) => normalizeIdValue(i?.id)).filter(Boolean),
      hasSameNameDecoy,
      fromPreservedRef: Boolean(!catalogItem && savedRef?.name),
      consumeOnCast,
      consumeOnCastExplicit,
      quantityPerCast,
      mode: getMaterialMode(consumeOnCast),
      modeLabel,
      requirementLabel
    };
    entry.ownershipLabel = formatOwnedStatusLabel(entry);
    entry.gmManagedLabel = consumeOnCastExplicit
      ? `${entry.displayName} — ${entry.ownershipLabel}`
      : `${entry.displayName} — ${entry.ownershipLabel} · ${GM_MANAGED_MATERIAL_STATUS_NOTE}`;
    entry.cardLabel = `${entry.displayName} — ${entry.requirementLabel} · ${entry.ownershipLabel}`;
    return entry;
  };

  let entries = [];
  let legacyText = null;
  const sourceComponents = materialComponents !== undefined
    ? materialComponents
    : (Array.isArray(materials) ? materials : undefined);

  if (Array.isArray(sourceComponents)) {
    const seen = new Set();
    const proseParts = [];

    sourceComponents.forEach((raw) => {
      if (raw && typeof raw === 'object') {
        const rawId = normalizeIdValue(raw.definitionId ?? raw.id);
        const dedupeKey = rawId || (raw.name ? `name:${String(raw.name).trim()}` : '');
        if (!dedupeKey || seen.has(dedupeKey)) return;
        seen.add(dedupeKey);
        entries.push(buildEntry({ defId: rawId || dedupeKey, inlineEntry: raw, fallbackItem: raw }));
        return;
      }
      if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return;
        if (catalogById.has(trimmed) || isItemIdToken(trimmed)) {
          if (seen.has(trimmed)) return;
          seen.add(trimmed);
          entries.push(buildEntry({ defId: trimmed }));
        } else {
          proseParts.push(trimmed);
        }
      }
    });

    if (entries.length === 0 && proseParts.length > 0) {
      legacyText = proseParts.join(', ');
    }
  } else if (typeof sourceComponents === 'string') {
    const trimmed = sourceComponents.trim();
    if (trimmed) {
      if (catalogById.has(trimmed)) {
        entries = [buildEntry({ defId: trimmed })];
      } else {
        const parsed = parseMaterialComponentIds(trimmed);
        if (parsed.legacyText) {
          legacyText = parsed.legacyText;
        } else {
          entries = parsed.ids.map((id) => buildEntry({ defId: id }));
        }
      }
    }
  } else if (Array.isArray(materialComponentRefs)) {
    const seen = new Set();
    materialComponentRefs.forEach((raw) => {
      const id = normalizeIdValue(raw?.definitionId ?? raw?.id);
      if (!id || seen.has(id)) return;
      seen.add(id);
      entries.push(buildEntry({ defId: id }));
    });
  }

  const explicitEntries = entries.filter((entry) => entry.consumeOnCastExplicit);
  const resolvedNames = entries.filter((e) => e.resolved).map((e) => e.displayName);
  const unresolvedCount = entries.filter((e) => !e.resolved).length;
  const itemLabels = entries.filter((entry) => entry.resolved).map((entry) => entry.displayName).filter(Boolean);
  if (unresolvedCount > 0) {
    itemLabels.push(formatUnresolvedMaterialLabel(unresolvedCount));
  }

  const itemsSummary = itemLabels.join(', ');
  const explicitNotes = typeof materialText === 'string' ? materialText.trim() : '';
  const notesText = explicitNotes || legacyText || '';
  const gmManagedLabel = entries.length > 0
    ? entries.map((e) => e.gmManagedLabel).join('; ')
    : (notesText ? `${notesText} — ${GM_MANAGED_MATERIAL_STATUS_NOTE}` : '');

  return {
    entries,
    legacyText,
    resolvedNames,
    unresolvedCount,
    itemLabels,
    itemsSummary,
    notesText,
    gmManagedLabel,
    hasExplicitModes: explicitEntries.length > 0,
    allExplicitModes: entries.length > 0 && explicitEntries.length === entries.length,
    allOwned: entries.length > 0 && entries.every((e) => e.owned),
    anyMissing: entries.some((e) => !e.owned),
    anySameNameDecoy: entries.some((e) => e.hasSameNameDecoy),
    hasItems: entries.length > 0,
    hasNotes: Boolean(notesText),
    hasAny: entries.length > 0 || Boolean(notesText)
  };
};
