/** Read-only timing vocabulary. No timer, turn trigger, expiry mutation or ancestry executor. */
const profile = require('./sharedConditionProfile');
const DEFINITION_ID = 'shared-turn-boundary:v1';
const positionKey = combat => profile.canonical({ active: combat?.isActive, index: combat?.currentTurnIndex,
  round: combat?.round, refs: combat?.turnOrder?.map(entry => entry.actorRef || null) });
const instanceKey = (ref, recordId) => profile.canonical([ref, recordId]);
function clock(combat) {
  const value = combat?.effectLifecycle;
  return combat?.isActive === true && value?.version === 1 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id || '') &&
    Number.isSafeInteger(value.sequence) && value.sequence >= 0 && value.positionKey === positionKey(combat) ? value : null;
}
function scheduleFor(record, combat) {
  const current = clock(combat), item = current?.schedules?.[instanceKey(record?.target, record?.recordId)];
  return item && item.combatId === current.id && item.recordKey === profile.canonical(record) ? item : null;
}
/**
 * M2A counted schedules: `dueSequence` is the FINAL occurrence; `occurrences` = N and `period` = roster length (R) are fixed
 * when the effect is applied. Occurrence k happens at dueSequence − (N − k)·R, so the count is a pure function of the
 * authenticated clock sequence: no stored mutable counter, nothing a duplicate request could decrement twice.
 * Existing next-turn schedules carry neither field and keep their meaning (one occurrence at dueSequence).
 * Roster re-anchoring adds optional `firstSequence`/`firstOccurrence` so a partially elapsed counted
 * schedule keeps its remaining count when the roster geometry changes.
 */
function firstOf(item, total) {
  return Number.isSafeInteger(item.firstSequence) ? item.firstSequence : item.dueSequence - (total - 1) * item.period;
}
function firstOccurrenceOf(item) {
  return Number.isSafeInteger(item.firstOccurrence) && item.firstOccurrence >= 1 ? item.firstOccurrence : 1;
}
function occurrenceAt(item, sequence) {
  const total = item?.occurrences || 1;
  if (total === 1) { return item?.dueSequence === sequence ? { occurrence: 1, of: 1, final: true } : null; }
  if (!Number.isSafeInteger(item.period) || item.period < 1) { return null; }
  const first = firstOf(item, total), firstOccurrence = firstOccurrenceOf(item);
  if (!Number.isSafeInteger(first) || sequence < first) { return null; }
  const gap = sequence - first;
  if (gap % item.period !== 0) { return null; }
  const occurrence = firstOccurrence + gap / item.period;
  if (occurrence < 1 || occurrence > total) { return null; }
  return { occurrence, of: total, final: occurrence === total };
}
// Boundaries still to come strictly after `sequence` (counted schedules; capped at N because a turn already in progress is never counted).
function remaining(item, sequence) {
  const total = item?.occurrences || 1;
  if (total === 1) { return item.dueSequence > sequence ? 1 : 0; }
  if (!Number.isSafeInteger(item.period) || item.period < 1) { return 0; }
  const first = firstOf(item, total), firstOccurrence = firstOccurrenceOf(item);
  if (!Number.isSafeInteger(first)) { return 0; }
  if (sequence < first) { return Math.max(0, Math.min(total, total - firstOccurrence + 1)); }
  const elapsed = Math.floor((sequence - first) / item.period) + 1;
  return Math.max(0, Math.min(total, total - firstOccurrence + 1 - elapsed));
}
function progress(record, combat) {
  const item = scheduleFor(record, combat), total = profile.structuredOccurrences(record);
  if (!item || !total) return null;
  const left = remaining(item, combat.effectLifecycle.sequence);
  const out = { boundary: item.boundary, total, remaining: left, counted: total - left, finalSequence: item.dueSequence,
    nextSequence: left ? item.dueSequence - (left - 1) * (item.period || 1) : null, clockSequence: combat.effectLifecycle.sequence, combatId: item.combatId };
  if (profile.isChanneledTick(record)) {
    const nextTickIndex = left ? (Number.isSafeInteger(item.nextTickIndex) ? item.nextTickIndex : (total - left + 1)) : null;
    out.nextTickIndex = nextTickIndex;
    if (nextTickIndex !== null) {
      out.nextFormula = profile.tickFormulaAt(record, nextTickIndex);
    }
  }
  return out;
}
function label(record, combat) {
  const item = scheduleFor(record, combat);
  if (!item) return null;
  if (profile.isChanneledTick(record)) {
    const info = progress(record, combat), unit = item.boundary === 'start' ? 'start' : 'end';
    const nextFormulaText = Array.isArray(record.channelTickFormulas) && info.nextFormula ? `; next tick ${info.nextTickIndex} of ${info.total}: ${info.nextFormula}` : '';
    return `Channeled — ticks recorded automatically at the ${unit} of the caster's turns (up to ${record.channelRangeFeet} ft) — ${info.counted} of ${info.total} recorded, ${info.remaining} still to come` +
      `${info.nextSequence !== null ? `; next at authenticated boundary ${info.nextSequence}${nextFormulaText}` : ''}; the last tick (boundary ${info.finalSequence}), moving out of range, or interruption ends the channel (combat ${item.combatId}). ` +
      'Each tick changes HP only when the GM resolves it with its roll. GM removal/interruption of this exact instance remains available.';
  }
  if (profile.isPeriodicTick(record)) {
    // M5: every scheduled boundary (the last included) records one due tick; none changes HP until the GM resolves it.
    const info = progress(record, combat), unit = item.boundary === 'start' ? 'start' : 'end';
    return `Ticks recorded automatically at the ${unit} of the target's turns — ${info.counted} of ${info.total} recorded, ${info.remaining} still to come` +
      `${info.nextSequence !== null ? `; next at authenticated boundary ${info.nextSequence}` : ''}; the last tick (boundary ${info.finalSequence}) ends the effect (combat ${item.combatId}). ` +
      'Each tick changes HP only when the GM resolves it with its roll. GM removal of this exact instance remains available.';
  }
  const authored = profile.structuredBoundary(record), total = profile.structuredOccurrences(record) || 1;
  if (total > 1) {
    const info = progress(record, combat), unit = item.boundary === 'start' ? 'starts' : 'ends';
    return `Automatic at the ${profile.occurrenceText(item.boundary, total)} — ${info.remaining} of ${total} target-turn ${unit} still to come (${info.counted} counted); next counted at authenticated boundary ${info.nextSequence}, expires at boundary ${info.finalSequence} (combat ${item.combatId}). GM removal of this exact instance remains available.`;
  }
  const when = authored ? (item.boundary === 'start' ? "start of the target's next turn" : "end of the target's next turn")
    : item.boundary === 'start' ? 'start of your next turn' : "end of target's next turn";
  return `Automatic at ${when} — authenticated combat ${item.combatId}, boundary ${item.dueSequence}. ${authored ? 'GM removal of this exact instance remains available.' : 'GM correction/removal remains available.'}`;
}
/**
 * M5 due-tick obligations recorded by the authenticated boundary (`effectLifecycle.dueTicks`, keyed by tickId).
 * Read-only view: an obligation is resolvable only on the live clock that recorded it; anything from a retired clock
 * (combat ended, roster changed, reset) stays visible for the GM to resolve by hand or dismiss.
 */
const PERIODIC_DEFINITION_ID = 'shared-periodic-tick:v1';
const tickKey = (item, sequence) => profile.canonical([item.combatId, sequence, instanceKey(item.ref, item.recordId), item.recordHash]);
function dueTicks(combat) {
  // Retired ticks (carried over a combat end/restart/reset or re-adoption) are listed too; they are never live.
  const pick = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const all = Object.assign({}, pick(combat?.retiredPeriodicTicks), pick(combat?.effectLifecycle?.dueTicks));
  const live = clock(combat);
  return Object.values(all).filter(t => t && typeof t.tickId === 'string').map(t => Object.assign({}, t, { live: !!live && t.combatId === live.id }))
    .sort((a, b) => a.sequence - b.sequence || a.occurrence - b.occurrence || (a.tickId < b.tickId ? -1 : 1));
}
const tickLabel = t => `${t.channeled ? '[Channeled] ' : ''}${t.label}: tick ${t.occurrence} of ${t.of} — ${t.tick.kind === 'damage' ? `${t.tick.damageType} damage` : 'healing'} ${t.tick.formula}, due at authenticated boundary ${t.sequence}${t.final ? ' (last tick; the effect has ended)' : ''}`;
exports.PERIODIC_DEFINITION_ID = PERIODIC_DEFINITION_ID;
exports.tickKey = tickKey;
exports.dueTicks = dueTicks;
exports.tickLabel = tickLabel;
exports.DEFINITION_ID = DEFINITION_ID;
exports.positionKey = positionKey;
exports.instanceKey = instanceKey;
exports.clock = clock;
exports.scheduleFor = scheduleFor;
exports.label = label;
exports.occurrenceAt = occurrenceAt;
exports.remaining = remaining;
exports.progress = progress;
