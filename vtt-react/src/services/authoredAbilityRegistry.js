/** Entitled server lookup cache, scoped to the exact current connection by its caller. */
import { actionId, CAPABILITY, FORMULA_CAPABILITY, AREA_CAPABILITY, CHAIN_CAPABILITY, MAX_CHAIN_TARGETS, CONDITION_CAPABILITY, EFFECT_CAPABILITY, FLOW_CAPABILITY, OUTCOME_CAPABILITY, PASSIVE_ENTRY_CAPABILITY, PASSIVE_TURN_CAPABILITY, CHANNELED_CAPABILITY, AREA_ROLL_UNAPPROVED_REASON, isAreaRollProcedureApproved, readFormula, readScaledFormula, formulaAttributes, ownerSelfHealing } from './authoredAbility';
import * as chainPolicy from './chainPropagationPolicy';
import { termsFor } from './authoredEffect';
import { termsFor as channeledTermsFor } from './authoredChanneled';
import { HEALTH_CAPABILITY, readHealthFormula, DETERMINISTIC_CAPABILITY, readDeterministicFormula } from './authoredAbility';
import { resolveGrantEntryForCharacter, normalizeClassId as normalizeGrantClassId } from './grantAbilityRuntime';
import { normalizeClassId as normalizeRuntimeClassId } from './classResourceRuntime';
import { componentsOf } from './spellMaterialPolicy';
let roomId = null, entries = [];
export function replaceAuthoredRegistry(room, values) { roomId = room; entries = JSON.parse(JSON.stringify(values || [])); }
export const installedEntries = room => roomId === room ? entries : [];
export function catalogueEntry(room, spellId, classId, recordHash) {
  const matches = installedEntries(room).filter(e => {
    const source = e.canonicalDefinition?.catalogueSource;
    return source?.spellId === spellId && source.classId === classId && source.recordHash === recordHash;
  });
  // A revoked retired version must not shadow the currently admitted version of the same pinned record.
  return matches.find(e => !e.revoked && !e.creatureOnly) || matches.find(e => !e.revoked) || matches[0] || null;
}
export function authoredSupport(id, room, className, stats = {}, health) {
  const entry = installedEntries(room).find(e => actionId(e.definitionRef) === id);
  if (!entry || entry.revoked) return { supported: false, reason: entry?.revoked ? 'This installed version was revoked. Manual play only.' : 'Refresh admitted abilities in this room before using this version.' };
  if (entry.creatureOnly) return { supported: false, reason: 'This version was admitted only for an exact creature source. Use the placed creature Inspect workflow; PC execution needs its own explicit admission.' };
  return supportFromEntry(entry, id, className, stats, health);
}

export function signedGrantSupport(idOrActionId, room, character, stats = {}, health) {
  const resolved = resolveGrantEntryForCharacter(idOrActionId, { roomId: room, character, stage: 'approval' });
  if (!resolved.ok) return { supported: false, code: resolved.code, reason: resolved.reason };
  return supportFromEntry(resolved.entry, actionId(resolved.entry.definitionRef), character?.class, stats, health);
}

function supportFromEntry(entry, id, className, stats = {}, health) {
  const result = buildSupportFromEntry(entry, id, className, stats, health);
  if (!result || result.supported !== true) return result;
  const components = componentsOf(entry.canonicalDefinition);
  const materials = entry.descriptor?.materials || entry.canonicalDefinition?.resourceCost?.materials;
  return Object.assign(
    {},
    result,
    components.length ? { components } : {},
    Array.isArray(materials) && materials.length ? { materials: JSON.parse(JSON.stringify(materials)) } : {}
  );
}

function buildSupportFromEntry(entry, id, className, stats = {}, health) {
  const raw = entry.canonicalDefinition, descriptor = entry.descriptor;
  if (descriptor.capabilityId === PASSIVE_ENTRY_CAPABILITY) {
    return { supported: false, reason: 'Passive movement-entry abilities are activated by the GM in Passive ability activation rather than cast as actions.' };
  }
  if (descriptor.capabilityId === PASSIVE_TURN_CAPABILITY) {
    return { supported: false, reason: 'Passive turn-boundary abilities are activated by the GM in Passive ability activation rather than cast as actions.' };
  }
  const normalizedClass = entry.grantSource !== undefined
    ? normalizeGrantClassId(className)
    : (normalizeRuntimeClassId(className) || String(className || '').toLowerCase().replace(/ /g, '_'));
  if (normalizedClass !== raw.binding.classId) return { supported: false, reason: 'This installed ability has a different class binding.' };
  const grantMeta = entry.grantSource !== undefined ? { grantSource: entry.grantSource } : {};
  if (descriptor.capabilityId === CHAIN_CAPABILITY) {
    if (!chainPolicy.approved()) return { supported: false, reason: chainPolicy.UNAPPROVED_REASON };
    const chainScope = chainPolicy.inScope({ behavior: raw.propagation?.behavior, maxJumps: raw.propagation?.maxJumps, restriction: raw.targeting?.restriction }, raw.effect?.kind);
    if (!chainScope.ok) return { supported: false, reason: chainScope.reason };
    const reading = readScaledFormula(raw.effect.formula, stats);
    if (!reading.supported) return reading;
    const names = formulaAttributes(raw.effect.formula);
    return {
      supported: true,
      ...grantMeta,
      isChain: true,
      targetingRestriction: raw.targeting.restriction,
      targetingSelectionMethod: 'manual',
      targetingRangeFeet: raw.targeting.rangeFeet,
      chainTerms: {
        primaryRangeFeet: raw.targeting.rangeFeet,
        restriction: raw.targeting.restriction,
        ...JSON.parse(JSON.stringify(raw.propagation))
      },
      raw: {
        targetingConfig: {
          targetingType: 'single',
          rangeType: 'ranged',
          rangeDistance: raw.targeting.rangeFeet,
          targetRestrictions: [raw.targeting.restriction],
          maxTargets: 1,
          selectionMethod: 'manual'
        },
        propagation: {
          method: raw.propagation.method,
          behavior: raw.propagation.behavior,
          parameters: {
            count: raw.propagation.maxJumps,
            range: raw.propagation.hopRangeFeet,
            decay: raw.propagation.decayPercent
          }
        }
      },
      kind: raw.effect.kind,
      formula: raw.effect.formula,
      damageTypes: raw.effect.damageTypes || [],
      price: descriptor.price,
      cooldown: { type: 'none', value: 0 },
      payment: { affordable: true, classPayment: null },
      reading,
      ...(names.length ? { rollAttributes: Object.fromEntries(names.map(name => [name, stats[name]])) } : {}),
      targetRoute: 'creature',
      name: raw.name,
      definitionId: id,
      definitionHash: `${CHAIN_CAPABILITY}/${entry.definitionRef.definitionHash}`,
      maxChainTargets: Math.min(1 + raw.propagation.maxJumps, MAX_CHAIN_TARGETS)
    };
  }
  if (descriptor.capabilityId === AREA_CAPABILITY) {
    if (!isAreaRollProcedureApproved()) return { supported: false, reason: AREA_ROLL_UNAPPROVED_REASON };
    if (entry.catalogueEligibility?.eligible === false) return { supported: false, reason: entry.catalogueEligibility.reason || 'This catalogue profile is no longer eligible; manual play only.' };
    if (raw.classPayment && !raw.catalogueSource && entry.grantSource === undefined) return { supported: false, reason: 'A typed class payment requires a pinned catalogue source.' };
    const reading = readScaledFormula(raw.effect.formula, stats);
    if (!reading.supported) return reading;
    const names = formulaAttributes(raw.effect.formula);
    return { supported: true, ...grantMeta, isArea: true, targetingRestriction: raw.targeting.restriction, areaTerms: JSON.parse(JSON.stringify(raw.targeting)),
      raw: { targetingConfig: raw.targeting.aoeShape === 'line'
        ? { targetingType: 'area', aoeShape: 'line', aoeType: 'line', aoeParameters: { length: raw.targeting.lengthFeet, width: raw.targeting.widthFeet }, rangeDistance: raw.targeting.rangeFeet, rangeType: 'ranged', targetRestrictions: [raw.targeting.restriction], maxTargets: raw.targeting.maxTargets }
        : raw.targeting.aoeShape === 'cone'
          ? { targetingType: 'area', aoeShape: 'cone', aoeType: 'cone', aoeParameters: { range: raw.targeting.rangeFeet, angle: 90 }, rangeDistance: raw.targeting.rangeFeet, rangeType: 'ranged', targetRestrictions: [raw.targeting.restriction], maxTargets: raw.targeting.maxTargets }
          : { targetingType: 'area', aoeShape: 'circle', aoeParameters: { radius: raw.targeting.radiusFeet }, rangeDistance: raw.targeting.rangeFeet, rangeType: 'ranged', targetRestrictions: [raw.targeting.restriction], maxTargets: raw.targeting.maxTargets } },
      kind: raw.effect.kind, formula: raw.effect.formula, damageTypes: raw.effect.damageTypes || [], price: descriptor.price,
       cooldown: { type: 'none', value: 0 }, payment: { affordable: true, classPayment: null }, reading,
      ...(names.length ? { rollAttributes: Object.fromEntries(names.map(name => [name, stats[name]])) } : {}),
      classPaymentSpec: raw.classPayment || null, targetRoute: 'creature',
      catalogueSource: raw.catalogueSource || null,
      name: raw.name, definitionId: id, definitionHash: `${AREA_CAPABILITY}/${entry.definitionRef.definitionHash}` };
  }
  if ([FORMULA_CAPABILITY, HEALTH_CAPABILITY, DETERMINISTIC_CAPABILITY].includes(descriptor.capabilityId)) {
    const deterministic = descriptor.capabilityId === DETERMINISTIC_CAPABILITY;
    const reading = deterministic ? readDeterministicFormula(raw.effect.formula, stats, health) : descriptor.capabilityId === HEALTH_CAPABILITY ? readHealthFormula(raw.effect.formula, stats, health) : readScaledFormula(raw.effect.formula, stats);
    if (!reading.supported) return reading;
    const dynamic = reading.readsHealth === true;
    return { supported: true, ...grantMeta, targetingRestriction: raw.targeting.restriction, targetingSelectionMethod: raw.targeting.selectionMethod || 'manual', targetingRangeFeet: raw.targeting.rangeFeet,
      raw: { targetingConfig: { rangeDistance: raw.targeting.rangeFeet, rangeType: raw.targeting.restriction, selectionMethod: raw.targeting.selectionMethod || 'manual' } },
      kind: raw.effect.kind, formula: raw.effect.formula, damageTypes: raw.effect.damageTypes || [], price: descriptor.price,
      cooldown: raw.cooldown ? { type: raw.cooldown.cooldownType, value: raw.cooldown.cooldownValue, definitionId: raw.definitionId } : { type: 'none', value: 0 }, payment: { affordable: true, classPayment: null }, reading,
      rollAttributes: Object.fromEntries(formulaAttributes(raw.effect.formula).map(name => [name, stats[name]])),
      ...(dynamic ? { rollHealth: { current: health.current, max: health.max } } : {}),
      classPaymentSpec: raw.classPayment || null, targetRoute: raw.targetRoute || 'creature',
      selfHealing: ownerSelfHealing(raw),
      catalogueSource: raw.catalogueSource || null,
      name: raw.name, definitionId: id, definitionHash: `${descriptor.capabilityId}/${entry.definitionRef.definitionHash}` };
  }
  if (descriptor.capabilityId === EFFECT_CAPABILITY) {
    if (entry.catalogueEligibility?.eligible === false) return { supported: false, reason: entry.catalogueEligibility.reason || 'This catalogue profile is no longer eligible; manual play only.' };
    if ((raw.classPayment || raw.catalogueSource) && !(raw.classPayment && raw.catalogueSource) && entry.grantSource === undefined) return { supported: false, reason: 'A typed class payment requires a pinned catalogue source.' };
    // Reconciliation gate: class-paid compositions never combine with the save or caster-start cooldown routes.
    if (raw.classPayment && (raw.cooldown || raw.effects?.save)) return { supported: false, reason: 'Class payments with a save branch or cooldown are not a reviewed combination; manual play only.' };
    // A10 bundle: exact terms the owner approves (direct part, canonical effect and duration).
    const direct = raw.effects.direct;
    // M5 composition + M4A: an attribute-reading immediate part uses the shared scaled reader with this owner's effective (sheet) scores.
    const names = direct ? formulaAttributes(direct.formula) : [];
    const reading = !direct ? null : names.length ? readScaledFormula(direct.formula, stats) : readFormula(direct.formula);
    if (reading && reading.supported === false) return reading;
    return { supported: true, ...grantMeta, targetingRestriction: raw.targeting.restriction, targetingSelectionMethod: raw.targeting.selectionMethod || 'manual', targetingRangeFeet: raw.targeting.rangeFeet,
      raw: { targetingConfig: { rangeDistance: raw.targeting.rangeFeet, rangeType: raw.targeting.restriction, selectionMethod: raw.targeting.selectionMethod || 'manual' } },
      kind: 'effect', effectTerms: termsFor(raw), formula: direct?.formula || null, damageTypes: direct?.damageTypes || [], price: descriptor.price, timing: raw.timing,
      classPaymentSpec: raw.classPayment || null, catalogueSource: raw.catalogueSource || null,
      // Composed cooldowns: an immediate + periodic bundle may carry the installed authenticated caster-start cooldown (server-authoritative).
      cooldown: raw.cooldown ? { type: raw.cooldown.cooldownType, value: raw.cooldown.cooldownValue, definitionId: raw.definitionId } : { type: 'none', value: 0 }, payment: { affordable: true, classPayment: null }, reading,
      ...(names.length ? { rollAttributes: Object.fromEntries(names.map(name => [name, stats[name]])) } : {}),
      name: raw.name, definitionId: id, definitionHash: `${EFFECT_CAPABILITY}/${entry.definitionRef.definitionHash}` };
  }
  if (descriptor.capabilityId === FLOW_CAPABILITY) {
    const reading = readFormula(raw.effect.formula);
    return {
      supported: true,
      ...grantMeta,
      isHunterFlow: true,
      targetingRestriction: raw.targeting.restriction,
      raw: { targetingConfig: { rangeDistance: raw.targeting.rangeFeet, rangeType: raw.targeting.restriction } },
      kind: raw.effect.kind,
      formula: raw.effect.formula,
      damageTypes: raw.effect.damageTypes || [],
      price: descriptor.price,
      cooldown: raw.cooldown ? { type: raw.cooldown.cooldownType, value: raw.cooldown.cooldownValue, definitionId: raw.definitionId } : { type: 'none', value: 0 },
      payment: { affordable: true, classPayment: null },
      reading,
      hunterFlow: raw.hunterFlow,
      targetRoute: raw.targetRoute || 'creature',
      catalogueSource: raw.catalogueSource || null,
      name: raw.name,
      definitionId: id,
      definitionHash: `${FLOW_CAPABILITY}/${entry.definitionRef.definitionHash}`
    };
  }
  if (descriptor.capabilityId === OUTCOME_CAPABILITY) {
    return {
      supported: true,
      ...grantMeta,
      isOutcome: true,
      targetingRestriction: raw.targeting.restriction,
      targetingSelectionMethod: 'manual',
      targetingRangeFeet: raw.targeting.rangeFeet,
      raw: { targetingConfig: { rangeDistance: raw.targeting.rangeFeet, rangeType: raw.targeting.restriction, selectionMethod: 'manual' } },
      kind: 'outcome',
      outcomeTable: JSON.parse(JSON.stringify(raw.outcomeTable)),
      formula: null,
      damageTypes: [],
      price: descriptor.price,
      cooldown: { type: 'none', value: 0 },
      payment: { affordable: true, classPayment: null },
      reading: null,
      targetRoute: 'creature',
      name: raw.name,
      definitionId: id,
      definitionHash: `${OUTCOME_CAPABILITY}/${entry.definitionRef.definitionHash}`
    };
  }
  if (descriptor.capabilityId === CHANNELED_CAPABILITY) {
    return {
      supported: true,
      ...grantMeta,
      isChanneled: true,
      targetingRestriction: raw.targeting.restriction,
      targetingSelectionMethod: 'manual',
      targetingRangeFeet: raw.targeting.rangeFeet,
      raw: { targetingConfig: { rangeDistance: raw.targeting.rangeFeet, rangeType: raw.targeting.restriction, selectionMethod: 'manual' } },
      kind: 'channeled',
      channelTerms: channeledTermsFor(raw),
      formula: raw.tickEffect.formula,
      damageTypes: raw.tickEffect.damageTypes || [],
      price: descriptor.price,
      timing: raw.timing,
      cooldown: { type: 'none', value: 0 },
      payment: { affordable: true, classPayment: null },
      reading: null,
      name: raw.name,
      definitionId: id,
      definitionHash: `${CHANNELED_CAPABILITY}/${entry.definitionRef.definitionHash}`
    };
  }
  return { supported: true, ...grantMeta, targetingRestriction: raw.targeting.restriction, targetingSelectionMethod: raw.targeting.selectionMethod || 'manual', targetingRangeFeet: raw.targeting.rangeFeet,
    raw: { targetingConfig: { rangeDistance: raw.targeting.rangeFeet, rangeType: raw.targeting.restriction, selectionMethod: raw.targeting.selectionMethod || 'manual' } },
    kind: raw.effect.kind, formula: raw.effect.formula, damageTypes: descriptor.effect.damageTypes || [], price: descriptor.price, timing: raw.timing,
    cooldown: { type: 'none', value: 0 }, payment: { affordable: true, classPayment: null }, reading: raw.effect.kind === 'condition' ? null : readFormula(raw.effect.formula),
    selfHealing: ownerSelfHealing(raw),
    // Direct-damage save: the admitted save term the owner approves (both outcomes) and the GM records; the server re-binds it.
    ...(raw.save !== undefined ? { saveTerms: JSON.parse(JSON.stringify(raw.save)) } : {}),
    name: raw.name, definitionId: id, definitionHash: `${raw.effect.kind === 'condition' ? CONDITION_CAPABILITY : CAPABILITY}/${entry.definitionRef.definitionHash}` };
}
