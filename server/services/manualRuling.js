/**
 * Narrowly GM-only reusable manual ruling service.
 *
 * Supports one bound caster, optional AP/mana costs (spent temporary-first),
 * and one bound target receiving explicit damage or healing.
 * Validates the full ruling against authoritative room state before applying
 * anything, then commits costs and effect atomically through actors.finishStage.
 */
const actors = require('./actorConsequences');
const payments = require('./spellPayments');
const roomCheckpoint = require('./roomCheckpoint');
const conditionProfile = require('../shared/services/sharedConditionProfile');

const VERSION = 1;
const CAPABILITY = 'gm-manual-ruling:v1';
const EFFECT_KINDS = Object.freeze(['damage', 'healing']);
const REQUEST_KEYS = Object.freeze([
  'version', 'roomId', 'commandId', 'actionEpoch', 'baseCommitSequence',
  'noticeId', 'actionName', 'caster', 'costs', 'target', 'effect', 'note'
]);
const ACTOR_INPUT_KEYS = Object.freeze(['ref', 'expectedRevision']);
const COST_KEYS = Object.freeze(['ap', 'mana']);
const EFFECT_KEYS = Object.freeze(['kind', 'amount']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 16 * 1024;
const MAX_AP_COST = 1000;
const MAX_MANA_COST = 100000;
const MAX_EFFECT_AMOUNT = 100000;

function fail(code, message = code, details = null) {
  const error = new Error(message);
  error.code = code;
  if (details && typeof details === 'object') {
    error.details = details;
  }
  throw error;
}

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const str = (value, max = 200) => typeof value === 'string' && value.length > 0 && value.length <= max;
const intRange = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

function validPool(pool) {
  if (!pool || ![pool.current, pool.temp, pool.max].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0) || pool.current > pool.max) {
    fail('invalid_resources');
  }
  return pool;
}

function writePool(token, kind, pool, values) {
  const [stateKey, pcKey, tempKey] = actors.POOLS[pool];
  if (kind === 'character') {
    token.character[pcKey].current = values.current;
    token.character[tempKey] = values.temp;
  } else {
    token.state[stateKey] = values.current;
    token.state[tempKey] = values.temp;
  }
}

function validateActorInput(input, roomId) {
  if (!isPlainObject(input) || Object.keys(input).some(key => !ACTOR_INPUT_KEYS.includes(key))) {
    fail('invalid_ruling');
  }
  if (!isPlainObject(input.ref)) {
    fail('invalid_ruling');
  }
  actors.validateRef(input.ref);
  if (input.ref.roomId !== roomId || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
    fail('invalid_ruling');
  }
}

function validate(request) {
  if (!isPlainObject(request) || Object.keys(request).some(key => !REQUEST_KEYS.includes(key))) {
    fail('invalid_ruling');
  }
  if (request.version !== VERSION || !str(request.roomId) || !UUID.test(request.commandId || '') ||
      !str(request.actionEpoch) || !Number.isSafeInteger(request.baseCommitSequence) || request.baseCommitSequence < 0 ||
      actors.bytes(request) > MAX_BYTES) {
    fail('invalid_ruling');
  }
  if (request.noticeId !== undefined && request.noticeId !== null) {
    if (typeof request.noticeId !== 'string' || !request.noticeId.trim() || request.noticeId.length > 128) {
      fail('invalid_ruling');
    }
  }
  if (typeof request.actionName !== 'string' || !request.actionName.trim() || request.actionName.length > 120) {
    fail('invalid_ruling');
  }
  if (request.note !== undefined && request.note !== null) {
    if (typeof request.note !== 'string' || request.note.length > 500) {
      fail('invalid_ruling');
    }
  }
  validateActorInput(request.caster, request.roomId);
  validateActorInput(request.target, request.roomId);
  if (actors.hash(request.caster.ref) === actors.hash(request.target.ref) &&
      request.caster.expectedRevision !== request.target.expectedRevision) {
    fail('invalid_ruling');
  }
  if (!isPlainObject(request.costs) || Object.keys(request.costs).some(key => !COST_KEYS.includes(key))) {
    fail('invalid_ruling');
  }
  if (!intRange(request.costs.ap, 0, MAX_AP_COST) || !intRange(request.costs.mana, 0, MAX_MANA_COST)) {
    fail('invalid_ruling');
  }
  if (!isPlainObject(request.effect) || Object.keys(request.effect).some(key => !EFFECT_KEYS.includes(key))) {
    fail('invalid_ruling');
  }
  if (!EFFECT_KINDS.includes(request.effect.kind) || !intRange(request.effect.amount, 0, MAX_EFFECT_AMOUNT)) {
    fail('invalid_ruling');
  }
  if (request.costs.ap === 0 && request.costs.mana === 0 && request.effect.amount === 0) {
    fail('invalid_ruling', 'Enter at least one AP/mana cost or a non-zero damage/healing result.');
  }
}

function findReceiptForNotice(room, noticeId) {
  if (typeof noticeId !== 'string' || !noticeId.trim()) {
    return null;
  }
  const needle = noticeId.trim();
  const prior = actors.ledger(room);
  return prior.receipts.find(receipt => {
    if (receipt?.adjudication?.definitionId !== CAPABILITY) {
      return false;
    }
    try {
      const parsed = JSON.parse(receipt.adjudication.chosenResult || '{}');
      return parsed.noticeId === needle;
    } catch (_) {
      return false;
    }
  }) || null;
}

function stage(room, player, uid, request, confirmedRevision) {
  validate(request);
  if (!player || player.isGM !== true) {
    fail('forbidden');
  }
  if (request.roomId !== room.id) {
    fail('invalid_ruling');
  }

  const prior = actors.ledger(room);
  if (request.actionEpoch !== actors.epoch(room)) {
    fail('outcome_unknown');
  }
  if (request.baseCommitSequence < prior.replayFloor) {
    fail('retry_window_expired');
  }
  if (request.baseCommitSequence > prior.commitSequence) {
    fail('invalid_ruling');
  }

  const validated = roomCheckpoint.canonicalize(room.gameState, 'gameState');
  if (validated.error) {
    fail('CHECKPOINT_INVALID', validated.error);
  }

  const existingForNotice = findReceiptForNotice(room, request.noticeId);
  if (existingForNotice) {
    fail('ruling_already_recorded', 'A ruling has already been recorded for this manual notice.', {
      existingCommandId: existingForNotice.commandId
    });
  }

  const selfTarget = actors.hash(request.caster.ref) === actors.hash(request.target.ref);
  const casterResolved = actors.locate(room, request.caster.ref);
  if (casterResolved.contract.revision !== request.caster.expectedRevision) {
    fail('stale_actor_revision');
  }
  if (!Number.isSafeInteger(request.caster.expectedRevision + 1)) {
    fail('revision_exhausted');
  }

  const targetResolved = selfTarget ? casterResolved : actors.locate(room, request.target.ref);
  if (!selfTarget && targetResolved.contract.revision !== request.target.expectedRevision) {
    fail('stale_actor_revision');
  }
  if (!selfTarget && !Number.isSafeInteger(request.target.expectedRevision + 1)) {
    fail('revision_exhausted');
  }

  const casterPools = actors.resources(casterResolved.token, request.caster.ref.kind);
  const nextCosts = {};
  for (const [pool, cost] of [['ap', request.costs.ap], ['mana', request.costs.mana]]) {
    if (cost <= 0) {
      continue;
    }
    const p = validPool(casterPools[pool]);
    if (cost > p.current + p.temp) {
      fail('insufficient_resources',
        `Insufficient ${pool === 'ap' ? 'AP' : 'mana'}: requires ${cost}, available ${p.current + p.temp}.`,
        { pool, required: cost, available: p.current + p.temp, current: p.current, temp: p.temp });
    }
    nextCosts[pool] = payments.tempFirst(p.current, p.temp, cost);
  }

  const targetPools = actors.resources(targetResolved.token, request.target.ref.kind);
  const beforeHp = validPool(targetPools.hp);
  let nextHp;
  let effectDetail;
  let hpLostTotal = 0;
  if (request.effect.kind === 'damage') {
    const absorbed = Math.min(beforeHp.temp, request.effect.amount);
    const hpDamage = Math.min(beforeHp.current, request.effect.amount - absorbed);
    nextHp = { current: beforeHp.current - hpDamage, temp: beforeHp.temp - absorbed };
    hpLostTotal = absorbed + hpDamage;
    effectDetail = { kind: 'damage', amount: request.effect.amount, absorbed, hpDamage };
  } else {
    const nextCurrent = Math.min(beforeHp.max, beforeHp.current + request.effect.amount);
    const actualHealing = nextCurrent - beforeHp.current;
    nextHp = { current: nextCurrent, temp: beforeHp.temp };
    effectDetail = { kind: 'healing', amount: request.effect.amount, actualHealing };
  }

  const next = actors.clone(room.gameState);
  const casterToken = next.maps[request.caster.ref.mapId][casterResolved.field][request.caster.ref.tokenId];
  const targetToken = selfTarget
    ? casterToken
    : next.maps[request.target.ref.mapId][targetResolved.field][request.target.ref.tokenId];

  for (const [pool, values] of Object.entries(nextCosts)) {
    writePool(casterToken, request.caster.ref.kind, pool, values);
  }
  writePool(targetToken, request.target.ref.kind, 'hp', nextHp);

  casterToken.state.actorContract.revision += 1;
  if (!selfTarget) {
    targetToken.state.actorContract.revision += 1;
  }

  const entries = [
    {
      ref: actors.clone(request.caster.ref),
      beforeRevision: request.caster.expectedRevision,
      afterRevision: request.caster.expectedRevision + 1,
      finalResources: actors.resources(casterToken, request.caster.ref.kind),
      conditions: actors.clone(casterToken.state?.conditions || [])
    }
  ];
  if (!selfTarget) {
    entries.push({
      ref: actors.clone(request.target.ref),
      beforeRevision: request.target.expectedRevision,
      afterRevision: request.target.expectedRevision + 1,
      finalResources: actors.resources(targetToken, request.target.ref.kind),
      conditions: actors.clone(targetToken.state?.conditions || [])
    });
  }

  const concentrationChecks = [];
  if (hpLostTotal > 0) {
    const seenIds = new Set();
    for (const map of Object.values(next.maps || {})) {
      for (const field of ['tokens', 'characterTokens']) {
        for (const tok of Object.values(map?.[field] || {})) {
          for (const cond of Array.isArray(tok?.state?.conditions) ? tok.state.conditions : []) {
            if (!conditionProfile.isChanneledTick(cond) || seenIds.has(cond.recordId)) {
              continue;
            }
            if (!conditionProfile.sameRef(request.target.ref, cond.sourceActor)) {
              continue;
            }
            seenIds.add(cond.recordId);
            concentrationChecks.push({
              caster: actors.clone(request.target.ref),
              target: actors.clone(cond.target),
              recordId: cond.recordId,
              spellName: cond.name,
              damageTaken: hpLostTotal,
              concentrationDC: cond.concentrationDC !== undefined ? cond.concentrationDC : null,
              dcType: cond.dcType !== undefined ? cond.dcType : null,
              resolution: 'gm_manual'
            });
          }
        }
      }
    }
  }

  const trimmedNote = typeof request.note === 'string' && request.note.trim() ? request.note.trim() : null;
  const trimmedNoticeId = typeof request.noticeId === 'string' && request.noticeId.trim() ? request.noticeId.trim() : null;
  const chosenPayload = {
    capability: CAPABILITY,
    noticeId: trimmedNoticeId,
    actionName: request.actionName.trim(),
    costs: { ap: request.costs.ap, mana: request.costs.mana },
    effect: effectDetail,
    ...(trimmedNote ? { note: trimmedNote } : {}),
    gmConfirmed: true
  };

  const command = {
    version: VERSION,
    roomId: request.roomId,
    commandId: request.commandId,
    actionEpoch: request.actionEpoch,
    baseCommitSequence: request.baseCommitSequence,
    source: actors.clone(request.caster.ref),
    target: actors.clone(request.target.ref),
    adjudication: {
      definitionId: CAPABILITY,
      definitionVersionOrHash: CAPABILITY,
      chosenResult: JSON.stringify(chosenPayload),
      finalAmount: request.effect.amount,
      ...(trimmedNote ? { adjustmentReason: trimmedNote } : {})
    }
  };

  const staged = actors.finishStage(
    room,
    uid,
    command,
    { kind: 'gm-manual-ruling', authorizerUid: uid },
    confirmedRevision,
    next,
    entries,
    null,
    null,
    concentrationChecks.length ? { concentrationChecks } : null
  );
  staged.receipt.contentHash = actors.hash(request);
  return staged;
}

function publicChosenResult(receipt) {
  const raw = JSON.parse(receipt.adjudication.chosenResult);
  if (!raw || raw.capability !== CAPABILITY || typeof raw.actionName !== 'string' || !isPlainObject(raw.costs) || !isPlainObject(raw.effect)) {
    throw new Error('invalid_manual_ruling_receipt');
  }
  const safeEffect = {
    kind: raw.effect.kind,
    amount: raw.effect.amount
  };
  if (raw.effect.kind === 'damage') {
    if (Number.isSafeInteger(raw.effect.absorbed)) {
      safeEffect.absorbed = raw.effect.absorbed;
    }
    if (Number.isSafeInteger(raw.effect.hpDamage)) {
      safeEffect.hpDamage = raw.effect.hpDamage;
    }
  } else if (raw.effect.kind === 'healing' && Number.isSafeInteger(raw.effect.actualHealing)) {
    safeEffect.actualHealing = raw.effect.actualHealing;
  }
  const safe = {
    capability: CAPABILITY,
    noticeId: typeof raw.noticeId === 'string' ? raw.noticeId : null,
    actionName: raw.actionName,
    costs: { ap: raw.costs.ap, mana: raw.costs.mana },
    effect: safeEffect,
    ...(typeof raw.note === 'string' && raw.note ? { note: raw.note } : {}),
    gmConfirmed: raw.gmConfirmed === true
  };
  return JSON.stringify(safe);
}

module.exports = {
  VERSION,
  CAPABILITY,
  EFFECT_KINDS,
  REQUEST_KEYS,
  MAX_BYTES,
  validate,
  stage,
  publicChosenResult
};
