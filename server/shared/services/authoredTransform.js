/**
 * Shared contract for self-transformations, target transformations, and form-only granted abilities
 * (`authored-transform:v1` and `authored-form-ability:v1`).
 * Pure CommonJS without object/array spread so client Webpack and Node share exact bytes.
 */
const { canonical, sha256Hex } = require('./canonicalHash');
const data = require('../data/approvedForms.json');

const CAPABILITY = 'authored-transform:v1';
const COMPILER = 'p14-n5-transform-1';
const SCHEMA_VERSION = 12;
const GRANTED_ABILITY_CAPABILITY = 'authored-form-ability:v1';
const GRANTED_ABILITY_COMPILER = 'p14-n5-form-ability-1';
const GRANTED_ABILITY_SCHEMA = 14;
const TARGET_POLICIES = Object.freeze(['self', 'willing', 'unwilling']);
const SAVE_TYPES = Object.freeze(['con', 'str', 'agi', 'int', 'spirit', 'cha']);
const SAVE_TYPE_TO_ABILITY = Object.freeze({
  con: 'constitution',
  str: 'strength',
  agi: 'agility',
  int: 'intelligence',
  spirit: 'spirit',
  cha: 'charisma'
});
const MAX_DURATION_ROUNDS = 10;

const clone = value => JSON.parse(JSON.stringify(value));

function isTransform(value) {
  if (!value || typeof value !== 'object') return false;
  if (value.capability === CAPABILITY || value.capabilityId === CAPABILITY) return true;
  if (value.spell && typeof value.spell.definitionHash === 'string') {
    return value.spell.definitionHash.indexOf(CAPABILITY + '/') === 0;
  }
  if (typeof value.definitionHash === 'string') {
    return value.definitionHash.indexOf(CAPABILITY + '/') === 0;
  }
  return false;
}

function isFormAbility(value) {
  if (!value || typeof value !== 'object') return false;
  if (value.capability === GRANTED_ABILITY_CAPABILITY || value.capabilityId === GRANTED_ABILITY_CAPABILITY) return true;
  if (value.spell && typeof value.spell.definitionHash === 'string') {
    return value.spell.definitionHash.indexOf(GRANTED_ABILITY_CAPABILITY + '/') === 0;
  }
  if (typeof value.definitionHash === 'string') {
    return value.definitionHash.indexOf(GRANTED_ABILITY_CAPABILITY + '/') === 0;
  }
  return false;
}

function listForms() {
  const forms = (data && data.forms) || {};
  return Object.keys(forms).sort().map(id => clone(forms[id]));
}

function findForm(formId, version) {
  const forms = (data && data.forms) || {};
  if (typeof formId !== 'string' || !Object.prototype.hasOwnProperty.call(forms, formId)) {
    return null;
  }
  const form = forms[formId];
  if (version !== undefined && version !== null && form.version !== version) {
    return null;
  }
  return clone(form);
}

function findGrantedAbility(formId, abilityId) {
  const form = findForm(formId);
  if (!form || !Array.isArray(form.grantedAbilities)) return null;
  const found = form.grantedAbilities.find(a => a && a.id === abilityId);
  return found ? clone(found) : null;
}

function deterministicAbilityUuid(formId, abilityId, version) {
  const h = sha256Hex('mythrill:form-ability-id:v1\n' + formId + ':' + abilityId + ':' + String(version || 1));
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32);
}

function grantedAbilityDefinition(form, abilitySpec, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const roomId = typeof opts.roomId === 'string' && opts.roomId ? opts.roomId : 'local-room';
  const classId = typeof opts.classId === 'string' && opts.classId ? opts.classId : 'druid';
  const abilityRevision = abilitySpec.version || 1;
  const defVersion = Number.isSafeInteger(opts.definitionVersion) && opts.definitionVersion >= abilityRevision
    ? opts.definitionVersion
    : abilityRevision;
  const definitionId = deterministicAbilityUuid(form.formId, abilitySpec.id, abilityRevision);
  const canonicalDef = {
    schemaVersion: GRANTED_ABILITY_SCHEMA,
    capability: GRANTED_ABILITY_CAPABILITY,
    scope: { roomId: roomId },
    definitionId: definitionId,
    definitionVersion: defVersion,
    name: abilitySpec.name,
    description: abilitySpec.description || '',
    binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: classId },
    spellType: 'ACTION',
    castTimeType: 'IMMEDIATE',
    targeting: {
      kind: 'single',
      maxTargets: 1,
      rangeFeet: abilitySpec.rangeFeet,
      restriction: abilitySpec.restriction
    },
    resourceCost: {
      actionPoints: abilitySpec.apCost,
      mana: abilitySpec.manaCost
    },
    requiredFormId: form.formId,
    requiredFormRevision: form.version || 1,
    formAbilityId: abilitySpec.id,
    abilityRevision: abilityRevision,
    effect: clone(abilitySpec.effect),
    previousFormRider: abilitySpec.previousFormRider ? clone(abilitySpec.previousFormRider) : null
  };
  const definitionHash = sha256Hex('mythrill:' + GRANTED_ABILITY_CAPABILITY + '\n' + canonical(canonicalDef));
  return {
    abilityId: abilitySpec.id,
    revision: abilityRevision,
    abilityRevision: abilityRevision,
    definitionVersion: defVersion,
    name: abilitySpec.name,
    icon: abilitySpec.icon || form.appearance.icon,
    description: abilitySpec.description || '',
    requiredFormId: form.formId,
    requiredFormRevision: form.version || 1,
    apCost: abilitySpec.apCost,
    manaCost: abilitySpec.manaCost,
    rangeFeet: abilitySpec.rangeFeet,
    rangeType: abilitySpec.rangeType || (abilitySpec.rangeFeet <= 5 ? 'melee' : 'ranged'),
    restriction: abilitySpec.restriction,
    effect: clone(abilitySpec.effect),
    damageFormula: abilitySpec.effect && abilitySpec.effect.formula ? abilitySpec.effect.formula : null,
    previousFormRider: abilitySpec.previousFormRider ? clone(abilitySpec.previousFormRider) : null,
    definitionId: definitionId,
    definitionHash: GRANTED_ABILITY_CAPABILITY + '/' + definitionHash,
    canonicalDefinition: canonicalDef
  };
}

function resolveAdmissionEntries(roomAdmissions) {
  if (Array.isArray(roomAdmissions)) return roomAdmissions;
  if (roomAdmissions && Array.isArray(roomAdmissions.entries)) return roomAdmissions.entries;
  return null;
}

function listEligibleFormAbilities(formOrId, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const form = typeof formOrId === 'string'
    ? findForm(formOrId, opts.formVersion)
    : (formOrId && typeof formOrId === 'object' ? formOrId : null);
  if (!form || !Array.isArray(form.grantedAbilities)) return [];
  const versionMap = opts.definitionVersionByAbilityId && typeof opts.definitionVersionByAbilityId === 'object'
    ? opts.definitionVersionByAbilityId
    : {};
  const entries = resolveAdmissionEntries(opts.roomAdmissions);
  return form.grantedAbilities.filter(Boolean).map(spec => {
    let defVersion = versionMap[spec.id];
    if (!Number.isSafeInteger(defVersion) && entries) {
      const activeMatch = entries
        .filter(e => e && !e.revoked && e.canonicalDefinition &&
          e.canonicalDefinition.requiredFormId === form.formId &&
          (e.canonicalDefinition.requiredFormRevision || 1) === (form.version || 1) &&
          e.canonicalDefinition.formAbilityId === spec.id &&
          (e.canonicalDefinition.abilityRevision || 1) === (spec.version || 1))
        .sort((a, b) => (b.definitionRef?.definitionVersion || 0) - (a.definitionRef?.definitionVersion || 0))[0];
      if (activeMatch && activeMatch.definitionRef && Number.isSafeInteger(activeMatch.definitionRef.definitionVersion)) {
        defVersion = activeMatch.definitionRef.definitionVersion;
      }
    }
    return grantedAbilityDefinition(form, spec, {
      roomId: opts.roomId,
      classId: opts.classId,
      definitionVersion: defVersion
    });
  });
}

function selectGrantedAbilitySpecs(form, requested, options) {
  if (!form || typeof form !== 'object') {
    return {
      ok: false,
      code: 'form_unknown',
      reason: 'Selected form is not in Approved Forms.',
      specs: []
    };
  }
  const catalog = Array.isArray(form.grantedAbilities) ? form.grantedAbilities.filter(Boolean) : [];
  if (requested === undefined || requested === null) {
    return { ok: true, specs: catalog.map(clone) };
  }
  if (!Array.isArray(requested)) {
    return {
      ok: false,
      code: 'form_granted_abilities_invalid',
      reason: 'Transformation grantedAbilities must be an array of eligible ability selections.',
      specs: []
    };
  }
  const opts = options && typeof options === 'object' ? options : {};
  const seen = {};
  for (let i = 0; i < requested.length; i += 1) {
    const item = requested[i];
    const isString = typeof item === 'string';
    const isObj = Boolean(item && typeof item === 'object' && !Array.isArray(item));
    if (!isString && !isObj) {
      return {
        ok: false,
        code: 'form_granted_abilities_invalid',
        reason: 'Each granted form ability entry must be an ability ID or grant descriptor object.',
        specs: []
      };
    }
    const id = isString ? item : (item.abilityId || item.formAbilityId || item.id);
    if (typeof id !== 'string' || !id) {
      return {
        ok: false,
        code: 'form_granted_abilities_invalid',
        reason: 'Granted form ability entry is missing abilityId.',
        specs: []
      };
    }
    if (seen[id]) {
      return {
        ok: false,
        code: 'form_ability_duplicate',
        abilityId: id,
        reason: 'Duplicate granted form ability "' + id + '" in transformation selection.',
        specs: []
      };
    }
    seen[id] = true;
    const spec = catalog.find(a => a && a.id === id);
    if (!spec) {
      return {
        ok: false,
        code: 'form_ability_not_eligible',
        abilityId: id,
        reason: 'Form ability "' + id + '" is not eligible for "' + form.name + '".',
        specs: []
      };
    }
    if (isObj) {
      if (item.requiredFormId !== undefined && item.requiredFormId !== null && item.requiredFormId !== form.formId) {
        return {
          ok: false,
          code: 'form_ability_not_eligible',
          abilityId: id,
          reason: 'Form ability "' + (spec.name || id) + '" belongs to "' + item.requiredFormId + '", not "' + form.formId + '".',
          specs: []
        };
      }
      if (item.requiredFormRevision !== undefined && item.requiredFormRevision !== null && item.requiredFormRevision !== (form.version || 1)) {
        return {
          ok: false,
          code: 'form_version_mismatch',
          abilityId: id,
          reason: 'Granted form ability "' + (spec.name || id) + '" targets form v' + item.requiredFormRevision + ', expected v' + (form.version || 1) + '.',
          specs: []
        };
      }
      const expectedRev = spec.version || 1;
      const reqRev = item.abilityRevision !== undefined && item.abilityRevision !== null
        ? item.abilityRevision
        : (item.revision !== undefined && item.revision !== null ? item.revision : item.version);
      if (reqRev !== undefined && reqRev !== null && reqRev !== expectedRev) {
        return {
          ok: false,
          code: 'form_ability_revision_mismatch',
          abilityId: id,
          expectedRevision: expectedRev,
          receivedRevision: reqRev,
          reason: 'Granted form ability "' + (spec.name || id) + '" is revision v' + reqRev + ', expected approved v' + expectedRev + '.',
          specs: []
        };
      }
      const expectedDefId = deterministicAbilityUuid(form.formId, spec.id, expectedRev);
      if (item.definitionId !== undefined && item.definitionId !== null && item.definitionId !== expectedDefId) {
        return {
          ok: false,
          code: 'form_ability_hash_mismatch',
          abilityId: id,
          reason: 'Granted form ability "' + (spec.name || id) + '" definitionId does not match the approved form ability.',
          specs: []
        };
      }
      if (opts.verifyDefinitionHash && item.definitionHash) {
        const expected = grantedAbilityDefinition(form, spec, {
          roomId: opts.roomId,
          classId: opts.classId,
          definitionVersion: item.definitionVersion
        });
        if (item.definitionHash !== expected.definitionHash) {
          return {
            ok: false,
            code: 'form_ability_hash_mismatch',
            abilityId: id,
            reason: 'Granted form ability "' + (spec.name || id) + '" definitionHash does not match the admitted revision.',
            specs: []
          };
        }
      }
    }
  }
  const ordered = catalog.filter(a => Boolean(seen[a.id])).map(clone);
  return { ok: true, specs: ordered };
}

function diagnoseFormRecipe(recordOrConfig, roomAdmissions) {
  const record = recordOrConfig && typeof recordOrConfig === 'object' ? recordOrConfig : {};
  const cfg = record.transformationConfig && typeof record.transformationConfig === 'object'
    ? record.transformationConfig
    : record;
  const issues = [];
  const formId = cfg.formId;
  const latest = typeof formId === 'string' && formId ? findForm(formId) : null;
  const exactForm = typeof formId === 'string' && formId ? findForm(formId, cfg.formVersion) : null;
  if (!latest) {
    issues.push({
      code: 'form_unknown',
      severity: 'error',
      abilityId: null,
      repairable: false,
      message: formId
        ? ('Approved form "' + formId + '" is not in the Approved Forms catalog.')
        : 'Select an approved form from Approved Forms.'
    });
    return {
      ok: false,
      hasWarnings: false,
      status: 'form_unknown',
      issues: issues,
      form: null,
      currentForm: null,
      selectedAbilityIds: []
    };
  }
  if (cfg.formVersion !== undefined && cfg.formVersion !== null && cfg.formVersion !== latest.version) {
    issues.push({
      code: 'form_version_mismatch',
      severity: 'error',
      abilityId: null,
      repairable: true,
      expectedVersion: latest.version,
      receivedVersion: cfg.formVersion,
      message: 'Recipe targets ' + latest.name + ' v' + cfg.formVersion + ', but approved catalog is v' + latest.version + '.'
    });
  }
  const policy = cfg.targetPolicy || cfg.targetType || 'self';
  if (Array.isArray(latest.targetPolicies) && !latest.targetPolicies.includes(policy)) {
    issues.push({
      code: 'form_target_policy_disallowed',
      severity: 'error',
      abilityId: null,
      repairable: true,
      message: latest.name + ' allows ' + latest.targetPolicies.join(', ') + ' targets, not "' + policy + '".'
    });
  }
  const catalog = Array.isArray(latest.grantedAbilities) ? latest.grantedAbilities.filter(Boolean) : [];
  const selectedIds = [];
  if (cfg.grantedAbilities === undefined || cfg.grantedAbilities === null) {
    catalog.forEach(s => { selectedIds.push(s.id); });
  } else if (!Array.isArray(cfg.grantedAbilities)) {
    issues.push({
      code: 'form_granted_abilities_invalid',
      severity: 'error',
      abilityId: null,
      repairable: true,
      message: 'Saved grantedAbilities list is malformed and needs repair.'
    });
  } else {
    const seen = {};
    cfg.grantedAbilities.forEach(item => {
      const isString = typeof item === 'string';
      const isObj = Boolean(item && typeof item === 'object' && !Array.isArray(item));
      const id = isString ? item : (isObj ? (item.abilityId || item.formAbilityId || item.id) : null);
      if (!id || typeof id !== 'string') {
        issues.push({
          code: 'form_granted_abilities_invalid',
          severity: 'error',
          abilityId: null,
          repairable: true,
          message: 'Saved granted form ability entry is missing abilityId.'
        });
        return;
      }
      if (seen[id]) {
        issues.push({
          code: 'form_ability_duplicate',
          severity: 'error',
          abilityId: id,
          repairable: true,
          message: 'Duplicate granted form ability "' + id + '" in recipe.'
        });
        return;
      }
      seen[id] = true;
      const spec = catalog.find(s => s && s.id === id);
      if (!spec) {
        issues.push({
          code: 'form_ability_not_eligible',
          severity: 'error',
          abilityId: id,
          repairable: true,
          message: 'Form ability "' + id + '" is not eligible on ' + latest.name + '.'
        });
        return;
      }
      selectedIds.push(id);
      if (isObj) {
        const expectedRev = spec.version || 1;
        const reqRev = item.abilityRevision !== undefined && item.abilityRevision !== null
          ? item.abilityRevision
          : (item.revision !== undefined && item.revision !== null ? item.revision : item.version);
        if (reqRev !== undefined && reqRev !== null && reqRev !== expectedRev) {
          issues.push({
            code: 'form_ability_revision_mismatch',
            severity: 'error',
            abilityId: id,
            repairable: true,
            expectedRevision: expectedRev,
            receivedRevision: reqRev,
            message: (spec.name || id) + ' in recipe is revision v' + reqRev + ', expected v' + expectedRev + '.'
          });
        }
        const expectedDefId = deterministicAbilityUuid(latest.formId, spec.id, expectedRev);
        if (item.definitionId !== undefined && item.definitionId !== null && item.definitionId !== expectedDefId) {
          issues.push({
            code: 'form_ability_hash_mismatch',
            severity: 'error',
            abilityId: id,
            repairable: true,
            message: (spec.name || id) + ' has a mismatched definition reference and needs repair.'
          });
        }
      }
    });
  }

  const admissions = resolveAdmissionEntries(roomAdmissions);
  if (admissions) {
    const parentDefId = (record.authoredDefinitionId && typeof record.authoredDefinitionId === 'string') ? record.authoredDefinitionId : null;
    const parentMatches = admissions.filter(e =>
      e &&
      e.descriptor &&
      e.descriptor.capabilityId === CAPABILITY &&
      ((parentDefId && e.definitionRef && e.definitionRef.definitionId === parentDefId) ||
        (e.canonicalDefinition && e.canonicalDefinition.transform && e.canonicalDefinition.transform.formId === latest.formId))
    );
    const activeParent = parentMatches.find(e => !e.revoked);
    const revokedParent = parentMatches.length > 0 && !activeParent;
    if (revokedParent) {
      issues.push({
        code: 'form_parent_revoked',
        severity: 'error',
        abilityId: null,
        repairable: false,
        message: 'GM revoked the parent transformation spell in this room; re-admit the spell before shifting.'
      });
    }
    const requestedMap = {};
    if (Array.isArray(cfg.grantedAbilities)) {
      cfg.grantedAbilities.forEach(item => {
        if (item && typeof item === 'object') {
          const id = item.abilityId || item.formAbilityId || item.id;
          if (id) requestedMap[id] = item;
        }
      });
    }
    selectedIds.forEach(id => {
      const spec = catalog.find(s => s && s.id === id);
      if (!spec) return;
      const grantMatches = admissions.filter(e =>
        e &&
        e.descriptor &&
        e.descriptor.capabilityId === GRANTED_ABILITY_CAPABILITY &&
        e.canonicalDefinition &&
        e.canonicalDefinition.requiredFormId === latest.formId &&
        e.canonicalDefinition.formAbilityId === id
      );
      const activeGrant = grantMatches
        .filter(e => !e.revoked && (e.canonicalDefinition.abilityRevision || 1) === (spec.version || 1))
        .sort((a, b) => (b.definitionRef?.definitionVersion || 0) - (a.definitionRef?.definitionVersion || 0))[0];
      if (!activeGrant && grantMatches.length > 0) {
        issues.push({
          code: 'form_ability_revoked',
          severity: 'error',
          abilityId: id,
          repairable: true,
          message: (spec.name || id) + ' grant was revoked in this room; re-admit in room or remove from recipe.'
        });
      } else if (!activeGrant && activeParent) {
        issues.push({
          code: 'form_grant_pending_admission',
          severity: 'warning',
          abilityId: id,
          repairable: false,
          message: (spec.name || id) + ' is not yet admitted in this room alongside the form.'
        });
      } else if (activeGrant && requestedMap[id]) {
        const saved = requestedMap[id];
        const liveDefVer = activeGrant.definitionRef && activeGrant.definitionRef.definitionVersion;
        const liveHash = activeGrant.definitionRef && activeGrant.definitionRef.definitionHash;
        if ((saved.definitionVersion !== undefined && liveDefVer !== undefined && saved.definitionVersion !== liveDefVer) ||
            (saved.definitionHash && liveHash && saved.definitionHash !== GRANTED_ABILITY_CAPABILITY + '/' + liveHash && saved.definitionHash !== liveHash)) {
          issues.push({
            code: 'form_grant_revision_changed',
            severity: 'warning',
            abilityId: id,
            repairable: true,
            liveDefinitionVersion: liveDefVer,
            message: (spec.name || id) + ' was re-admitted in this room as v' + (liveDefVer || 1) + '.'
          });
        }
      }
    });
  }

  const hasError = issues.some(i => i.severity === 'error');
  const hasWarning = issues.some(i => i.severity === 'warning');
  return {
    ok: !hasError,
    hasWarnings: hasWarning,
    status: hasError ? issues.find(i => i.severity === 'error').code : (hasWarning ? issues[0].code : 'ready'),
    issues: issues,
    form: exactForm,
    currentForm: latest,
    selectedAbilityIds: selectedIds
  };
}

function repairFormConfig(cfg, options) {
  if (!cfg || typeof cfg !== 'object') return null;
  const latest = findForm(cfg.formId);
  if (!latest) return null;
  const opts = options && typeof options === 'object' ? options : {};
  const admissions = resolveAdmissionEntries(opts.roomAdmissions);
  const currentPolicy = cfg.targetPolicy || cfg.targetType || 'self';
  const nextPolicy = Array.isArray(latest.targetPolicies) && latest.targetPolicies.includes(currentPolicy)
    ? currentPolicy
    : (Array.isArray(latest.targetPolicies) && latest.targetPolicies[0] ? latest.targetPolicies[0] : 'self');
  const catalog = Array.isArray(latest.grantedAbilities) ? latest.grantedAbilities.filter(Boolean) : [];
  let requestedIds;
  if (Array.isArray(cfg.grantedAbilities)) {
    const allowedSet = {};
    cfg.grantedAbilities.forEach(item => {
      const id = typeof item === 'string' ? item : (item && typeof item === 'object' ? (item.abilityId || item.formAbilityId || item.id) : null);
      if (id) allowedSet[id] = true;
    });
    requestedIds = catalog.filter(s => Boolean(allowedSet[s.id])).map(s => s.id);
  } else {
    requestedIds = catalog.map(s => s.id);
  }
  if (opts.excludeRevoked && admissions) {
    requestedIds = requestedIds.filter(id => {
      const spec = catalog.find(s => s && s.id === id);
      const grantMatches = admissions.filter(e =>
        e &&
        e.descriptor &&
        e.descriptor.capabilityId === GRANTED_ABILITY_CAPABILITY &&
        e.canonicalDefinition &&
        e.canonicalDefinition.requiredFormId === latest.formId &&
        e.canonicalDefinition.formAbilityId === id
      );
      if (grantMatches.length === 0) return true;
      return grantMatches.some(e => !e.revoked && (!spec || (e.canonicalDefinition.abilityRevision || 1) === (spec.version || 1)));
    });
  }
  const eligible = listEligibleFormAbilities(latest, opts);
  const repairedGrants = eligible
    .filter(entry => requestedIds.indexOf(entry.abilityId) !== -1)
    .map(entry => ({
      abilityId: entry.abilityId,
      revision: entry.revision,
      abilityRevision: entry.abilityRevision,
      definitionVersion: entry.definitionVersion,
      name: entry.name,
      icon: entry.icon,
      description: entry.description,
      apCost: entry.apCost,
      manaCost: entry.manaCost,
      rangeFeet: entry.rangeFeet,
      rangeType: entry.rangeType,
      restriction: entry.restriction,
      requiredFormId: entry.requiredFormId,
      requiredFormRevision: entry.requiredFormRevision,
      definitionId: entry.definitionId,
      definitionHash: entry.definitionHash,
      effect: clone(entry.effect),
      damageFormula: entry.damageFormula,
      previousFormRider: entry.previousFormRider ? clone(entry.previousFormRider) : null
    }));
  const nextCfg = clone(cfg);
  nextCfg.formMode = 'approved';
  nextCfg.formId = latest.formId;
  nextCfg.formVersion = latest.version;
  nextCfg.formName = latest.name;
  nextCfg.formCategory = latest.formCategory;
  nextCfg.transformationType = latest.transformType;
  nextCfg.targetPolicy = nextPolicy;
  nextCfg.targetType = nextPolicy;
  nextCfg.appearance = clone(latest.appearance);
  nextCfg.statOverlay = clone(latest.statOverlay || {});
  nextCfg.grantedAbilities = repairedGrants;
  return nextCfg;
}

function transformTimingFor(duration, durationUnit, hasDuration) {
  if (hasDuration === false) {
    return {
      expiryPolicy: 'gm-manual',
      durationText: 'Until reverted (GM removes)',
      authoredDuration: null,
      gmNote: 'GM manages form reversion manually.'
    };
  }
  if (durationUnit !== 'rounds' || !Number.isSafeInteger(duration) || duration < 1 || duration > MAX_DURATION_ROUNDS) {
    return null;
  }
  if (duration === 1) {
    return {
      expiryPolicy: 'target-end-count',
      occurrences: 1,
      durationText: '1 round (expires at end of target next turn)',
      authoredDuration: null,
      gmNote: 'Reverts automatically at authenticated turn boundary.'
    };
  }
  return {
    expiryPolicy: 'target-end-count',
    occurrences: duration,
    durationText: duration + ' rounds (expires at target turn boundary)',
    authoredDuration: null,
    gmNote: 'Reverts automatically at authenticated turn boundary.'
  };
}

function previousFormMatches(previousForm, requiredCategory) {
  if (!requiredCategory) return true;
  return Boolean(previousForm && typeof previousForm === 'object' && previousForm.formCategory === requiredCategory);
}

function buildActiveTransformationState(params) {
  const form = params.form;
  const originalIdentity = clone(params.originalIdentity);
  const grantedList = Array.isArray(params.grantedAbilities) ? params.grantedAbilities : [];
  const state = {
    version: 1,
    active: true,
    formId: form.formId,
    formVersion: form.version,
    formCategory: form.formCategory,
    formName: form.name,
    targetPolicy: params.targetPolicy,
    appearance: clone(form.appearance),
    statOverlay: clone(form.statOverlay || {}),
    hpPolicy: form.hpPolicy || 'shared-pool',
    maintainEquipment: params.maintainEquipment !== undefined ? params.maintainEquipment !== false : form.maintainEquipment !== false,
    retainsAbilities: params.retainsAbilities !== undefined ? params.retainsAbilities !== false : form.retainsAbilities !== false,
    revertOnDamage: params.revertOnDamage !== undefined ? params.revertOnDamage === true : form.revertOnDamage === true,
    concentration: params.concentration === true,
    casterRef: params.casterRef ? clone(params.casterRef) : null,
    approvalId: params.approvalId || null,
    appliedCommitSeq: Number.isSafeInteger(params.appliedCommitSeq) ? params.appliedCommitSeq : 0,
    expiresRound: Number.isSafeInteger(params.expiresRound) ? params.expiresRound : null,
    durationPolicy: params.timing ? clone(params.timing) : null,
    grantedAbilities: grantedList.map(ab => ({
      abilityId: ab.abilityId || ab.id,
      revision: ab.revision || ab.abilityRevision || ab.version || 1,
      abilityRevision: ab.abilityRevision || ab.revision || ab.version || 1,
      definitionVersion: ab.definitionVersion || ab.abilityRevision || ab.revision || ab.version || 1,
      name: ab.name,
      description: ab.description || '',
      icon: ab.icon || form.appearance.icon,
      apCost: ab.apCost,
      manaCost: ab.manaCost,
      rangeFeet: ab.rangeFeet,
      rangeType: ab.rangeType || (ab.rangeFeet <= 5 ? 'melee' : 'ranged'),
      restriction: ab.restriction,
      requiredFormId: form.formId,
      requiredFormRevision: form.version || 1,
      definitionId: ab.definitionId,
      definitionHash: ab.definitionHash,
      effect: clone(ab.effect),
      damageFormula: ab.damageFormula || (ab.effect && ab.effect.formula) || null,
      previousFormRider: ab.previousFormRider ? clone(ab.previousFormRider) : null
    })),
    originalIdentity: originalIdentity
  };
  if (typeof params.ownerUid === 'string' && params.ownerUid) state.ownerUid = params.ownerUid;
  if (typeof params.characterId === 'string' && params.characterId) state.characterId = params.characterId;
  if (typeof params.parentDefinitionId === 'string' && params.parentDefinitionId) state.parentDefinitionId = params.parentDefinitionId;
  if (Number.isSafeInteger(params.parentDefinitionVersion) && params.parentDefinitionVersion > 0) state.parentDefinitionVersion = params.parentDefinitionVersion;
  if (typeof params.parentDefinitionHash === 'string' && params.parentDefinitionHash) state.parentDefinitionHash = params.parentDefinitionHash;
  return state;
}

function termsFor(definition) {
  if (!definition || typeof definition !== 'object' || !definition.transform) return null;
  return clone({
    formId: definition.transform.formId,
    formVersion: definition.transform.formVersion,
    formName: definition.transform.formName,
    formCategory: definition.transform.formCategory,
    targetPolicy: definition.transform.targetPolicy,
    concentration: definition.transform.concentration === true,
    maintainEquipment: definition.transform.maintainEquipment !== false,
    retainsAbilities: definition.transform.retainsAbilities !== false,
    revertOnDamage: definition.transform.revertOnDamage === true,
    grantedAbilityIds: (definition.transform.grantedAbilityIds || []).slice(),
    save: definition.transform.save ? clone(definition.transform.save) : null,
    timing: definition.timing
  });
}

function describeTransform(terms) {
  if (!terms) return 'Transformation effect';
  const savePart = terms.save ? (' · ' + (SAVE_TYPE_TO_ABILITY[terms.save.ability] || terms.save.ability) + ' DC ' + terms.save.dc + ' negates') : '';
  const durPart = terms.timing && terms.timing.durationText ? terms.timing.durationText : 'GM-managed duration';
  const abilityCount = Array.isArray(terms.grantedAbilityIds) ? terms.grantedAbilityIds.length : 0;
  return terms.formName + ' (' + terms.targetPolicy + savePart + ') · ' + durPart + (abilityCount ? (' · ' + abilityCount + ' granted form ability') : '');
}

module.exports = {
  CAPABILITY,
  COMPILER,
  SCHEMA_VERSION,
  GRANTED_ABILITY_CAPABILITY,
  GRANTED_ABILITY_COMPILER,
  GRANTED_ABILITY_SCHEMA,
  TARGET_POLICIES,
  SAVE_TYPES,
  SAVE_TYPE_TO_ABILITY,
  MAX_DURATION_ROUNDS,
  isTransform,
  isFormAbility,
  listForms,
  findForm,
  findGrantedAbility,
  deterministicAbilityUuid,
  grantedAbilityDefinition,
  listEligibleFormAbilities,
  selectGrantedAbilitySpecs,
  diagnoseFormRecipe,
  repairFormConfig,
  transformTimingFor,
  previousFormMatches,
  buildActiveTransformationState,
  termsFor,
  describeTransform
};
