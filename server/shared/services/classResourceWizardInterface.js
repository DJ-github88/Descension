'use strict';

/**
 * MYTHRILL A34 | Class Resource Wizard Integration Interface (`class-resource-wizard:v1`)
 *
 * Pure shared interface consumed by Spellcrafting Wizard Step 5 (Resources),
 * Step 7 (Mechanics), and Step 10 / ExecutionCompatibility (Review), and
 * published for A35-A37 class resource tracks.
 */

const runtime = require('./classResourceRuntime');

const WIZARD_INTERFACE_VERSION = 'class-resource-wizard:v1';

function getStep5Descriptors({ activeClassId = null, mechanicsConfig = null, selectedResources = [] } = {}) {
  const normalizedActive = activeClassId ? runtime.normalizeClassId(activeClassId) : null;
  const hunterFlowEnabled = Boolean(mechanicsConfig?.hunterFlow?.enabled);
  const descriptors = runtime.listClassResourceDescriptors().map((entry) => {
    const selected = Array.isArray(selectedResources) && entry.resourceTypes.some((rt) => selectedResources.includes(rt));
    return Object.freeze({
      classId: entry.classId,
      className: entry.className,
      domain: entry.domain,
      resourceId: entry.resourceId,
      resourceTypes: entry.resourceTypes,
      label: entry.label,
      shortLabel: entry.shortLabel,
      signed: entry.signed,
      approvalRef: entry.approvalRef,
      active: normalizedActive === entry.classId || selected,
      caps: entry.caps,
      floors: entry.floors,
      privacy: entry.privacy,
      step5: entry.wizardStep5,
      note: entry.classId === 'hunter' && hunterFlowEnabled
        ? 'Flow is a stage, not a cost or gain. Configure the printed bonus in Step 7 (Mechanics).'
        : entry.wizardStep5.hint
    });
  });
  return descriptors;
}

function getStep7Descriptors({ activeClassId = null, mechanicsConfig = null, resourceCost = null } = {}) {
  const normalizedActive = activeClassId ? runtime.normalizeClassId(activeClassId) : null;
  const authoredClassRes = resourceCost?.classResource;
  const authoredType = authoredClassRes?.type ? String(authoredClassRes.type).toLowerCase() : '';
  return runtime.listClassResourceDescriptors().map((entry) => {
    const matchedCost = authoredType && (
      authoredType === entry.domain.toLowerCase() ||
      authoredType === entry.classId ||
      entry.resourceTypes.some((rt) => rt.toLowerCase() === authoredType)
    );
    const matchedMech = (entry.classId === 'hunter' && Boolean(mechanicsConfig?.hunterFlow?.enabled)) ||
      mechanicsConfig?.classResource?.classId === entry.classId ||
      mechanicsConfig?.classResource?.domain === entry.domain;
    return Object.freeze({
      classId: entry.classId,
      className: entry.className,
      domain: entry.domain,
      resourceId: entry.resourceId,
      label: entry.label,
      shortLabel: entry.shortLabel,
      signed: entry.signed,
      approvalRef: entry.approvalRef,
      active: normalizedActive === entry.classId || matchedCost || matchedMech,
      caps: entry.caps,
      floors: entry.floors,
      earningEvents: entry.earningEvents,
      recoveryBoundaries: entry.recoveryBoundaries,
      privacy: entry.privacy,
      step7: entry.wizardStep7
    });
  });
}

function extractWizardClassResourceConfig(draft) {
  const d = draft && typeof draft === 'object' ? (draft.authoredDraft || draft) : {};
  const cost = d.resourceCost || {};
  const values = cost.resourceValues || {};
  const step5Class = cost.classResource || values.classResource || null;
  const mech = d.mechanicsConfig || {};
  const hunterFlow = mech.hunterFlow && mech.hunterFlow.enabled ? mech.hunterFlow : null;
  const step7Class = mech.classResource && mech.classResource.enabled ? mech.classResource : null;

  let resolvedEntry = null;
  if (hunterFlow) {
    resolvedEntry = runtime.getCatalogEntryForClass('hunter');
  } else if (step7Class?.classId || step7Class?.domain) {
    resolvedEntry = runtime.getCatalogEntryForClass(step7Class.classId) ||
      runtime.listClassResourceDescriptors().find((item) => item.domain === step7Class.domain) || null;
  } else if (step5Class?.classId || step5Class?.domain || step5Class?.type) {
    resolvedEntry = runtime.getCatalogEntryForClass(step5Class.classId) ||
      runtime.listClassResourceDescriptors().find(
        (item) => item.domain === step5Class.domain ||
          item.domain.toLowerCase() === String(step5Class.type || '').toLowerCase() ||
          item.resourceTypes.includes(step5Class.type)
      ) || null;
  }

  return {
    entry: resolvedEntry,
    step5Class,
    step7Class,
    hunterFlow
  };
}

function buildWizardClassResourceDisclosure(draft, { classId = null } = {}) {
  const extracted = extractWizardClassResourceConfig(draft);
  const entry = extracted.entry || (classId ? runtime.getCatalogEntryForClass(classId) : null);
  if (!entry) {
    return {
      hasClassResource: false,
      signed: false,
      executionStatus: 'none',
      playerDisclosure: '',
      gmDisclosure: '',
      privacySummary: '',
      reason: ''
    };
  }
  const signed = runtime.getSignedAdapter(entry.domain) !== null;
  const s5 = extracted.step5Class || {};
  const parts = [];
  if (Number.isSafeInteger(s5.required) && s5.required > 0) parts.push(`requires ${s5.required}`);
  if (Number.isSafeInteger(s5.cost) && s5.cost > 0) parts.push(`spend ${s5.cost}`);
  if (Number.isSafeInteger(s5.gain) && s5.gain > 0) parts.push(`gain ${s5.gain}`);
  if (Array.isArray(s5.costs) && s5.costs.length) parts.push(`spend [${s5.costs.join(', ')}]`);
  if (Array.isArray(s5.gains) && s5.gains.length) parts.push(`gain [${s5.gains.join(', ')}]`);
  if (extracted.hunterFlow) {
    parts.push(`2d6 Flow check (${extracted.hunterFlow.abilityKind || 'flow_eligible'})`);
  }
  const costText = parts.length ? parts.join(' · ') : (entry.wizardStep5.mode === 'stage' ? 'stage interaction (1-4)' : 'class resource configured');
  const isPrivate = entry.privacy?.ledgerVisibility === 'owner-private';
  const privacySummary = isPrivate
    ? `Owner-private ${entry.label} ledger (${(entry.privacy.privateKeys || []).join(', ') || 'internals'} hidden from GM/observers; public total only).`
    : `${entry.label} state is public to the table.`;

  return {
    hasClassResource: true,
    classId: entry.classId,
    domain: entry.domain,
    label: entry.label,
    signed,
    executionStatus: signed ? 'signed-adapter-ready' : 'manual-pending-signoff',
    playerDisclosure: `Player cost: ${entry.label} — ${costText}.`,
    gmDisclosure: isPrivate
      ? `GM sees public ${entry.label} summary only (${costText}); private ledger details are redacted.`
      : `GM sees ${entry.label} (${costText}).`,
    privacySummary,
    reason: signed
      ? `Signed runtime adapter (${entry.approvalRef}) available for pinned catalogue / approved routes.`
      : `${entry.label} (${entry.className}) is cataloged for Step 5/7 authoring and awaits A35-A37 adapter sign-off; Wizard casts stay manual.`
  };
}

function normalizeStep5ClassResourcePatch(classId, inputs = {}) {
  const entry = runtime.getCatalogEntryForClass(classId);
  if (!entry) return null;
  if (entry.wizardStep5.mode === 'stage') {
    return {
      type: entry.resourceTypes[0] || entry.domain,
      classId: entry.classId,
      domain: entry.domain,
      mode: 'stage'
    };
  }
  const patch = {
    type: entry.resourceTypes[0] || entry.domain,
    classId: entry.classId,
    domain: entry.domain
  };
  if (inputs.cost !== undefined && inputs.cost !== '' && Number.isFinite(Number(inputs.cost))) {
    patch.cost = Math.max(0, Math.trunc(Number(inputs.cost)));
  }
  if (inputs.gain !== undefined && inputs.gain !== '' && Number.isFinite(Number(inputs.gain))) {
    patch.gain = Math.max(0, Math.trunc(Number(inputs.gain)));
  }
  if (inputs.required !== undefined && inputs.required !== '' && Number.isFinite(Number(inputs.required))) {
    patch.required = Math.max(0, Math.trunc(Number(inputs.required)));
  }
  if (typeof inputs.costsText === 'string' && inputs.costsText.trim()) {
    patch.costs = inputs.costsText.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (typeof inputs.gainsText === 'string' && inputs.gainsText.trim()) {
    patch.gains = inputs.gainsText.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return patch;
}

function normalizeStep7ClassResourcePatch(classId, inputs = {}) {
  const entry = runtime.getCatalogEntryForClass(classId);
  if (!entry || inputs.enabled !== true) return undefined;
  return {
    enabled: true,
    classId: entry.classId,
    domain: entry.domain,
    castEffectSummary: typeof inputs.castEffectSummary === 'string' ? inputs.castEffectSummary.trim() : '',
    earningEventKind: typeof inputs.earningEventKind === 'string' ? inputs.earningEventKind.trim() : (entry.earningEvents[0] || ''),
    recoveryBoundary: typeof inputs.recoveryBoundary === 'string' ? inputs.recoveryBoundary.trim() : (entry.recoveryBoundaries[0] || '')
  };
}

module.exports = {
  WIZARD_INTERFACE_VERSION,
  getStep5Descriptors,
  getStep7Descriptors,
  extractWizardClassResourceConfig,
  buildWizardClassResourceDisclosure,
  normalizeStep5ClassResourcePatch,
  normalizeStep7ClassResourcePatch
};
