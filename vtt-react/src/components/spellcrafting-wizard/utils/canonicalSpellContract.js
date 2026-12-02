/**
 * Pure, dependency-free Spell Wizard canonical contract constants & import hygiene.
 *
 * Shared by canonicalSpellSave.js, SpellLibraryContext.js, libraryManager.js,
 * spellSerializer.js, and SpellwizardApp.jsx without introducing circular imports
 * or pulling React/Firebase into pure utility modules.
 */

/** Transient Wizard editing/UI session flags — excluded from both draft and outer saved record. */
export const TRANSIENT_WIZARD_KEYS = Object.freeze([
  'editMode',
  'editingSpellId',
  'errors',
  'warnings',
  'validation',
  'isValid',
  'currentStep',
  'completedSteps',
  'wizardFlow'
]);

/** Outer approval/revision metadata — preserved on library record, never written into authoredDraft or serializedData. */
export const APPROVAL_REVISION_METADATA_KEYS = Object.freeze([
  'approvalRevision',
  'approvedRevision',
  'approvalStatus',
  'approvalMetadata',
  'approvalHistory',
  'approvedAt',
  'approvedBy',
  'approvedHash',
  'approvedDefinitionVersion',
  'definitionVersion',
  'revision',
  'localRevision',
  'confirmedRevision',
  'registryRevision'
]);

/** Outer library persistence metadata preserved across edit/update cycles. */
export const OUTER_PERSISTENCE_METADATA_KEYS = Object.freeze([
  'folderId',
  'isShared',
  'userId',
  'createdAt',
  'updatedAt',
  'isUserCreated'
]);

/** Outer library persistence/display metadata — excluded from authoredDraft and serializedData. */
export const LIBRARY_METADATA_KEYS = Object.freeze([
  'id',
  'authoredDefinitionId',
  'categoryIds',
  'categories',
  'source',
  'isCustom',
  'isUserCreated',
  'createdAt',
  'updatedAt',
  'userId',
  'lastSaved',
  'dateCreated',
  'lastModified',
  'folderId',
  'isShared',
  'humanReadable',
  'gameCode',
  ...APPROVAL_REVISION_METADATA_KEYS
]);

/** Derived outer card-display keys synthesized from authored config; never stored in authoredDraft. */
export const DERIVED_DISPLAY_KEYS = Object.freeze([
  'specialMechanics',
  'prophecyConfig',
  'infernoRequired',
  'infernoAscend',
  'infernoDescend',
  'timeShardGenerate',
  'timeShardCost',
  'temporalStrainGain',
  'temporalStrainReduce',
  'devotionRequired',
  'devotionCost',
  'devotionGain'
]);

/** Keys stripped from Wizard state when producing the executable authoredDraft subject. */
export const DRAFT_EXCLUDED_KEYS = Object.freeze([
  ...TRANSIENT_WIZARD_KEYS,
  ...LIBRARY_METADATA_KEYS,
  'authoredDraft',
  'serializedData'
]);

/** Compatibility alias matching executionCompatibility.WIZARD_ONLY_KEYS. */
export const WIZARD_ONLY_KEYS = DRAFT_EXCLUDED_KEYS;

export const cloneCanonicalJson = (value) => (
  value === undefined ? undefined : JSON.parse(JSON.stringify(value))
);

export const PROPAGATION_PARAMETER_KEYS = Object.freeze([
  'count',
  'range',
  'decay',
  'secondaryRadius',
  'spreadRate',
  'forkCount'
]);

const PROPAGATION_PARAM_ALIASES = Object.freeze({
  count: ['maxJumps', 'maxTargets'],
  range: ['jumpRange', 'chainDistance'],
  decay: ['falloffRate', 'damageDecay'],
  secondaryRadius: ['explosionRadius', 'radius']
});

const readFiniteNumber = (obj, key) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  const val = obj[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

/**
 * Normalizes any propagation shape (canonical nested, Step-10 flattened, hybrid,
 * or legacy flat/aliased) to the canonical `{ method, behavior, parameters }`
 * contract while preserving explicit zeroes such as `decay: 0`.
 */
export function normalizePropagationConfig(raw, { defaultEmpty = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length === 0) {
    return defaultEmpty ? { method: 'none', behavior: '', parameters: {} } : null;
  }

  let method = 'none';
  if (typeof raw.method === 'string' && raw.method.trim()) {
    method = raw.method.trim();
  } else if (typeof raw.type === 'string' && raw.type.trim()) {
    method = raw.type.trim();
  } else if (
    raw.enabled === true &&
    (raw.maxJumps !== undefined || raw.jumpRange !== undefined || raw.count !== undefined || raw.range !== undefined)
  ) {
    method = 'chain';
  }

  const behavior = typeof raw.behavior === 'string' ? raw.behavior.trim() : '';

  const rawNested = raw.parameters && typeof raw.parameters === 'object' && !Array.isArray(raw.parameters)
    ? raw.parameters
    : null;
  const hasNestedParams = Boolean(rawNested && Object.keys(rawNested).length > 0);

  const parameters = {};
  for (const key of PROPAGATION_PARAMETER_KEYS) {
    let value = readFiniteNumber(rawNested, key);

    if (value === undefined) {
      const flatValue = readFiniteNumber(raw, key);
      if (flatValue !== undefined) {
        const isInertNoneZero = method === 'none' && !hasNestedParams && flatValue === 0;
        const isHybridZeroPadding =
          hasNestedParams &&
          flatValue === 0 &&
          !(key === 'decay' && (method === 'chain' || method === 'bounce'));
        if (!isInertNoneZero && !isHybridZeroPadding) {
          value = flatValue;
        }
      }
    }

    if (value === undefined && PROPAGATION_PARAM_ALIASES[key]) {
      for (const alias of PROPAGATION_PARAM_ALIASES[key]) {
        const nestedAlias = readFiniteNumber(rawNested, alias);
        if (nestedAlias !== undefined) {
          value = nestedAlias;
          break;
        }
        const flatAlias = readFiniteNumber(raw, alias);
        if (flatAlias !== undefined) {
          value = flatAlias;
          break;
        }
      }
    }

    if (value !== undefined) {
      parameters[key] = value;
    }
  }

  return {
    method,
    behavior,
    parameters
  };
}

export function normalizeEffectTargetingPropagation(effectTargeting) {
  if (!effectTargeting || typeof effectTargeting !== 'object' || Array.isArray(effectTargeting)) {
    return effectTargeting;
  }
  const cloned = cloneCanonicalJson(effectTargeting);
  for (const [key, entry] of Object.entries(cloned)) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry) && entry.propagation !== undefined) {
      cloned[key] = {
        ...entry,
        propagation: normalizePropagationConfig(entry.propagation)
      };
    }
  }
  return cloned;
}

export function resolveSpellPropagation(spell, options = {}) {
  const raw =
    spell?.propagation ??
    spell?.authoredDraft?.propagation ??
    spell?.targetingConfig?.propagation ??
    null;
  return normalizePropagationConfig(raw, options);
}

/**
 * Normalizes propagation across outer record, targetingConfig, effectTargeting,
 * and authoredDraft/serializedData on a cloned record without ever fabricating
 * an authoredDraft when one did not exist.
 */
export function normalizeSpellRecordPropagation(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return record;
  }

  if (record.propagation !== undefined) {
    record.propagation = normalizePropagationConfig(record.propagation);
  } else if (
    record.targetingConfig &&
    typeof record.targetingConfig === 'object' &&
    !Array.isArray(record.targetingConfig) &&
    record.targetingConfig.propagation !== undefined
  ) {
    record.propagation = normalizePropagationConfig(record.targetingConfig.propagation);
    delete record.targetingConfig.propagation;
  }

  if (
    record.effectTargeting &&
    typeof record.effectTargeting === 'object' &&
    !Array.isArray(record.effectTargeting)
  ) {
    record.effectTargeting = normalizeEffectTargetingPropagation(record.effectTargeting);
  }

  if (record.authoredDraft && typeof record.authoredDraft === 'object' && !Array.isArray(record.authoredDraft)) {
    const beforeDraft = JSON.stringify(record.authoredDraft);
    const draft = record.authoredDraft;

    if (draft.propagation !== undefined) {
      draft.propagation = normalizePropagationConfig(draft.propagation);
    } else if (
      draft.targetingConfig &&
      typeof draft.targetingConfig === 'object' &&
      !Array.isArray(draft.targetingConfig) &&
      draft.targetingConfig.propagation !== undefined
    ) {
      draft.propagation = normalizePropagationConfig(draft.targetingConfig.propagation);
      delete draft.targetingConfig.propagation;
    }

    if (
      draft.effectTargeting &&
      typeof draft.effectTargeting === 'object' &&
      !Array.isArray(draft.effectTargeting)
    ) {
      draft.effectTargeting = normalizeEffectTargetingPropagation(draft.effectTargeting);
    }

    if (JSON.stringify(draft) !== beforeDraft) {
      if (draft.propagation !== undefined) {
        record.propagation = cloneCanonicalJson(draft.propagation);
      }
      if (draft.effectTargeting !== undefined) {
        record.effectTargeting = cloneCanonicalJson(draft.effectTargeting);
      }
      if (typeof record.serializedData === 'string') {
        record.serializedData = JSON.stringify(draft, null, 2);
      }
    }

    if (record.propagation === undefined && draft.propagation !== undefined) {
      record.propagation = cloneCanonicalJson(draft.propagation);
    }
  }

  return record;
}

/**
 * Sanitizes an imported spell record under the canonical contract:
 *   - Deep-clones the record so imported entries never share references with caller inputs.
 *   - Strips accidental transient Wizard UI session keys from the outer record.
 *   - Preserves outer approval/revision metadata, authoredDefinitionId, per-effect targeting,
 *     authored expiry, rollableTable branches, manual options, and legacy records without
 *     fabricating an authoredDraft when one did not exist.
 */
export function sanitizeImportedSpellRecord(rawSpell) {
  if (!rawSpell || typeof rawSpell !== 'object' || Array.isArray(rawSpell)) {
    return null;
  }
  const copy = cloneCanonicalJson(rawSpell);
  for (const key of TRANSIENT_WIZARD_KEYS) {
    delete copy[key];
  }
  return normalizeSpellRecordPropagation(copy);
}
