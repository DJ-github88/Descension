/**
 * Display-only condition detail for token tooltips/popovers.
 *
 * The record is the committed condition instance (the same object the token/viewer projection
 * already exposes). Timing comes from the authenticated effect lifecycle when it is available;
 * no local round/second conversion is invented. Only display-safe fields are read here, so a
 * concealed source identity or private GM metadata cannot leak through the detail text.
 */
import {
  attributeName,
  expiryLabel,
  isCasterAnchored,
  isChanneledTick,
  isPeriodicTick,
  ordinal
} from '../services/sharedConditionProfile';
import { progress, scheduleFor } from '../services/sharedEffectTiming';
import { movementBaseSpeed, movementSpeedBreakdown } from './conditionUtils';

const MOVEMENT_KEYS = new Set(['movespeed', 'move_speed', 'movementspeed', 'movement speed', 'speed']);
const HANDLED_EFFECT_KEYS = new Set(['movementspeed', 'damagereduction']);

const signed = (value, unit = '') => `${value > 0 ? '+' : '−'}${Math.abs(value)}${unit}`;
const labelForEffect = (key) => {
  const normal = String(key || '').replace(/_/g, '').toLowerCase();
  if (MOVEMENT_KEYS.has(normal)) return 'Movement speed';
  if (normal === 'damagereduction') return 'Flat DR';
  const named = attributeName(key);
  if (named && named !== String(key)) return named;
  return String(key || '')
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
};
const conditionKey = record => String(record?.conditionKey || record?.id || record?.name || '').toLowerCase();
const hasCondition = (record, names) => names.some(name => conditionKey(record).includes(name));

const movementLine = (record, token, creatures) => {
  const feet = Number(record?.effects?.movementSpeed);
  if (!Number.isFinite(feet) || feet === 0) return null;
  const conditions = Array.isArray(token?.state?.conditions) ? token.state.conditions : [];
  if (!token) {
    return { key: 'movementSpeed', text: `Movement speed ${signed(feet)} ft` };
  }
  const base = movementBaseSpeed(token, creatures);
  const result = movementSpeedBreakdown(base, conditions);
  return {
    key: 'movementSpeed',
    text: `Movement speed ${result.result} ft now (base ${base} ft, ${signed(feet)} ft)`
  };
};

const namedMovementLine = (record, token, creatures) => {
  if (!token || !hasCondition(record, ['slow', 'restrain', 'haste', 'exhaust', 'stun', 'paraly'])) return null;
  const conditions = Array.isArray(token?.state?.conditions) ? token.state.conditions : [];
  const base = movementBaseSpeed(token, creatures);
  const result = movementSpeedBreakdown(base, conditions);
  if (result.result === base && !result.zeroedBy) return null;
  const cause = result.zeroedBy
    ? `${result.zeroedBy === 'stunned' ? 'Stunned' : 'Paralyzed'}`
    : record.name || 'Condition';
  return {
    key: 'namedMovement',
    text: `Movement speed ${result.result} ft now (base ${base} ft, ${cause})`
  };
};

/**
 * What this exact committed instance changes right now, as readable lines.
 * A movement penalty uses the same combined-speed calculation as movement validation.
 */
export function conditionChanges(record, token, creatures = []) {
  if (!record) return [];
  const changes = [];
  const effects = record.effects && typeof record.effects === 'object' ? record.effects : {};

  const movement = movementLine(record, token, creatures);
  if (movement) changes.push(movement);
  else {
    const named = namedMovementLine(record, token, creatures);
    if (named) changes.push(named);
  }

  const dr = Number(effects.damageReduction);
  if (Number.isFinite(dr) && dr !== 0) {
    changes.push({ key: 'damageReduction', text: `Flat DR ${signed(dr)}` });
  }

  for (const [key, value] of Object.entries(effects)) {
    const normal = key.replace(/_/g, '').toLowerCase();
    if (HANDLED_EFFECT_KEYS.has(normal) || !Number.isFinite(Number(value)) || Number(value) === 0) continue;
    changes.push({ key, text: `${labelForEffect(key)} ${signed(Number(value))}` });
  }

  if (isPeriodicTick(record) || isChanneledTick(record) || record.overTimeFormula) {
    const kind = record.overTimeType === 'healing' ? 'Healing' : 'Damage';
    const element = record.overTimeElement ? ` ${record.overTimeElement}` : '';
    const formula = record.overTimeFormula ? ` ${record.overTimeFormula}` : '';
    changes.push({ key: 'tick', text: `${kind}${element}${formula} per tick` });
  }

  return changes;
}

/**
 * The actual boundary this instance expires on, plus the remaining occurrence count from the
 * authenticated schedule. After a turn advance the same record yields the advanced text; after a
 * reload the schedule is read from the restored effect lifecycle, not from a local counter.
 */
export function conditionTiming(record, combat) {
  if (!record) return null;
  // HUD rows add display-only keys (icons, labels, context-menu IDs). Keep the exact committed
  // instance for the schedule lookup so those keys cannot make the record look unscheduled.
  const timingRecord = record.__conditionRecord || record;
  const schedule = scheduleFor(timingRecord, combat);
  const progressInfo = schedule ? progress(timingRecord, combat) : null;
  const label = expiryLabel(timingRecord, combat);
  const anchor = isCasterAnchored(timingRecord) ? 'caster' : 'target';

  if (schedule && progressInfo) {
    const boundary = schedule.boundary === 'start' ? 'start' : 'end';
    const total = progressInfo.total;
    const expiry = total > 1
      ? `Expires at the ${boundary} of the ${anchor}'s ${ordinal(total)} upcoming turn (boundary ${progressInfo.finalSequence})`
      : `Expires at the ${boundary} of the ${anchor}'s next turn (boundary ${progressInfo.finalSequence})`;
    const unit = boundary === 'start'
      ? (progressInfo.remaining === 1 ? 'start' : 'starts')
      : (progressInfo.remaining === 1 ? 'end' : 'ends');
    const advanced = total > 1
      ? `${progressInfo.remaining} of ${total} ${anchor}-turn ${unit} remaining`
        + (progressInfo.nextSequence !== null ? ` · next at boundary ${progressInfo.nextSequence}` : '')
      : '';
    return {
      state: 'scheduled',
      text: expiry,
      detail: advanced,
      label,
      boundary,
      anchor,
      total,
      remaining: progressInfo.remaining,
      nextSequence: progressInfo.nextSequence,
      finalSequence: progressInfo.finalSequence,
      clockSequence: progressInfo.clockSequence
    };
  }

  const text = label || record.effectSummary || 'Timing unavailable';
  const manual = record.sharedTiming === 'manual' || record.durationType === 'manual';
  return { state: manual ? 'manual' : 'unavailable', text, detail: '', label: text };
}

/** Combined display payload used by token tooltips and the ongoing-effects projection. */
export function conditionDetail(record, { token = null, creatures = [], combat = null } = {}) {
  if (!record) return null;
  return {
    changes: conditionChanges(record, token, creatures),
    timing: conditionTiming(record, combat),
    summary: typeof record.effectSummary === 'string' ? record.effectSummary : ''
  };
}
