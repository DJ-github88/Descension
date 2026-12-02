/** Creator policy and bounded rule contract for Wizard-authored Chain propagation (`PROP-CHAIN-1`).
 *
 * PROP-CHAIN-1 is SIGNED (2026-11-29). The exact signed scope is recorded in `POLICY.creatorApproval.scope`, and
 * `approved()` is true only while that record is the one this module signs (`SIGNED_SCOPE`). Prism runs a Chain only inside
 * that scope. Anything outside it - another selection behavior, healing, an ally/any restriction, more than two additional
 * targets - still saves, imports and displays exactly as authored and stays GM-managed; nothing is truncated or rewritten.
 *
 * Pure CommonJS, zero object/array spread syntax (CRA CommonJS safety).
 */
const CONTRACT = 'authored-chain:v1';
const COMPILER = 'p14-b41-chain-1';
const DECISION = 'PROP-CHAIN-1';
const MAX_CHAIN_JUMPS = 2;
const MAX_CHAIN_TARGETS = 1 + MAX_CHAIN_JUMPS;
const MAX_DECAY_PERCENT = 95;
const APPROVED_BEHAVIORS = Object.freeze(['nearest']);
const APPROVED_RESTRICTIONS = Object.freeze(['enemy']);
const APPROVED_EFFECT_KINDS = Object.freeze(['damage']);

/** The signed profile, in the creator's terms. Every field is enforced by code; none is advisory. */
const SIGNED_SCOPE = Object.freeze({
  effect: 'immediate-damage',
  primaryTarget: 'one-visible-enemy-in-range',
  nextTarget: 'nearest-eligible-visible-enemy',
  additionalTargets: 'up-to-2',
  hopRangeAnchor: 'previous-target',
  distinctTargetsOnly: true,
  exactTies: 'gm-decides',
  roll: 'one-roll',
  payment: 'one-payment',
  falloff: 'floor-of-original-roll-per-hop',
  defenses: 'resolved-per-target-after-falloff',
  primaryMiss: 'stops-chain',
  hitAbsorbedByTemporaryHp: 'chain-continues',
  changedTargetOrder: 'fresh-owner-approval-roll-retained-zero-spend-on-refusal'
});

const POLICY = Object.freeze({
  contract: CONTRACT,
  decision: DECISION,
  creatorApproval: Object.freeze({ reference: DECISION, date: '2026-11-29', scope: SIGNED_SCOPE }),
  request: 'handoff/b41-propagation-execute-20261129/PROP_CHAIN_1_DECISION_CARD.md'
});

const UNAPPROVED_REASON = 'Propagation "Chain Effect" stays GM-manual until PROP-CHAIN-1 is signed.';
const OUT_OF_SCOPE_REASON = 'Prism runs a Chain only as immediate Damage that jumps to the nearest visible enemy, up to 2 additional targets. This setting is outside that, so it stays GM-managed.';

function approved() {
  const approval = POLICY.creatorApproval;
  return Boolean(approval && approval.reference === DECISION && approval.scope === SIGNED_SCOPE);
}

/** Whether chain terms (and optionally the effect kind) sit inside the signed scope. Never throws. */
function inScope(terms, effectKind) {
  const t = terms && typeof terms === 'object' ? terms : {};
  if (!APPROVED_BEHAVIORS.includes(t.behavior)) {
    return { ok: false, code: 'unsupported_chain_behavior', reason: 'Chain behavior "' + t.behavior + '" stays GM-managed: ' + OUT_OF_SCOPE_REASON };
  }
  if (!Number.isSafeInteger(t.maxJumps) || t.maxJumps < 1 || t.maxJumps > MAX_CHAIN_JUMPS) {
    return { ok: false, code: 'chain_target_capacity_exceeded', reason: 'Chain asks for ' + t.maxJumps + ' additional targets, so it stays GM-managed: ' + OUT_OF_SCOPE_REASON };
  }
  if (!APPROVED_RESTRICTIONS.includes(t.restriction)) {
    return { ok: false, code: 'unsupported_target_restriction', reason: 'Chain target restriction "' + t.restriction + '" stays GM-managed: ' + OUT_OF_SCOPE_REASON };
  }
  if (effectKind !== undefined && !APPROVED_EFFECT_KINDS.includes(effectKind)) {
    return { ok: false, code: 'unsupported_chain_effect', reason: 'A ' + effectKind + ' Chain stays GM-managed: ' + OUT_OF_SCOPE_REASON };
  }
  return { ok: true };
}

module.exports = {
  CONTRACT: CONTRACT,
  COMPILER: COMPILER,
  DECISION: DECISION,
  MAX_CHAIN_TARGETS: MAX_CHAIN_TARGETS,
  MAX_CHAIN_JUMPS: MAX_CHAIN_JUMPS,
  MAX_DECAY_PERCENT: MAX_DECAY_PERCENT,
  APPROVED_BEHAVIORS: APPROVED_BEHAVIORS,
  APPROVED_RESTRICTIONS: APPROVED_RESTRICTIONS,
  APPROVED_EFFECT_KINDS: APPROVED_EFFECT_KINDS,
  SIGNED_SCOPE: SIGNED_SCOPE,
  POLICY: POLICY,
  UNAPPROVED_REASON: UNAPPROVED_REASON,
  OUT_OF_SCOPE_REASON: OUT_OF_SCOPE_REASON,
  approved: approved,
  inScope: inScope
};
