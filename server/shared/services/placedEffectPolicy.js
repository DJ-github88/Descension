/** Creator policy and shared rule contract for placed map abilities (Traps, Inscriptions, Totems).
 *
 * PE1-PE4 creator approval is granted for the first armed trap (`placed-effect:v1`):
 * - PE1 (Trigger eligibility): voluntary entry from outside by any actor (PCs and creatures equally)
 *   matching the trap's authored targeting, whether or not the actor discovered the trap.
 * - PE2 (Payment): pay once at placement; removal or disarm gives no refund.
 * - PE3 (Visibility & reveal): visible to GM and placer before reveal; GM adjudicates searches and
 *   uses Reveal in the trap's map context menu to show it to the player who found it.
 * - PE4 (Expiry): fires once and disarms automatically after firing.
 *
 * No object/array spread on purpose: this file is bundled as CommonJS by the client build
 * and mirrored byte-identically into `server/shared/services/placedEffectPolicy.js`. */
const CONTRACT = 'placed-effect:v1';
const FAMILIES = Object.freeze(['placed', 'trap', 'inscription', 'totem']);
const VISIBILITY_MODES = Object.freeze(['gm-only', 'owner-and-gm', 'public']);
const EXPIRY_MODES = Object.freeze(['manual-only', 'disarm-on-first-trigger', 'consume-on-first-trigger']);
const PAYMENT_MODES = Object.freeze(['none', 'pay-once-at-placement']);
const RELATIONSHIPS = Object.freeze(['authored', 'enemy', 'ally', 'any']);
const ACTOR_KINDS = Object.freeze(['creature', 'any']);
const DECISIONS = Object.freeze([
  'PE1_TRIGGER_ELIGIBILITY',
  'PE2_PAYMENT',
  'PE3_VISIBILITY',
  'PE4_EXPIRY'
]);

const UNAPPROVED_ARMING_REASON = 'Trigger eligibility, payment, visibility, and expiry rules for armed placed effects await creator approval; placements remain unarmed GM map records.';

const APPROVED_TRAP_RULES = Object.freeze({
  triggerEligibility: Object.freeze({
    actorKind: 'any',
    relationship: 'authored',
    voluntaryMoveOnly: true,
    triggersRegardlessOfDiscovery: true
  }),
  payment: 'pay-once-at-placement',
  refundOnDisarmOrRemove: false,
  visibility: 'owner-and-gm',
  revealMode: 'gm-context-menu-per-player',
  expiry: 'disarm-on-first-trigger'
});

const POLICY = Object.freeze({
  contract: CONTRACT,
  decisions: DECISIONS,
  creatorApproval: Object.freeze({
    reference: 'PE1-PE4:first-armed-trap:2026-11-29',
    approvedBy: 'creator',
    scope: 'first-armed-trap'
  }),
  unapprovedRules: Object.freeze({
    armedAllowed: false,
    triggerEligibility: null,
    payment: 'none',
    refundOnDisarmOrRemove: false,
    visibility: 'owner-and-gm',
    revealMode: 'gm-context-menu-per-player',
    expiry: 'manual-only'
  }),
  approvedTrapRules: APPROVED_TRAP_RULES,
  proposedTrapRules: APPROVED_TRAP_RULES,
  request: 'docs/PLACED_EFFECT_FOUNDATION.md'
});

function approvedEntry() {
  const approval = POLICY.creatorApproval;
  return !!(approval && typeof approval.reference === 'string' && approval.reference.trim());
}

function armedApproved() {
  return approvedEntry();
}

function activeRules() {
  if (!armedApproved()) {
    return POLICY.unapprovedRules;
  }
  return Object.freeze({
    armedAllowed: true,
    triggerEligibility: APPROVED_TRAP_RULES.triggerEligibility,
    payment: APPROVED_TRAP_RULES.payment,
    refundOnDisarmOrRemove: APPROVED_TRAP_RULES.refundOnDisarmOrRemove,
    visibility: APPROVED_TRAP_RULES.visibility,
    revealMode: APPROVED_TRAP_RULES.revealMode,
    expiry: APPROVED_TRAP_RULES.expiry
  });
}

module.exports = {
  CONTRACT: CONTRACT,
  FAMILIES: FAMILIES,
  VISIBILITY_MODES: VISIBILITY_MODES,
  EXPIRY_MODES: EXPIRY_MODES,
  PAYMENT_MODES: PAYMENT_MODES,
  RELATIONSHIPS: RELATIONSHIPS,
  ACTOR_KINDS: ACTOR_KINDS,
  DECISIONS: DECISIONS,
  UNAPPROVED_ARMING_REASON: UNAPPROVED_ARMING_REASON,
  POLICY: POLICY,
  armedApproved: armedApproved,
  activeRules: activeRules
};
