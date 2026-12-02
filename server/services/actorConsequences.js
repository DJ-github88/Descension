/** Frozen P7: exact token attachments, final common pools, individual records.
 * No class economics, rolls, targeting rules, shared clocks or entity registry.
 */
const crypto = require('crypto');
const checkpoint = require('./roomCheckpoint');
const own = (record, key) => !!record && Object.prototype.hasOwnProperty.call(record, key);
const clone = value => JSON.parse(JSON.stringify(value));
const fail = (code, message = code, details = null) => { const error = new Error(message); error.code = code; if (details && typeof details === 'object') {error.details = details;} throw error; };
const string = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const keys = (record, allowed) => {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(record)) || Object.keys(record).some(key => !allowed.includes(key))) {fail('invalid_consequence');}
};
const hash = value => checkpoint.canonicalHash(value);
const POOLS = { hp: ['currentHp', 'health', 'tempHealth', 'maxHp'], mana: ['currentMana', 'mana', 'tempMana', 'maxMana'], ap: ['currentActionPoints', 'actionPoints', 'tempActionPoints', 'maxAP'] };
const MODIFIERS = ['strength', 'agility', 'constitution', 'intelligence', 'spirit', 'charisma', 'armor', 'damageReduction', 'movementSpeed', 'healthRegen', 'manaRegen', 'maxHp', 'maxMana', 'maxAP', 'attackBonus', 'damageBonus', 'saveBonus'];
const CONDITION_FIELDS = ['version', 'id', 'recordId', 'conditionKey', 'originalName', 'name', 'type', 'kind', 'target', 'targetId', 'targetType', 'source', 'sourceActor', 'sourceEntityId', 'effectOrigin', 'isMagical', 'icon', 'color', 'description', 'effectSummary', 'effects', 'duration', 'durationType', 'durationValue', 'remainingRounds', 'startTime', 'endTime', 'stackable', 'hasOverTimeEffect', 'overTimeType', 'overTimeFormula', 'overTimeElement', 'tickFrequency', 'tickFrequencyValue', 'tickFrequencyUnit', 'clockBoundary', 'sharedTiming'];
const CHANNELED_CONDITION_FIELDS = ['channelRangeFeet', 'channelInterruptible', 'channelMovementAllowed', 'channelBreakEffect', 'channelTickFormulas', 'concentrationDC', 'dcType'];
const REF_KEYS = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];
const MAX_STANDARD_ACTORS = 2;
const MAX_AREA_TARGETS = 8;
const MAX_AREA_ACTORS = 9;
const PROTECTED = new Set(['triggerLedger', 'passiveLedger', 'placedEffectLedger', 'authoredCooldowns', 'authoredSpellRegistry', 'effectLifecycle', 'actorContract', 'actorConsequences', 'privateHoldings', 'classPayment', 'equipmentBlocking','health', 'mana', 'actionPoints', 'currentHp', 'currentMana', 'currentActionPoints', 'tempHealth', 'tempMana', 'tempActionPoints', 'hp', 'maxHp', 'maxMana', 'maxAP', 'maxActionPoints', 'conditions', 'buffs', 'debuffs', 'finalResources', 'expectedRevision']);
const runtimeEpochs = new WeakMap();

function epoch(room) {
  const token = room.authorityToken;
  const identity = token ? `${token.authorityInstanceId}:${token.authorityGeneration}` : 'local';
  let current = runtimeEpochs.get(room);
  if (!current || current.identity !== identity) {
    current = { identity, id: crypto.randomUUID() };
    runtimeEpochs.set(room, current);
  }
  return current.id;
}
function ledger(room) {
  const stored = room.gameState.actorConsequences;
  if (stored && stored.version !== 1) {fail('unsupported_actor_contract');}
  if (stored && (!integer(stored.commitSequence) || !integer(stored.replayFloor) || stored.replayFloor > stored.commitSequence ||
    !Array.isArray(stored.receipts) || stored.receipts.length > 256 || bytes(stored.receipts) > 512 * 1024)) {fail('unsupported_actor_contract');}
  return stored || { version: 1, admissionEpoch: epoch(room), commitSequence: 0, replayFloor: 0, receipts: [] };
}
function validateRef(ref, incarnation = true) {
  keys(ref, REF_KEYS);
  if (!['creature', 'character'].includes(ref.kind) || !['roomId', 'mapId', 'tokenId'].every(key => string(ref[key])) ||
    (incarnation && !string(ref.instanceId))) {fail('invalid_consequence');}
  if (['player', 'current-player', 'local_player', 'local-player'].includes(ref.tokenId)) {fail('actor_binding_conflict');}
  if (ref.kind === 'character' && (!string(ref.ownerUid) || !string(ref.characterId))) {fail('actor_binding_conflict');}
  if (ref.kind === 'creature' && (own(ref, 'ownerUid') || own(ref, 'characterId'))) {fail('actor_binding_conflict');}
}
function refFor(contract) {
  return Object.fromEntries(REF_KEYS.filter(key => contract[key] !== undefined).map(key => [key, contract[key]]));
}
function locate(room, ref, requireBound = true, allowInactive = false) {
  validateRef(ref, requireBound);
  if (ref.roomId !== room.id || !own(room.gameState.maps, ref.mapId)) {fail('actor_not_found');}
  const map = room.gameState.maps[ref.mapId];
  let field = ref.kind === 'character' ? 'characterTokens' : 'tokens';
  if (!requireBound && ref.kind === 'creature') {
    if (own(map.tokens, ref.tokenId) && own(map.creatures, ref.tokenId) && hash(map.tokens[ref.tokenId]) !== hash(map.creatures[ref.tokenId])) {fail('legacy_reconciliation_required');}
    if (!own(map.tokens, ref.tokenId) && own(map.creatures, ref.tokenId)) {field = 'creatures';}
  }
  if (!own(map[field], ref.tokenId)) {fail('actor_not_found');}
  const token = map[field][ref.tokenId];
  if (!requireBound) {return { map, field, token };}
  const contract = token.state?.actorContract;
  if (contract && contract.version !== 1) {fail('unsupported_actor_contract');}
  if (!contract) {fail('binding_required');}
  if (hash(refFor(contract)) !== hash(ref)) {fail('actor_binding_conflict');}
  if (ref.kind === 'character' && ((!allowInactive && !contract.primary) || token.ownerUserId !== ref.ownerUid || token.character?.id !== ref.characterId)) {fail('secondary_attachment');}
  return { map, field, token, contract };
}
function permitted(room, player, uid, ref, token) {
  // P4's exact scoped delegate check; never use legacy session ownership for P7.
  if (player.isGM) {return true;}
  if (uid && token.ownerUserId === uid && (ref.kind !== 'character' || ref.ownerUid === uid)) {return true;}
  return require('../handlers/tokenHandlers').resolveTokenAuthority(room, player, ref.tokenId,
    { ...token, ownerUserId: token.ownerUserId || '__unowned__' }, ref.mapId, uid) === 'delegate';
}
function resources(token, kind) {
  const out = {};
  for (const [pool, [stateKey, pcKey, tempKey, maxKey]] of Object.entries(POOLS)) {
    const values = kind === 'character' ? token.character : token.state;
    const current = kind === 'character' ? values?.[pcKey]?.current : values?.[stateKey];
    const max = kind === 'character' ? values?.[pcKey]?.max : (values?.[maxKey] ?? token.stats?.[maxKey] ?? token.creature?.stats?.[maxKey] ?? (pool === 'ap' ? token.stats?.maxActionPoints : undefined));
    out[pool] = { current, temp: values?.[tempKey] ?? 0, max };
  }
  return out;
}
function assertCanAct(room, ref) {
  if (require('../shared/services/sharedConditionProfile').holdsStunned(locate(room, ref).token)) {
    fail('actor_stunned', 'Stunned: no actions or reactions. Retain this command and roll; GM removes each source instance before revalidation.');
  }
}
function assertCanMove(token, player, updates) {
  if (!player?.isGM && require('../shared/services/sharedConditionProfile').holdsStunned(token) &&
      (!updates || ['position', 'gridPosition', 'x', 'y'].some(k => own(updates, k)))) {
    fail('actor_stunned', 'Stunned: no voluntary movement. Forced movement, teleportation and corrections require GM adjudication/repositioning.');
  }
}
function validateRecord(record, ref) {
  const sharedProfile = require('../shared/services/sharedConditionProfile');
  const channeledOrigin = record?.effectOrigin === sharedProfile.CHANNELED.origin;
  keys(record, [...CONDITION_FIELDS, 'authoredDuration', 'effectDefinition', 'clockOccurrences', ...(channeledOrigin ? CHANNELED_CONDITION_FIELDS : [])]);
  if (record.version !== 1 || !string(record.id) || record.id !== record.recordId || !string(record.name) ||
    typeof record.originalName !== 'string' || !record.originalName.trim() || typeof record.source !== 'string' || !record.source.trim() ||
     !['buff', 'debuff', 'marker'].includes(record.type) || !['effect', 'marker', 'legacy-manual'].includes(record.kind) ||
     hash(record.target) !== hash(ref) || record.targetId !== ref.tokenId || record.targetType !== ref.kind ||
     record.sharedTiming !== 'manual' || !['rounds', 'minutes', 'hours', 'seconds', 'manual'].includes(record.durationType)) {fail('invalid_condition');}
  for (const [key, value] of Object.entries(record)) {
    if (['target', 'sourceActor', 'effects', 'channelTickFormulas'].includes(key)) {continue;}
    if (value !== null && !['number', 'string', 'boolean'].includes(typeof value)) {fail('invalid_condition');}
    if (typeof value === 'number' && !Number.isFinite(value)) {fail('invalid_condition');}
  }
  if (own(record, 'channelTickFormulas') && (!channeledOrigin || !Array.isArray(record.channelTickFormulas) ||
      record.channelTickFormulas.length < 1 || record.channelTickFormulas.length > sharedProfile.MAX_OCCURRENCES ||
      record.channelTickFormulas.some(f => typeof f !== 'string' || !sharedProfile.validTickFormula(f)))) {fail('invalid_condition');}
  for (const key of ['isMagical', 'stackable', 'hasOverTimeEffect']) {
    if (own(record, key) && typeof record[key] !== 'boolean') {fail('invalid_condition');}
  }
  // A11 review note 1: the effect identity exists only on validated authored movement (or attribute-family / flat-DR / periodic) records.
  if (own(record, 'effectDefinition') && !(record.effectOrigin === require('../shared/services/sharedConditionProfile').MOVEMENT.origin &&
      require('../shared/services/sharedConditionProfile').isMovementModifier(record)) && !(record.effectOrigin === require('../shared/services/sharedConditionProfile').ATTRIBUTE.origin &&
      require('../shared/services/sharedConditionProfile').isAttributeModifier(record)) && !(record.effectOrigin === require('../shared/services/sharedConditionProfile').DAMAGE_REDUCTION.origin &&
      require('../shared/services/sharedConditionProfile').isDamageReductionModifier(record)) && !(record.effectOrigin === require('../shared/services/sharedConditionProfile').PERIODIC.origin &&
      require('../shared/services/sharedConditionProfile').isPeriodicTick(record)) && !(record.effectOrigin === require('../shared/services/sharedConditionProfile').CHANNELED.origin &&
      require('../shared/services/sharedConditionProfile').isChanneledTick(record))) {fail('invalid_condition');}
  // M2A: the explicit occurrence count exists only on validated authored records with a counted structured boundary.
  if (own(record, 'clockOccurrences') && (!require('../shared/services/sharedConditionProfile').validOccurrences(record.clockOccurrences) ||
      !require('../shared/services/sharedConditionProfile').isCountedTiming(record.clockBoundary) || !require('../shared/services/sharedConditionProfile').structuredBoundary(record))) {fail('invalid_condition');}
  for (const key of ['duration', 'durationValue', 'remainingRounds', 'startTime', 'endTime', 'tickFrequencyValue']) {
    if (own(record, key) && (typeof record[key] !== 'number' || !Number.isFinite(record[key]))) {fail('invalid_condition');}
  }
  for (const key of ['source', 'sourceEntityId', 'effectOrigin', 'originalName', 'conditionKey', 'icon', 'color', 'description', 'effectSummary', 'overTimeType', 'overTimeFormula', 'overTimeElement', 'tickFrequency', 'tickFrequencyUnit', 'clockBoundary']) {
    if (own(record, key) && typeof record[key] !== 'string') {fail('invalid_condition');}
  }
  if (record.sourceActor) {validateRef(record.sourceActor);}
  if (record.effects) {
    keys(record.effects, MODIFIERS);
    if (Object.values(record.effects).some(value => typeof value !== 'number' || !Number.isFinite(value))) {fail('invalid_condition');}
  }
  if (record.durationType === 'rounds' && (!integer(record.remainingRounds) || !integer(record.durationValue))) {fail('invalid_condition');}
  if (!['rounds', 'manual'].includes(record.durationType) && (!Number.isFinite(record.startTime) || !Number.isFinite(record.endTime) || record.endTime < record.startTime)) {fail('invalid_condition');}
  return clone(record);
}
function validateCommand(command, route = null) {
  keys(command, ['version', 'roomId', 'commandId', 'actionEpoch', 'baseCommitSequence', 'source', 'target', 'targets', 'actors', 'adjudication', 'approval']);
  if (command.version !== 1 || !string(command.roomId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(command.commandId || '') || !string(command.actionEpoch) || !integer(command.baseCommitSequence) ||
    !Array.isArray(command.actors) || command.actors.length < 1 || bytes(command) > 65536 || !hash(command)) {fail('invalid_consequence');}
  const hasAreaTargets = command.targets !== undefined;
  if (hasAreaTargets) {
    if (command.target !== undefined || !command.source || !command.approval || !command.adjudication || !Array.isArray(command.targets) || command.targets.length < 1) {fail('invalid_consequence');}
    if (command.targets.length > MAX_AREA_TARGETS || command.actors.length > MAX_AREA_ACTORS) {
      fail('area_target_capacity_exceeded', 'Technical limit of 8 creature targets (9 actors including source) exceeded; do not truncate.');
    }
    // B33: a two-target split cast may include one allied player character in the healing slot only.
    const twoTargetSplit = command.targets.length === 2 && String(command.adjudication.definitionVersionOrHash || '').startsWith('authored-two-target:v1/');
    validateRef(command.source);
    if (command.source.roomId !== command.roomId) {fail('invalid_consequence');}
    const seenTargets = new Set();
    for (let index = 0; index < command.targets.length; index += 1) {
      const targetRef = command.targets[index];
      validateRef(targetRef);
      if (hash(targetRef) === hash(command.source)) {fail('source_in_targets');}
      if (targetRef.kind !== 'creature' && !(twoTargetSplit && index === 1 && targetRef.kind === 'character')) {fail('unsupported_area_target_kind');}
      if (targetRef.roomId !== command.roomId || targetRef.mapId !== command.source.mapId) {fail('cross_map_area_target');}
      const th = hash(targetRef);
      if (seenTargets.has(th)) {fail('duplicate_target_actor');}
      seenTargets.add(th);
    }
    if (command.actors.length !== 1 + command.targets.length) {fail('invalid_consequence');}
  } else if (command.actors.length > MAX_STANDARD_ACTORS) {
    fail('invalid_consequence');
  }
  const seen = new Set();
  let operations = 0;
  for (const actor of command.actors) {
    keys(actor, ['ref', 'expectedRevision', 'finalResources', 'conditions', 'classPayment', 'blockingDeclaration', 'equipmentWear']);
    validateRef(actor.ref);
    if (actor.ref.roomId !== command.roomId || !integer(actor.expectedRevision) || seen.has(hash(actor.ref))) {fail('invalid_consequence');}
    seen.add(hash(actor.ref));
    if (actor.finalResources) {
      keys(actor.finalResources, Object.keys(POOLS));
      for (const values of Object.values(actor.finalResources)) {
        keys(values, ['current', 'temp']);
        if (![values.current, values.temp].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) {fail('invalid_resources');}
      }
    }
    if (actor.conditions) {
      if (!Array.isArray(actor.conditions)) {fail('invalid_condition');}
      operations += actor.conditions.length;
      for (const operation of actor.conditions) {
        keys(operation, ['op', 'recordId', 'record']);
        if (!['add', 'remove', 'update'].includes(operation.op) || !string(operation.recordId)) {fail('invalid_condition');}
        if (operation.op !== 'remove' && (operation.record?.id !== operation.recordId || !validateRecord(operation.record, actor.ref))) {fail('invalid_condition');}
        if (operation.op === 'remove' && operation.record !== undefined) {fail('invalid_condition');}
      }
    }
    if (actor.classPayment !== undefined) {
      // P9/A34 named source-owned payment adapter: typed shapes only, never class math here.
      if (actor.ref.kind !== 'character') {fail('invalid_class_payment');}
      require('./spellPayments').validateEntry(actor.classPayment);
      if (actor.classPayment.mode === 'spell' && !command.approval) {fail('approval_required');}
      if (['sync', 'event', 'recovery'].includes(actor.classPayment.mode) && (command.actors.length !== 1 || command.approval)) {fail('invalid_class_payment');}
    }
    // P12B typed equipment adapter (frozen revision 4 §3): owner declaration or approval-bound wear.
    if (actor.blockingDeclaration !== undefined) {
      if (actor.ref.kind !== 'character' || command.actors.length !== 1 || command.approval) {fail('invalid_blocking_declaration');}
      require('./blockApprovals').validateDeclarationEntry(actor.blockingDeclaration);
    }
    if (actor.equipmentWear !== undefined) {
      if (actor.ref.kind !== 'character' || !command.approval) {fail('invalid_equipment_wear');}
      require('./blockApprovals').validateWearEntry(actor.equipmentWear);
    }
    if (!Object.keys(actor.finalResources || {}).length && !actor.conditions?.length && !actor.classPayment && !actor.blockingDeclaration && !actor.equipmentWear) {fail('invalid_consequence');}
  }
  if (operations > 32) {fail('condition_operation_limit');}
  if (hasAreaTargets) {
    if (hash(command.actors[0].ref) !== hash(command.source)) {fail('approval_mismatch');}
    for (let i = 0; i < command.targets.length; i++) {
      if (hash(command.actors[i + 1].ref) !== hash(command.targets[i])) {fail('approval_mismatch');}
    }
  } else {
    for (const role of ['source', 'target']) {
      const allowExternalSource = role === 'source' && route === PASSIVE_TRIGGER_STAGE && command.source?.roomId === command.roomId;
      if (command[role] && ((!allowExternalSource && !seen.has(hash(command[role]))) || !validateRefOrTrue(command[role]))) {fail('invalid_consequence');}
    }
    if (command.actors.length === 2 && (!command.source || !command.target)) {fail('invalid_consequence');}
  }
  if (command.adjudication) {
    keys(command.adjudication, ['definitionId', 'definitionVersionOrHash', 'chosenResult', 'finalAmount', 'adjustmentReason']);
    if (Object.values(command.adjudication).some(value => !['string', 'number'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value)))) {fail('invalid_consequence');}
    if ((typeof command.adjudication.chosenResult === 'string' && command.adjudication.chosenResult.length > 8192) ||
      (typeof command.adjudication.adjustmentReason === 'string' && command.adjudication.adjustmentReason.length > 2000)) {fail('invalid_adjudication');}
  }
  if (command.approval !== undefined) {
    keys(command.approval, ['approvalId', 'contentHash']);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(command.approval.approvalId || '') || !/^[0-9a-f]{64}$/.test(command.approval.contentHash || '') ||
      !command.source || (!command.target && !hasAreaTargets) || !command.adjudication) {fail('invalid_consequence');}
  }
  return command;
}
function validateRefOrTrue(ref) {validateRef(ref); return true;}
function knownReceipt(room, uid, command) {
  const found = ledger(room).receipts.find(receipt => receipt.submitterUid === uid && receipt.commandId === command.commandId);
  if (found && found.contentHash !== hash(command)) {fail('command_id_conflict');}
  return found || null;
}
function publicCondition(record) {
  if (!record || typeof record !== 'object') {return null;}
  const out = {};
  const channeledOrigin = record.effectOrigin === require('../shared/services/sharedConditionProfile').CHANNELED.origin;
  for (const key of [...CONDITION_FIELDS, 'authoredDuration', 'effectDefinition', 'clockOccurrences', ...(channeledOrigin ? CHANNELED_CONDITION_FIELDS : [])]) {
    if (!own(record, key)) {continue;}
    const value = record[key];
    if (key === 'target' || key === 'sourceActor') {
      try {validateRef(value); out[key] = clone(value);} catch (_) { /* private/unknown identity is not projected */ }
    } else if (key === 'effects') {
      out.effects = Object.fromEntries(MODIFIERS.filter(mod => typeof value?.[mod] === 'number' && Number.isFinite(value[mod])).map(mod => [mod, value[mod]]));
    } else if (key === 'channelTickFormulas') {
      if (Array.isArray(value) && value.every(f => typeof f === 'string')) {out.channelTickFormulas = clone(value);}
    } else if (key === 'icon') {
      const icon = require('./roomAccessService').projectAssetReference(value);
      if (icon) {out.icon = icon;}
    } else if (value === null || ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value))) {out[key] = value;}
  }
  if (record.target?.kind === 'character' && String(record.sourceEntityId || '').startsWith('authored-condition:')) delete out.sourceActor;
  // M3A: an authored effect on a player character hides its concealed source and ability identity exactly as A9 does.
  // The public record stays a valid canonical record (the browser rebuilds it without either field to read the speed).
  if (record.target?.kind === 'character' && String(record.sourceEntityId || '').startsWith('authored-effect:')) { delete out.sourceActor; delete out.effectDefinition; }
  return out;
}
function publicContract(contract) {
  if (!contract || contract.version !== 1) {return null;}
  try {validateRef(refFor(contract));} catch (_) {return { version: 1, readOnly: true };}
  if (!integer(contract.revision)) {return { version: 1, readOnly: true };}
  return { version: 1, ...refFor(contract), revision: contract.revision, ...(contract.kind === 'character' ? { primary: contract.primary === true } : {}) };
}
function publicReceipt(receipt) {
  if (!receipt || receipt.version !== 1 || !Array.isArray(receipt.actors)) {return { version: receipt?.version ?? null, readOnly: true };}
  const fields = ['version', 'roomId', 'commandId', 'submitterUid', 'contentHash', 'admissionEpoch', 'commitSequence', 'checkpointRevision', 'acceptedAt'];
  const out = Object.fromEntries(fields.filter(key => typeof receipt[key] === 'string' || (typeof receipt[key] === 'number' && Number.isFinite(receipt[key]))).map(key => [key, receipt[key]]));
  // P12B review R1: a declaration's unsalted command hash would reveal the private order/dice by
  // enumeration over public data. Recovery uses the server-held receipt, never this public field.
  if (receipt.actors.some(actor => actor?.blocking)) {delete out.contentHash;}
  if (receipt.checkpointRevision === null) {out.checkpointRevision = null;}
  out.authorization = Object.fromEntries(['kind', 'authorizerUid', 'proposalId', 'approvalHash'].filter(key => typeof receipt.authorization?.[key] === 'string').map(key => [key, receipt.authorization[key]]));
  for (const role of ['source', 'target']) {
    if (receipt[role]) {try {validateRef(receipt[role]); out[role] = clone(receipt[role]);} catch (_) {out.readOnly = true;}}
  }
  if (Array.isArray(receipt.targets)) {
    try {out.targets = receipt.targets.map(t => {validateRef(t); return clone(t);});} catch (_) {out.readOnly = true;}
  }
  if (receipt.adjudication) {out.adjudication = Object.fromEntries(['definitionId', 'definitionVersionOrHash', 'chosenResult', 'finalAmount', 'adjustmentReason']
    .filter(key => typeof receipt.adjudication[key] === 'string' || (typeof receipt.adjudication[key] === 'number' && Number.isFinite(receipt.adjudication[key])))
    .map(key => [key, receipt.adjudication[key]]));}
  if (String(receipt.adjudication?.definitionVersionOrHash || '') === 'actor-recruit:v1' && out.adjudication) {
    // Review N1: the recipient actor ref is never public for this capability, including when the
    // stored chosenResult is malformed and cannot be parsed.
    delete out.target;
    try {
      const c = JSON.parse(out.adjudication.chosenResult);
      const safe = Object.fromEntries(['capability', 'sourceRevision'].filter(k => c[k] !== undefined).map(k => [k, c[k]]));
      if (c.roster) {
        safe.roster = Object.fromEntries(['rosterId', 'stableTokenId', 'displayName', 'creatureId', 'state', 'activeRef', 'updatedAt']
          .filter(k => c.roster[k] !== undefined).map(k => [k, c.roster[k]]));
      }
      if (c.relationship) {
        safe.relationship = {
          revision: c.relationship.revision,
          ...(Array.isArray(c.relationship.allies) ? { allyCount: c.relationship.allies.length } : {})
        };
      }
      out.adjudication.chosenResult = JSON.stringify(safe);
    } catch (_) { out.readOnly = true; delete out.adjudication.chosenResult; }
  }
  if (receipt.adjudication?.definitionVersionOrHash === 'combat-roster:v1' && out.adjudication) {
    // Combat roster v1: only geometry and clock identity cross the shared boundary; audit IDs stay server-side.
    try {
      const c = JSON.parse(out.adjudication.chosenResult);
      out.adjudication.chosenResult = JSON.stringify({ capability: c.capability, op: c.op, targetState: c.targetState,
        beforeRosterHash: c.beforeRosterHash, afterRosterHash: c.afterRosterHash, beforeIndex: c.beforeIndex,
        afterIndex: c.afterIndex, currentIndexBefore: c.currentIndexBefore, currentIndexAfter: c.currentIndexAfter,
        clockBefore: c.clockBefore ?? null, clockAfter: c.clockAfter ?? null });
    } catch (_) { out.readOnly = true; delete out.adjudication.chosenResult; }
    delete out.contentHash;
    delete out.target;
    delete out.source;
    delete out.targets;
  }
  if (receipt.adjudication?.definitionVersionOrHash === 'gm-manual-ruling:v1' && out.adjudication) {
    try {
      out.adjudication.chosenResult = require('./manualRuling').publicChosenResult(receipt);
    } catch (_) {
      out.readOnly = true;
      delete out.adjudication.chosenResult;
    }
    delete out.contentHash;
  }
  if (String(receipt.adjudication?.definitionVersionOrHash || '').startsWith('authored-condition:v1/') && out.adjudication) {
    try {
      const c = JSON.parse(out.adjudication.chosenResult), r = c.resolution;
      c.resolution = { gmConfirmed: r.gmConfirmed, ...(receipt.source?.kind === 'creature' && receipt.target?.kind !== 'character' ? { timingNote: r.timingNote } : {}), timing: { durationText: r.timing.durationText, expiryPolicy: r.timing.expiryPolicy } };
      if (receipt.target?.kind === 'character') {
        c.spellName = 'GM-resolved Stunned';
        delete out.source;
        out.adjudication.definitionId = 'authored-condition:undisclosed';
        out.adjudication.definitionVersionOrHash = 'authored-condition:v1/undisclosed';
      }
      out.adjudication.chosenResult = JSON.stringify(c);
    } catch (_) { out.readOnly = true; delete out.adjudication.chosenResult; }
    delete out.contentHash; delete out.authorization.approvalHash;
  }
  if (String(receipt.adjudication?.definitionVersionOrHash || '').startsWith('class-effect:v1/') && out.adjudication) {
    // M1: public narration facts only (branch, rider, automation status); fingerprinting hashes stay server-side.
    try {
      const c = JSON.parse(out.adjudication.chosenResult);
      out.adjudication.chosenResult = JSON.stringify(Object.fromEntries(['capability', 'approvalId', 'kind', 'gmConfirmed', 'roll', 'direct', 'branch', 'riderApplied',
        'conditionInstanceId', 'rider', 'automation', 'spellName', 'combination'].filter(k => own(c, k)).map(k => [k, c[k]])));
    } catch (_) { out.readOnly = true; delete out.adjudication.chosenResult; }
    delete out.contentHash; delete out.authorization.approvalHash;
  }
  if (String(receipt.adjudication?.definitionVersionOrHash || '').startsWith('authored-effect:v1/') && out.adjudication) {
    // A10: public narration facts only; the GM's private resolution evidence and fingerprinting hashes stay server-side.
    try {
      const c = JSON.parse(out.adjudication.chosenResult), r = c.resolution;
      // Same privacy as A7: the GM's timing note is public only on the creature-source route.
      c.resolution = { gmConfirmed: r.gmConfirmed, ...(receipt.source?.kind === 'creature' && receipt.target?.kind !== 'character' ? { timingNote: r.timingNote } : {}), timing: Object.assign({ durationText: r.timing.durationText, expiryPolicy: r.timing.expiryPolicy }, r.timing.occurrences !== undefined ? { occurrences: r.timing.occurrences } : {}) };
      out.adjudication.chosenResult = JSON.stringify(c);
      if (receipt.target?.kind === 'character') {
        // M3A: same concealment as A9 — no source, no ability identity, no private timing note, only the target's own result.
        c.spellName = 'GM-resolved effect'; delete c.roll; delete c.resolution.timingNote;
        delete out.source;
        out.adjudication.definitionId = 'authored-effect:undisclosed';
        out.adjudication.definitionVersionOrHash = 'authored-effect:v1/undisclosed';
        out.adjudication.chosenResult = JSON.stringify(c);
      }
    } catch (_) { out.readOnly = true; delete out.adjudication.chosenResult; }
    delete out.contentHash; delete out.authorization.approvalHash;
  }
  if (require('./blockApprovals').isBlockCommand(receipt) && out.adjudication) {
    try {
      const chosen = JSON.parse(out.adjudication.chosenResult);
      if (chosen.attack?.authored) {
        const a = chosen.attack.authored;
        chosen.attack.authored = { kind: a.attempt.spell.kind, price: a.attempt.price, blockApplicable: a.blockApplicable, ruling: a.ruling,
          ...(a.attempt.spell.kind === 'effect' ? { direct: a.attempt.effectTerms.direct?.kind || null, bundle: { condition: a.attempt.effectTerms.condition, timing: { durationText: a.attempt.effectTerms.timing.durationText, expiryPolicy: a.attempt.effectTerms.timing.expiryPolicy,
            ...(a.attempt.effectTerms.timing.occurrences !== undefined ? { occurrences: a.attempt.effectTerms.timing.occurrences } : {}) } } } : {}) };
        out.adjudication.chosenResult = JSON.stringify(chosen);
        delete out.contentHash; delete out.authorization.approvalHash;
      }
    } catch (_) { delete out.adjudication.chosenResult; out.readOnly = true; }
  }
  if (require('./riposteExecution').isReceipt(receipt) && out.adjudication) {
    // Only executed Riposte facts go public. Parent dedupe keys are canonical receipt recovery data,
    // not public Parry evidence; command/approval hashes must not fingerprint the hidden proof.
    try {
      const chosen = JSON.parse(receipt.adjudication.chosenResult);
      out.adjudication.chosenResult = JSON.stringify(Object.fromEntries(['capability', 'approvalId', 'opportunityId', 'gmConfirmed', 'names', 'roll', 'rollOutcome', 'notApplied']
        .filter(k => own(chosen, k)).map(k => [k, chosen[k]])));
    } catch (_) {out.readOnly = true; delete out.adjudication.chosenResult;}
    delete out.contentHash; delete out.authorization.approvalHash;
  } else if (require('./riposteExecution').isCommand(receipt) && out.adjudication) {
    // An older inconsistent/manual claim is not upgraded to E1a, nor allowed to disclose its proof.
    delete out.adjudication.chosenResult; delete out.contentHash; delete out.authorization.approvalHash; out.readOnly = true;
  }
  // Shared trigger foundation v1: a diagnostic dismissal publishes its fixed facts only, never a fingerprint of the GM's private reason.
  if (require('./committedTriggers').isReceipt(receipt)) {delete out.contentHash;}
  out.actors = receipt.actors.map(actor => {
    try {validateRef(actor.ref);} catch (_) {return { readOnly: true };}
    return { ref: clone(actor.ref), beforeRevision: integer(actor.beforeRevision) ? actor.beforeRevision : null, afterRevision: integer(actor.afterRevision) ? actor.afterRevision : null,
      finalResources: Object.fromEntries(Object.keys(POOLS).map(pool => [pool, Object.fromEntries(['current', 'temp', 'max'].filter(key => typeof actor.finalResources?.[pool]?.[key] === 'number' && Number.isFinite(actor.finalResources[pool][key])).map(key => [key, actor.finalResources[pool][key]]))])),
      conditions: Array.isArray(actor.conditions) ? actor.conditions.map(publicCondition).filter(Boolean) : [],
      ...(publicClassPayment(actor.classPayment) ? { classPayment: publicClassPayment(actor.classPayment) } : {}),
      ...(Number.isSafeInteger(actor.blocking?.revision) ? { blocking: { revision: actor.blocking.revision } } : {}),
      ...(actor.equipmentWear ? { equipmentWear: require('./blockApprovals').publicWear(actor.equipmentWear) } : {}) };
  });
  if (String(receipt.adjudication?.definitionVersionOrHash || '').startsWith('authored-channeled:v1/') && out.adjudication) {
    try {
      const c = JSON.parse(out.adjudication.chosenResult), r = c.resolution;
      c.resolution = { gmConfirmed: r.gmConfirmed, ...(receipt.source?.kind === 'creature' ? { timingNote: r.timingNote } : {}), timing: Object.assign({ durationText: r.timing.durationText, expiryPolicy: r.timing.expiryPolicy }, r.timing.occurrences !== undefined ? { occurrences: r.timing.occurrences } : {}) };
      out.adjudication.chosenResult = JSON.stringify(c);
    } catch (_) { out.readOnly = true; delete out.adjudication.chosenResult; }
    delete out.contentHash; delete out.authorization.approvalHash;
  }
  if (Array.isArray(receipt.concentrationChecks) && receipt.concentrationChecks.length) {
    out.concentrationChecks = receipt.concentrationChecks.map(entry => ({
      caster: clone(entry.caster),
      target: clone(entry.target),
      recordId: entry.recordId,
      spellName: entry.spellName,
      damageTaken: entry.damageTaken,
      concentrationDC: entry.concentrationDC ?? null,
      dcType: entry.dcType ?? null,
      resolution: 'gm_manual'
    }));
  }
  if (receipt.materialTransaction) {
    try {
      const publicConsumed = require('./privateHoldings').publicMaterialsConsumed(receipt.materialTransaction);
      if (publicConsumed) out.materialsConsumed = publicConsumed;
    } catch (_) {}
  }
  if (out.adjudication?.definitionVersionOrHash === 'authored-effect:v1/undisclosed') out.actors = out.actors.filter(a => hash(a.ref) === hash(receipt.target));
  if (out.adjudication?.definitionVersionOrHash === 'authored-condition:v1/undisclosed') out.actors = out.actors.filter(a => hash(a.ref) === hash(receipt.target));
  if (String(receipt.adjudication?.definitionVersionOrHash || '').startsWith('placed-effect:v1/place/') && out.adjudication) {
    out.adjudication.chosenResult = JSON.stringify({ placedContract: 'placed-effect:v1', action: 'place', undisclosed: true });
    out.adjudication.adjustmentReason = 'Resource expenditure recorded.';
    delete out.contentHash;
  }
  return out;
}
function publicClassPayment(payment) {
  // Only the typed public projection crosses the room boundary (Martyr ledgers and notes stay private).
  try {
    return require('../shared/services/classResourceRuntime').projectPublicPayment(payment);
  } catch (_) {return null;}
}
// M5 review F2: the periodic-tick result id is reserved for the lifecycle service; a generic command cannot forge one.
const PERIODIC_STAGE = Symbol('m5-periodic-stage');
const PASSIVE_TRIGGER_STAGE = Symbol('p14-passive-entry-stage');
function stage(room, player, uid, command, authorization, confirmedRevision, route = null) {
  validateCommand(command, route);
  if (command.adjudication?.definitionId === 'shared-periodic-tick:v1' || command.adjudication?.definitionVersionOrHash === 'shared-periodic-tick:v1') {
    if (route !== PERIODIC_STAGE) {fail('periodic_tick_route_required', 'Periodic ticks are resolved only through the due-tick controls. Nothing changed.');}
  }
  if (command.adjudication?.definitionId === 'gm-manual-ruling:v1' || command.adjudication?.definitionVersionOrHash === 'gm-manual-ruling:v1') {
    fail('manual_ruling_route_required', 'Manual rulings must be committed through the GM ruling command. Nothing changed.');
  }
  const passiveHash = String(command.adjudication?.definitionVersionOrHash || '');
  if (passiveHash.startsWith('authored-passive-entry:v1/') && route !== PASSIVE_TRIGGER_STAGE) {
    fail('passive_trigger_route_required', 'Passive movement-entry consequences are resolved only by the server movement evaluator.');
  }
  if (passiveHash.startsWith('authored-passive-turn:v1/') && route !== PASSIVE_TRIGGER_STAGE) {
    fail('passive_trigger_route_required', 'Passive turn-boundary consequences are resolved only by the server turn-boundary evaluator.');
  }
  if (passiveHash.startsWith('placed-effect:v1/') && route !== PASSIVE_TRIGGER_STAGE) {
    fail('placed_effect_route_required', 'Placed effect resource charges are resolved only through placed-effect placement.');
  }
  if (route !== PASSIVE_TRIGGER_STAGE && (String(command.adjudication?.definitionId || '').startsWith('authored:') || /^(authored-immediate:v[1234]|authored-area:v1|authored-chain:v1|authored-two-target:v1|authored-hunter-flow:v1|authored-channeled:v1)\//.test(String(command.adjudication?.definitionVersionOrHash || ''))) && !command.approval) {fail('approval_required');}
  const riposte = require('./riposteExecution');
  if (riposte.isCommand(command)) {
    if (command.adjudication?.definitionId !== riposte.DEFINITION_ID || command.adjudication?.definitionVersionOrHash !== riposte.DEFINITION_HASH) {fail('riposte_definition_mismatch');}
    if (!command.approval) {fail('approval_required');}
  }
  if (command.roomId !== room.id) {fail('actor_not_found');}
  const existing = knownReceipt(room, uid, command);
  if (existing) {return { existing };}
  require('./catalogueP9Gate').checkCommand(room, command);
  const prior = ledger(room);
  if (command.actionEpoch !== epoch(room)) {fail('outcome_unknown');}
  if (command.baseCommitSequence < prior.replayFloor) {fail('retry_window_expired');}
  if (command.baseCommitSequence > prior.commitSequence) {fail('invalid_consequence');}
  const validated = checkpoint.canonicalize(room.gameState, 'gameState');
  if (validated.error) {fail('CHECKPOINT_INVALID', validated.error);}
  if (!player.isGM && command.actors.length > 1) {fail('authorization_required');}
  // P9/P12A: an owner approval binds exactly one pending entry in the registry its capability names.
  const strikes = require('./strikeApprovals'), blocks = require('./blockApprovals');
  const binder = command.approval ? (strikes.isStrikeCommand(command) ? strikes : blocks.isBlockCommand(command) ? blocks : require('./spellPayments')) : null;
  // Named production execution only. Generic manual correction/recovery is administration.
  if (command.source && (binder || command.adjudication?.definitionVersionOrHash === 'feather-slash:v1/abilities:1.4.0' ||
      command.adjudication?.definitionVersionOrHash === 'p12b-block:v1/creature-attack-block' ||
      command.adjudication?.definitionVersionOrHash === 'creature-printed-attack:v1')) assertCanAct(room, command.source);
  if (binder) {
    // Cross-capability IDs cannot be consumed even when P9 registration wins/loses an async race.
    // Keep the P9 registry/handlers unchanged; domain collisions fail at the shared boundary.
    const id = command.approval.approvalId;
    const inBlocks = () => blocks.get(room, id) || blocks.closedCode(room, id) || blocks.consumedReceipt(room, id);
    const collision = binder === strikes ? (strikes.foreignId(room, id) || inBlocks())
      : binder === blocks ? blocks.foreignId(room, id)
        : (strikes.get(room, id) || strikes.closedCode(room, id) || strikes.consumedReceipt(room, id) || inBlocks());
    if (collision) {fail('command_id_conflict');}
  }
  // P9 authority applies only after cross-capability collision precedence; an unapproved direct P9
  // command still needs the owner approval bound to the exact definition.
  if (!command.approval || binder === require('./spellPayments')) {require('./p9AbilityDefinitions').checkCommand(room, command);}
  if (command.adjudication?.definitionVersionOrHash === 'creature-printed-attack:v1') {
    checkCreaturePrintedAttack(room, player, authorization, command);
  }
  const approved = binder ? binder.bindCommand(room, player, command, authorization) : null;
  const holdCauseIds = [command.commandId];
  if (command.approval?.approvalId) {holdCauseIds.push(command.approval.approvalId);}
  if (binder === blocks && approved?.approval?.attack?.commandId) {holdCauseIds.push(approved.approval.attack.commandId);}
  const activeHold = require('./reactionWindows').collector.activeHoldForCauses(room, holdCauseIds);
  if (activeHold) {
    fail('reaction_window_hold_active', 'An 8-second reaction window is still open for this pending action. Wait for the cutoff or interrupt the window before applying.', activeHold);
  }
  const conditionProfile = require('../shared/services/sharedConditionProfile');
  const authoredCondition = require('../shared/services/authoredCondition');
  const authoredEffect = require('../shared/services/authoredEffect');
  const authoredChanneled = require('../shared/services/authoredChanneled');
  const classEffect = require('../shared/services/classEffect');
  // M3A: an owner-answered A5 offer whose attempt is an authored-effect bundle installs its rider through the same vouched path.
  const authoredApplication = (route === PASSIVE_TRIGGER_STAGE) ||
    (!!approved && binder === require('./spellPayments') && (authoredCondition.isCondition(approved.approval) || authoredEffect.isEffect(approved.approval) || authoredChanneled.isChanneled(approved.approval) || classEffect.isClassEffect(approved.approval))) ||
    (!!approved && binder === blocks && !!blocks.bundleAttempt(room, approved.approval));
  // M1: class-effect instances carry the same paid-provenance protections as A10 authored effects.
  const paidEffect = record => authoredEffect.namedRecord(record) || authoredChanneled.namedRecord(record) || classEffect.namedRecord(record);
  const shieldBash = require('../shared/services/shieldBashResult');
  const shieldResult = shieldBash.readResult(command);
  const shieldAdd = command.actors.some(actor => actor.conditions?.some(op => op.op === 'add' && shieldBash.namedRecord(op.record)));
  if (shieldAdd || shieldResult) {
    if (!player.isGM || authorization?.kind !== 'gm') {fail('shield_bash_gm_required');}
    if (!shieldBash.validCommand(command)) {fail('invalid_shield_bash_result');}
    if (prior.receipts.some(receipt => receipt.commandId === command.commandId)) {fail('shield_bash_already_recorded');}
    locate(room, shieldResult.source); // Current source incarnation after handler authority awaits.
  }
  const defendAction =
    command.adjudication?.definitionId === conditionProfile.DEFEND_ACTION.definitionId ||
    command.adjudication?.definitionVersionOrHash === conditionProfile.DEFEND_ACTION.version ||
    command.actors.some(actor => actor.conditions?.some(op => op.record?.source === conditionProfile.DEFEND_ACTION.source));
  if (defendAction) {
    const act = command.actors[0];
    const ops = act?.conditions;
    const pools = act?.finalResources ? Object.keys(act.finalResources) : [];
    if (command.actors.length !== 1 || act.ref.kind !== 'character' || command.approval || act.classPayment || act.equipmentWear || act.blockingDeclaration ||
        command.adjudication?.definitionId !== conditionProfile.DEFEND_ACTION.definitionId ||
        command.adjudication?.definitionVersionOrHash !== conditionProfile.DEFEND_ACTION.version ||
        !command.source || !command.target || hash(command.source) !== hash(act.ref) || hash(command.target) !== hash(act.ref) ||
        pools.length !== 1 || pools[0] !== 'ap' ||
        !Array.isArray(ops) || ops.length !== 1 || ops[0].op !== 'add' ||
        ops[0].record?.effectOrigin !== conditionProfile.DEFENDING.origin ||
        ops[0].record?.source !== conditionProfile.DEFEND_ACTION.source ||
        !conditionProfile.validManagedRecord(ops[0].record, act.ref)) {
      fail('invalid_defend_action');
    }
  }
  const namedProfile = [conditionProfile.DEFENDING, conditionProfile.STUNNED].find(profile =>
    command.adjudication?.definitionVersionOrHash === profile.origin || command.actors.some(actor => actor.conditions?.some(op => op.record?.effectOrigin === profile.origin)));
  const namedCondition = !!namedProfile && !authoredApplication && !defendAction;
  if (namedCondition && (command.actors.length !== 1 || namedProfile === conditionProfile.DEFENDING && command.actors[0].ref.kind !== 'character' || command.actors[0].finalResources ||
      command.actors[0].classPayment || command.actors[0].equipmentWear || command.actors[0].blockingDeclaration || command.approval ||
       command.adjudication?.definitionId !== namedProfile.definitionId ||
       command.adjudication?.definitionVersionOrHash !== namedProfile.origin)) {fail('invalid_shared_condition');}
  const next = clone(room.gameState);
  const entries = [];
  const damagedActors = [];
  for (const actor of command.actors) {
    const resolved = locate(room, actor.ref);
    if (!player.isGM && !permitted(room, player, uid, actor.ref, resolved.token)) {fail('authorization_required');}
    if (resolved.contract.revision !== actor.expectedRevision) {fail('stale_actor_revision');}
    if (!Number.isSafeInteger(actor.expectedRevision + 1)) {fail('revision_exhausted');}
    const token = next.maps[actor.ref.mapId][resolved.field][actor.ref.tokenId];
    const bounds = resources(resolved.token, actor.ref.kind);
    if (defendAction) {
      assertCanAct(room, actor.ref);
      const window = blocks.selectionWindow(room, actor.ref);
      if (window?.outOfCombat) {fail('not_your_turn');}
      const ap = bounds.ap;
      if (![ap.current, ap.temp, ap.max].every(v => Number.isSafeInteger(v) && v >= 0) || ap.current > ap.max) {fail('invalid_resources');}
      const expectedAp = require('./spellPayments').tempFirst(ap.current, ap.temp, conditionProfile.DEFEND_ACTION.apCost);
      if (actor.finalResources.ap.current !== expectedAp.current || actor.finalResources.ap.temp !== expectedAp.temp) {fail('invalid_resources');}
    }
    const beforeHp = clone(bounds.hp);
    for (const [pool, values] of Object.entries(actor.finalResources || {})) {
      const [stateKey, pcKey, tempKey] = POOLS[pool];
      if (!Number.isFinite(bounds[pool].max) || bounds[pool].max < 0 || values.current > bounds[pool].max) {fail('invalid_resources');}
      if (actor.ref.kind === 'character') {
        token.character[pcKey].current = values.current;
        token.character[tempKey] = values.temp;
      } else {
        token.state[stateKey] = values.current;
        token.state[tempKey] = values.temp;
      }
    }
    const afterHp = resources(token, actor.ref.kind).hp;
    const hpLost = (beforeHp.current + beforeHp.temp) - (afterHp.current + afterHp.temp);
    if (hpLost > 0) {
      damagedActors.push({ ref: actor.ref, damageTaken: hpLost });
    }
    const records = token.state.conditions || [];
    if (!Array.isArray(records)) {fail('legacy_reconciliation_required');}
    // A11: the stage re-derives the movement combination from this actor's current records, independently of
    // the binder. A refresh is exactly [remove the one matching instance, add the new one]; anything else refuses.
    let refreshRemoval = null;
    const movementAdds = (actor.conditions || []).filter(op => op?.op === 'add' && op.record?.effectOrigin === conditionProfile.MOVEMENT.origin);
    if (movementAdds.length && authoredApplication) {
      if (movementAdds.length !== 1) {fail('modifier_combination_changed');}
      const plan = conditionProfile.movementCombination(records, movementAdds[0].record);
      if (!plan.ok) {fail(plan.code, plan.message);}
      const expectedOps = plan.replaces ? [{ op: 'remove', recordId: plan.replaces }, movementAdds[0]] : [movementAdds[0]];
      if (hash(actor.conditions) !== hash(expectedOps)) {fail('modifier_combination_changed', 'The target\'s movement effects changed since this action was planned. Nothing was applied; review and confirm again.');}
      refreshRemoval = plan.replaces;
    }
    // Attribute family: the stage re-derives the one-change-per-attribute rule from this actor's current records
    // (D-ATTR-1 open: no stacking/refresh). A generic add can never introduce a second change to an attribute that an
    // authored modifier already changes, nor an authored modifier on an attribute a manual record already changes.
    const attributeAdds = (actor.conditions || []).filter(op => op?.op === 'add' && op.record?.effectOrigin === conditionProfile.ATTRIBUTE.origin);
    if (attributeAdds.length) {
      if (!authoredApplication) {fail('authored_effect_approval_required');}
      if (attributeAdds.length !== 1 || (actor.conditions || []).length !== 1) {fail('modifier_combination_changed');}
      if (!attributeAdds[0].record.sourceActor || !attributeAdds[0].record.effectDefinition) {fail('modifier_identity_required');}
      const plan = conditionProfile.attributeCombination(records, attributeAdds[0].record);
      if (!plan.ok) {fail(plan.code, plan.message);}
    }
    // Flat DR family: the stage re-derives the one-flat-DR-per-target rule from this actor's current records
    // (D-DR-1 open: no stacking/refresh). A generic add can never introduce a second flat DR change on an actor
    // that already holds one, nor an authored modifier on an actor a manual record already changes.
    const drAdds = (actor.conditions || []).filter(op => op?.op === 'add' && op.record?.effectOrigin === conditionProfile.DAMAGE_REDUCTION.origin);
    if (drAdds.length) {
      if (!authoredApplication) {fail('authored_effect_approval_required');}
      if (drAdds.length !== 1 || (actor.conditions || []).length !== 1) {fail('modifier_combination_changed');}
      if (!drAdds[0].record.sourceActor || !drAdds[0].record.effectDefinition) {fail('modifier_identity_required');}
      const plan = conditionProfile.damageReductionCombination(records, drAdds[0].record);
      if (!plan.ok) {fail(plan.code, plan.message);}
    }
    // M5: one periodic instance per creature target, re-derived here from current records (refresh/stacking undecided).
    const periodicAdds = (actor.conditions || []).filter(op => op?.op === 'add' && op.record?.effectOrigin === conditionProfile.PERIODIC.origin);
    if (periodicAdds.length) {
      if (!authoredApplication) {fail('authored_effect_approval_required');}
      if (periodicAdds.length !== 1 || (actor.conditions || []).length !== 1) {fail('modifier_combination_changed');}
      if (actor.ref.kind !== 'creature') {fail('periodic_target_unsupported');}
      const plan = conditionProfile.periodicCombination(records, periodicAdds[0].record);
      if (!plan.ok) {fail(plan.code, plan.message);}
    }
    const channeledAdds = (actor.conditions || []).filter(op => op?.op === 'add' && op.record?.effectOrigin === conditionProfile.CHANNELED.origin);
    if (channeledAdds.length) {
      if (!authoredApplication) {fail('authored_effect_approval_required');}
      if (channeledAdds.length !== 1) {fail('modifier_combination_changed');}
      if (actor.ref.kind !== 'creature') {fail('channeled_target_unsupported');}
      const casterChannels = require('./installedAuthoredAbilities').findActiveChannelsByCaster(room, channeledAdds[0].record.sourceActor);
      const plan = conditionProfile.channeledCombination(records, channeledAdds[0].record, casterChannels);
      if (!plan.ok) {fail(plan.code, plan.message);}
      const expectedOps = plan.replaces ? [{ op: 'remove', recordId: plan.replaces }, channeledAdds[0]] : [channeledAdds[0]];
      if (hash(actor.conditions) !== hash(expectedOps)) {fail('modifier_combination_changed', 'The target\'s channeled effects changed since this action was planned. Nothing was applied; review and confirm again.');}
      refreshRemoval = plan.replaces;
    }
    for (const operation of actor.conditions || []) {
      if (operation?.op !== 'add' && operation?.op !== 'update') {continue;}
      if (operation.record?.effectOrigin === conditionProfile.ATTRIBUTE.origin || operation.record?.effectOrigin === conditionProfile.DAMAGE_REDUCTION.origin) {continue;}
      const changed = operation.record?.effects && typeof operation.record.effects === 'object' ? Object.keys(operation.record.effects) : [];
      // Review F3: a manual change to a supported-family attribute is a GM correction only; an actor's controller cannot
      // add one (it would also block every later authored change to that attribute under the one-change rule).
      if (changed.some(key => conditionProfile.supportedAttribute(key) && operation.record.effects[key] !== 0) && (!player.isGM || authorization?.kind !== 'gm')) {
        fail('attribute_change_gm_only', 'Only the GM can record a manual change to this attribute; authored changes go through an approved action. Nothing was applied.');
      }
      if (changed.some(key => key === conditionProfile.DAMAGE_REDUCTION.effectKey && operation.record.effects[key] !== 0) && (!player.isGM || authorization?.kind !== 'gm')) {
        fail('damage_reduction_change_gm_only', 'Only the GM can record a manual change to flat Damage Reduction; authored changes go through an approved action. Nothing was applied.');
      }
      const held = conditionProfile.attributeModifierTotals(records);
      const overlap = changed.find(key => Object.prototype.hasOwnProperty.call(held, key) && operation.record.effects[key] !== 0);
      if (overlap) {fail('attribute_combination_unresolved', `An authored change to ${conditionProfile.attributeName(overlap)} is already active on this actor. How two changes to the same attribute combine is not decided; the GM removes one first. Nothing was applied.`);}
      if (changed.some(key => key === conditionProfile.DAMAGE_REDUCTION.effectKey && operation.record.effects[key] !== 0) && conditionProfile.damageReductionTotal(records) !== 0) {
        fail('damage_reduction_combination_unresolved', 'An authored change to flat Damage Reduction is already active on this actor. How two flat DR effects combine is not decided (D-DR-1); the GM removes one first. Nothing was applied.');
      }
    }
    for (let operation of actor.conditions || []) {
      const index = records.findIndex(record => (record.recordId || record.id) === operation.recordId);
      if (actor.ref.kind === 'character' && authoredCondition.namedRecord(records[index])) {
        if (!player.isGM || authorization?.kind !== 'gm') fail('authored_condition_gm_correction_required');
        // Correction may originate in the privacy-safe GM view. Restore only the original
        // immutable attribution, never client-substituted source identities.
        if (operation.op === 'update' && operation.record && !operation.record.sourceActor) operation = { ...operation, record: { ...operation.record, sourceActor: records[index].sourceActor } };
      }
      // A7: a generic add/update cannot manufacture paid execution provenance (C3-style seam).
      if (authoredCondition.namedRecord(operation.record)) {
        if (operation.op === 'add' && !authoredApplication || operation.op === 'update' &&
            (!conditionProfile.isStunned(records[index]) || !authoredCondition.namedRecord(records[index]) || !conditionProfile.sameStunnedSource(records[index], operation.record))) fail('authored_condition_approval_required');
      }
      // A10: a generic add cannot manufacture authored-effect provenance. An accepted instance is never rewritten
      // (its paid content and C4 schedule are what the receipt vouches for); the only correction is exact GM removal.
      if ((paidEffect(operation.record) || [conditionProfile.MOVEMENT.origin, conditionProfile.ATTRIBUTE.origin, conditionProfile.DAMAGE_REDUCTION.origin, conditionProfile.PERIODIC.origin, conditionProfile.CHANNELED.origin].includes(operation.record?.effectOrigin)) && operation.op === 'add' && !authoredApplication) fail('authored_effect_approval_required');
      if (operation.op === 'update' && (paidEffect(operation.record) || paidEffect(records[index]) || [conditionProfile.MOVEMENT.origin, conditionProfile.ATTRIBUTE.origin, conditionProfile.DAMAGE_REDUCTION.origin, conditionProfile.PERIODIC.origin, conditionProfile.CHANNELED.origin].includes(operation.record?.effectOrigin) || conditionProfile.isAttributeModifier(records[index]) || conditionProfile.isDamageReductionModifier(records[index]) || conditionProfile.isPeriodicTick(records[index]) || conditionProfile.isChanneledTick(records[index]))) fail('authored_effect_correction_is_removal', 'Accepted authored effects are not edited. The GM removes the exact instance (and re-applies through a new approved action if needed).');
      // A11: the one instance a binder-vouched refresh replaces is the only non-GM-correction removal.
      if (operation.op === 'remove' && paidEffect(records[index]) && (!player.isGM || authorization?.kind !== 'gm') &&
          !(authoredApplication && refreshRemoval && operation.recordId === refreshRemoval)) fail('authored_effect_gm_removal_required');
      // C3 correction may retain a named identity, never introduce it by updating a generic marker.
      if (operation.op === 'update' && shieldBash.namedRecord(operation.record) &&
          (!conditionProfile.isStunned(records[index]) || !shieldBash.namedRecord(records[index]))) {fail('invalid_shield_bash_result');}
      if (operation.record && [conditionProfile.DEFENDING.origin, conditionProfile.STUNNED.origin, conditionProfile.MOVEMENT.origin, conditionProfile.ATTRIBUTE.origin, conditionProfile.DAMAGE_REDUCTION.origin, conditionProfile.PERIODIC.origin, conditionProfile.CHANNELED.origin].includes(operation.record.effectOrigin) && !conditionProfile.validManagedRecord(operation.record, actor.ref)) {fail('invalid_shared_condition');}
      if (namedCondition && (actor.conditions.length !== 1 || !['add', 'remove', ...(namedProfile === conditionProfile.STUNNED ? ['update'] : [])].includes(operation.op) ||
          operation.op !== 'remove' && operation.record?.effectOrigin !== namedProfile.origin ||
          operation.op === 'remove' && index !== -1 && !(namedProfile === conditionProfile.DEFENDING ? conditionProfile.isDefending(records[index]) : conditionProfile.isStunned(records[index])))) {fail('invalid_shared_condition');}
      if (operation.op === 'update' && index !== -1 && conditionProfile.isStunned(records[index]) &&
          (!namedCondition || operation.record?.effectOrigin !== conditionProfile.STUNNED.origin || !conditionProfile.sameStunnedSource(records[index], operation.record))) {fail('invalid_shared_condition');}
      if (operation.record?.effectOrigin === conditionProfile.STUNNED.origin) {
        if (operation.op === 'add' && operation.record.sourceActor) locate(room, operation.record.sourceActor);
        if (records.some((r, i) => i !== index && conditionProfile.isStunned(r) && conditionProfile.sameStunnedSource(r, operation.record))) fail('condition_already_active');
      }
      if (operation.op === 'add' && operation.record?.effectOrigin === conditionProfile.DEFENDING.origin && records.some(conditionProfile.isDefending)) {fail('condition_already_active');}
      if (operation.op === 'add') {
        if (index !== -1) {fail('condition_id_conflict');}
        records.push(validateRecord(operation.record, actor.ref));
      } else {
        if (index === -1) {fail('condition_not_found');}
        if (operation.op === 'remove') {records.splice(index, 1);}
        else {records[index] = validateRecord(operation.record, actor.ref);}
      }
      const scheduled = require('./sharedEffectLifecycle').application(room, next, actor.ref, operation);
      // A10: a structured duration is part of the bundle. Without its authenticated schedule, nothing installs.
      if (operation.op === 'add' && conditionProfile.structuredBoundary(operation.record) && !scheduled) {fail('effect_schedule_unavailable', 'Structured expiry needs active authenticated turn tracking with this target in the exact roster (and schedule capacity). Nothing was applied or charged.');}
    }
    token.state.conditions = records;
    let classPayment = null;
    if (actor.classPayment) {
      const payments = require('./spellPayments');
      const classRuntime = require('../shared/services/classResourceRuntime');
      const home = payments.home(resolved.token);
      if (actor.classPayment.mode === 'sync') {
        // Owner-only publication of their own sheet value (parity with owner class edits).
        if (uid !== actor.ref.ownerUid || command.approval) {fail('class_payment_owner_required');}
        if (payments.pendingFor(room, actor.ref.ownerUid, actor.ref.characterId)) {fail('class_payment_pending');}
        if (hash(home) !== hash(actor.classPayment.before)) {fail('stale_class_state');}
        token.state.classPayment = { version: 1, domain: actor.classPayment.after.domain, value: clone(actor.classPayment.after.value) };
      } else if (actor.classPayment.mode === 'event' || actor.classPayment.mode === 'recovery') {
        const domain = actor.classPayment.domain;
        const adapter = classRuntime.getSignedAdapter(domain);
        if (!adapter) {fail('unsupported_class_payment');}
        if (actor.classPayment.mode === 'event') {
          const allowed = typeof adapter.canApplyEvent === 'function'
            ? adapter.canApplyEvent({ isGM: player.isGM, uid, ownerUid: actor.ref.ownerUid, event: actor.classPayment.event })
            : (player.isGM || uid === actor.ref.ownerUid);
          if (!allowed) {fail(player.isGM ? 'class_payment_owner_required' : 'class_payment_gm_required');}
        } else {
          const allowed = typeof adapter.canApplyRecovery === 'function'
            ? adapter.canApplyRecovery({ isGM: player.isGM, uid, ownerUid: actor.ref.ownerUid, recovery: actor.classPayment.recovery })
            : (player.isGM || uid === actor.ref.ownerUid);
          if (!allowed) {fail(player.isGM ? 'class_payment_owner_required' : 'class_payment_gm_required');}
        }
        if (payments.pendingFor(room, actor.ref.ownerUid, actor.ref.characterId)) {fail('class_payment_pending');}
        const effectiveHome = home === null && typeof adapter.defaultHome === 'function'
          ? { domain, value: adapter.defaultHome(resolved.token) }
          : home;
        if (actor.classPayment.before === null) {
          if (home !== null || typeof adapter.defaultHome !== 'function') {fail('stale_class_state');}
        } else if (hash(effectiveHome) !== hash({ domain, value: actor.classPayment.before })) {
          fail('stale_class_state');
        }
        let evaluated;
        try {
          evaluated = actor.classPayment.mode === 'event'
            ? classRuntime.evaluateEarningEvent(domain, { before: effectiveHome.value, event: actor.classPayment.event })
            : classRuntime.evaluateRecoveryEvent(domain, { before: effectiveHome.value, recovery: actor.classPayment.recovery });
        } catch (err) {
          fail(err.code || 'invalid_class_payment', err.message);
        }
        if (!evaluated?.ok) {fail(evaluated?.code || 'invalid_class_payment', evaluated?.reason);}
        if (hash(evaluated.after) !== hash(actor.classPayment.after)) {fail('class_payment_mismatch');}
        token.state.classPayment = { version: 1, domain, value: clone(evaluated.after) };
      } else {
        if (!approved || hash(approved.approval.source) !== hash(actor.ref) || approved.approval.classPayment?.domain !== actor.classPayment.domain) {fail('approval_mismatch');}
        token.state.classPayment = { version: 1, domain: actor.classPayment.domain, value: clone(approved.approval.classPayment.after) };
      }
      const value = token.state.classPayment.value;
      const adapter = classRuntime.getSignedAdapter(token.state.classPayment.domain);
      const mirroredResource = adapter
        ? adapter.mirrorToCharacterResource(token, value)
        : { ...(token.character?.classResource || {}), ...clone(value) };
      token.character = { ...token.character, classResource: mirroredResource };
      classPayment = { mode: actor.classPayment.mode, domain: token.state.classPayment.domain, public: payments.publicValue(token.state.classPayment.domain, value) };
    }
    let blocking = null, equipmentWear = null;
    if (actor.blockingDeclaration) {
      // Owner-only publication of their own blocking declaration, inside the selection window.
      if (uid !== actor.ref.ownerUid || command.approval) {fail('blocking_owner_required');}
      blocking = blocks.applyDeclaration(room, token, actor.ref, actor.blockingDeclaration);
    }
    if (actor.equipmentWear) {
      if (binder !== blocks || !approved) {fail('approval_required');}
      equipmentWear = blocks.applyWear(token, actor.ref, actor.equipmentWear, approved);
    }
    token.state.actorContract.revision += 1;
    entries.push({ ref: actor.ref, beforeRevision: actor.expectedRevision, afterRevision: actor.expectedRevision + 1, finalResources: resources(token, actor.ref.kind), conditions: clone(records),
      ...(classPayment ? { classPayment } : {}), ...(blocking ? { blocking } : {}), ...(equipmentWear ? { equipmentWear } : {}) });
  }
  const concentrationChecks = [];
  if (damagedActors.length) {
    const seenIds = new Set();
    for (const map of Object.values(next.maps || {})) {
      for (const field of ['tokens', 'characterTokens']) {
        for (const tok of Object.values(map?.[field] || {})) {
          for (const cond of Array.isArray(tok?.state?.conditions) ? tok.state.conditions : []) {
            if (!conditionProfile.isChanneledTick(cond) || seenIds.has(cond.recordId)) {continue;}
            const hit = damagedActors.find(d => conditionProfile.sameRef(d.ref, cond.sourceActor));
            if (!hit) {continue;}
            seenIds.add(cond.recordId);
            concentrationChecks.push({
              caster: clone(hit.ref),
              target: clone(cond.target),
              recordId: cond.recordId,
              spellName: cond.name,
              damageTaken: hit.damageTaken,
              concentrationDC: cond.concentrationDC !== undefined ? cond.concentrationDC : null,
              dcType: cond.dcType !== undefined ? cond.dcType : null,
              resolution: 'gm_manual'
            });
          }
        }
      }
    }
  }
  let materialCommit = null;
  if (approved && binder === require('./spellPayments') && Array.isArray(approved.approval?.materials) && approved.approval.materials.length > 0) {
    const sourceLoc = locate(room, approved.approval.source);
    const committedMat = require('./privateHoldings').applySpellMaterialCommit(room, next, approved.approval, sourceLoc.token);
    if (!committedMat.ok) {
      fail(committedMat.code || 'material_requirement_unmet', committedMat.reason);
    }
    materialCommit = committedMat;
  }
  const extra = {
    ...(concentrationChecks.length ? { concentrationChecks } : {}),
    ...(materialCommit?.transaction ? { materialTransaction: materialCommit.transaction } : {}),
    ...(materialCommit?.update ? { materialUpdate: materialCommit.update } : {})
  };
  return finishStage(room, uid, command, approved ? { kind: binder === require('./spellPayments') && approved.approval.source.kind === 'creature' ? 'gm-creature-ability' : 'owner-approval-gm', authorizerUid: uid, proposalId: approved.approval.approvalId, approvalHash: approved.contentHash } : authorization,
    confirmedRevision, next, entries, approved, binder, Object.keys(extra).length ? extra : null);
}
// Same ledger/pruning/projection finalizer for actor effects and bounded administrative turn state.
function finishStage(room, uid, command, authorization, confirmedRevision, next, entries, approved = null, binder = null, extra = null) {
  if (approved && binder === require('./spellPayments') && require('../shared/services/authoredAbility').isAuthored(approved.approval.spell))
    require('./authoredCooldowns').start(room, next, approved.approval, command.commandId);
  const prior = ledger(room);
  const receipt = { version: 1, roomId: room.id, commandId: command.commandId, submitterUid: uid, contentHash: hash(command), admissionEpoch: epoch(room),
    commitSequence: prior.commitSequence + 1, checkpointRevision: 0, actors: entries,
    authorization,
    acceptedAt: Date.now() };
  if (extra && Array.isArray(extra.concentrationChecks) && extra.concentrationChecks.length) {
    receipt.concentrationChecks = clone(extra.concentrationChecks);
  }
  if (extra && extra.materialTransaction && typeof extra.materialTransaction === 'object') {
    receipt.materialTransaction = clone(extra.materialTransaction);
  }
  if (command.source) {receipt.source = clone(command.source);}
  if (command.target) {receipt.target = clone(command.target);}
  if (command.targets) {receipt.targets = command.targets.map(clone);}
  if (command.adjudication) {receipt.adjudication = clone(command.adjudication);}
  if (approved?.targetPolicy) receipt.targetAcceptance = clone(approved.targetPolicy);
  if (!Number.isSafeInteger(receipt.commitSequence)) {fail('revision_exhausted');}
  // Shared trigger foundation v1: diagnostic obligations are staged in this same snapshot (no-op until a listener is registered).
  require('./committedTriggers').record(room, next, receipt, command, approved, binder, entries);
  const retained = clone(prior.receipts);
  let replayFloor = prior.replayFloor;
  // Only a CONFIRMED prefix can go; pending memory receipts are never evicted.
  while (retained.length + 1 > 256 || bytes([...retained, receipt]) > 512 * 1024) {
    if (!retained.length || retained[0].checkpointRevision === null || retained[0].checkpointRevision > confirmedRevision) {fail('receipt_capacity');}
    replayFloor = retained.shift().commitSequence;
  }
  next.actorConsequences = { version: 1, admissionEpoch: epoch(room), commitSequence: receipt.commitSequence, replayFloor, receipts: [...retained, receipt],
    ...(prior.authoredSourceAdmissions ? { authoredSourceAdmissions: clone(prior.authoredSourceAdmissions) } : {}),
    ...(prior.authoredItemAdmissions ? { authoredItemAdmissions: clone(prior.authoredItemAdmissions) } : {}) };
  const mirrors = checkpoint.deriveRootMirrors(next.maps);
  if (mirrors.collisions.length) {fail('actor_binding_conflict');}
  next.tokens = mirrors.tokens; next.characterTokens = mirrors.characterTokens; next.gridItems = mirrors.gridItems;
  for (const actor of entries) {
    if (actor.preserveCombatResources === true) {continue;}
    for (const combatant of next.combat?.turnOrder || []) {
      if (hash(combatant.actorRef) !== hash(actor.ref)) {continue;}
      combatant.currentHp = actor.finalResources.hp.current;
      combatant.currentMana = actor.finalResources.mana.current;
      combatant.currentActionPoints = actor.finalResources.ap.current;
    }
  }
  require('./actorProjection').advance(room, next);
  return { next, receipt, approved, binder, ...(extra?.materialUpdate ? { materialUpdate: extra.materialUpdate } : {}) };
}
// Only these owning-domain maximum paths may cross the legacy write guard.
// Current/temp/conditions and authority metadata remain protected recursively.
function buildPaths(event) {
  const paths = [];
  const maxima = ['maxHp', 'maxMana', 'maxAP', 'maxActionPoints'];
  if (['token_updated', 'creature_updated'].includes(event)) {
    for (const envelope of ['updates', 'stateUpdates']) {
      for (const container of ['', 'state.', 'stats.', 'creature.stats.']) {
        for (const key of maxima) {paths.push(`${envelope}.${container}${key}`);}
      }
      for (const key of ['health', 'mana', 'actionPoints']) {paths.push(`${envelope}.character.${key}.max`);}
    }
  }
  if (['character_token_updated', 'character_updated'].includes(event)) {
    for (const key of ['health', 'mana', 'actionPoints']) {paths.push(`character.${key}.max`);}
  }
  return paths;
}
function protectedPath(value, depth = 0, allowed = [], prefix = '') {
  if (!value || typeof value !== 'object') {return null;}
  if (depth > 20) {return 'depth_limit';}
  for (const [key, child] of Object.entries(value)) {
    const path = `${prefix}${key}`;
    if (PROTECTED.has(key) && !allowed.includes(path) &&
      !(child && typeof child === 'object' && !Array.isArray(child) && allowed.some(candidate => candidate.startsWith(`${path}.`)))) {return key;}
    const found = protectedPath(child, depth + 1, allowed, `${path}.`);
    if (found) {return `${key}.${found}`;}
  }
  return null;
}
function validateBuildEnvelope(event, data) {
  const object = value => value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const check = (value, fields) => {
    if (!object(value)) {fail('invalid_bounds');}
    for (const field of fields) {
      if (!own(value, field)) {continue;}
      if (!object(value[field])) {fail('invalid_bounds');}
    }
  };
  const pairs = character => {
    check(character, ['health', 'mana', 'actionPoints']);
    for (const key of ['health', 'mana', 'actionPoints']) {
      if (own(character, key)) {keys(character[key], ['max']);}
    }
  };
  if (['token_updated', 'creature_updated'].includes(event)) {
    for (const key of ['updates', 'stateUpdates']) {
      if (!own(data, key)) {continue;}
      check(data[key], ['state', 'stats', 'character', 'creature']);
      if (own(data[key], 'creature')) {check(data[key].creature, ['stats']);}
      if (own(data[key], 'character')) {pairs(data[key].character);}
    }
  }
  if (['character_token_updated', 'character_updated'].includes(event)) {
    if (own(data, 'character')) {pairs(data.character);}
    if (own(data, 'stateUpdates')) {check(data.stateUpdates, []);}
  }
  for (const path of buildPaths(event)) {
    const parts = path.split('.'); let value = data;
    for (const key of parts.slice(0, -1)) {value = value?.[key];}
    if (own(value, parts[parts.length - 1])) {
      const max = value[parts[parts.length - 1]];
      if (typeof max !== 'number' || !Number.isFinite(max) || max < 0) {fail('invalid_bounds');}
    }
  }
}
const SECONDARY_COSMETIC_CHARACTER_KEYS = new Set([
  'id', 'name', 'race', 'subrace', 'raceDisplayName', 'class',
  'alignment', 'background', 'tokenSettings', 'lore', 'isPlayerToken', 'playerId'
]);
function prepareBuildUpdate(token, updates, kind) {
  validateBuildEnvelope('token_updated', { updates });
  const blocked = protectedPath({ updates }, 0, buildPaths('token_updated')) || authorityMetadataPath(updates) || require('./actorProjection').metadataPath(updates);
  if (blocked) {fail('actor_consequence_required');}
  const next = { ...token, ...updates };
  for (const field of ['state', 'stats', 'character', 'creature']) {
    if (own(updates, field)) {next[field] = { ...token[field], ...updates[field] };}
  }
  if (updates.creature?.stats) {next.creature.stats = { ...token.creature?.stats, ...updates.creature.stats };}
  let boundsChanged = false, hasBounds = false;
  const prior = resources(token, kind);
  for (const [pool, [, pcKey, , maxKey]] of Object.entries(POOLS)) {
    const values = [];
    if (kind === 'character') {
      if (own(updates.character, pcKey)) {
        keys(updates.character[pcKey], ['max']);
        next.character[pcKey] = { ...token.character?.[pcKey], ...updates.character[pcKey] };
        if (own(updates.character[pcKey], 'max')) {values.push(updates.character[pcKey].max);}
      }
      // A PC's maxima never originate from creature/state aliases.
      if ([updates, updates.state, updates.stats, updates.creature?.stats].some(value => ['maxHp', 'maxMana', 'maxAP', 'maxActionPoints'].some(key => own(value, key)))) {fail('invalid_bounds');}
    } else {
      if (updates.character && ['health', 'mana', 'actionPoints'].some(key => own(updates.character, key))) {fail('invalid_bounds');}
      for (const value of [updates, updates.state, updates.stats, updates.creature?.stats]) {
        for (const key of pool === 'ap' ? ['maxAP', 'maxActionPoints'] : [maxKey]) {
          if (own(value, key)) {values.push(value[key]);}
        }
      }
    }
    if (!values.length) {continue;}
    hasBounds = true;
    if (values.some(value => value !== values[0])) {fail('invalid_bounds');}
    boundsChanged ||= prior[pool].max !== values[0];
    if (kind !== 'character') {
      next.state = { ...next.state, [maxKey]: values[0] };
      if (pool === 'ap') {next.state.maxActionPoints = values[0];}
    }
  }
  const contract = token.state?.actorContract;
  if (kind === 'character' && contract && own(updates.character, 'id') && updates.character.id !== contract.characterId) {
    fail('actor_binding_conflict');
  }
  const projectSkillRanks = value => (value && typeof value === 'object' && !Array.isArray(value))
    ? (require('./roomAccessService').projectCharacterForClient({ skillRanks: value })?.skillRanks ?? null)
    : null;
  const priorSkillRanks = kind === 'character' ? projectSkillRanks(token.character?.skillRanks || {}) : null;
  const nextSkillRanks = kind === 'character' && own(updates.character, 'skillRanks')
    ? projectSkillRanks(next.character?.skillRanks)
    : priorSkillRanks;
  const skillRanksChanged = kind === 'character' && own(updates.character, 'skillRanks') &&
    hash(priorSkillRanks) !== hash(nextSkillRanks);
  const hasSecondaryMechanical = kind === 'character' && contract && !contract.primary && (
    hasBounds ||
    skillRanksChanged ||
    own(updates, 'stats') ||
    own(updates, 'creature') ||
    (own(updates, 'character') && Object.keys(updates.character).some(key =>
      key !== 'skillRanks' && !SECONDARY_COSMETIC_CHARACTER_KEYS.has(key)
    ))
  );
  if ((hasBounds || skillRanksChanged || hasSecondaryMechanical) && contract) {
    if (contract.version !== 1 || !integer(contract.revision)) {fail('unsupported_actor_contract');}
    if (kind === 'character' && !contract.primary) {fail('secondary_attachment');}
    if (boundsChanged || skillRanksChanged) {
      if (!Number.isSafeInteger(contract.revision + 1)) {fail('revision_exhausted');}
      next.state = { ...next.state, actorContract: { ...contract, revision: contract.revision + 1 } };
    }
  }
  if (kind === 'character' && contract && !contract.primary && own(updates.character, 'skillRanks') && !skillRanksChanged) {
    next.character.skillRanks = token.character?.skillRanks;
  }
  return { token: next, boundsChanged: boundsChanged || skillRanksChanged };
}
function installBuildUpdate(room, map, field, id, prepared) {
  // Preflight exhaustion before mutation; installation and cut advance have no await.
  const projection = require('./actorProjection');
  if (!Number.isSafeInteger(projection.current(room).cut + 1)) {fail('projection_order_exhausted');}
  if (checkpoint.deriveRootMirrors(room.gameState.maps).collisions.length) {fail('actor_binding_conflict');}
  map[field][id] = prepared.token;
  const mirrors = checkpoint.deriveRootMirrors(room.gameState.maps);
  room.gameState.tokens = mirrors.tokens; room.gameState.characterTokens = mirrors.characterTokens;
  const contract = prepared.token.state?.actorContract;
  if (contract?.kind === 'character' && contract.primary) {
    for (const player of [...room.players.values(), room.gm].filter(Boolean)) {
      if (player.userId === contract.ownerUid && player.character?.id === contract.characterId) {
        player.character = { ...player.character, ...prepared.token.character };
      }
    }
  }
  if (contract) {
    const values = resources(prepared.token, contract.kind);
    for (const combatant of room.gameState.combat?.turnOrder || []) {
      if (hash(combatant.actorRef) !== hash(refFor(contract))) {continue;}
      combatant.maxHp = values.hp.max; combatant.maxMana = values.mana.max; combatant.maxActionPoints = values.ap.max;
    }
  }
  projection.advance(room);
}
function authorityMetadataPath(value, depth = 0) {
  if (!value || typeof value !== 'object') {return null;}
  if (depth > 20) {return 'depth_limit';}
  for (const [key, child] of Object.entries(value)) {
    if (['triggerLedger', 'passiveLedger', 'placedEffectLedger', 'authoredCooldowns', 'authoredSpellRegistry', 'effectLifecycle', 'actorContract', 'actorConsequences', 'privateHoldings', 'actorRelationships', 'companionRoster'].includes(key)) {return key;}
    const found = authorityMetadataPath(child, depth + 1);
    if (found) {return `${key}.${found}`;}
  }
  return null;
}
function preserveImportedActorMetadata(gameState) {
  if (own(gameState, 'privateHoldings')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedPrivateHoldings: gameState.privateHoldings, reason: 'untrusted-local-import' };
    delete gameState.privateHoldings;
  }
  if (own(gameState, 'triggerLedger')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedTriggerLedger: gameState.triggerLedger, reason: 'untrusted-local-import' };
    delete gameState.triggerLedger;
  }
  if (own(gameState, 'passiveLedger')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedPassiveLedger: gameState.passiveLedger, reason: 'untrusted-local-import' };
    delete gameState.passiveLedger;
  }
  if (own(gameState, 'placedEffectLedger')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedPlacedEffectLedger: gameState.placedEffectLedger, reason: 'untrusted-local-import' };
    delete gameState.placedEffectLedger;
  }
  if (own(gameState, 'authoredSpellRegistry')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedAuthoredSpellRegistry: gameState.authoredSpellRegistry, reason: 'untrusted-local-import' };
    delete gameState.authoredSpellRegistry;
  }
  if (gameState.combat?.retiredPeriodicTicks) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedRetiredPeriodicTicks: gameState.combat.retiredPeriodicTicks, reason: 'untrusted-local-import' };
    delete gameState.combat.retiredPeriodicTicks;
  }
  if (gameState.combat?.effectLifecycle) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedEffectLifecycle: gameState.combat.effectLifecycle, reason: 'untrusted-local-import' };
    delete gameState.combat.effectLifecycle;
  }
  if (own(gameState, 'actorProjection')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedActorProjection: gameState.actorProjection, reason: 'untrusted-local-import' };
    delete gameState.actorProjection;
  }
  for (const map of Object.values(gameState.maps || {})) {
    if (own(map, 'actorProjection')) {
      map.actorProjectionRecovery = { ...map.actorProjectionRecovery, importedActorProjection: map.actorProjection, reason: 'untrusted-local-import' };
      delete map.actorProjection;
    }
    for (const field of ['tokens', 'characterTokens', 'creatures']) {
      for (const token of Object.values(map[field] || {})) {
        for (const [key, retained] of [['authoredCooldowns', 'importedAuthoredCooldowns'], ['actorContract', 'importedActorContract'], ['actorLifecycle', 'importedActorLifecycle'], ['classPayment', 'importedClassPayment'], ['equipmentBlocking', 'importedEquipmentBlocking']]) {
          if (!own(token.state, key)) {continue;}
          token.state.actorRecovery = { ...token.state.actorRecovery, [retained]: token.state[key] };
          delete token.state[key];
        }
      }
    }
  }
  if (own(gameState, 'actorRelationships')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedActorRelationships: gameState.actorRelationships, reason: 'untrusted-local-import' };
    delete gameState.actorRelationships;
  }
  if (own(gameState, 'companionRoster')) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, importedCompanionRoster: gameState.companionRoster, reason: 'untrusted-local-import' };
    delete gameState.companionRoster;
  }
  if (gameState.actorConsequences) {
    gameState.actorConsequenceRecovery = { ...gameState.actorConsequenceRecovery, imported: gameState.actorConsequences, reason: 'untrusted-local-import' };
    delete gameState.actorConsequences;
  }
  return gameState;
}
function checkCreaturePrintedAttack(room, player, authorization, command) {
  if (!player.isGM || authorization?.kind !== 'gm') {fail('authorization_required');}
  if (command.approval || !command.source || !command.target || hash(command.source) === hash(command.target) ||
      command.source.kind !== 'creature' || !Array.isArray(command.actors) || command.actors.length !== 2 ||
      hash(command.actors[0].ref) !== hash(command.source) || hash(command.actors[1].ref) !== hash(command.target)) {
    fail('invalid_consequence');
  }
  const sourceLoc = locate(room, command.source);
  const targetLoc = locate(room, command.target);
  let chosen;
  try { chosen = JSON.parse(command.adjudication?.chosenResult || ''); } catch (_) { fail('invalid_adjudication'); }
  if (!chosen || typeof chosen !== 'object' || chosen.capability !== 'creature-printed-attack:v1' ||
      chosen.sourceRevision !== sourceLoc.contract.revision ||
      !Array.isArray(chosen.damageTypes) || !chosen.damageTypes.every(t => typeof t === 'string') ||
      !Number.isSafeInteger(chosen.apCost) || chosen.apCost < 0 || chosen.apCost > 20 ||
      !Number.isSafeInteger(chosen.manaCost) || chosen.manaCost < 0 || chosen.manaCost > 1000 ||
      !Number.isSafeInteger(chosen.proposed) || chosen.proposed < 0 || chosen.proposed > 100000 ||
      !chosen.ability || typeof chosen.ability.name !== 'string' || !chosen.ability.name.trim()) {
    fail('invalid_adjudication');
  }
  if (chosen.rangeFeet !== undefined && chosen.rangeFeet !== null) {
    const limit = Number(chosen.rangeFeet);
    if (!Number.isFinite(limit) || limit <= 0 || limit > 300) {fail('invalid_adjudication');}
    const rangeCheck = require('./installedAuthoredAbilities').checkSingleTargetRange(room, command.source, command.target, limit);
    if (!rangeCheck.ok) {
      fail('target_out_of_range', Number.isFinite(rangeCheck.distanceFeet)
        ? `Target is ${Math.round(rangeCheck.distanceFeet * 10) / 10} ft away, beyond the ability's ${rangeCheck.rangeFeet} ft range.`
        : `Target range cannot be verified on this map (requires within ${rangeCheck.rangeFeet} ft).`);
    }
  }
  const payments = require('./spellPayments');
  const sourceBounds = resources(sourceLoc.token, command.source.kind);
  const expectedSource = {
    ap: payments.tempFirst(sourceBounds.ap.current, sourceBounds.ap.temp, chosen.apCost)
  };
  if (chosen.manaCost > 0) {
    expectedSource.mana = payments.tempFirst(sourceBounds.mana.current, sourceBounds.mana.temp, chosen.manaCost);
  }
  if (hash(command.actors[0].finalResources) !== hash(expectedSource)) {fail('invalid_resources');}
  if (command.actors[0].conditions?.length || command.actors[1].conditions?.length) {fail('invalid_consequence');}

  const finalAmount = command.adjudication?.finalAmount;
  if (!Number.isSafeInteger(finalAmount) || finalAmount < 0 || finalAmount > 100000) {fail('invalid_final_amount');}
  const damageSettlement = require('../shared/services/damageSettlement');
  const validDefense = damageSettlement.validateDefenseRecord(chosen.defense, {
    damageTypes: chosen.damageTypes,
    proposed: chosen.proposed,
    rollOutcome: 'hit',
    targetToken: targetLoc.token
  });
  if (!validDefense.ok) {fail(validDefense.code || 'invalid_adjudication');}
  const adjustmentReason = command.adjudication?.adjustmentReason ?? '';
  if (typeof adjustmentReason !== 'string' || adjustmentReason.length > 2000 ||
      (finalAmount !== validDefense.afterDefense && !adjustmentReason.trim())) {
    fail('adjustment_reason_required');
  }
  const targetHp = resources(targetLoc.token, command.target.kind).hp;
  const absorbed = Math.min(targetHp.temp, finalAmount);
  const baseLost = Math.min(targetHp.current, finalAmount - absorbed);
  const expectedFinalHp = { current: targetHp.current - baseLost, temp: targetHp.temp - absorbed };
  const validSettlement = damageSettlement.validateSettlementRecord(chosen.settlement, {
    proposed: chosen.proposed,
    afterDefense: validDefense.afterDefense,
    appliedAmount: finalAmount,
    tempHpAbsorbed: absorbed,
    baseHpLost: baseLost,
    beforeHp: { current: targetHp.current, temp: targetHp.temp },
    finalHp: expectedFinalHp
  });
  if (!validSettlement.ok) {fail(validSettlement.code || 'approval_mismatch');}
  if (hash(command.actors[1].finalResources) !== hash({ hp: expectedFinalHp })) {fail('invalid_resources');}
}
module.exports = { PERIODIC_STAGE, PASSIVE_TRIGGER_STAGE, finishStage, assertCanAct, assertCanMove, epoch, ledger, locate, permitted, resources, stage, knownReceipt, validateCommand, validateRef, refFor, hash, bytes, clone, fail, keys, own, publicCondition, publicContract, publicReceipt, protectedPath, authorityMetadataPath, preserveImportedActorMetadata, buildPaths, validateBuildEnvelope, prepareBuildUpdate, installBuildUpdate, CONDITION_FIELDS, POOLS, MAX_STANDARD_ACTORS, MAX_AREA_TARGETS, MAX_AREA_ACTORS };
