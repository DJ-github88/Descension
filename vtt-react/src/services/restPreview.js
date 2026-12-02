/**
 * Rest resource preview (A19/A34).
 *
 * The preview is intentionally derived from the shared A34 adapter recovery
 * rules instead of a second, hand-written table. That keeps the confirmation
 * text aligned with the settlement that follows it:
 *   - short rest: Arcanoneer Spheres, Minstrel Notes and Martyr Devotion hold
 *   - long rest:  the same three resources reset
 *
 * The preview only reads state. It never writes a character resource.
 */

import { evaluateRecoveryEvent, getSignedAdapter, normalizeClassId } from './classResourceRuntime';
import { getManagedResourceId, normalizeManagedClassResource } from '../data/classResourceContracts';

export const REST_PREVIEW_CLASSES = Object.freeze({
  arcanoneer: 'elementalSpheres',
  minstrel: 'musicalNotes',
  martyr: 'devotionGauge'
});

const BOUNDARY_BY_REST = Object.freeze({
  short: 'short_rest',
  long: 'long_rest'
});

export function normalizeRestType(restType) {
  const value = String(restType || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (value === 'short' || value === 'shortrest') return 'short';
  if (value === 'long' || value === 'longrest') return 'long';
  return null;
}

// Adapters are strict about their ledger shape. The saved class resource also
// carries display-only fields (current/max/roll metadata), so project it to the
// exact fields the shared adapter validates before asking for the transition.
function toAdapterState(domain, resource) {
  if (domain === 'elementalSpheres') {
    return {
      type: 'elementalSpheres',
      spheres: Array.isArray(resource.spheres) ? [...resource.spheres] : []
    };
  }
  if (domain === 'musicalNotes') {
    return {
      type: 'musicalNotes',
      notes: Array.isArray(resource.notes) ? [...resource.notes] : [0, 0, 0, 0, 0, 0, 0]
    };
  }
  if (domain === 'devotionGauge') {
    return {
      type: 'devotionGauge',
      current: resource.current,
      max: resource.max,
      damage: resource.damage,
      earnedLevels: resource.earnedLevels,
      spentLevels: resource.spentLevels,
      bonusLevels: resource.bonusLevels
    };
  }
  return null;
}

function formatPublicState(domain, adapter, state) {
  const publicState = adapter.publicValue(state);
  if (domain === 'elementalSpheres') {
    const spheres = Array.isArray(publicState.spheres) ? publicState.spheres : [];
    const bank = `${publicState.current}/${publicState.max}`;
    return spheres.length ? `${bank} · ${spheres.join(', ')}` : `${bank} · none`;
  }
  return `${publicState.current}/${publicState.max}`;
}

/**
 * Build the confirmation rows for the active character.
 *
 * @returns {Array<{
 *   domain: string,
 *   classId: string,
 *   className: string,
 *   label: string,
 *   beforeText: string,
 *   afterText: string,
 *   detailText: string,
 *   statusText: string,
 *   outcome: 'reset'|'unchanged',
 *   changed: boolean,
 *   boundary: string
 * }>}
 */
export function buildRestPreview({ className, classResource, restType } = {}) {
  const rest = normalizeRestType(restType);
  const classId = normalizeClassId(className);
  const domain = REST_PREVIEW_CLASSES[classId];
  if (!rest || !domain || !classResource) return [];

  const adapter = getSignedAdapter(domain);
  if (!adapter) return [];

  try {
    const normalized = normalizeManagedClassResource(classResource, className);
    if (!normalized || getManagedResourceId(normalized, className) !== domain) return [];

    const before = toAdapterState(domain, normalized);
    if (!before) return [];

    const boundary = BOUNDARY_BY_REST[rest];
    const result = evaluateRecoveryEvent(domain, {
      before,
      recovery: { boundary }
    });

    const beforeText = formatPublicState(domain, adapter, result.before);
    const afterText = formatPublicState(domain, adapter, result.after);
    const resets = boundary === 'long_rest';

    return [{
      domain,
      classId,
      className: adapter.className,
      label: adapter.label,
      beforeText,
      afterText,
      detailText: `${adapter.label}: ${beforeText} → ${afterText}`,
      statusText: resets ? 'Resets' : 'Unchanged',
      outcome: resets ? 'reset' : 'unchanged',
      changed: result.changed === true,
      boundary
    }];
  } catch (error) {
    // Invalid/foreign state stays out of the confirmation rather than showing
    // a made-up transition. Settlement retains its own existing guards.
    return [];
  }
}

export default buildRestPreview;
