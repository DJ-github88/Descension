/** Original P9 runtime: producer routing, owner approval custody, GM adjudication
 * and receipt-only results. Stores remain projections of accepted P7 receipts. */
import { create } from 'zustand';
import { getStore } from '../store/storeRegistry';
import { normalizeManagedClassResource } from '../data/classResourceContracts';
import { getSignedAdapter, evaluateEarningEvent, evaluateRecoveryEvent } from './classResourceRuntime';
import { canonical, sameExactRef } from './featherSlash';
import { supportSpell, buildApproval, planSpellCommand, spellReceipt, typedClassValue, ownerRefusal, gmRefusal, P9_SPELL_EXECUTION, recordRoll, OWNER_REAPPROVAL_TEXT } from './spellConsequence';
import { refOf, findActor, inSharedRoom, refreshActorSnapshot, prepareActorCommand, submitPreparedActorCommand, retryActorCommand,
  requestActorEvent, roomResourceProjection, applyAcceptedConsequence } from './actorConsequenceService';
import { captureActorDelivery } from './actorProjectionOrder';
import { spellContext, loadLatestSpell, retainLatestSpell, unresolvedSpell } from './spellConsequenceCustody';
import { chatLineFor } from './acceptedResultFeed';
import { draftContext, sameDraftContext, withDiscarded, pickKey } from './targetPick';
import { retainedOfferId } from './triggerOfferCustody';
import { replaceAuthoredRegistry, installedEntries } from './authoredAbilityRegistry';
import { isAuthored, isFormula, isHealth, isDeterministic, isArea, isChain, isFormulaBundle, isOutcome, AREA_CAPABILITY, CHAIN_CAPABILITY, OUTCOME_CAPABILITY, actionId, creatureSelfHealing } from './authoredAbility';
import { matchingItemVersions } from './itemAuthoredAbility';
import { checkVerbalSomaticRequirements } from './spellMaterialPolicy';
import { ITEM_GRANT_INELIGIBLE_CODES, evaluateEquippedItemEligibility } from './itemAbilityEligibility';
import { isSignedGrantId, resolveGrantEntryForCharacter } from './grantAbilityRuntime';
import { conditionContext, loadConditionCustody, retainConditionCommand, retainConditionResolution } from './sharedConditionCustody';
import { CONDITION_CAPABILITY, EFFECT_CAPABILITY, CHANNELED_CAPABILITY } from './authoredAbility';
import * as authoredEffect from './authoredEffect';
import * as authoredChanneled from './authoredChanneled';
import * as classEffect from './classEffect';
import * as saveBranch from './saveBranch';
import { onRoomRejoined } from './roomRejoinBus';

export const useSpellConsequenceStore = create(() => ({ owner: null, ownerStatus: null, gmPending: {}, gmStatus: {}, ownPending: null, spellListRoomId: null, closedCodes: {}, relationshipRevision: 0, relationshipRevisions: {}, activeCreatureApprovalId: null }));
export async function readTargetRelationship(roomId, sourceRef, targetRef) {
  if (!roomId || !sourceRef || !targetRef) return { success: false, code: 'invalid_consequence' };
  const result = await requestActorEvent('actor_relationship_list', { roomId, a: sourceRef, b: targetRef });
  if (result?.success && Number.isSafeInteger(result.revision) && gameState().multiplayerRoom?.id === roomId) {
    useSpellConsequenceStore.setState(state => {
      const prevRoomRev = state.relationshipRevisions?.[roomId] || 0;
      if (prevRoomRev >= result.revision) return state;
      return {
        relationshipRevisions: { ...(state.relationshipRevisions || {}), [roomId]: result.revision }
      };
    });
  }
  return result;
}
export async function refreshAuthoredAbilities() {
  const context = spellContext(), socket = gameState().multiplayerSocket;
  const result = await requestActorEvent('actor_authored_list', { roomId: context.roomId });
  if (!context.current() || gameState().multiplayerSocket !== socket) return { success: false, code: 'retired_principal' };
  if (result.success) {
    replaceAuthoredRegistry(context.roomId, result.entries);
    useSpellConsequenceStore.setState({ authoredEntries: result.entries, creatureSources: result.creatureSources || [], registryRevision: result.revision, authoredRoomId: context.roomId });
  }
  return result;
}
export function authoredRegistryWork() { return loadConditionCustody()?.entries?.['authored-registry'] || null; }
export async function changeAuthoredAdmission(operation, recordOrRef, classId, sourceRef, options = {}) {
  const context = conditionContext(), old = authoredRegistryWork();
  if (old && !['accepted', 'failed'].includes(old.phase)) throw Error('Admission outcome unknown. Check the original request before making another change.');
  const result = await refreshAuthoredAbilities();
  if (!result.success || !context.current()) throw Error(result.code || 'Room unavailable');
  const data = { roomId: context.roomId, requestId: crypto.randomUUID(), expectedRegistryRevision: result.revision };
  if (operation === 'admit') {
    if (sourceRef) {
      const snapshot = await refreshActorSnapshot();
      if (!snapshot.success || !context.current()) throw Error('Current source snapshot unavailable.');
      const source = findActor(sourceRef);
      if (!source) throw Error('Exact placed source is missing.');
      data.source = sourceRef; data.expectedSourceRevision = source.state.actorContract.revision;
      const association = result.creatureSources?.find(e => sameExactRef(e.source, sourceRef))?.association;
      const match = matchingItemVersions(association, result.entries, context.roomId).filter(e => !e.revoked && e.canonicalDefinition.binding.classId === 'arcanoneer').at(-1);
      data.definitionVersion = match?.definitionRef.definitionVersion || 1 + Math.max(0, ...result.entries.filter(e => e.definitionRef.definitionId === recordOrRef.authoredDefinitionId).map(e => e.definitionRef.definitionVersion));
    } else {
      data.record = recordOrRef; data.classId = classId;
      if (options?.itemGranted === true) data.itemGranted = true;
      data.definitionVersion = 1 + Math.max(0, ...result.entries.filter(e => e.definitionRef.definitionId === recordOrRef.authoredDefinitionId).map(e => e.definitionRef.definitionVersion));
    }
  } else data.definitionRef = recordOrRef;
  const entry = { kind: 'authored-registry', event: `actor_authored_${operation}`, command: { commandId: data.requestId, ...data }, phase: 'prepared' };
  retainConditionCommand(context, 'authored-registry', entry);
  return checkAuthoredAdmission();
}
export async function checkAuthoredAdmission() {
  const context = conditionContext(), old = authoredRegistryWork();
  if (!old || old.phase === 'accepted') return old?.result;
  const { commandId, ...data } = old.command;
  const result = await requestActorEvent(old.event, data);
  if (!context.current()) return { success: false, code: 'retired_principal' };
  const phase = result.success ? 'accepted' : UNKNOWN.includes(result.code) ? 'unknown' : 'failed';
  retainConditionCommand(context, 'authored-registry', { ...old, phase, result });
  await refreshAuthoredAbilities();
  if (result.success && old.command.source) await refreshActorSnapshot();
  useSpellConsequenceStore.setState(s => ({ registryWorkVersion: (s.registryWorkVersion || 0) + 1 }));
  return result;
}
const UNKNOWN = ['outcome_unknown', 'room_connection_unavailable', 'retired_principal', 'snapshot_required'];
const unavailableOutcome = value => ['unresolved', 'unknown', 'prepared'].includes(value?.phase) || ['retry_window_expired', 'approval_consumed'].includes(value?.result?.code);
const characterState = () => getStore('characterStore')?.getState() || {};
const gameState = () => getStore('gameStore')?.getState() || {};
const tokens = () => [...(getStore('creatureStore')?.getState().creatureTokens || []), ...(getStore('characterTokenStore')?.getState().characterTokens || [])];
const setOwnerStatus = ownerStatus => useSpellConsequenceStore.setState({ ownerStatus });
// Latest writer-confirmed checkpoint revision per room (from room_save_status only).
const confirmed = new Map();
function durabilityLabel(receipt, fallback) {
  if (receipt?.checkpointRevision === null) return 'live-only (temporary room)';
  const revision = receipt?.checkpointRevision, latest = confirmed.get(receipt?.roomId);
  if (Number.isSafeInteger(revision) && revision > 0 && Number.isSafeInteger(latest) && revision <= latest) return 'checkpoint-confirmed';
  return fallback === 'checkpoint-confirmed' ? fallback : 'accepted-live / checkpoint pending';
}

/** Support decision for the current shared-room caster; null when not in a room. */
export function spellSupport(spellLike) {
  if (!P9_SPELL_EXECUTION || !inSharedRoom()) return null;
  return supportSpell(spellLike, characterState());
}
export function spellDiagnostic(spellLike) {
  const support = spellSupport(spellLike);
  return support && !support.supported ? support.reason : null;
}
export const isP9Routed = spellLike => spellSupport(spellLike)?.supported === true;
/** Producer gate: a supported spell in a shared room opens the P9 panel and never
 * reaches a local pre-spend, cooldown or empty-target notice. */
export function routeSpellCast(spellLike, origin) {
  const support = spellSupport(spellLike);
  if (!support?.supported) return false;
  const roomId = gameState().multiplayerRoom?.id;
  const admitted = roomId && support.definitionId
    ? installedEntries(roomId).find(e => actionId(e.definitionRef) === support.definitionId)
    : null;
  if (admitted?.itemGranted && !origin?.itemGrant) return false;
  if (origin?.itemGrant) {
    const itemCheck = evaluateEquippedItemEligibility({ equipment: characterState().equipment, grant: origin.itemGrant });
    if (!itemCheck.eligible) return false;
  }
  const triggerOfferId = origin?.triggerOfferId;
  if (triggerOfferId !== undefined && !/^[0-9a-f]{64}$/.test(triggerOfferId)) return false;
  const latest = loadLatestSpell();
  const routedItemId = origin?.itemGrant?.itemId || null;
  const retainedItemId = latest?.draft?.itemId || latest?.origin?.itemGrant?.itemId || latest?.approval?.itemGrant?.itemId || null;
  if (routedItemId && latest?.draft && !unresolvedSpell(latest) && retainedItemId && retainedItemId !== routedItemId) {
    const context = spellContext();
    if (context.current()) {
      const { custody, ...rest } = latest; // eslint-disable-line no-unused-vars
      retainLatestSpell(context, { ...rest, draft: null });
      bumpDraft();
    }
  }
  const priorAcceptedApprovalId = latest?.phase === 'accepted' && latest?.approval?.spell?.definitionId === support.definitionId
    ? latest.approval.approvalId
    : null;
  useSpellConsequenceStore.setState({ owner: { spellId: support.definitionId, ...(triggerOfferId ? { triggerOfferId } : {}),
    ...(origin?.itemGrant ? { itemGrant: origin.itemGrant } : {}),
    ...(priorAcceptedApprovalId ? { priorAcceptedApprovalId } : {}),
    origin: { producer: origin?.producer || 'unknown', slotIndex: origin?.slotIndex ?? null, ...(origin?.itemId ? { itemId: origin.itemId } : {}), ...(origin?.itemGrant ? { itemGrant: origin.itemGrant } : {}) } } });
  return true;
}
export const closeOwnerPanel = () => useSpellConsequenceStore.setState({ owner: null });

// A4 uses the same retained-roll slot, payment preparation and GM command custody as A1.
export const creatureAttempt = () => { const r = loadLatestSpell(); return r?.route === 'creature' ? r : null; };
export async function openCreatureAbility(sourceRef, approvalId = null) {
  if (approvalId) {
    const pending = useSpellConsequenceStore.getState().gmPending?.[approvalId];
    if (pending) {
      useSpellConsequenceStore.setState({ creatureOpen: true, activeCreatureApprovalId: approvalId });
      return;
    }
  }
  const latest = loadLatestSpell();
  const activeCreature = latest?.route === 'creature' && !['accepted', 'reconciled'].includes(latest.phase) && (latest.creature?.roll || latest.creature?.resolution || latest.approval);
  if (activeCreature) {
    if (sameExactRef(latest.creature?.source, sourceRef)) {
      useSpellConsequenceStore.setState({ creatureOpen: true, activeCreatureApprovalId: latest.approval?.approvalId || null }); return;
    }
    throw Error('Another creature ability action is still open. Finish or explicitly reconcile it before using a different creature.');
  }
  if (unresolvedSpell(latest) || (latest?.draft?.roll && !['accepted', 'reconciled'].includes(latest?.phase))) throw Error('A recorded ability roll is retained. Finish or explicitly reconcile it first.');
  const context = spellContext();
  const result = await refreshAuthoredAbilities(), snapshot = await refreshActorSnapshot();
  if (!result.success || !snapshot.success || !context.current() || !gameState().isGMMode) throw Error('Current GM room authority is unavailable.');
  const source = findActor(sourceRef), savedSource = result.creatureSources?.find(e => sameExactRef(e.source, sourceRef)), grant = savedSource?.admission;
  const entry = result.entries.find(e => grant && actionId(e.definitionRef) === actionId(grant.definitionRef));
  if (!source || !grant || !entry || entry.revoked || grant.gmUid !== context.uid || !matchingItemVersions(savedSource.association, [entry], context.roomId).length) throw Error('Admit this exact placed creature and saved version first.');
  const selfAllowed = creatureSelfHealing(entry.canonicalDefinition, savedSource.association.record);
  if (!selfAllowed && (entry.canonicalDefinition.targeting.rangeFeet === 0 || entry.canonicalDefinition.targeting.restriction === 'self')) throw Error('This targeting profile cannot use a supported target. Self requires explicit self-compatible direct healing; range 0 alone grants nothing.');
  const history = latest?.attemptHistory || [];
  let attemptHistory = history;
  if (latest?.route === 'creature' && latest.creature?.resolution) {
    if (history.length >= 64) throw Error('Condition evidence history full; preserve/reconcile it before preparing another action.');
    const { attemptHistory: priorHistory, custody, ...evidence } = latest; // eslint-disable-line no-unused-vars
    attemptHistory = [...history, evidence];
  }
  retainLatestSpell(context, { route: 'creature', phase: 'draft', ...(attemptHistory.length ? { attemptHistory } : {}), creature: { source: sourceRef, entry, grant, selfAllowed, roll: null, target: null, attemptId: crypto.randomUUID(), actionEpoch: snapshot.actionEpoch, baseCommitSequence: snapshot.commitSequence } });
  useSpellConsequenceStore.setState({ creatureOpen: true, activeCreatureApprovalId: null }); bumpDraft();
}
export function saveCreatureRoll(roll, target) {
  const context = spellContext(), latest = creatureAttempt();
  if (!latest || latest.approval) throw Error('This prepared attempt is immutable. Check or explicitly cancel it first.');
  if (latest.creature.roll && canonical(latest.creature.roll) !== canonical(roll)) throw Error('The recorded faces cannot be replaced.');
  const creature = { ...latest.creature, roll, target };
  const draft = { context: draftContext('spell', { sourceRef: creature.source, spellId: actionId(creature.entry.definitionRef) }), label: creature.entry.canonicalDefinition.name, roll, targetKey: '', at: Date.now() };
  const kept = retainLatestSpell(context, { ...latest, creature, draft }); bumpDraft();
  if (!String(kept.custody).startsWith('Device')) throw Error('Device custody unavailable. Faces remain in memory; nothing emitted.');
}
export function saveCreatureResolution(resolution, target) {
  const context = spellContext(), latest = creatureAttempt();
  if (!latest || latest.approval || ![CONDITION_CAPABILITY, EFFECT_CAPABILITY, CHANNELED_CAPABILITY].includes(latest.creature.entry.descriptor.capabilityId)) throw Error('Prepared evidence is immutable. Explicitly revalidate its context first.');
  const kept = retainLatestSpell(context, { ...latest, creature: { ...latest.creature, resolution, target } }); bumpDraft();
  if (!String(kept.custody).startsWith('Device')) throw Error('Device custody unavailable. Nothing emitted.');
}
export async function prepareCreatureAbility(proposal) {
  const context = spellContext(), latest = creatureAttempt(), c = latest?.creature;
  const condition = c?.entry.descriptor.capabilityId === CONDITION_CAPABILITY, bundle = c?.entry.descriptor.capabilityId === EFFECT_CAPABILITY, channeled = c?.entry.descriptor.capabilityId === CHANNELED_CAPABILITY;
  const direct = bundle && !!c.entry.canonicalDefinition.effects.direct;
  if ((!c?.roll && !condition && !channeled && (!bundle || direct)) || !c.target || ((condition || bundle || channeled) && c.resolution?.gmConfirmed !== true)) throw Error('Choose an exact target and retain the roll or confirmed condition outcome first.');
  // M3A: a bundle may name one exact primary PC. The consent rule is chosen once, by the same pure classifier the server uses;
  // a direct damage/healing part rides the owner's block/acceptance offer (A5), a rider-only bundle rides A9's condition route.
  const pcBundle = bundle && c.target.kind === 'character', consent = pcBundle ? authoredEffect.pcConsent(c.entry.canonicalDefinition.effects, 'creature') : null;
  if (consent && !consent.ok) throw Error(consent.message);
  const offerRoute = consent ? consent.a5 : (!condition && !bundle && !channeled && c.target.kind === 'character');
  if (latest.phase === 'accepted') return;
  if (offerRoute && (!Number.isSafeInteger(Number(proposal?.proposedAmount)) || Number(proposal?.proposedAmount) < 0 || !proposal?.ruling?.trim())) throw Error('Enter the proposal amount and explicit targeting/block-applicability ruling first.');
  const d = c.entry.canonicalDefinition;
  const approval = latest.approval || { version: 1, roomId: context.roomId, approvalId: c.attemptId, actionEpoch: c.actionEpoch, baseCommitSequence: c.baseCommitSequence,
    source: c.source, target: c.target, sourceAuthority: { admissionId: c.grant.requestId, gmUid: c.grant.gmUid, associationHash: c.grant.associationHash },
    spell: { definitionId: actionId(c.entry.definitionRef), definitionHash: `${c.entry.descriptor.capabilityId}/${c.entry.definitionRef.definitionHash}`, name: d.name,
      kind: channeled ? 'channeled' : bundle ? 'effect' : d.effect.kind, damageTypes: channeled ? d.tickEffect.damageTypes || [] : bundle ? d.effects.direct?.damageTypes || [] : c.entry.descriptor.effect.damageTypes || [] },
    price: c.entry.descriptor.price, classPayment: null, roll: (channeled || (bundle && !direct)) ? null : c.roll, ...(condition || bundle || channeled ? { resolution: c.resolution } : {}),
    ...(bundle ? { effectTerms: authoredEffect.termsFor(d) } : {}),
    ...(channeled ? { channelTerms: authoredChanneled.termsFor(d) } : {}) };
  const retained = retainLatestSpell(context, { ...latest, approval, phase: 'prepared' });
  if (!String(retained.custody).startsWith('Device')) throw Error('Device custody unavailable; nothing emitted.');
  if (offerRoute) {
    const blocks = require('./blockingService');
    const kept = retainLatestSpell(context, { ...retained, pcOffer: true });
    let offered;
    try { offered = await blocks.gmOfferAuthoredAbility(approval, { ...proposal, targeting: d.targeting }); }
    catch (error) {
      // No blocking custody means failure preceded emission. Restore the editable same-face draft.
      if (context.current() && !blocks.loadBlockingCustody()?.gm?.[approval.approvalId]) { retainLatestSpell(context, { ...latest, supersedes: true }); bumpDraft(); }
      throw error;
    }
    if (!context.current()) return;
    retainLatestSpell(context, { ...kept, phase: offered?.closed ? 'reconciled' : 'awaiting' });
    useSpellConsequenceStore.setState({ creatureOpen: false, creatureMessage: 'Owner proposal retained. Continue in the existing block/consent adjudication panel.' }); bumpDraft();
    return offered;
  }
  useSpellConsequenceStore.setState({ creatureMessage: 'Validating exact source, admission, target and retained roll…' });
  const result = await requestActorEvent('actor_spell_prepare_creature', approval);
  if (!context.current()) return;
  if (result.success && result.receipt) { consumeSpellReceipt(result, { historical: true }); return; }
  const phase = result.code === 'awaiting_gm' ? 'awaiting' : ['retry_window_expired', 'approval_consumed'].includes(result.code) ? 'unresolved' : UNKNOWN.includes(result.code) ? 'unknown' : 'refused';
  retainLatestSpell(context, { ...retained, phase, contentHash: result.contentHash, result });
  if (phase === 'awaiting') useSpellConsequenceStore.setState(s => ({ gmPending: { ...s.gmPending, [approval.approvalId]: { approval, contentHash: result.contentHash } } }));
  useSpellConsequenceStore.setState({ creatureMessage: phase === 'awaiting' ? 'Validated. Nothing spent. Review and confirm the final amount.' : ['unknown', 'unresolved'].includes(phase) ? 'Outcome unavailable. Check the original attempt or reconcile manually; replacement is blocked.' : `Refused (${result.error || result.code}). Original faces retained; explicitly revalidate after correction. Nothing installed by this check.` });
  bumpDraft();
}
export async function cancelCreatureAbility() {
  const context = spellContext(), latest = creatureAttempt();
  if (!latest) return;
  if (latest.pcOffer) {
    const blocks = require('./blockingService'), saved = blocks.loadBlockingCustody()?.gm?.[latest.creature.attemptId];
    if (['submitting', 'unknown'].includes(saved?.phase)) throw Error('Check the original offer or command before closing this attempt.');
    if (saved?.phase !== 'accepted') {
      const result = await blocks.gmCancelOffer(latest.creature.attemptId);
      if (!result?.success) throw Error(`Original offer closure unproved (${result?.code}).`);
    }
    retainLatestSpell(context, { ...latest, phase: 'reconciled', draft: null });
    useSpellConsequenceStore.setState({ creatureOpen: false }); bumpDraft(); return;
  }
  const command = latest.approval && loadConditionCustody(context)?.entries?.[`authored-spell:${latest.approval.approvalId}`];
  if (['unknown', 'unresolved'].includes(latest.phase) || unavailableOutcome(command) || (command && !['failed', 'accepted'].includes(command.phase))) throw Error('Check the original command before cancelling. Its outcome is unknown or unavailable; manual reconciliation may be required.');
  if (latest.approval && latest.phase !== 'accepted') {
    const result = await requestActorEvent('actor_spell_withdraw', { roomId: context.roomId, approvalId: latest.approval.approvalId, approval: latest.approval });
    if (!context.current()) return;
    if (result.success && result.receipt) { consumeSpellReceipt(result, { historical: true }); return; }
    if (!result.success || result.code !== 'withdrawn') throw Error(`Cannot prove cancellation (${result.code}). Reconcile manually; faces retained.`);
  }
  // Explicitly closed evidence is kept in the existing bounded discarded-draft history.
  retainLatestSpell(context, { ...latest, phase: 'reconciled', draft: null, discardedDrafts: latest.draft ? withDiscarded(latest.discardedDrafts, latest.draft) : latest.discardedDrafts });
  useSpellConsequenceStore.setState({ creatureOpen: false, activeCreatureApprovalId: null }); bumpDraft();
}
/** Explicit material revalidation: positive close first, same source/formula/faces, new provenance. */
export async function revalidateCreatureContext() {
  const context = spellContext(), latest = creatureAttempt(), c = latest?.creature;
  if ((!c?.roll && !c?.resolution) || ['accepted', 'unknown', 'unresolved'].includes(latest.phase)) throw Error('Resolve the original outcome before changing its context.');
  if (latest.pcOffer) {
    const blocks = require('./blockingService'), saved = blocks.loadBlockingCustody()?.gm?.[c.attemptId];
    if (['submitting', 'unknown', 'accepted'].includes(saved?.phase)) throw Error('Check the original outcome; an accepted or unknown attempt cannot be replaced.');
    const closed = await blocks.gmCancelOffer(c.attemptId);
    if (!closed?.success || !context.current()) throw Error('Old offer not positively closed. Original evidence retained.');
    // Continue through A4's shared compatible-formula/current-admission refresh below.
  }
  const saved = latest.approval && loadConditionCustody(context)?.entries?.[`authored-spell:${latest.approval.approvalId}`];
  if (saved && (saved.phase !== 'failed' || unavailableOutcome(saved))) throw Error('Check the original command; it cannot be replaced.');
  const result = await refreshAuthoredAbilities(), snapshot = await refreshActorSnapshot();
  if (!result.success || !snapshot.success || !context.current()) throw Error('Current room context unavailable. Original evidence retained.');
  const source = findActor(c.source), savedSource = result.creatureSources?.find(e => sameExactRef(e.source, c.source)), grant = savedSource?.admission;
  const entry = result.entries.find(e => grant && actionId(e.definitionRef) === actionId(grant.definitionRef));
  const shape = def => def?.effects ? { kind: 'effect', formula: def.effects.direct?.formula ?? null } : def?.tickEffect ? { kind: 'channeled', formula: def.tickEffect.formula ?? null } : { kind: def?.effect?.kind ?? null, formula: def?.effect?.formula ?? null };
  if (!source || !entry || entry.revoked || grant.gmUid !== context.uid || !matchingItemVersions(savedSource.association, [entry], context.roomId).length || (c.roll && shape(entry.canonicalDefinition).formula !== c.roll.reading) || shape(entry.canonicalDefinition).kind !== shape(c.entry.canonicalDefinition).kind)
    throw Error('Exact source, effect or formula is incompatible. Original evidence remains retained for manual reconciliation.');
  if (latest.approval && !latest.pcOffer) {
    const closed = await requestActorEvent('actor_spell_withdraw', { roomId: context.roomId, approvalId: latest.approval.approvalId, approval: latest.approval });
    if (!context.current()) return;
    if (closed.success && closed.receipt) { consumeSpellReceipt(closed, { historical: true }); return; }
    if (!closed.success || closed.code !== 'withdrawn') throw Error(`Old attempt not positively closed (${closed.code}); no replacement created.`);
  }
  const history = latest.attemptHistory || [];
  if (history.length >= 64) throw Error('Evidence history full; manual reconciliation required.');
  const { attemptHistory, custody, ...evidence } = latest; // eslint-disable-line no-unused-vars
  retainLatestSpell(context, { route: 'creature', phase: 'draft', supersedes: latest.approval?.approvalId, attemptHistory: [...history, evidence],
    creature: { ...c, ...(c.resolution ? { resolution: { ...c.resolution, gmConfirmed: false, timing: entry.canonicalDefinition.timing } } : {}), entry, grant, selfAllowed: creatureSelfHealing(entry.canonicalDefinition, savedSource.association.record), attemptId: crypto.randomUUID(), actionEpoch: snapshot.actionEpoch, baseCommitSequence: snapshot.commitSequence }, draft: latest.draft });
  useSpellConsequenceStore.setState({ creatureMessage: 'Old attempt positively closed. Original faces retained. Explicitly select/review the target, then validate the refreshed admission.' }); bumpDraft();
}

/** The caster is the selected, matching owner primary attachment (P7 reconciliation). */
export function ownerSource() {
  const projection = roomResourceProjection();
  if (!projection) return { error: 'Select your owner attachment in the Party HUD first (exact owner, character, room and session).' };
  const token = findActor(projection.roomActorProjection.ref);
  if (!token || !token.state?.actorContract?.primary) return { error: 'Your primary room attachment is missing or retired.' };
  return { token, ref: refOf(token), mapId: token.mapId };
}
// M4C consent is to the displayed exact snapshot, never to whichever HP a later refresh returns.
const healthConsentBasis = (support, source) => (isHealth({ spell: support }) || isDeterministic({ spell: support })) ? canonical({ source: source.ref,
  revision: source.token?.state?.actorContract?.revision, character: source.token?.character,
  conditions: source.token?.state?.conditions || [], health: support.rollHealth, attributes: support.rollAttributes }) : null;
async function readHome(ref) {
  const result = await requestActorEvent('actor_recovery', { roomId: ref.roomId, ref });
  if (!result?.success) return { error: result?.code || 'recovery_unavailable' };
  const stored = result.recovery?.rawToken?.state?.classPayment;
  return { home: stored?.version === 1 ? { domain: stored.domain, value: stored.value } : null };
}
/** Owner-only sync of their own sheet value into the revisioned room home. */
async function syncHome(ref, payment) {
  const read = await readHome(ref);
  if (read.error) return { success: false, code: read.error };
  const wanted = { domain: payment.domain, value: payment.before };
  if (canonical(read.home) === canonical(wanted)) return { success: true, code: 'class_home_current' };
  const snapshot = await refreshActorSnapshot();
  if (!snapshot.success) return snapshot;
  const token = findActor(ref);
  if (!token) return { success: false, code: 'actor_not_found' };
  const command = prepareActorCommand([{ ref, expectedRevision: token.state.actorContract.revision, classPayment: { mode: 'sync', before: read.home, after: wanted } }]);
  return submitPreparedActorCommand(command);
}
/** Shared A34 authoritative room event mutation (damage_taken, sphere_rolled, note_earned, non_reduction, etc.). */
export async function submitClassResourceEvent({ ref, domain, event, commandId } = {}) {
  const adapter = getSignedAdapter(domain);
  if (!adapter) return { success: false, code: 'unsupported_class_payment' };
  const read = await readHome(ref);
  if (read.error) return { success: false, code: read.error };
  const before = read.home?.domain === domain && read.home.value
    ? read.home.value
    : (typeof adapter.defaultHome === 'function' ? adapter.defaultHome() : null);
  if (!before) return { success: false, code: 'invalid_class_payment' };
  let evaluated;
  try {
    evaluated = evaluateEarningEvent(domain, { before, event });
  } catch (error) {
    return { success: false, code: error?.code || 'invalid_class_payment', error: error?.message };
  }
  const snapshot = await refreshActorSnapshot();
  if (!snapshot.success) return snapshot;
  const token = findActor(ref);
  if (!token) return { success: false, code: 'actor_not_found' };
  const command = prepareActorCommand(
    [{
      ref,
      expectedRevision: token.state.actorContract.revision,
      classPayment: { mode: 'event', domain, event, before: evaluated.before, after: evaluated.after }
    }],
    {},
    commandId ? { commandId } : {}
  );
  return submitPreparedActorCommand(command);
}
/** Shared A34 authoritative room recovery mutation (short_rest, long_rest, encounter_end, out_of_combat_decay). */
export async function submitClassResourceRecovery({ ref, domain, recovery, commandId } = {}) {
  const adapter = getSignedAdapter(domain);
  if (!adapter) return { success: false, code: 'unsupported_class_payment' };
  const read = await readHome(ref);
  if (read.error) return { success: false, code: read.error };
  const before = read.home?.domain === domain && read.home.value
    ? read.home.value
    : (typeof adapter.defaultHome === 'function' ? adapter.defaultHome() : null);
  if (!before) return { success: false, code: 'invalid_class_payment' };
  let evaluated;
  try {
    evaluated = evaluateRecoveryEvent(domain, { before, recovery });
  } catch (error) {
    return { success: false, code: error?.code || 'invalid_class_payment', error: error?.message };
  }
  const snapshot = await refreshActorSnapshot();
  if (!snapshot.success) return snapshot;
  const token = findActor(ref);
  if (!token) return { success: false, code: 'actor_not_found' };
  const command = prepareActorCommand(
    [{
      ref,
      expectedRevision: token.state.actorContract.revision,
      classPayment: { mode: 'recovery', domain, recovery, before: evaluated.before, after: evaluated.after }
    }],
    {},
    commandId ? { commandId } : {}
  );
  return submitPreparedActorCommand(command);
}
function describeRefusal(code) {
  return `Not registered (${String(code || 'refused').replace(/_/g, ' ')}) — no payment was recorded.`;
}
/** Owner: approve the exact price/typed result with one recorded roll. */
// ── P12C-B1 roll drafts (MYTHRILL_PROJECT_12C_B1_CONTRACT.md §2) ─────────────────────────────────────
export const spellDraftContext = ({ characterId, sourceRef, spellId }) => sourceRef && spellId ? draftContext('spell', { characterId, sourceRef, spellId }) : null;
export const loadSpellDraft = () => loadLatestSpell()?.draft || null;
export const loadDiscardedSpellDrafts = () => loadLatestSpell()?.discardedDrafts || [];
const bumpDraft = () => useSpellConsequenceStore.setState(s => ({ draftVersion: (s.draftVersion || 0) + 1 }));
/** Retains a recorded roll at roll time; never replaces a draft that belongs to another spell. */
export function saveSpellDraft({ context: ctx, label, roll, outcome, chosenBranch, targetKey, targetKeys, areaOrigin, areaTarget, triggerOfferId }) {
  const context = spellContext(), latest = loadLatestSpell(context);
  if (!ctx) throw Error('Select your owner attachment before rolling.');
  if (unresolvedSpell(latest)) throw Error('A spell approval with a recorded roll is pending. Check or withdraw it first.');
  if (latest?.draft && !sameDraftContext(latest.draft.context, ctx)) throw Error('A recorded roll for another spell is retained. Cast it from that spell or discard it first.');
  const { custody, ...rest } = latest || {}; // eslint-disable-line no-unused-vars
  const inheritedOfferId = triggerOfferId !== undefined ? triggerOfferId : latest?.draft?.triggerOfferId;
  const activeOwnerItemId = useSpellConsequenceStore.getState().owner?.itemGrant?.itemId;
  const draft = { context: ctx, label: String(label || '').slice(0, 80), roll: roll || null,
    ...(outcome ? { outcome } : {}), ...(chosenBranch ? { chosenBranch } : {}),
    ...(activeOwnerItemId ? { itemId: activeOwnerItemId } : {}),
    targetKey: targetKey || '',
    ...(Array.isArray(targetKeys) ? { targetKeys } : {}), ...(areaOrigin ? { areaOrigin } : {}), ...(areaTarget ? { areaTarget } : {}), ...(inheritedOfferId !== undefined ? { triggerOfferId: inheritedOfferId } : {}),
    at: latest?.draft?.at || Date.now() };
  const kept = retainLatestSpell(context, { ...rest, draft });
  bumpDraft();
  if (!String(kept.custody || '').startsWith('Device')) throw Error(`Roll kept in memory only: ${kept.custody}`);
  return draft;
}
export function discardSpellDraft() {
  const context = spellContext(), latest = loadLatestSpell(context);
  if (!latest?.draft) return;
  const { custody, ...rest } = latest; // eslint-disable-line no-unused-vars
  retainLatestSpell(context, { ...rest, draft: null, discardedDrafts: withDiscarded(latest.discardedDrafts, latest.draft) });
  bumpDraft();
}
/** The recorded roll of an approval that was not accepted, as a draft for the same spell (contract §2). */
function spellDraftFromApproval(a) {
  return { context: draftContext('spell', { characterId: a.source.characterId, sourceRef: a.source, spellId: a.spell.definitionId }), label: a.spell.name, roll: a.roll,
    ...(a.outcome ? { outcome: a.outcome } : {}), ...(a.chosenBranch ? { chosenBranch: a.chosenBranch } : {}), targetKey: '',
    ...(Array.isArray(a.targets) ? { targetKeys: a.targets.map(pickKey) } : {}), ...(a.areaOrigin ? { areaOrigin: a.areaOrigin } : {}), ...(a.areaTarget ? { areaTarget: a.areaTarget } : {}),
    ...(a.triggerOfferId ? { triggerOfferId: a.triggerOfferId } : {}), at: Date.now(), fromApproval: a.approvalId };
}
const TERMINAL_PHASES = new Set(['accepted', 'closed', 'declined', 'withdrawn', 'reconciled']);
const RETIRED_LIMIT = 512;
const retiredApprovals = new Map();
const dismissedGmStatuses = new Map();
function markRetiredApproval(roomId, approvalId) {
  if (!roomId || !approvalId) return;
  let set = retiredApprovals.get(roomId);
  if (!set) { set = new Set(); retiredApprovals.set(roomId, set); }
  if (set.has(approvalId)) return;
  if (set.size >= RETIRED_LIMIT) set.delete(set.values().next().value);
  set.add(approvalId);
}
function isRetiredApproval(roomId, approvalId) {
  return !!(roomId && approvalId && retiredApprovals.get(roomId)?.has(approvalId));
}
function isDismissedGmStatus(roomId, approvalId) {
  return !!(roomId && approvalId && dismissedGmStatuses.get(roomId)?.has(approvalId));
}
export function dismissGmStatus(approvalId) {
  if (!approvalId) return;
  const roomId = gameState().multiplayerRoom?.id || '_global';
  let set = dismissedGmStatuses.get(roomId);
  if (!set) { set = new Set(); dismissedGmStatuses.set(roomId, set); }
  if (set.size >= RETIRED_LIMIT && !set.has(approvalId)) set.delete(set.values().next().value);
  set.add(approvalId);
  useSpellConsequenceStore.setState(current => {
    if (!current.gmStatus || !Object.prototype.hasOwnProperty.call(current.gmStatus, approvalId)) return current;
    const gmStatus = { ...current.gmStatus };
    delete gmStatus[approvalId];
    return { gmStatus };
  });
}
export function dismissOwnerStatus() {
  setOwnerStatus(null);
}
const COMPONENT_REFUSAL_CODES = ['verbal_component_blocked', 'somatic_component_blocked', 'component_requirement_unmet'];
const ITEM_GRANT_CLOSURE_DEFAULTS = Object.freeze({
  item_not_equipped: 'the granting item is no longer equipped.',
  item_copy_mismatch: 'the equipped item is not the exact copy that granted this action.',
  item_broken: 'the granting item is broken and cannot grant its ability until repaired.',
  item_slot_disabled: 'the off-hand item slot is disabled while a two-handed weapon is equipped.',
  item_ability_mismatch: 'the equipped item no longer carries the exact saved ability bound to this approval.',
  item_grant_required: 'this admitted ability requires an active equipped item grant.',
  item_grant_ineligible: 'the granting item copy is no longer eligible.'
});
const MATERIAL_REFUSAL_CODES = ['material_requirement_unmet', 'approval_material_requirement_unmet'];
const asSentence = text => /[.!?]$/.test(String(text).trim()) ? String(text).trim() : `${String(text).trim()}.`;
export function closureOutcomeFor(code, reason = null) {
  if (COMPONENT_REFUSAL_CODES.includes(code)) {
    const nextStep = code === 'verbal_component_blocked'
      ? ' Remove Silenced, then submit a fresh approval.'
      : code === 'somatic_component_blocked'
        ? ' Remove Bound Hands or free a casting hand, then submit a fresh approval.'
        : ' Remove the condition that blocks the spell’s verbal or somatic component, then submit a fresh approval.';
    return {
      phase: 'closed',
      message: `${reason || 'The caster no longer meets this spell\'s verbal or somatic component requirement.'} No payment was recorded.${nextStep}`,
      preserveRoll: false
    };
  }
  if (MATERIAL_REFUSAL_CODES.includes(code)) {
    const detail = typeof reason === 'string' && reason.trim()
      ? asSentence(reason)
      : 'A required linked focus or consumed ingredient is no longer available.';
    return {
      phase: 'closed',
      message: `${detail} No payment was recorded. Add the required reusable focus (or equip it) or the required ingredient quantity in your private inventory, then submit a fresh approval.`,
      preserveRoll: true
    };
  }
  if (code === 'owner_reapproval_required') return { phase: 'reapproval', message: OWNER_REAPPROVAL_TEXT, preserveRoll: false };
  if (code === 'declined') return { phase: 'declined', message: 'Declined by the GM before acceptance — no payment was recorded.', preserveRoll: true };
  if (code === 'withdrawn') return { phase: 'withdrawn', message: 'Withdrawn before GM acceptance — no payment was recorded.', preserveRoll: true };
  if (code === 'consumed') return { phase: 'unresolved', message: 'This approval was already used; the payment was recorded (its receipt is no longer retained). Reconcile with the GM.', preserveRoll: false };
  if (code === 'actor_removed') return { phase: 'closed', message: 'Closed before acceptance (actor removed) — no payment was recorded.', preserveRoll: true };
  if (code === 'combat_clock_changed') return { phase: 'closed', message: 'Closed before acceptance (combat clock changed) — no payment was recorded.', preserveRoll: true };
  if (ITEM_GRANT_INELIGIBLE_CODES.includes(code)) {
    const trimmed = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    const rawDetail = trimmed || ITEM_GRANT_CLOSURE_DEFAULTS[code] || ITEM_GRANT_CLOSURE_DEFAULTS.item_grant_ineligible;
    const detail = /[.!?]$/.test(rawDetail) ? rawDetail : `${rawDetail}.`;
    return { phase: 'closed', message: `Approval stale — closed before acceptance: ${detail} No payment was recorded.`, preserveRoll: false };
  }
  const label = String(code || 'closed').replace(/_/g, ' ');
  return { phase: 'closed', message: `Closed before acceptance (${label}) — no payment was recorded.`, preserveRoll: true };
}
function applyTerminalClosure(context, value) {
  if (!value?.approvalId || !value?.roomId) return;
  markRetiredApproval(value.roomId, value.approvalId);
  const outcome = closureOutcomeFor(value.code, value.reason);
  useSpellConsequenceStore.setState(current => {
    const gmPending = { ...current.gmPending };
    const wasPending = gmPending[value.approvalId];
    delete gmPending[value.approvalId];
    const existingGm = current.gmStatus[value.approvalId];
    let gmStatus = current.gmStatus;
    if ((existingGm && existingGm.phase !== 'accepted') || wasPending || (gameState().isGMMode && ITEM_GRANT_INELIGIBLE_CODES.includes(value.code))) {
      gmStatus = {
        ...current.gmStatus,
        [value.approvalId]: {
          ...(existingGm || {}),
          phase: outcome.phase,
          code: value.code,
          reason: value.reason || null,
          spellName: wasPending?.approval?.spell?.name || value.spellName || existingGm?.spellName || null,
          itemGrant: wasPending?.approval?.itemGrant || value.itemGrant || existingGm?.itemGrant || null,
          message: outcome.message
        }
      };
    }
    const ownPending = current.ownPending?.approval?.approvalId === value.approvalId ? null : current.ownPending;
    const closedCodes = { ...(current.closedCodes || {}), [value.approvalId]: value.code };
    return { gmPending, gmStatus, ownPending, closedCodes, targetProposals: (current.targetProposals || []).filter(p => p.approvalId !== value.approvalId) };
  });
  if (!context?.current?.()) return;
  const latest = loadLatestSpell(context);
  if (!latest?.approval || latest.approval.approvalId !== value.approvalId) return;
  if (latest.contentHash && value.contentHash && latest.contentHash !== value.contentHash) return;
  if (TERMINAL_PHASES.has(latest.phase)) return;
  if (latest.phase === 'reapproval' && value.code === 'owner_reapproval_required') return;
  if (latest.route === 'creature') {
    const nextPhase = value.code === 'consumed' ? 'unresolved' : 'reconciled';
    retainLatestSpell(context, { ...latest, phase: nextPhase, closedCode: value.code, draft: null });
    bumpDraft();
    return;
  }
  const directLineReaim = value.code === 'owner_reapproval_required' &&
    latest.approval?.areaTerms?.aoeShape === 'line' &&
    (!latest.approval?.rollAttributes || Object.keys(latest.approval.rollAttributes).length === 0);
  if (directLineReaim && !latest.draft && latest.approval.roll) {
    const draft = spellDraftFromApproval(latest.approval);
    const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', closedCode: value.code, draft });
    bumpDraft();
    setOwnerStatus({
      phase: 'withdrawn',
      latest: kept,
      message: 'Line placement or targets changed before GM confirmation — no payment was recorded. Your recorded roll is kept; re-aim the line and approve again.'
    });
    return;
  }
  const directConeReaim = value.code === 'owner_reapproval_required' &&
    latest.approval?.areaTerms?.aoeShape === 'cone' &&
    (!latest.approval?.rollAttributes || Object.keys(latest.approval.rollAttributes).length === 0);
  if (directConeReaim && !latest.draft && latest.approval.roll) {
    const draft = spellDraftFromApproval(latest.approval);
    const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', closedCode: value.code, draft });
    bumpDraft();
    setOwnerStatus({
      phase: 'withdrawn',
      latest: kept,
      message: 'Cone aim or targets changed before GM confirmation — no payment was recorded. Your recorded roll is kept; re-aim the cone and approve again.'
    });
    return;
  }
  const directCircleReplace = value.code === 'owner_reapproval_required' &&
    latest.approval?.areaTerms?.aoeShape === 'circle' &&
    (!latest.approval?.rollAttributes || Object.keys(latest.approval.rollAttributes).length === 0);
  if (directCircleReplace && !latest.draft && latest.approval.roll) {
    const draft = spellDraftFromApproval(latest.approval);
    const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', closedCode: value.code, draft });
    bumpDraft();
    setOwnerStatus({
      phase: 'withdrawn',
      latest: kept,
      message: 'Circle placement or targets changed before GM confirmation — no payment was recorded. Your recorded roll is kept; re-place the circle and approve again.'
    });
    return;
  }
  // PROP-CHAIN-1: a changed target order (or a target that left sight or range) closes the approval with nothing spent; the recorded roll
  // is kept so the owner reviews the new chain order and approves again with the same dice.
  if (value.code === 'owner_reapproval_required' && isChain(latest.approval) && !latest.draft && latest.approval.roll) {
    const draft = spellDraftFromApproval(latest.approval);
    const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', closedCode: value.code, draft });
    bumpDraft();
    setOwnerStatus({
      phase: 'withdrawn',
      latest: kept,
      message: 'The chain targets or their order changed before GM confirmation — no payment was recorded. Your recorded roll is kept; review the new chain order and approve again.'
    });
    return;
  }
  const preservedDraft = outcome.preserveRoll
    ? (!latest.draft && latest.approval.roll ? { draft: spellDraftFromApproval(latest.approval) } : {})
    : { draft: null };
  const kept = retainLatestSpell(context, { ...latest, phase: outcome.phase, closedCode: value.code, ...(value.reason ? { closedReason: value.reason } : {}), ...preservedDraft });
  if (preservedDraft.draft !== undefined) bumpDraft();
  setOwnerStatus({ phase: outcome.phase, latest: kept, message: outcome.message });
}
export async function sendSpellApproval({ spellId, targetRef, targetRefs, areaOrigin, areaTarget, roll, outcome, chosenBranch, flowCheck, origin, triggerOfferId, itemGrant }) {
  const context = spellContext();
  if (!context.current()) return setOwnerStatus({ phase: 'refused', message: 'Sign in and join the room to cast with P9.' });
  let latest = loadLatestSpell(context);
  if (unresolvedSpell(latest)) return setOwnerStatus({ phase: latest.phase, message: 'An unresolved spell approval is retained; check or withdraw it first.', latest });
  const source = ownerSource();
  if (source.error) return setOwnerStatus({ phase: 'refused', message: source.error });
  const ownerState = useSpellConsequenceStore.getState().owner;
  const resolvedItemGrant = itemGrant !== undefined ? itemGrant : (origin?.itemGrant ?? ownerState?.itemGrant);
  if (resolvedItemGrant) {
    const preCheck = evaluateEquippedItemEligibility({ equipment: characterState().equipment, grant: resolvedItemGrant });
    if (!preCheck.eligible) return setOwnerStatus({ phase: 'refused', message: `${preCheck.reason} Nothing was submitted.` });
    const draftItemId = latest?.draft?.itemId || latest?.origin?.itemGrant?.itemId || latest?.approval?.itemGrant?.itemId;
    if (latest?.draft && draftItemId && draftItemId !== resolvedItemGrant.itemId) {
      const { custody, ...rest } = latest; // eslint-disable-line no-unused-vars
      latest = retainLatestSpell(context, { ...rest, draft: null });
      bumpDraft();
    }
  }
  let support = supportSpell({ id: spellId }, characterState());
  if (!support.supported) return setOwnerStatus({ phase: 'refused', message: support.reason });
  if (!support.payment.affordable) return setOwnerStatus({ phase: 'refused', message: support.payment.reason });
  const reviewedHealth = healthConsentBasis(support, source);
  if (support.payment.classPayment) {
    setOwnerStatus({ phase: 'syncing', message: 'Publishing your current class resource to the room…' });
    const synced = await syncHome(source.ref, support.payment.classPayment);
    if (!synced.success) return setOwnerStatus({ phase: 'refused', message: `Class resource sync refused (${synced.code}); nothing submitted.` });
  }
  let snapshot = await refreshActorSnapshot();
  if (!snapshot.success) return setOwnerStatus({ phase: 'refused', message: `Room snapshot unavailable (${snapshot.code}); nothing submitted.` });
  if (resolvedItemGrant) {
    const syncedSource = ownerSource();
    if (!syncedSource.error) {
      const serverCheck = evaluateEquippedItemEligibility({ equipment: syncedSource.token?.character?.equipment, grant: resolvedItemGrant });
      const localCheck = evaluateEquippedItemEligibility({ equipment: characterState().equipment, grant: resolvedItemGrant });
      if (!localCheck.eligible) return setOwnerStatus({ phase: 'refused', message: `${localCheck.reason} Nothing was submitted.` });
      if (!serverCheck.eligible && (typeof characterState().syncWithMultiplayerAsync === 'function' || typeof characterState().syncWithMultiplayer === 'function')) {
        if (typeof characterState().syncWithMultiplayerAsync === 'function') {
          await characterState().syncWithMultiplayerAsync();
        } else {
          characterState().syncWithMultiplayer();
          await new Promise(resolve => setTimeout(resolve, 60));
        }
        snapshot = await refreshActorSnapshot();
        if (!snapshot.success) return setOwnerStatus({ phase: 'refused', message: `Room snapshot unavailable (${snapshot.code}); nothing submitted.` });
      }
    }
  }
  if (isSignedGrantId(spellId)) {
    const syncedSource = ownerSource();
    if (!syncedSource.error) {
      const localGrant = resolveGrantEntryForCharacter(spellId, { roomId: snapshot.roomId, character: characterState(), stage: 'approval' });
      const serverGrant = resolveGrantEntryForCharacter(spellId, { roomId: snapshot.roomId, character: syncedSource.token?.character, stage: 'approval' });
      if (!localGrant.ok) return setOwnerStatus({ phase: 'refused', message: `${localGrant.reason} Nothing was submitted.` });
      if (!serverGrant.ok && typeof characterState().syncWithMultiplayer === 'function') {
        characterState().syncWithMultiplayer();
        await new Promise(resolve => setTimeout(resolve, 60));
        snapshot = await refreshActorSnapshot();
        if (!snapshot.success) return setOwnerStatus({ phase: 'refused', message: `Room snapshot unavailable (${snapshot.code}); nothing submitted.` });
      }
    }
  }
  support = supportSpell({ id: spellId }, characterState());
  const current = ownerSource();
  if (current.error) return setOwnerStatus({ phase: 'refused', message: current.error });
  if (!context.current() || !sameExactRef(source.ref, current.ref)) return setOwnerStatus({ phase: 'refused', message: 'Owner attachment changed during preparation. Review the exact source and approve again.' });
  if (reviewedHealth !== null && reviewedHealth !== healthConsentBasis(support, current)) return setOwnerStatus({ phase: 'refused', message: 'Caster inputs changed while refreshing. Review the updated HP and snapshot, retain your faces, and explicitly approve again; nothing submitted.' });
  const componentCheck = checkVerbalSomaticRequirements({
    components: support.components,
    definition: support.definition,
    sourceToken: current.token,
    conditions: current.token?.state?.conditions || [],
    stage: 'approval'
  });
  if (!componentCheck.ok) return setOwnerStatus({ phase: 'refused', message: componentCheck.reason });
  let approval;
  const explicitOfferId = triggerOfferId !== undefined ? triggerOfferId : retainedOfferId({ owner: ownerState, draft: latest?.draft, spellId });
  try {
    approval = buildApproval({ support, tokens: tokens(), sourceRef: current.ref, targetRef, targetRefs, areaOrigin, areaTarget, roomId: snapshot.roomId, mapId: current.mapId,
      actionEpoch: snapshot.actionEpoch, baseCommitSequence: snapshot.commitSequence, roll, outcome, chosenBranch, flowCheck, approvalId: crypto.randomUUID(), triggerOfferId: explicitOfferId, ...(resolvedItemGrant ? { itemGrant: resolvedItemGrant } : {}) });
  } catch (error) { return setOwnerStatus({ phase: 'refused', message: error.message }); }
  let retained;
  // P12C-B1: the draft becomes the approval (the record is replaced); discards stay listed.
  try { retained = retainLatestSpell(context, { phase: 'prepared', approval, origin, cooldown: support.cooldown, discardedDrafts: latest?.discardedDrafts || [] }); } catch (error) { return setOwnerStatus({ phase: 'refused', message: error.message }); }
  if (isAuthored(approval.spell) && !String(retained.custody).startsWith('Device')) return setOwnerStatus({ phase: 'prepared', latest: retained, message: 'Device custody unavailable; nothing emitted. Restore device storage before checking this exact approval.' });
  bumpDraft();
  return submitApproval(context, retained);
}
async function submitApproval(context, current) {
  if (['condition', 'effect', 'channeled', 'class-effect'].includes(current.approval.spell.kind) && current.approval.source.characterId !== characterState().currentCharacterId) return setOwnerStatus({ phase: 'refused', message: 'This approval belongs to another character. Return to that character to recover it; it cannot be adopted here.' });
  if (isAuthored(current.approval?.spell) && !String(current.custody).startsWith('Device')) return setOwnerStatus({ phase: 'prepared', latest: current, message: 'Device custody unavailable; nothing emitted.' });
  // Mark the bytes as sent before the first emission: afterwards no refusal may say "no payment".
  const firstSubmission = !current.sent;
  const retained = firstSubmission ? retainLatestSpell(context, { ...current, sent: true }) : current;
  setOwnerStatus({ phase: 'awaiting', message: 'Submitting approval…', latest: retained });
  const result = await requestActorEvent('actor_spell_approve', retained.approval);
  if (!context.current()) {
    // The exact bytes may already have landed. Never resubmit them from another room/account; show the
    // same recovery control when the owner is still in the original room.
    if (context.principalCurrent()) setOwnerStatus({ phase: 'unknown', latest: retained,
      message: 'The selected character changed before the server answered. This approval may have been recorded; it was not resubmitted elsewhere. Return to the original character and check this same approval.' });
    return { success: false, code: 'retired_principal' };
  }
  if (result.success) { consumeSpellReceipt(result, { historical: !firstSubmission }); return result; }
  const currentLatest = loadLatestSpell(context);
  if (currentLatest?.approval?.approvalId !== retained.approval.approvalId) return result;
  if (TERMINAL_PHASES.has(currentLatest.phase)) {
    return { success: false, code: currentLatest.closedCode ? `approval_${currentLatest.closedCode}` : currentLatest.phase };
  }
  if (result.code === 'awaiting_gm') {
    if (isRetiredApproval(context.roomId, retained.approval.approvalId)) {
      return { success: false, code: 'approval_closed' };
    }
    const kept = retainLatestSpell(context, { ...currentLatest, phase: 'awaiting', contentHash: result.contentHash });
    useSpellConsequenceStore.setState({ ownPending: { approval: retained.approval, contentHash: result.contentHash ?? null, own: true }, spellListRoomId: context.roomId });
    return setOwnerStatus({ phase: 'awaiting', message: 'Awaiting GM adjudication. Nothing is spent until the GM accepts.', latest: kept });
  }
  if (UNKNOWN.includes(result.code)) {
    const kept = retainLatestSpell(context, { ...currentLatest, phase: 'unknown' });
    return setOwnerStatus({ phase: 'unknown', message: 'Outcome unknown. Check this same approval; it will not reroll or pay twice.', latest: kept });
  }
  if (typeof result.code === 'string' && result.code.startsWith('approval_') && result.code !== 'approval_consumed') {
    applyTerminalClosure(context, { roomId: context.roomId, approvalId: retained.approval.approvalId, contentHash: retained.contentHash, code: result.code.slice('approval_'.length), ...(result.error ? { reason: result.error } : {}) });
    return result;
  }
  const outcome = ownerRefusal(firstSubmission, result.code, result.error);
  // A refused first submission was never registered: its recorded roll returns for the same spell.
  const returned = outcome.phase === 'refused' && retained.approval.roll ? { draft: spellDraftFromApproval(retained.approval) } : {};
  const kept = retainLatestSpell(context, { ...currentLatest, phase: outcome.phase, result, ...returned });
  if (returned.draft) bumpDraft();
  return setOwnerStatus({ ...outcome, ...(returned.draft ? { message: `${outcome.message} Your recorded roll is kept for this spell.` } : {}), latest: kept });
}
/** Owner: explicit reconciliation with the GM clears an unresolvable approval. */
export function markSpellReconciled() {
  const context = spellContext(), latest = loadLatestSpell(context);
  if (latest?.phase !== 'unresolved') return null;
  const kept = retainLatestSpell(context, { ...latest, phase: 'reconciled' });
  return setOwnerStatus({ phase: 'reconciled', message: 'Marked reconciled with the GM. The old approval is retained as history and will not be re-sent.', latest: kept });
}
/** Owner: re-send the exact retained approval bytes (idempotent on the server). */
export async function checkSpellApproval() {
  const context = spellContext(), latest = loadLatestSpell(context);
  if (!latest?.approval) return setOwnerStatus({ phase: 'idle', message: 'No retained spell approval.' });
  return submitApproval(context, latest);
}
export async function withdrawSpellApproval() {
  const context = spellContext(), latest = loadLatestSpell(context);
  if (!latest?.approval) return null;
  if (['condition', 'effect', 'channeled'].includes(latest.approval.spell.kind) && latest.approval.source.characterId !== characterState().currentCharacterId) throw Error('Return to the original character to withdraw this approval.');
  const result = await requestActorEvent('actor_spell_withdraw', { roomId: latest.approval.roomId, approvalId: latest.approval.approvalId, approval: latest.approval });
  if (!context.current()) return null;
  if (result.success && result.receipt) { consumeSpellReceipt(result); return result; }
  if (result.success && result.code === 'withdrawn') {
    useSpellConsequenceStore.setState(current => ({
      ownPending: current.ownPending?.approval?.approvalId === latest.approval.approvalId ? null : current.ownPending
    }));
    // P12C-B1 §2: the withdrawn roll returns as a draft for the same spell (re-approve, never reroll).
    let draft = latest.approval.roll ? spellDraftFromApproval(latest.approval) : null;
    let draftClearedForGrant = false;
    if (draft && isSignedGrantId(latest.approval.spell?.definitionId)) {
      const currentSupport = supportSpell({ id: latest.approval.spell.definitionId }, characterState());
      if (!currentSupport?.supported || currentSupport.reading?.reading !== latest.approval.roll.reading) {
        draft = null;
        draftClearedForGrant = true;
      }
    }
    const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', result, draft });
    bumpDraft();
    return setOwnerStatus({ phase: 'withdrawn', message: `Withdrawn before GM acceptance — no payment was recorded. ${draft ? 'Your recorded roll is kept for this spell.' : draftClearedForGrant ? "Your recorded roll was cleared because this grant's rank or eligibility changed." : 'Prior consent terms remain retained; review changed terms before approving again.'}`, latest: kept });
  }
  if (['approval_consumed', 'retry_window_expired'].includes(result.code)) {
    const outcome = ownerRefusal(false, result.code);
    return setOwnerStatus({ ...outcome, latest: retainLatestSpell(context, { ...latest, phase: outcome.phase, result }) });
  }
  return setOwnerStatus({ phase: latest.phase, message: `Withdrawal not confirmed (${result.code}); the approval may still be accepted.`, latest });
}
/** Owner: approve again after the class price/typed result changed. Same roll. */
export async function reapproveSpell() {
  const context = spellContext(), latest = loadLatestSpell(context);
  if (latest?.phase !== 'reapproval') return null;
  // M5 composition + M4A: an attribute-reading immediate part is revalued with the retained immediate faces, like a formula action.
  const scaled = isFormula(latest.approval) || isArea(latest.approval) || isChain(latest.approval) || isFormulaBundle(latest.approval);
  if (scaled && latest.approval.source.characterId !== characterState().currentCharacterId) throw Error('Return to the original character to review this formula.');
  if (['condition', 'effect', 'channeled'].includes(latest.approval.spell.kind) && !isFormulaBundle(latest.approval)) {
    if (latest.approval.source.characterId !== characterState().currentCharacterId) throw Error('Return to the original character to review this consent.');
    const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn' });
    return setOwnerStatus({ phase: 'withdrawn', latest: kept, message: 'Old consent closed by the server. Refresh admitted abilities, select the intended version and target, then explicitly approve its displayed terms. Prior evidence is retained.' });
  }
  const source = ownerSource();
  if (source.error) return setOwnerStatus({ phase: 'reapproval', message: source.error, latest });
  let support = supportSpell({ id: latest.approval.spell.definitionId }, characterState());
  if (!support.supported || !support.payment.affordable) return setOwnerStatus({ phase: 'reapproval', message: support.reason || support.payment?.reason, latest });
  const reviewedHealth = healthConsentBasis(support, source);
  if (!scaled && !support.isOutcome && support.reading?.reading !== latest.approval.roll.reading) return setOwnerStatus({ phase: 'reapproval', message: 'Your formula reading changed; cancel and record a new roll explicitly.', latest });
  if (support.payment.classPayment) {
    const synced = await syncHome(source.ref, support.payment.classPayment);
    if (!synced.success) return setOwnerStatus({ phase: 'reapproval', message: `Class resource sync refused (${synced.code}).`, latest });
  }
  const snapshot = await refreshActorSnapshot();
  if (!snapshot.success) return setOwnerStatus({ phase: 'reapproval', message: `Room snapshot unavailable (${snapshot.code}).`, latest });
  support = supportSpell({ id: latest.approval.spell.definitionId }, characterState());
  const current = ownerSource();
  if (!context.current() || current.error || !sameExactRef(source.ref, current.ref)) return setOwnerStatus({ phase: 'reapproval', message: 'Owner attachment changed. Review the original source before approving again.', latest });
  if (reviewedHealth !== null && reviewedHealth !== healthConsentBasis(support, current)) return setOwnerStatus({ phase: 'reapproval', message: 'Caster inputs changed while refreshing. Review the updated HP and snapshot, then explicitly approve again with retained faces; nothing submitted.', latest });
  let approval;
  try {
    const roll = scaled ? recordRoll(latest.approval.roll.mode, support.reading, latest.approval.roll.dice.map(group => group.faces)) : latest.approval.roll;
    approval = buildApproval({ support, tokens: tokens(), sourceRef: latest.approval.source, targetRef: latest.approval.target, targetRefs: latest.approval.targets, ...(latest.approval.areaTerms?.aoeShape === 'line' && current.token?.position && latest.approval.areaOrigin && latest.approval.areaTarget
        // Re-anchor at the caster's current position and keep the owner's aimed direction (same vector).
        ? { areaOrigin: current.token.position, areaTarget: { x: current.token.position.x + latest.approval.areaTarget.x - latest.approval.areaOrigin.x, y: current.token.position.y + latest.approval.areaTarget.y - latest.approval.areaOrigin.y } }
        : { areaOrigin: latest.approval.areaOrigin, areaTarget: latest.approval.areaTarget }), roomId: snapshot.roomId,
      mapId: latest.approval.source.mapId, actionEpoch: snapshot.actionEpoch, baseCommitSequence: snapshot.commitSequence, roll, outcome: latest.approval.outcome, chosenBranch: latest.approval.chosenBranch, flowCheck: latest.approval.flowCheck, approvalId: crypto.randomUUID(),
      triggerOfferId: latest.approval.triggerOfferId, ...(latest.approval.itemGrant ? { itemGrant: latest.approval.itemGrant } : {}) });
  } catch (error) {
    if (latest.closedCode === 'owner_reapproval_required' && latest.approval?.areaTerms?.aoeShape === 'line' && latest.approval?.roll) {
      const draft = spellDraftFromApproval(latest.approval);
      const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', draft });
      bumpDraft();
      return setOwnerStatus({ phase: 'withdrawn', message: `${error.message} Your recorded roll is kept; re-aim the line and approve again.`, latest: kept });
    } else if (latest.closedCode === 'owner_reapproval_required' && latest.approval?.areaTerms?.aoeShape === 'circle' && latest.approval?.roll) {
      const draft = spellDraftFromApproval(latest.approval);
      const kept = retainLatestSpell(context, { ...latest, phase: 'withdrawn', draft });
      bumpDraft();
      return setOwnerStatus({ phase: 'withdrawn', message: `${error.message} Your recorded roll is kept; re-place the circle and approve again.`, latest: kept });
    }
    return setOwnerStatus({ phase: 'reapproval', message: error.message, latest });
  }
  const retained = retainLatestSpell(context, { phase: 'prepared', approval, origin: latest.origin, cooldown: latest.cooldown, supersedes: latest.approval.approvalId });
  return submitApproval(context, retained);
}
export function restoreOwnerStatus() {
  const latest = loadLatestSpell();
  if (!latest || latest.route === 'creature') return null;
  const closedMessage = latest.phase === 'closed' ? closureOutcomeFor(latest.closedCode, latest.closedReason).message : null;
  const messages = { awaiting: 'Awaiting GM adjudication. Nothing is spent until the GM accepts.', unknown: 'Outcome unknown. Check this same approval.',
    reapproval: OWNER_REAPPROVAL_TEXT, accepted: 'Accepted.', refused: describeRefusal(latest.result?.code),
    withdrawn: 'Withdrawn before GM acceptance — no payment was recorded.', declined: 'Declined by the GM before acceptance — no payment was recorded.', prepared: 'Prepared; check this same approval.',
    unresolved: ownerRefusal(false, latest.result?.code).message, reconciled: 'Marked reconciled with the GM.',
    ...(closedMessage ? { closed: closedMessage } : {}) };
  return setOwnerStatus({ phase: latest.phase, message: messages[latest.phase] || latest.phase, latest });
}

// ── Owner reconciliation of an accepted result ─────────────────────────────
function applyOwnerClass(view, approval) {
  const projection = roomResourceProjection();
  if (!projection || !sameExactRef(projection.roomActorProjection.ref, view.receipt.source)) return 'not-active-attachment';
  const store = getStore('characterStore'), state = store.getState();
  const payment = approval?.classPayment;
  if (!payment) return 'no-class-payment';
  if (getSignedAdapter(payment.domain)?.allowClientSync === false) return 'room-authoritative';
  const personal = typedClassValue(state.classResource, state.class, payment.domain);
  if (canonical(personal) !== canonical(payment.before)) {
    // A sheet edit during the pending window is preserved, never silently lost.
    const prior = state.roomActorRecoveryCandidates || [];
    if (prior.length >= 8) return 'candidate-capacity';
    store.setState({ roomActorRecoveryCandidates: [...prior, { ownerUid: view.receipt.source.ownerUid, characterId: view.receipt.source.characterId, ref: view.receipt.source,
      reason: 'p9-class-edit-during-pending-approval', data: { classResource: JSON.parse(JSON.stringify(state.classResource)) } }] });
  }
  store.setState({ classResource: { ...normalizeManagedClassResource({ ...state.classResource, ...payment.after }, state.class), lastUpdate: Date.now() } });
  try { require('../store/characterHelpers').triggerCharacterAutoSave(() => store.getState().saveCurrentCharacter()); } catch (_) { /* P6 status remains visible */ }
  return 'applied';
}
async function applyOwnerClassFromHome(view) {
  const projection = roomResourceProjection();
  if (!projection || !sameExactRef(projection.roomActorProjection.ref, view.receipt.source)) return;
  const read = await readHome(view.receipt.source);
  const store = getStore('characterStore'), state = store.getState();
  if (!read.home || !roomResourceProjection()) return;
  if (getSignedAdapter(read.home.domain)?.allowClientSync === false) return;
  // Repair N4: without device custody the prior sheet value is preserved before replacement.
  const prior = state.roomActorRecoveryCandidates || [];
  if (canonical(typedClassValue(state.classResource, state.class, read.home.domain)) !== canonical(read.home.value)) {
    if (prior.length >= 8) return;
    store.setState({ roomActorRecoveryCandidates: [...prior, { ownerUid: view.receipt.source.ownerUid, characterId: view.receipt.source.characterId, ref: view.receipt.source,
      reason: 'p9-class-replaced-without-device-custody', data: { classResource: JSON.parse(JSON.stringify(state.classResource)) } }] });
  }
  store.setState({ classResource: { ...normalizeManagedClassResource({ ...state.classResource, ...read.home.value }, state.class), lastUpdate: Date.now() } });
}
function startCooldown(origin, cooldown, spellId) {
  // Authenticated availability lives on the exact room actor, never in the local HUD slot timer.
  if (cooldown?.type === require('./authoredCooldown').TYPE) return;
  if (origin?.producer !== 'hud' || !Number.isInteger(origin.slotIndex) || !cooldown || cooldown.type === 'none' || !(cooldown.value > 0)) return;
  try { window.dispatchEvent(new CustomEvent('mythrill:p9-spell-accepted', { detail: { slotIndex: origin.slotIndex, spellId, cooldown } })); } catch (_) { /* no window */ }
}
/** M1 outcome wording from the recorded branch (never from the client's own expectations). */
export function classOutcomeText(recorded) {
  const rider = recorded.rider ? `${recorded.rider.label} (movement −${Math.abs(recorded.rider.feet)} ft)` : 'the rider';
  const saved = recorded.branch === 'saved' ? 'target saved (GM recorded): no new rider' : `${recorded.branch === 'failed' ? 'target failed the save (GM recorded): ' : ''}${rider} ${recorded.combination?.outcome === 'refreshed' ? `refreshed — replaced instance ${recorded.combination.replacesInstanceId}, value not stacked` : 'applied'} (instance ${recorded.conditionInstanceId}; GM removes)`;
  return saved;
}
export function classEffectNotAutomated(definitionHash) {
  const found = classEffect.profileFor(String(definitionHash || '').slice(classEffect.CAPABILITY.length + 1), { requireConfirmation: false });
  return found.ok ? classEffect.disclosure(found.entry).notAutomated : ['This record’s disclosure is unavailable on this device; treat any unlisted text as GM-applied.'];
}
/** Every client derives results from the accepted receipt only (deduplicated). */
export function consumeSpellReceipt(result, { historical = false } = {}) {
  const view = spellReceipt(result);
  if (!view || view.receipt.roomId !== gameState().multiplayerRoom?.id) return null;
  const id = `p9:${view.receipt.roomId}:${view.receipt.submitterUid}:${view.receipt.commandId}`;
  const chat = getStore('chatStore');
  const { recorded, receipt } = view, adjudication = receipt.adjudication;
  const self = sameExactRef(receipt.source, receipt.target);
  const names = () => { const name = ref => { const t = ref && findActor(ref); return t?.character?.name || t?.state?.customName || t?.name || (ref?.kind === 'character' ? 'A character' : 'A creature'); };
    return { source: name(receipt.source), target: name(receipt.target) }; };
  // Shared GM-recorded save branch: the recorded outcome (saved → the effect was not applied), from the receipt only.
  const effectOutcome = () => recorded.save && recorded.branch === 'saved' ? `${saveBranch.recordedText(recorded.save, 'saved')}: no ${authoredEffect.conditionLabel(recorded.condition)}`
    : `${recorded.save ? `${saveBranch.recordedText(recorded.save, recorded.branch)}: ` : ''}${authoredEffect.conditionLabel(recorded.condition)} ${recorded.combination?.outcome === 'refreshed' ? `refreshed — replaced instance ${recorded.combination.replacesInstanceId}, value not stacked` : 'applied'} (instance ${recorded.conditionInstanceId}) · ${recorded.resolution.timing.durationText} — ${authoredEffect.policyText(recorded.expiryPolicy, recorded.occurrences)}`;
  const effectLine = () => { const n = names(), roll = recorded.roll;
    return `${n.source} → ${n.target}: ${recorded.spellName}${roll ? ` · ${roll.mode} [${roll.dice.map(group => group.faces.join(', ')).join(' | ')}] ${roll.constant >= 0 ? '+' : '-'} ${Math.abs(roll.constant)} = ${roll.total}; GM final ${adjudication.finalAmount} ${recorded.direct.kind === 'healing' ? 'healing' : (recorded.direct.damageTypes || []).join('/')}${adjudication.adjustmentReason ? ` (${adjudication.adjustmentReason})` : ''}` : ''}; ${effectOutcome()}. Accepted receipt ${receipt.commandId}.`; };
  // M1: the recorded branch, the rider and the partial-automation disclosure (from the public pinned profile).
  const classLine = () => { const n = names(), roll = recorded.roll, notAutomated = classEffectNotAutomated(adjudication.definitionVersionOrHash);
    return `${n.source} → ${n.target}: ${recorded.spellName} · ${roll.mode} [${roll.dice.map(group => group.faces.join(', ')).join(' | ')}] ${roll.constant >= 0 ? '+' : '-'} ${Math.abs(roll.constant)} = ${roll.total}; GM final ${adjudication.finalAmount} ${recorded.direct.kind === 'healing' ? 'healing' : (recorded.direct.damageTypes || []).join('/')}${adjudication.adjustmentReason ? ` (${adjudication.adjustmentReason})` : ''}; ${classOutcomeText(recorded)}. Partially automated${notAutomated.length ? ` — not automated (GM applies): ${notAutomated.join(' ')}` : ''} Accepted receipt ${receipt.commandId}.`; };
  const areaLine = () => {
    const name = ref => { const t = ref && findActor(ref); return t?.character?.name || t?.state?.customName || t?.name || (ref?.kind === 'character' ? 'A character' : 'A creature'); };
    const perTarget = (recorded.targets || []).map(t => `${name(t.ref)} ${t.finalAmount}${t.adjustmentReason ? ` (${t.adjustmentReason})` : ''}`).join(', ');
    const areaShapeDesc = recorded.areaTerms?.aoeShape === 'line'
      ? `area line ${recorded.areaTerms?.lengthFeet}×${recorded.areaTerms?.widthFeet} ft`
      : recorded.areaTerms?.aoeShape === 'cone'
        ? `90° area cone ${recorded.areaTerms?.rangeFeet} ft from the caster`
        : `area circle ${recorded.areaTerms?.radiusFeet} ft`;
    return `${recorded.sourceName} → [${perTarget}]: ${recorded.spellName} (${areaShapeDesc}) · ${recorded.roll.mode} [${recorded.roll.dice.map(group => group.faces.join(', ')).join(' | ')}] ${recorded.roll.constant >= 0 ? '+' : '-'} ${Math.abs(recorded.roll.constant)} = ${recorded.roll.total}; GM total ${adjudication.finalAmount} ${recorded.kind === 'healing' ? 'healing' : (recorded.damageTypes || []).join('/')}. Accepted receipt ${receipt.commandId}.`;
  };
  const chainLine = () => {
    const name = ref => { const t = ref && findActor(ref); return t?.character?.name || t?.state?.customName || t?.name || (ref?.kind === 'character' ? 'A character' : 'A creature'); };
    const missed = recorded.primaryHit === false;
    const perHop = (recorded.targets || []).map(t => (t.reached === false
      ? `#${(t.hopIndex ?? 0) + 1} ${name(t.ref)} not reached`
      : `#${(t.hopIndex ?? 0) + 1} ${name(t.ref)} ${missed && (t.hopIndex ?? 0) === 0 ? 'missed' : t.finalAmount}${t.adjustmentReason ? ` (${t.adjustmentReason})` : ''}`)).join(' → ') + (missed ? ' — primary miss stopped the chain; the cast price was paid once' : '');
    const chainDesc = `chain ${recorded.chainTerms?.behavior}, ${recorded.chainTerms?.hopRangeFeet} ft hop, ${recorded.chainTerms?.decayPercent}% decay`;
    return `${recorded.sourceName} → [${perHop}]: ${recorded.spellName} (${chainDesc}) · ${recorded.roll.mode} [${recorded.roll.dice.map(group => group.faces.join(', ')).join(' | ')}] ${recorded.roll.constant >= 0 ? '+' : '-'} ${Math.abs(recorded.roll.constant)} = ${recorded.roll.total}; GM total ${adjudication.finalAmount} ${recorded.kind === 'healing' ? 'healing' : (recorded.damageTypes || []).join('/')}. Accepted receipt ${receipt.commandId}.`;
  };
  const flowNote = Number.isSafeInteger(recorded.preRollFlow) && Number.isSafeInteger(recorded.postRollFlow) ? ` Flow ${recorded.preRollFlow}→${recorded.postRollFlow}/4.` : '';
  const outcomeNote = recorded.capability === OUTCOME_CAPABILITY && recorded.outcome && recorded.chosenBranch
    ? ` (${recorded.outcome.summary} → ${recorded.chosenBranch.label})`
    : '';
  const channeledTickFormulaText = tickEffect => (Array.isArray(tickEffect?.formulas) && tickEffect.formulas.length > 1 ? tickEffect.formulas.join(' → ') : tickEffect?.formula);
  const channeledLine = () => { const n = names();
    return `${n.source} → ${n.target}: ${recorded.spellName} channel ${recorded.combination?.outcome === 'replaced' ? `replaced instance ${recorded.combination.replacesInstanceId}` : 'started'} (instance ${recorded.conditionInstanceId}) · ${recorded.channel?.rangeFeet} ft range · ${channeledTickFormulaText(recorded.tickEffect)} ${recorded.tickEffect?.kind === 'healing' ? 'healing' : (recorded.tickEffect?.damageTypes || []).join('/')}/tick (${recorded.resolution?.timing?.durationText}). Accepted receipt ${receipt.commandId}.`; };
  const settlementNote = recorded.settlement && recorded.settlement.tempHpAbsorbed > 0
    ? `; ${recorded.settlement.tempHpAbsorbed} temp HP absorbed, ${recorded.settlement.baseHpLost} base HP lost`
    : recorded.settlement && recorded.settlement.appliedAmount > 0
      ? `; ${recorded.settlement.baseHpLost} base HP lost`
      : '';
  const fullLine = recorded.capability === AREA_CAPABILITY ? areaLine() : recorded.capability === CHAIN_CAPABILITY ? chainLine() : recorded.kind === 'class-effect' ? classLine() : recorded.kind === 'channeled' ? channeledLine() : recorded.kind === 'effect' ? effectLine() : recorded.kind === 'condition' ? `${recorded.spellName}: canonical Stunned applied. Instance ${recorded.conditionInstanceId}. ${recorded.resolution.timing.durationText} — GM removes. Accepted receipt ${receipt.commandId}.` : `${self ? `${recorded.sourceName} (Self)` : `${recorded.sourceName} → ${recorded.targetName}`}: ${recorded.spellName}${outcomeNote} · ${recorded.roll.mode} [${recorded.roll.dice.map(group => group.faces.join(', ')).join(' | ')}] ${recorded.roll.constant >= 0 ? '+' : '-'} ${Math.abs(recorded.roll.constant)} = ${recorded.roll.total}; GM final ${adjudication.finalAmount} ${recorded.kind === 'healing' ? 'healing' : (recorded.damageTypes || []).join('/')}${self && Number.isFinite(recorded.actualHealing) ? `; actual HP restored ${recorded.actualHealing}` : ''}${settlementNote}${adjudication.adjustmentReason ? ` (${adjudication.adjustmentReason})` : ''}.${flowNote} Accepted receipt ${receipt.commandId}.`;
  let line = fullLine; try {line = chatLineFor(result, fullLine);} catch (_) { line = null; } // P13A §4: never name actors this viewer cannot see
  if (!historical && line && chat && !chat.getState().notifications.combat.some(note => note.id === id)) chat.getState().addNotification('combat', {
    id, type: 'combat', receiptId: id, timestamp: new Date(receipt.acceptedAt).toISOString(),
    content: line,
  });
  markRetiredApproval(view.receipt.roomId, view.approvalId);
  useSpellConsequenceStore.setState(current => {
    const gmPending = { ...current.gmPending }; delete gmPending[view.approvalId];
    const gmStatus = { ...current.gmStatus, ...(current.gmStatus[view.approvalId] ? { [view.approvalId]: { phase: 'accepted', checkpointRevision: view.receipt.checkpointRevision, message: `Accepted · ${durabilityLabel(view.receipt, view.status)}` } } : {}) };
    const ownPending = current.ownPending?.approval?.approvalId === view.approvalId ? null : current.ownPending;
    const activeCreatureApprovalId = current.activeCreatureApprovalId === view.approvalId ? null : current.activeCreatureApprovalId;
    return { gmPending, gmStatus, ownPending, activeCreatureApprovalId, targetProposals: (current.targetProposals || []).filter(p => p.approvalId !== view.approvalId) };
  });
  const context = spellContext();
  const creature = loadLatestSpell(context);
  if (context.current() && creature?.route === 'creature' && creature.approval?.approvalId === view.approvalId) {
    retainLatestSpell(context, { ...creature, phase: 'accepted', draft: null, result });
    bumpDraft();
  }
   if (context.current() && (view.receipt.source?.ownerUid === context.uid || (['condition', 'effect', 'channeled'].includes(recorded.kind) && loadLatestSpell(context)?.approval?.approvalId === view.approvalId && loadLatestSpell(context)?.approval?.source?.ownerUid === context.uid))) {
    const latest = loadLatestSpell(context);
    if (latest?.approval?.approvalId === view.approvalId) {
      if (latest.phase !== 'accepted') {
        applyOwnerClass(view, latest.approval);
        startCooldown(latest.origin, latest.cooldown, view.receipt.adjudication.definitionId);
      }
      const kept = retainLatestSpell(context, { ...latest, phase: 'accepted', result });
      setOwnerStatus({ phase: 'accepted', message: `Accepted · ${durabilityLabel(view.receipt, view.status)}. ${recorded.capability === OUTCOME_CAPABILITY && recorded.outcome && recorded.chosenBranch ? `${recorded.outcome.summary} → ${recorded.chosenBranch.label}. GM final ${adjudication.finalAmount}.` : recorded.kind === 'class-effect' ? `${classOutcomeText(recorded)}. GM final ${adjudication.finalAmount}. Partially automated: see the not-automated items.` : recorded.kind === 'effect' ? `${recorded.save && recorded.branch === 'saved' ? `${saveBranch.recordedText(recorded.save, 'saved')}: no ${authoredEffect.conditionLabel(recorded.condition)}.` : `${recorded.save ? `${saveBranch.recordedText(recorded.save, recorded.branch)}: ` : ''}${authoredEffect.conditionLabel(recorded.condition)} ${recorded.combination?.outcome === 'refreshed' ? 'refreshed (duration restarts; value not stacked), ' : ''}instance ${recorded.conditionInstanceId} · ${recorded.resolution.timing.durationText} — ${authoredEffect.policyText(recorded.expiryPolicy, recorded.occurrences)}.`}${recorded.direct ? ` GM final ${adjudication.finalAmount}.` : ''}` : recorded.kind === 'condition' ? `Canonical Stunned instance ${recorded.conditionInstanceId}. ${recorded.resolution.timing.durationText} — GM removes.` : recorded.kind === 'channeled' ? `Channel ${recorded.combination?.outcome === 'replaced' ? `replaced instance ${recorded.combination.replacesInstanceId}` : 'started'} (instance ${recorded.conditionInstanceId}) · ${recorded.channel?.rangeFeet} ft range · ${channeledTickFormulaText(recorded.tickEffect)} ${recorded.tickEffect?.kind === 'healing' ? 'healing' : (recorded.tickEffect?.damageTypes || []).join('/')}/tick (${recorded.resolution?.timing?.durationText}).` : `GM final ${adjudication.finalAmount}.`}`, latest: kept });
    } else if (view.receipt.source?.characterId === characterState().currentCharacterId) {
      applyOwnerClassFromHome(view);
    }
  }
  return view;
}

// ── GM adjudication ─────────────────────────────────────────────────────────
const setGm = (approvalId, status) => useSpellConsequenceStore.setState(current => ({ gmStatus: { ...current.gmStatus, [approvalId]: { ...current.gmStatus[approvalId], ...status } } }));
export async function refreshSpellApprovals() {
  const context = spellContext(), socket = gameState().multiplayerSocket, roomId = context.roomId;
  if (!roomId) return null;
  const principalOk = () => (typeof context.principalCurrent === 'function' ? context.principalCurrent() : context.current());
  const latestBefore = context.current() ? loadLatestSpell(context) : null;
  const queryId = latestBefore?.approval?.approvalId && !['accepted', 'reconciled'].includes(latestBefore.phase) ? latestBefore.approval.approvalId : undefined;
  const result = await requestActorEvent('actor_spell_list', queryId ? { roomId, approvalId: queryId } : { roomId });
  if (!principalOk() || gameState().multiplayerSocket !== socket) return { success: false, code: 'retired_principal' };
  if (!result?.success) return result;
  const gmPending = {};
  let ownPending = null;
  for (const entry of result.pending || []) {
    const id = entry.approval?.approvalId;
    if (entry.own && entry.approval?.roomId === roomId && entry.approval?.source?.kind !== 'creature' && !isRetiredApproval(roomId, id)) {
      ownPending = entry;
    }
    if (!entry.own && id && !isRetiredApproval(roomId, id) && useSpellConsequenceStore.getState().gmStatus[id]?.phase !== 'accepted') {
      gmPending[id] = entry;
    }
  }
  useSpellConsequenceStore.setState({ gmPending, ownPending, spellListRoomId: roomId, targetProposals: result.targetProposals || [] });
  if (gameState().isGMMode && Array.isArray(result.recentClosed)) {
    const updates = {};
    const currentStatus = useSpellConsequenceStore.getState().gmStatus || {};
    for (const item of result.recentClosed) {
      const id = item?.approvalId;
      if (!id || isRetiredApproval(roomId, id) || isDismissedGmStatus(roomId, id)) continue;
      if (currentStatus[id]?.phase === 'accepted') continue;
      if (!ITEM_GRANT_INELIGIBLE_CODES.includes(item.code) && !item.itemGrant) continue;
      const outcome = closureOutcomeFor(item.code, item.reason);
      updates[id] = {
        ...(currentStatus[id] || {}),
        phase: outcome.phase,
        code: item.code,
        reason: item.reason || null,
        spellName: item.spellName || currentStatus[id]?.spellName || null,
        itemGrant: item.itemGrant || currentStatus[id]?.itemGrant || null,
        message: outcome.message
      };
      markRetiredApproval(roomId, id);
    }
    if (Object.keys(updates).length) {
      useSpellConsequenceStore.setState(current => ({
        gmStatus: { ...current.gmStatus, ...updates }
      }));
    }
  }
  if (result.closedApproval && result.closedApproval.roomId === roomId) {
    applyTerminalClosure(context, result.closedApproval);
  } else if (result.consumedReceipt?.success && result.consumedReceipt?.receipt) {
    consumeSpellReceipt(result.consumedReceipt, { historical: true });
  } else if (queryId) {
    const serverOwn = ownPending?.approval?.approvalId === queryId ? ownPending : null;
    const serverCreature = gmPending?.[queryId]?.approval?.source?.kind === 'creature' ? gmPending[queryId] : null;
    const latestNow = context.current() ? loadLatestSpell(context) : null;
    if ((serverOwn || (latestNow?.route === 'creature' && serverCreature)) && latestNow?.approval?.approvalId === queryId && ['unknown', 'prepared'].includes(latestNow.phase) && !isRetiredApproval(roomId, queryId)) {
      const matched = serverOwn || serverCreature;
      const kept = retainLatestSpell(context, { ...latestNow, phase: 'awaiting', ...(matched.contentHash ? { contentHash: matched.contentHash } : {}) });
      if (serverOwn) {
        setOwnerStatus({ phase: 'awaiting', message: 'Awaiting GM adjudication. Nothing is spent until the GM accepts.', latest: kept });
      } else {
        useSpellConsequenceStore.setState({ creatureMessage: 'Validated. Nothing spent. Review and confirm the final amount.' });
      }
    }
  }
  if (ownPending && !result.closedApproval && !result.consumedReceipt) {
    const currentStatus = useSpellConsequenceStore.getState().ownerStatus;
    if (!currentStatus?.latest?.approval || currentStatus.latest.approval.approvalId !== ownPending.approval.approvalId) {
      setOwnerStatus({
        phase: 'awaiting',
        message: 'Awaiting GM adjudication. Nothing is spent until the GM accepts.',
        latest: { approval: ownPending.approval, contentHash: ownPending.contentHash ?? null, phase: 'awaiting' }
      });
    }
  }
  for (const saved of Object.values(loadConditionCustody()?.entries || {})) {
    if (saved.kind === 'authored-execution' && !isRetiredApproval(roomId, saved.command.approval.approvalId)) setGm(saved.command.approval.approvalId, { phase: saved.phase === 'prepared' ? 'unknown' : saved.phase === 'failed' && ['retry_window_expired', 'approval_consumed'].includes(saved.result?.code) ? 'unresolved' : saved.phase, commandId: saved.command.commandId,
      message: saved.phase === 'accepted' ? 'Accepted (retained original result).' : 'Retained original command. Check it before confirming another result.' });
  }
  return result;
}
export const gmConditionResolution = approvalId => loadConditionCustody()?.resolutions?.[approvalId] || null;
export async function designateVoluntaryCondition(approvalId) {
  const context = spellContext(), entry = useSpellConsequenceStore.getState().gmPending[approvalId];
  if (!entry || !gameState().isGMMode) throw Error('Current GM pending application required.');
  const result = await requestActorEvent('actor_spell_target_designate', { roomId: context.roomId, approvalId, contentHash: entry.contentHash });
  if (!context.current()) return;
  if (!result.success) throw Error(`Voluntary designation not confirmed (${result.code}). Check pending work before proceeding.`);
  await refreshSpellApprovals();
}
export async function respondToVoluntaryCondition(proposal, accept) {
  const context = conditionContext();
  if (characterState().currentCharacterId !== proposal.target.characterId) throw Error('Return to the exact target character.');
  const key = `target-consent:${proposal.proposalId}:${accept ? 'accept' : 'withdraw'}`;
  const old = loadConditionCustody(context)?.entries?.[key];
  const command = old?.command || { commandId: crypto.randomUUID(), roomId: context.roomId, approvalId: proposal.approvalId, proposalId: proposal.proposalId, termsHash: proposal.termsHash, target: proposal.target, accept };
  retainConditionCommand(context, key, { kind: 'target-consent', command, phase: 'prepared', proposal });
  const delivery = captureActorDelivery();
  const { commandId, ...data } = command; // eslint-disable-line no-unused-vars
  const result = await requestActorEvent('actor_spell_target_respond', data);
  if (!context.current() || characterState().currentCharacterId !== proposal.target.characterId) return;
  if (result.success && result.receipt) {
    if (!applyAcceptedConsequence(result, delivery, { live: false })) throw Error('Original installed result needs authoritative snapshot recovery; keep this response and refresh.');
    consumeSpellReceipt(result, { historical: true });
  }
  retainConditionCommand(context, key, { command, phase: result.success ? 'accepted' : [...UNKNOWN, 'retry_window_expired'].includes(result.code) ? 'unknown' : 'failed', result });
  await refreshSpellApprovals();
  if (!result.success) throw Error(`Target response unconfirmed (${result.code}). Check the original proposal; silence never accepts.`);
}
export function retainedTargetResponses() {
  return Object.values(loadConditionCustody()?.entries || {}).filter(e => e.kind === 'target-consent' && ['prepared', 'unknown'].includes(e.phase) && e.command.target.characterId === characterState().currentCharacterId);
}
export function saveGmConditionResolution(approvalId, resolution) {
  if (!gameState().isGMMode) throw Error('Current GM required.');
  retainConditionResolution(conditionContext(), approvalId, resolution);
  bumpDraft();
}
export async function gmAcceptSpell(approvalId, { finalAmount, reason, adjudicated, branch, targetOutcomes, hit, defense, verdict, verdictNote, tieRulings }) {
  const entry = useSpellConsequenceStore.getState().gmPending[approvalId];
  if (!entry) return setGm(approvalId, { phase: 'refused', message: 'Approval is no longer pending in this room. Check the original command or refresh the pending list; do not rebuild it.' });
  // M1: class-effect commands are retained in the same custody as authored commands (original-command recovery).
  const authored = isAuthored(entry.approval.spell) || classEffect.isClassEffect(entry.approval), context = conditionContext();
  const prior = loadConditionCustody(context)?.entries?.[`authored-spell:${approvalId}`];
  if (authored && (['preparing', 'submitting', 'unknown', 'accepted'].includes(useSpellConsequenceStore.getState().gmStatus[approvalId]?.phase) || (prior && !['failed'].includes(prior.phase)))) return;
  setGm(approvalId, { phase: 'preparing', message: 'Preparing the exact result…' });
  const snapshot = await refreshActorSnapshot();
  if (!snapshot.success) return setGm(approvalId, { phase: 'refused', message: `Room snapshot unavailable (${snapshot.code}).` });
  let command;
  try {
    const plan = planSpellCommand({ approval: entry.approval, contentHash: entry.contentHash, tokens: tokens(), roomId: snapshot.roomId, mapId: entry.approval.source.mapId,
      finalAmount, reason, adjudicated, resolution: gmConditionResolution(approvalId), branch, targetOutcomes, hit, defense, verdict, verdictNote, tieRulings });
    command = prepareActorCommand(plan.entries, plan.extra);
    if (authored) retainConditionCommand(context, `authored-spell:${approvalId}`, { kind: 'authored-execution', phase: 'prepared', command });
  } catch (error) {
    if (/missing or retired|Binding required|Exact actor/i.test(error.message)) return setGm(approvalId, { phase: 'refused',
      message: `${error.message} Nothing was applied or charged. The exact source or target is missing, replaced or no longer bound; the owner must select its current attachment and approve again.` });
    return setGm(approvalId, { phase: 'refused', message: `${error.message} Nothing submitted.` });
  }
  setGm(approvalId, { phase: 'submitting', commandId: command.commandId, message: 'Submitting one consequence…' });
  const result = await submitPreparedActorCommand(command);
  if (authored && context.current()) retainConditionCommand(context, `authored-spell:${approvalId}`, { command, phase: result.success ? 'accepted' : ['retry_window_expired', 'approval_consumed'].includes(result.code) ? 'unresolved' : UNKNOWN.includes(result.code) ? 'unknown' : 'failed', result });
  return settleGm(approvalId, command.commandId, result, false);
}
function settleGm(approvalId, commandId, result, isRetry) {
  if (result.success) {
    consumeSpellReceipt(result, { historical: isRetry });
    return setGm(approvalId, { phase: 'accepted', checkpointRevision: result.receipt?.checkpointRevision, message: `Accepted · ${durabilityLabel(result.receipt, result.status)}` });
  }
  if (UNKNOWN.includes(result.code)) return setGm(approvalId, { phase: 'unknown', commandId,
    message: result.code === 'retired_principal'
      ? 'The room or account context retired before the answer arrived. This exact command may have been applied; it was not resubmitted elsewhere. Return to the original room and check this same command, or reconcile with the table.'
      : 'Outcome unknown. Check this same command; it will not be rebuilt or resubmitted with new values.' });
  return setGm(approvalId, gmRefusal(isRetry, result.code, result.error));
}
export async function gmCheckSpellCommand(approvalId) {
  const status = useSpellConsequenceStore.getState().gmStatus[approvalId];
  if (!status?.commandId) return null;
  const context = conditionContext(), saved = loadConditionCustody(context)?.entries?.[`authored-spell:${approvalId}`];
  const result = saved ? await submitPreparedActorCommand(saved.command) : await retryActorCommand(status.commandId);
  if (saved && context.current()) retainConditionCommand(context, `authored-spell:${approvalId}`, { ...saved, phase: result.success ? 'accepted' : ['retry_window_expired', 'approval_consumed'].includes(result.code) ? 'unresolved' : UNKNOWN.includes(result.code) ? 'unknown' : 'failed', result });
  return settleGm(approvalId, status.commandId, result, true);
}
export async function gmDeclineSpell(approvalId) {
  const result = await requestActorEvent('actor_spell_decline', { roomId: gameState().multiplayerRoom?.id, approvalId });
  if (result.success && result.receipt) { consumeSpellReceipt(result); return result; }
  if (result.success) {
    markRetiredApproval(gameState().multiplayerRoom?.id, approvalId);
    useSpellConsequenceStore.setState(current => {
      const gmPending = { ...current.gmPending }; delete gmPending[approvalId];
      const activeCreatureApprovalId = current.activeCreatureApprovalId === approvalId ? null : current.activeCreatureApprovalId;
      return { gmPending, activeCreatureApprovalId };
    });
    return setGm(approvalId, { phase: 'declined', message: 'Declined before acceptance; no payment was recorded.' });
  }
  const staleMatch = /^approval_(item_.*)$/.exec(result.code || '');
  if (staleMatch) {
    applyTerminalClosure(spellContext(), {
      roomId: gameState().multiplayerRoom?.id,
      approvalId,
      code: staleMatch[1],
      reason: result.error
    });
    return result;
  }
  return setGm(approvalId, { phase: 'refused', message: `Decline not confirmed (${result.code}).` });
}
export async function cancelPendingCreatureApproval(approvalId) {
  const latest = creatureAttempt();
  if (latest && latest.approval?.approvalId === approvalId && !['accepted', 'reconciled'].includes(latest.phase)) {
    return cancelCreatureAbility();
  }
  const result = await gmDeclineSpell(approvalId);
  if (result?.success) {
    useSpellConsequenceStore.setState(current => ({
      creatureOpen: false,
      activeCreatureApprovalId: current.activeCreatureApprovalId === approvalId ? null : current.activeCreatureApprovalId
    }));
  }
  return result;
}

export function registerSpellConsequenceHandlers({ socket }) {
  if (!socket) return () => {};
  const context = spellContext();
  let active = true;
  // Socket handlers are installed before room_joined. Capture the account, not that absent room.
  const live = () => active && (context.accountCurrent || context.current)() && gameState().multiplayerSocket === socket;
  // The server delivers pending approvals to entitled GM sessions only.
  const pending = value => {
    if (!live() || value?.roomId !== gameState().multiplayerRoom?.id || !value.approval?.approvalId) return;
    if (isRetiredApproval(value.roomId, value.approval.approvalId)) return;
    if (useSpellConsequenceStore.getState().gmStatus[value.approval.approvalId]?.phase === 'accepted') return;
    useSpellConsequenceStore.setState(current => ({ gmPending: { ...current.gmPending, [value.approval.approvalId]: value } }));
  };
  const closed = value => {
    if (!live() || value?.roomId !== gameState().multiplayerRoom?.id || !value?.approvalId) return;
    applyTerminalClosure(spellContext(), value);
  };
  const accepted = result => { if (live()) consumeSpellReceipt(result); };
  const targetPending = value => { if (live() && value?.roomId === gameState().multiplayerRoom?.id) refreshSpellApprovals(); };
  const authoredUpdated = value => { if (live() && value?.roomId === gameState().multiplayerRoom?.id) refreshAuthoredAbilities(); };
  const relationshipUpdated = value => {
    const currentRoomId = gameState().multiplayerRoom?.id;
    if (!live() || !value?.roomId || value.roomId !== currentRoomId) return;
    useSpellConsequenceStore.setState(state => {
      const prevRoomRev = state.relationshipRevisions?.[value.roomId] || 0;
      const nextRoomRev = Number.isSafeInteger(value.revision) ? Math.max(prevRoomRev, value.revision) : prevRoomRev + 1;
      return {
        relationshipRevision: (state.relationshipRevision || 0) + 1,
        relationshipRevisions: { ...(state.relationshipRevisions || {}), [value.roomId]: nextRoomRev }
      };
    });
  };
  // Checkpoint confirmation upgrades the accepted label only from the writer's confirmed revision.
  const saved = value => {
    if (!live() || value?.roomId !== gameState().multiplayerRoom?.id || !Number.isSafeInteger(value.confirmedRevision)) return;
    confirmed.set(value.roomId, Math.max(confirmed.get(value.roomId) || 0, value.confirmedRevision));
    const { ownerStatus, gmStatus } = useSpellConsequenceStore.getState();
    const revision = ownerStatus?.latest?.result?.receipt?.checkpointRevision;
    if (ownerStatus?.phase === 'accepted' && Number.isSafeInteger(revision) && revision > 0 && revision <= value.confirmedRevision) {
      setOwnerStatus({ ...ownerStatus, message: ownerStatus.message.replace('accepted-live / checkpoint pending', 'checkpoint-confirmed') });
    }
    for (const [id, status] of Object.entries(gmStatus)) {
      if (status.phase === 'accepted' && Number.isSafeInteger(status.checkpointRevision) && status.checkpointRevision > 0 && status.checkpointRevision <= value.confirmedRevision && !status.message.includes('checkpoint-confirmed')) {
        setGm(id, { message: 'Accepted · checkpoint-confirmed' });
      }
    }
  };
  socket.on('actor_spell_pending', pending); socket.on('actor_spell_closed', closed); socket.on('actor_consequence_accepted', accepted); socket.on('room_save_status', saved);
  socket.on('actor_spell_target_pending', targetPending);
  socket.on('actor_authored_updated', authoredUpdated);
  socket.on('actor_relationship_updated', relationshipUpdated);
  const unsubscribe = onRoomRejoined(event => {
    if (live() && event.socket === socket && event.roomId === gameState().multiplayerRoom?.id) {
      refreshSpellApprovals(); refreshAuthoredAbilities(); restoreOwnerStatus();
      useSpellConsequenceStore.setState(state => ({
        relationshipRevision: (state.relationshipRevision || 0) + 1,
        relationshipRevisions: {
          ...(state.relationshipRevisions || {}),
          ...(event.roomId ? { [event.roomId]: (state.relationshipRevisions?.[event.roomId] || 0) + 1 } : {})
        }
      }));
    }
  });
  return () => { active = false; unsubscribe(); socket.off('actor_relationship_updated', relationshipUpdated); socket.off('actor_authored_updated', authoredUpdated); socket.off('actor_spell_target_pending', targetPending); socket.off('actor_spell_pending', pending); socket.off('actor_spell_closed', closed); socket.off('actor_consequence_accepted', accepted); socket.off('room_save_status', saved); };
}


