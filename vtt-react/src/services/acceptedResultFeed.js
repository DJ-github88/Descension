/** P13A (frozen contract MYTHRILL_PROJECT_13A_CONTRACT.md): accepted-result narration and calm floating
 * combat text. Presentation only: fed by accepted P7 receipts, never by proposals or pending approvals.
 * Numbers come only from the viewer's own projection at exactly the receipt's beforeRevision. */
import { create } from 'zustand';
import { getStore } from '../store/storeRegistry';
import { emptyNarration, narrationReducer } from '../components/combat-narration-preview/narrationQueue';
import { acceptedText } from './weaponStrike';
import { acceptedBlockText } from './equipmentBlocking';
import { breakdownFromReceipt, formatDamageBreakdownText } from './damageSettlement';
import { DEFINITION_HASH as RIPOSTE, riposteAcceptedText } from './riposteExecution';
import { conditionLabel, POLICY_TEXT, policyText } from './authoredEffect';
import { saveLabel } from './saveBranch';
import { resolveSpellMapEffect } from '../data/spellMapEffects';
import { getSpellDisplayName } from '../utils/spellDisplayNames';

const REF_KEYS = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];
const POOLS = { hp: ['currentHp', 'health', 'tempHealth'], mana: ['currentMana', 'mana', 'tempMana'], ap: ['currentActionPoints', 'actionPoints', 'tempActionPoints'] };
export const STRIKE = 'p12a-strike:v1/basic-weapon-strike';
export const BLOCK = 'p12b-block:v1/creature-attack-block';
export const FEATHER = 'feather-slash:v1/abilities:1.4.0';
export const SPELL_PREFIX = 'p9-spell:v1/';
export const TURN_BOUNDARY = 'shared-turn-boundary:v1';
export const MANUAL_RULING = 'gm-manual-ruling:v1';
export const FLOAT_KINDS = ['hp']; // F1 open: later slices may add 'ap', 'mana', 'wear' parts.
export const MAX_GROUPS = 3;
export const MAX_EFFECT_CUES = 3;
const KEY_LIMIT = 256;
const MINUS = '−';

export const sameRef = (a, b) => !!a && !!b && REF_KEYS.every(key => a[key] === b[key]);
/** Exact actor key (instance included) used by the token float layer and visibility registry. */
export const actorKey = ref => ref ? [ref.kind, ref.roomId, ref.mapId, ref.tokenId, ref.instanceId].join('|') : '';
const int = value => Number.isSafeInteger(value);
const signed = (value, unit) => `${value > 0 ? '+' : MINUS}${Math.abs(value)} ${unit}`;

export const useCombatFeedStore = create(() => ({ rendered: {}, floats: {}, effectCues: {}, narration: emptyNarration(), roomId: null }));
const effectCueTimers = new Map();
function clearEffectCueTimers() {
  for (const timer of effectCueTimers.values()) {
    try { clearTimeout(timer); } catch (_) {}
  }
  effectCueTimers.clear();
}

// ── Visibility registry: a token float layer registers its exact actor while it is rendered ──────────
export function registerRendered(key) {
  if (!key) return () => {};
  useCombatFeedStore.setState(s => ({ rendered: { ...s.rendered, [key]: (s.rendered[key] || 0) + 1 } }));
  return () => useCombatFeedStore.setState(s => {
    const rendered = { ...s.rendered }, count = (rendered[key] || 0) - 1;
    if (count > 0) rendered[key] = count; else delete rendered[key];
    return { rendered };
  });
}

// ── Pure parts ────────────────────────────────────────────────────────────────────────────────────────
/** Local projection of one actor (pools + revision + display name) from a store token. */
export function projectionOf(token, kind, creatures = []) {
  const revision = token?.state?.actorContract?.revision;
  const pools = {};
  for (const [pool, [stateKey, pcKey, tempKey]] of Object.entries(POOLS)) {
    const current = kind === 'character' ? token?.character?.[pcKey]?.current : token?.state?.[stateKey];
    const temp = kind === 'character' ? token?.character?.[tempKey] : token?.state?.[tempKey];
    pools[pool] = { current, temp: temp ?? 0 };
  }
  const name = kind === 'character' ? (token?.character?.name || token?.name)
    : (token?.state?.customName || token?.customName || token?.name || creatures.find(c => c.id === token?.creatureId)?.name);
  const conditionNames = {};
  for (const cond of token?.state?.conditions || []) {
    const cid = cond?.recordId || cond?.id;
    const cname = cond?.name || cond?.originalName;
    if (typeof cid === 'string' && typeof cname === 'string' && cname.trim()) {
      conditionNames[cid] = cname.trim().slice(0, 80);
    }
  }
  return {
    revision,
    pools,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : null,
    ...(Object.keys(conditionNames).length ? { conditionNames } : {})
  };
}
/** Exact deltas, or null when the projection is not at exactly beforeRevision (never inferred). */
export function exactDeltas(before, actor) {
  if (!before || !int(before.revision) || before.revision !== actor?.beforeRevision) return null;
  const out = {};
  for (const pool of Object.keys(POOLS)) {
    const a = actor.finalResources?.[pool], b = before.pools?.[pool];
    // A4: an unavailable unused creature pool cannot suppress an exact HP delta.
    // No value or payment is inferred for that pool; revision matching still applies.
    if (actor.ref?.kind === 'creature' && a?.current === undefined && b?.current === undefined) { out[pool] = null; continue; }
    if (![a?.current, a?.temp, b?.current, b?.temp].every(Number.isFinite)) return null;
    out[pool] = { current: a.current - b.current, temp: a.temp - b.temp };
  }
  return out;
}
/** Capability facts used for wording (only public receipt fields). */
export function capabilityOf(receipt) {
  const adjudication = receipt?.adjudication || {}, hashId = adjudication.definitionVersionOrHash;
  let chosen = null;
  try { chosen = typeof adjudication.chosenResult === 'string' ? JSON.parse(adjudication.chosenResult) : null; } catch (_) { chosen = null; }
  if (!chosen || typeof hashId !== 'string') return { kind: 'none' };
  if (hashId === STRIKE) return { kind: 'strike', label: chosen.weapon?.name, outcome: chosen.rollOutcome, damage: chosen.rollOutcome !== 'miss' };
  if (hashId === RIPOSTE) return { kind: 'riposte', label: 'Riposte', outcome: chosen.rollOutcome, damage: chosen.rollOutcome !== 'miss' };
  if (hashId === BLOCK) return { kind: 'block', label: chosen.attack?.ability?.name, blockName: chosen.block?.name, reduction: chosen.block?.reduction, damage: (chosen.attack?.authored?.direct || chosen.attack?.authored?.kind || chosen.attack?.authored?.attempt?.spell?.kind) !== 'healing' };
  if (hashId === FEATHER) return { kind: 'feather', label: 'Feather Slash', damage: true };
  if (hashId === 'creature-printed-attack:v1') return { kind: 'printed-attack', label: chosen.ability?.name || 'Creature Attack', damage: true };
  if (hashId === 'universal-defend:v1') return { kind: 'defend', label: 'Defend', damage: false };
  if (hashId === MANUAL_RULING) {
    return {
      kind: 'manual-ruling',
      label: chosen.actionName,
      noticeId: chosen.noticeId || null,
      damage: chosen.effect?.kind === 'damage',
      effectKind: chosen.effect?.kind,
      effectAmount: chosen.effect?.amount,
      effectDetail: chosen.effect || null,
      costs: chosen.costs || { ap: 0, mana: 0 },
      note: chosen.note || ''
    };
  }
  const displaySpellLabel = rawName => getSpellDisplayName({ definitionId: adjudication.definitionId, name: rawName });
  if (hashId.startsWith('authored-condition:v1/')) return { kind: 'condition', label: displaySpellLabel(chosen.spellName), damage: false };
  // A10: one line for the whole bundle (direct part, canonical effect and its expiry policy).
  // M1: one line naming the recorded branch and that the record is only partially automated.
  if (hashId.startsWith('class-effect:v1/')) return { kind: 'class-effect', label: displaySpellLabel(chosen.spellName), damage: chosen.direct?.kind === 'damage', branch: chosen.branch,
    effect: chosen.rider ? `${chosen.rider.label} (movement −${Math.abs(chosen.rider.feet)} ft)` : 'its rider', riderApplied: chosen.riderApplied === true, refreshed: chosen.combination?.outcome === 'refreshed' };
  if (hashId.startsWith('authored-effect:v1/')) return { kind: 'effect', label: displaySpellLabel(chosen.spellName), damage: chosen.direct?.kind === 'damage',
    effect: conditionLabel(chosen.condition), expiry: (POLICY_TEXT[chosen.expiryPolicy] && policyText(chosen.expiryPolicy, chosen.occurrences)) || 'GM removes', refreshed: chosen.combination?.outcome === 'refreshed',
    // Shared GM-recorded save branch: the recorded branch decides whether the effect was applied (never inferred client-side).
    ...(chosen.save ? { branch: chosen.branch, saveText: `${saveLabel(chosen.save)}, GM recorded`, conditionApplied: chosen.conditionApplied === true } : {}) };
  if (hashId.startsWith('authored-passive-entry:v1/')) {
    if (chosen.placedContract === 'placed-effect:v1') {
      return {
        kind: 'placed-trigger',
        family: chosen.family || 'trap',
        label: displaySpellLabel(chosen.abilityName),
        radiusFeet: chosen.radiusFeet,
        effect: conditionLabel(chosen.condition),
        disarmed: chosen.disarmed === true,
        damage: false
      };
    }
    return { kind: 'passive-entry', label: displaySpellLabel(chosen.passiveName), radiusFeet: chosen.radiusFeet, restriction: chosen.restriction, effect: conditionLabel(chosen.condition), damage: false };
  }
  if (hashId.startsWith('authored-passive-turn:v1/')) return { kind: 'passive-turn', label: displaySpellLabel(chosen.passiveName), trigger: chosen.trigger, whoseTurn: chosen.whoseTurn, effect: conditionLabel(chosen.condition), damage: false };
  if (hashId.startsWith('authored-two-target:v1/')) return { kind: 'two-target-spell', label: displaySpellLabel(chosen.spellName), damage: true };
  if (hashId.startsWith('authored-area:v1/') || hashId.startsWith('authored-multi-target:v1/') || hashId.startsWith('authored-chain:v1/')) {
    return { kind: 'area-spell', label: displaySpellLabel(chosen.spellName), damage: chosen.kind === 'damage' };
  }
  if (hashId.startsWith(SPELL_PREFIX) || /^authored-immediate:v[1234]\//.test(hashId)) return { kind: 'spell', label: displaySpellLabel(chosen.spellName), damage: chosen.kind === 'damage' };
  if (hashId === TURN_BOUNDARY && Array.isArray(chosen.endedChannels) && chosen.endedChannels.length > 0) {
    return { kind: 'channel-ended', endedChannels: chosen.endedChannels, damage: false };
  }
  return { kind: 'none' };
}
/** HP float parts. "absorbed" only when the accepted consequence establishes damage absorption (§2). */
export function hpParts(delta, establishesAbsorption) {
  if (!delta?.hp) return [];
  const { current, temp } = delta.hp, parts = [];
  if (current < 0) parts.push({ kind: 'damage', amount: -current, text: `${MINUS}${-current} HP` });
  if (current > 0) parts.push({ kind: 'heal', amount: current, text: `+${current} HP` });
  if (temp < 0) parts.push(establishesAbsorption ? { kind: 'absorbed', amount: -temp, text: `${-temp} absorbed` } : { kind: 'temp-loss', amount: -temp, text: `${MINUS}${-temp} temp HP` });
  if (temp > 0) parts.push({ kind: 'temp-gain', amount: temp, text: `+${temp} temp HP` });
  return parts;
}
function actorWords(delta, establishesAbsorption, wear, miss) {
  const words = [];
  if (miss) words.push('miss');
  if (delta) {
    words.push(...hpParts(delta, establishesAbsorption).map(part => part.text));
    if (delta.ap?.current || delta.ap?.temp) words.push(`AP ${signed(delta.ap.current + delta.ap.temp, '').trim()}`);
    if (delta.mana?.current || delta.mana?.temp) words.push(`mana ${signed(delta.mana.current + delta.mana.temp, '').trim()}`);
  }
  if (wear && typeof wear.name === 'string' && wear.beforeDie !== wear.afterDie) words.push(`${wear.name} ${wear.beforeDie} → ${wear.broken ? 'broken' : wear.afterDie}`);
  return words;
}
function channelEndReasonText(entry) {
  switch (entry?.reason) {
    case 'target_out_of_range':
      if (Number.isFinite(entry.distanceFeet) && Number.isFinite(entry.rangeFeet)) {
        return `target moved out of range (${entry.distanceFeet} ft > ${entry.rangeFeet} ft)`;
      }
      if (Number.isFinite(entry.rangeFeet)) {
        return `target moved out of range (beyond ${entry.rangeFeet} ft)`;
      }
      return 'target moved out of range';
    case 'caster_stunned':
      return 'caster is Stunned';
    case 'caster_down':
      return 'caster is down (0 HP)';
    case 'caster_unavailable':
      return 'caster is unavailable';
    default:
      return typeof entry?.reason === 'string' && entry.reason.trim()
        ? entry.reason.trim().replace(/_/g, ' ')
        : 'channel interrupted';
  }
}
/**
 * Builds floats and one narration event for an accepted result.
 * viewer: { reportable(ref) → bool, rendered(ref) → bool }. Pure: no store access.
 */
export function buildFeed({ result, before = {}, viewer, live }) {
  if (result?.success === false) return { floats: [], narration: null };
  const receipt = result?.receipt;
  if (!receipt || receipt.version !== 1 || !Array.isArray(receipt.actors) || receipt.readOnly) return { floats: [], narration: null };
  const capability = capabilityOf(receipt);
  const actors = receipt.actors.filter(actor => actor?.ref && !actor.readOnly);
  const lines = [], floats = [];
  let reportableCount = 0;
  for (const actor of actors) {
    const key = actorKey(actor.ref), prior = before[key];
    const delta = exactDeltas(prior, actor);
    const isTarget = (receipt.target && sameRef(actor.ref, receipt.target)) ||
      (Array.isArray(receipt.targets) && receipt.targets.some(t => sameRef(actor.ref, t)));
    const absorbs = !!(capability.damage && isTarget);
    const missTarget = ['strike', 'riposte'].includes(capability.kind) && capability.outcome === 'miss' && isTarget;
    if (!viewer.reportable(actor.ref)) continue;
    reportableCount += 1;
    lines.push({ ref: actor.ref, name: prior?.name || (actor.ref.kind === 'character' ? 'A character' : 'A creature'), delta, absorbs, wear: actor.equipmentWear, missTarget });
    const parts = FLOAT_KINDS.includes('hp') ? hpParts(delta, absorbs) : [];
    if (live && parts.length && viewer.rendered(actor.ref)) floats.push({ key, parts });
  }
  if (!reportableCount) return { floats: [], narration: null };
  // Review 10: read-only or ref-less actors count as not reportable; source/target(s) must be shown actors.
  const allReportable = reportableCount === receipt.actors.length && (!receipt.source || capability.kind === 'passive-entry' || capability.kind === 'passive-turn' || capability.kind === 'placed-trigger' || lines.some(l => sameRef(l.ref, receipt.source))) &&
    (!receipt.target || lines.some(l => sameRef(l.ref, receipt.target))) &&
    (!Array.isArray(receipt.targets) || receipt.targets.every(t => lines.some(l => sameRef(l.ref, t))));
  // Review 5: the outcome word belongs to the capability; it is shown only when every actor is reportable.
  for (const line of lines) line.words = actorWords(line.delta, line.absorbs, line.wear, allReportable && line.missTarget);
  const nameOf = ref => lines.find(line => sameRef(line.ref, ref))?.name;
  const body = lines.map(line => `${line.name}${line.words.length ? ` ${line.words.join(', ')}` : ' updated'}`).join('; ');
  let text = body, arithmetic = '', channelEndLine = null, placedTriggerLine = null;
  if (capability.kind === 'channel-ended') {
    const endedLines = [];
    for (const entry of capability.endedChannels) {
      if (!entry?.ref || !viewer.reportable(entry.ref)) continue;
      if (entry.sourceActor && !viewer.reportable(entry.sourceActor)) continue;
      const targetPrior = before[actorKey(entry.ref)];
      const sourcePrior = entry.sourceActor ? before[actorKey(entry.sourceActor)] : null;
      const rawSpellName = targetPrior?.conditionNames?.[entry.recordId]
        || (typeof entry.spellName === 'string' && entry.spellName.trim() ? entry.spellName.trim().slice(0, 80) : null);
      const spellName = (rawSpellName ? getSpellDisplayName({ definitionId: entry.recordId, name: rawSpellName }) : null) || 'Channeled spell';
      const targetName = nameOf(entry.ref) || targetPrior?.name || (entry.ref.kind === 'character' ? 'A character' : 'A creature');
      const sourceName = entry.sourceActor
        ? (nameOf(entry.sourceActor) || sourcePrior?.name || (entry.sourceActor.kind === 'character' ? 'A character' : 'A creature'))
        : null;
      const reasonText = channelEndReasonText(entry);
      endedLines.push(sourceName
        ? `${spellName} (${sourceName} → ${targetName}) ended: ${reasonText}`
        : `${spellName} on ${targetName} ended: ${reasonText}`);
    }
    if (endedLines.length > 0) {
      channelEndLine = `${endedLines.join('; ')}.`;
      text = channelEndLine;
    } else {
      text = `${body}.`;
    }
  } else if (allReportable && capability.kind !== 'none') {
    const src = nameOf(receipt.source) || 'Someone', tgt = nameOf(receipt.target) || 'someone', label = typeof capability.label === 'string' ? capability.label.slice(0, 80) : 'an action';
    let lead;
    if (capability.kind === 'manual-ruling') {
      const costParts = [];
      if ((capability.costs?.ap || 0) > 0) costParts.push(`${capability.costs.ap} AP`);
      if ((capability.costs?.mana || 0) > 0) costParts.push(`${capability.costs.mana} mana`);
      const costText = costParts.length ? costParts.join(', ') : 'no AP/mana cost';
      const targetText = sameRef(receipt.source, receipt.target) ? 'Self' : tgt;
      const effKind = capability.effectKind === 'healing' ? 'healing' : 'damage';
      const amount = capability.effectAmount ?? 0;
      let effectDetail = `${amount} ${effKind}`;
      if (effKind === 'damage' && (capability.effectDetail?.absorbed || 0) > 0) {
        effectDetail += ` (${capability.effectDetail.absorbed} absorbed, ${capability.effectDetail.hpDamage ?? 0} HP)`;
      } else if (effKind === 'healing' && Number.isFinite(capability.effectDetail?.actualHealing) && capability.effectDetail.actualHealing !== amount) {
        effectDetail += ` (+${capability.effectDetail.actualHealing} HP restored)`;
      }
      const noteText = capability.note ? `; ${capability.note}` : '';
      lead = `GM ruling — ${label}: ${src} (${costText}) → ${targetText} (${effectDetail}${noteText})`;
    } else {
      lead = capability.kind === 'strike' ? `${src} ${capability.outcome === 'miss' ? 'misses' : 'strikes'} ${tgt} with ${label}${capability.outcome === 'critical' ? ' (critical)' : ''}`
        : capability.kind === 'riposte' ? `${src} ${capability.outcome === 'miss' ? 'misses' : 'counter-attacks'} ${tgt} with Riposte`
          : capability.kind === 'block' ? `${src}’s ${label} ${capability.damage ? 'hits' : 'heals'} ${tgt}${capability.blockName ? `; ${capability.blockName} blocks ${capability.reduction}` : ''}`
           : capability.kind === 'defend' ? `${src} takes Defend (2× equipment DR, no wear until next turn)`
           : capability.kind === 'condition' ? `${src} applies Stunned to ${tgt} with ${label}`
           : capability.kind === 'passive-entry' ? `Passive ${label} (${capability.radiusFeet} ft) fires on ${tgt}, applying ${capability.effect} (GM removes)`
           : capability.kind === 'placed-trigger' ? `${capability.family === 'trap' ? 'Trap' : 'Placed effect'} ${label} triggers on ${tgt}, applying ${capability.effect}${capability.disarmed ? ' (disarmed)' : ''}`
           : capability.kind === 'passive-turn' ? `Passive ${label} (${capability.whoseTurn} ${capability.trigger === 'turn_start' ? 'turn start' : 'turn end'}) fires on ${tgt}, applying ${capability.effect} (GM removes)`
           : capability.kind === 'class-effect' ? `${src} uses ${label} on ${tgt}; ${capability.branch === 'saved' ? `${tgt} saves (GM recorded): no new ${capability.effect}`
             : `${capability.branch === 'failed' ? `${tgt} fails the save (GM recorded): ` : ''}${capability.refreshed ? `refreshing ${capability.effect}, value not stacked` : `applying ${capability.effect}`} (GM removes)`}. Partially automated — the GM applies the rest`
           : capability.kind === 'effect' && capability.branch === 'saved' ? `${src} uses ${label} on ${tgt}; ${tgt} saves (${capability.saveText}): no ${capability.effect}`
           : capability.kind === 'effect' && capability.branch === 'failed' ? `${src} uses ${label} on ${tgt}; ${tgt} fails the save (${capability.saveText}): ${capability.refreshed ? `refreshing ${capability.effect}, value not stacked` : `applying ${capability.effect}`} (${capability.expiry})`
           : capability.kind === 'effect' ? (capability.refreshed ? `${src} uses ${label} on ${tgt}, refreshing ${capability.effect}: duration restarts, value not stacked (${capability.expiry})`
             : `${src} uses ${label} on ${tgt}, applying ${capability.effect} (${capability.expiry})`)
           : (capability.kind === 'area-spell' || capability.kind === 'two-target-spell') ? `${src} casts ${label} on ${(receipt.targets || []).map(t => nameOf(t) || 'a creature').join(', ')}`
           : capability.kind === 'spell' ? `${src} casts ${label} on ${sameRef(receipt.source, receipt.target) ? 'Self' : tgt}`
            : `${src}’s ${label} hits ${tgt}`;
    }
    text = `${lead}. ${body}.`;
    if (capability.kind === 'placed-trigger') {
      placedTriggerLine = text;
    }
    const breakdown = breakdownFromReceipt(result);
    const breakdownText = breakdown ? formatDamageBreakdownText(breakdown) : '';
    arithmetic = capability.kind === 'riposte' ? riposteAcceptedText(result)
      : capability.kind === 'strike' ? acceptedText(result) || ''
      : capability.kind === 'block' ? acceptedBlockText(result) || ''
      : (breakdownText || '');
  } else {
    text = `${body}.`;
  }
  const settledEffect = live === true && result?.success !== false ? resolveSpellMapEffect(receipt, capability) : null;
  const targetRefs = Array.isArray(receipt.targets)
    ? receipt.targets
    : (receipt.target ? [receipt.target] : []);
  const sourceReportable = !receipt.source || capability.kind === 'passive-entry' || capability.kind === 'passive-turn' || capability.kind === 'placed-trigger' || lines.some(l => sameRef(l.ref, receipt.source));
  const reportableTargets = targetRefs.filter(targetRef =>
    lines.some(l => sameRef(l.ref, targetRef)) && viewer?.rendered?.(targetRef) === true
  );
  const partialMultiTarget = Array.isArray(receipt.targets) && receipt.targets.length > 0 && sourceReportable && reportableTargets.length > 0;
  const effectCues = (settledEffect && (allReportable || partialMultiTarget))
    ? reportableTargets.map((targetRef) => ({
        id: `${receipt.roomId}:${receipt.commandId}:${actorKey(targetRef)}`,
        commandId: receipt.commandId,
        roomId: receipt.roomId,
        commitSequence: Number.isSafeInteger(receipt.commitSequence) ? receipt.commitSequence : null,
        tokenKey: actorKey(targetRef),
        targetRef,
        effect: settledEffect
      })).filter(cue => Boolean(cue.tokenKey))
    : [];
  return {
    floats,
    narration: { id: `p13a:${receipt.roomId}:${receipt.commandId}`, phase: 'outcome', accepted: true, important: true, text, arithmetic },
    ...(effectCues.length > 0 ? { effectCues } : {}),
    ...(channelEndLine ? { channelEndLine } : {}),
    ...(placedTriggerLine ? { placedTriggerLine } : {})
  };
}

// ── Runtime glue ──────────────────────────────────────────────────────────────────────────────────────
const published = [];
// Per-room highest commitSequence this client has presented (live or history): an older receipt is never live.
const marks = new Map();
const store = key => getStore(key)?.getState?.() || {};
/** The viewer's own projections of every receipt actor, read before the receipt is applied. */
export function captureBefore(receipt) {
  const out = {};
  if (!receipt || typeof receipt !== 'object') return out;
  const capability = capabilityOf(receipt);
  const creatures = store('creatureStore').creatures || [];
  const tokens = [...(store('creatureStore').creatureTokens || []).map(token => ['creature', token]), ...(store('characterTokenStore').characterTokens || []).map(token => ['character', token])];
  const captureRef = ref => {
    if (!ref) return;
    const key = actorKey(ref);
    if (!key || out[key]) return;
    const found = tokens.find(([kind, token]) => kind === ref.kind && sameRef(refOf(token), ref));
    if (found) out[key] = projectionOf(found[1], found[0], creatures);
  };
  for (const actor of Array.isArray(receipt.actors) ? receipt.actors : []) captureRef(actor?.ref);
  if (capability.kind === 'channel-ended') {
    for (const entry of capability.endedChannels) {
      captureRef(entry?.ref);
      captureRef(entry?.sourceActor);
    }
  }
  return out;
}
const refOf = token => {
  const binding = token?.state?.actorContract;
  return binding?.version === 1 ? Object.fromEntries(REF_KEYS.filter(key => binding[key] !== undefined).map(key => [key, binding[key]])) : null;
};
export function liveViewer() {
  const game = store('gameStore'), uid = store('authStore').user?.uid;
  const rendered = ref => (useCombatFeedStore.getState().rendered[actorKey(ref)] || 0) > 0;
  return {
    rendered,
    reportable: ref => game.isGMMode === true || (ref.kind === 'character' && !!uid && ref.ownerUid === uid) || rendered(ref)
  };
}
const reducedMotion = () => { try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
export const FLOAT_MS = 1800, FLOAT_REDUCED_MS = 2500;
function pushFloat({ key, parts }) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  useCombatFeedStore.setState(s => ({ floats: { ...s.floats, [key]: [...(s.floats[key] || []), { id, parts }].slice(-12) } }));
  setTimeout(() => useCombatFeedStore.setState(s => {
    const remaining = (s.floats[key] || []).filter(group => group.id !== id), floats = { ...s.floats };
    if (remaining.length) floats[key] = remaining; else delete floats[key];
    return { floats };
  }), reducedMotion() ? FLOAT_REDUCED_MS : FLOAT_MS);
}
export function manualRulingChatLine(receipt, before = {}) {
  const capability = capabilityOf(receipt);
  if (capability.kind !== 'manual-ruling') return null;
  const creatures = store('creatureStore').creatures || [];
  const allTokens = [
    ...(store('characterTokenStore').characterTokens || []).map(t => ['character', t]),
    ...(store('creatureStore').creatureTokens || []).map(t => ['creature', t])
  ];
  const nameOfRef = ref => {
    const prior = before[actorKey(ref)];
    if (prior?.name) return prior.name;
    const match = allTokens.find(([kind, tok]) => kind === ref?.kind && sameRef(refOf(tok), ref));
    if (match) {
      const p = projectionOf(match[1], match[0], creatures);
      if (p?.name) return p.name;
    }
    return ref?.kind === 'character' ? 'A character' : 'A creature';
  };
  const src = nameOfRef(receipt.source);
  const tgt = sameRef(receipt.source, receipt.target) ? 'Self' : nameOfRef(receipt.target);
  const label = typeof capability.label === 'string' ? capability.label.slice(0, 80) : 'an action';
  const costParts = [];
  if ((capability.costs?.ap || 0) > 0) costParts.push(`${capability.costs.ap} AP`);
  if ((capability.costs?.mana || 0) > 0) costParts.push(`${capability.costs.mana} mana`);
  const costText = costParts.length ? costParts.join(', ') : 'no AP/mana cost';
  const effKind = capability.effectKind === 'healing' ? 'healing' : 'damage';
  const amount = capability.effectAmount ?? 0;
  let effectDetail = `${amount} ${effKind}`;
  if (effKind === 'damage' && (capability.effectDetail?.absorbed || 0) > 0) {
    effectDetail += ` (${capability.effectDetail.absorbed} absorbed, ${capability.effectDetail.hpDamage ?? 0} HP)`;
  } else if (effKind === 'healing' && Number.isFinite(capability.effectDetail?.actualHealing) && capability.effectDetail.actualHealing !== amount) {
    effectDetail += ` (+${capability.effectDetail.actualHealing} HP restored)`;
  }
  const noteText = capability.note ? `; ${capability.note}` : '';
  return `GM ruling — ${label}: ${src} (${costText}) → ${tgt} (${effectDetail}${noteText}). Accepted receipt ${receipt.commandId}.`;
}
export function pushEffectCue(cue) {
  if (!cue?.tokenKey || !cue?.id) return;
  const durationMs = Math.max(200, Number.isFinite(cue.effect?.durationMs) ? cue.effect.durationMs : 750);
  useCombatFeedStore.setState(s => {
    const current = s.effectCues?.[cue.tokenKey] || [];
    if (current.some(entry => entry.id === cue.id)) return s;
    const next = [...current, { ...cue, startedAt: Date.now() }].slice(-MAX_EFFECT_CUES);
    return { effectCues: { ...(s.effectCues || {}), [cue.tokenKey]: next } };
  });
  if (effectCueTimers.has(cue.id)) {
    try { clearTimeout(effectCueTimers.get(cue.id)); } catch (_) {}
  }
  const timer = setTimeout(() => {
    effectCueTimers.delete(cue.id);
    useCombatFeedStore.setState(s => {
      const current = s.effectCues?.[cue.tokenKey];
      if (!Array.isArray(current)) return s;
      const next = current.filter(entry => entry.id !== cue.id);
      if (next.length === current.length) return s;
      const effectCues = { ...(s.effectCues || {}) };
      if (next.length > 0) effectCues[cue.tokenKey] = next;
      else delete effectCues[cue.tokenKey];
      return { effectCues };
    });
  }, durationMs + 50);
  if (typeof timer?.unref === 'function') timer.unref();
  effectCueTimers.set(cue.id, timer);
}
/** Publishes one accepted result. live=false (recoveries, retries) only adds a history entry. */
export function publishAcceptedResult({ result, before, live }) {
  if (result?.success === false) return null;
  const receipt = result?.receipt;
  if (!receipt?.roomId || !receipt.commandId) return null;
  const game = store('gameStore');
  if (receipt.roomId !== game.multiplayerRoom?.id) return null;
  if (useCombatFeedStore.getState().roomId !== receipt.roomId) {
    clearEffectCueTimers();
    useCombatFeedStore.setState({ roomId: receipt.roomId, floats: {}, effectCues: {}, narration: emptyNarration() });
  }
  const id = `${receipt.roomId}:${receipt.commandId}`, mark = marks.get(receipt.roomId);
  const fresh = live === true && !published.includes(id) && (!Number.isSafeInteger(mark) || receipt.commitSequence > mark);
  if (Number.isSafeInteger(receipt.commitSequence) && (!Number.isSafeInteger(mark) || receipt.commitSequence > mark)) marks.set(receipt.roomId, receipt.commitSequence);
  const feed = buildFeed({ result, before, viewer: liveViewer(), live: fresh });
  if (!feed.narration) return feed;
  const capability = capabilityOf(receipt);
  if (fresh) {
    published.push(id); if (published.length > KEY_LIMIT) published.shift();
    feed.floats.forEach(pushFloat);
    (feed.effectCues || []).forEach(pushEffectCue);
    useCombatFeedStore.setState(s => ({ narration: narrationReducer(s.narration, { type: 'publish', events: [feed.narration] }) }));
    if (feed.placedTriggerLine) {
      const chat = getStore('chatStore');
      const noteId = `placed:${receipt.roomId}:${receipt.commandId}`;
      const existing = chat?.getState?.()?.notifications?.combat;
      if (chat?.getState?.()?.addNotification && !(Array.isArray(existing) && existing.some(note => note.id === noteId))) {
        chat.getState().addNotification('combat', {
          id: noteId,
          type: 'combat',
          receiptId: noteId,
          timestamp: Number.isFinite(receipt.acceptedAt) ? new Date(receipt.acceptedAt).toISOString() : new Date().toISOString(),
          content: `${feed.placedTriggerLine} Accepted receipt ${receipt.commandId}.`
        });
      }
    }
    if (feed.channelEndLine) {
      const chat = getStore('chatStore');
      const noteId = `c4:${receipt.roomId}:${receipt.commandId}`;
      const existing = chat?.getState?.()?.notifications?.combat;
      if (chat?.getState?.()?.addNotification && !(Array.isArray(existing) && existing.some(note => note.id === noteId))) {
        chat.getState().addNotification('combat', {
          id: noteId,
          type: 'combat',
          receiptId: noteId,
          timestamp: Number.isFinite(receipt.acceptedAt) ? new Date(receipt.acceptedAt).toISOString() : new Date().toISOString(),
          content: `${feed.channelEndLine} Accepted receipt ${receipt.commandId}.`
        });
      }
    }
    if (capability.kind === 'manual-ruling') {
      const chat = getStore('chatStore');
      const noteId = `mr:${receipt.roomId}:${receipt.commandId}`;
      const existing = chat?.getState?.()?.notifications?.combat;
      const fullLine = manualRulingChatLine(receipt, before);
      let line = fullLine;
      try { line = fullLine ? chatLineFor(result, fullLine) : null; } catch (_) { line = null; }
      if (line && chat?.getState?.()?.addNotification && !(Array.isArray(existing) && existing.some(note => note.id === noteId))) {
        chat.getState().addNotification('combat', {
          id: noteId,
          type: 'combat',
          sender: 'GM Ruling',
          receiptId: noteId,
          timestamp: Number.isFinite(receipt.acceptedAt) ? new Date(receipt.acceptedAt).toISOString() : new Date().toISOString(),
          content: line,
          manualRulingReceipt: {
            commandId: receipt.commandId,
            noticeId: capability.noticeId || null,
            actionName: capability.label || null
          }
        });
      }
      if (capability.noticeId) {
        try { getStore('manualRulingStore')?.getState?.()?.markManualRulingRecorded?.(capability.noticeId, receipt); } catch (_) {}
      }
    }
  } else {
    useCombatFeedStore.setState(s => ({ narration: narrationReducer(s.narration, { type: 'history', events: [feed.narration] }) }));
    if (capability.kind === 'manual-ruling' && capability.noticeId) {
      try { getStore('manualRulingStore')?.getState?.()?.markManualRulingRecorded?.(capability.noticeId, receipt); } catch (_) {}
    }
  }
  return feed;
}
/**
 * P13A §4 applied to the existing persistent combat-log lines of P8/P9/P12A/P12B: the full line only when
 * every actor of the receipt is reportable to this viewer; otherwise a neutral line naming only reportable
 * actors (no capability, ability, source or numbers); null when nobody is reportable.
 */
export function chatLineFor(result, fullText, viewer = liveViewer()) {
  const actors = (result?.receipt?.actors || []).filter(actor => actor?.ref);
  if (!actors.length) return fullText;
  const shown = actors.filter(actor => viewer.reportable(actor.ref));
  if (shown.length === actors.length) return fullText;
  if (!shown.length) return null;
  const prior = captureBefore({ actors: shown });
  const names = shown.map(actor => prior[actorKey(actor.ref)]?.name || (actor.ref.kind === 'character' ? 'A character' : 'A creature'));
  return `Accepted result: ${names.join(', ')} changed.`;
}
function snapshotViewer() {
  const game = store('gameStore'), uid = store('authStore').user?.uid;
  const isGM = game.isGMMode === true;
  const tokens = [
    ...(store('creatureStore').creatureTokens || []).map(token => ['creature', token]),
    ...(store('characterTokenStore').characterTokens || []).map(token => ['character', token])
  ];
  return {
    isGM,
    rendered: () => false,
    reportable: ref => {
      if (!ref) return false;
      if (isGM) return true;
      if (ref.kind === 'character' && !!uid && ref.ownerUid === uid) return true;
      const found = tokens.find(([kind, token]) => kind === ref.kind && sameRef(refOf(token), ref));
      if (!found) return false;
      const [, token] = found;
      return token?.hiddenFromPlayers !== true && token?.state?.hiddenFromPlayers !== true && token?.state?.isHidden !== true;
    }
  };
}
function snapshotBefore(receipt, viewer) {
  const out = captureBefore(receipt);
  let chosen = null;
  try { chosen = typeof receipt?.adjudication?.chosenResult === 'string' ? JSON.parse(receipt.adjudication.chosenResult) : null; } catch (_) { chosen = null; }
  const setFallbackName = (ref, name) => {
    if (!ref || typeof name !== 'string' || !name.trim() || !viewer.reportable(ref)) return;
    const key = actorKey(ref);
    if (!key) return;
    if (!out[key]) out[key] = { revision: null, pools: {}, name: name.trim().slice(0, 60) };
    else if (!out[key].name) out[key] = { ...out[key], name: name.trim().slice(0, 60) };
  };
  if (chosen) {
    if (receipt.source && chosen.sourceName) setFallbackName(receipt.source, chosen.sourceName);
    if (receipt.target && chosen.targetName) setFallbackName(receipt.target, chosen.targetName);
    if (chosen.names && typeof chosen.names === 'object') {
      if (receipt.source) setFallbackName(receipt.source, chosen.names.source || chosen.names.sourceName);
      if (receipt.target) setFallbackName(receipt.target, chosen.names.target || chosen.names.targetName);
    }
  }
  return out;
}
/**
 * Restores accepted room receipts into Result history on room join / snapshot reload
 * without triggering live banners, screen-reader announcements, floats, or spell map effect cues.
 * Idempotent across repeated calls.
 */
export function hydrateAcceptedReceipts({ roomId = null, actorConsequences = null, receipts = null } = {}) {
  const targetRoomId = roomId || store('gameStore').multiplayerRoom?.id || null;
  const list = Array.isArray(receipts) ? receipts : actorConsequences?.receipts;
  if (!targetRoomId || !Array.isArray(list)) return 0;
  if (useCombatFeedStore.getState().roomId !== targetRoomId) {
    resetCombatFeed(targetRoomId);
  }
  if (!list.length) return 0;
  const ordered = list
    .filter(receipt => receipt && receipt.version === 1 && receipt.roomId === targetRoomId && typeof receipt.commandId === 'string' && receipt.commandId)
    .slice()
    .sort((a, b) => (Number.isSafeInteger(a.commitSequence) ? a.commitSequence : 0) - (Number.isSafeInteger(b.commitSequence) ? b.commitSequence : 0));
  if (!ordered.length) return 0;
  const viewer = snapshotViewer();
  const existingHistoryIds = new Set((useCombatFeedStore.getState().narration?.history || []).map(item => item.id));
  const events = [];
  let maxSeq = marks.get(targetRoomId);
  for (const receipt of ordered) {
    if (Number.isSafeInteger(receipt.commitSequence) && (!Number.isSafeInteger(maxSeq) || receipt.commitSequence > maxSeq)) {
      maxSeq = receipt.commitSequence;
    }
    const eventId = `p13a:${receipt.roomId}:${receipt.commandId}`;
    const dedupeKey = `${receipt.roomId}:${receipt.commandId}`;
    if (!published.includes(dedupeKey)) {
      published.push(dedupeKey);
      if (published.length > KEY_LIMIT) published.shift();
    }
    if (existingHistoryIds.has(eventId)) continue;
    const before = snapshotBefore(receipt, viewer);
    const feed = buildFeed({ result: { success: true, receipt }, before, viewer, live: false });
    if (feed.narration) {
      existingHistoryIds.add(eventId);
      events.push(feed.narration);
    }
  }
  if (Number.isSafeInteger(maxSeq)) {
    marks.set(targetRoomId, maxSeq);
  }
  if (events.length > 0) {
    useCombatFeedStore.setState(s => ({ narration: narrationReducer(s.narration, { type: 'history', events }) }));
  }
  return events.length;
}
export const advanceNarration = () => useCombatFeedStore.setState(s => ({ narration: narrationReducer(s.narration, { type: 'advance' }) }));
export function resetCombatFeed(roomId = null) {
  published.length = 0; marks.clear(); clearEffectCueTimers();
  useCombatFeedStore.setState({ floats: {}, effectCues: {}, narration: emptyNarration(), roomId });
}
