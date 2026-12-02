/**
 * Player → GM review requests for one saved Wizard spell revision.
 *
 * A request carries the exact library record bytes the player submitted. The server
 * freezes that copy; later local edits never reach it. Approval reuses the existing
 * GM admission path (definitionFromWizard → compileDefinition → registry planAdmit)
 * with the frozen record. Nothing here spends, applies or installs anything by itself.
 *
 * Custody is process memory keyed by the live room object (never gameState, so it is
 * not broadcast, checkpointed or exported). Pending requests do not survive a server
 * restart; the requester's client keeps its own copy and can resubmit it unchanged.
 */
const actors = require('./actorConsequences');
const pure = require('../shared/services/authoredAbility');
const definitions = require('./installedDefinitionRegistry');

const MAX_RECORD_BYTES = 96 * 1024;
const MAX_OPEN_PER_REQUESTER = 10;
const MAX_REASON = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const custody = new WeakMap();

const requestsFor = room => {
  let map = custody.get(room);
  if (!map) { map = new Map(); custody.set(room, map); }
  return map;
};
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

/** Compile a record exactly as GM admission would, for the given registry version. */
function compileRecord(roomId, record, classId, definitionVersion) {
  const mapped = pure.definitionFromWizard(record, { roomId, definitionVersion, classId });
  if (!mapped.ok) actors.fail(mapped.code || 'authored_review_unsupported', mapped.reason);
  const compiled = definitions.compileDefinition(mapped.definition);
  if (!compiled.ok) actors.fail(compiled.code || 'authored_review_unsupported', compiled.path);
  return compiled;
}

function nextVersion(registryEntries, definitionId) {
  return 1 + Math.max(0, ...registryEntries.filter(e => e.definitionRef.definitionId === definitionId).map(e => e.definitionRef.definitionVersion));
}

function view(entry, { forGM }) {
  return actors.clone({
    requestId: entry.requestId,
    roomId: entry.roomId,
    status: entry.status,
    spellName: entry.spellName,
    definitionId: entry.definitionId,
    classId: entry.classId,
    recordHash: entry.recordHash,
    summary: entry.summary,
    price: entry.price,
    submittedAt: entry.submittedAt,
    decidedAt: entry.decidedAt,
    declineReason: entry.declineReason,
    definitionRef: entry.definitionRef,
    // The requester always knows their own name; only the GM sees who sent it.
    ...(forGM ? { requesterUid: entry.requesterUid, requesterName: entry.requesterName, characterName: entry.characterName } : {}),
    record: entry.record
  });
}

function submit(room, { uid, player, registryEntries }, input) {
  actors.keys(input, ['roomId', 'requestId', 'record', 'classId']);
  if (!UUID.test(input.requestId || '')) actors.fail('invalid_consequence');
  if (!pure.CLASS_IDS.includes(input.classId)) actors.fail('authored_review_class_unknown');
  if (!input.record || typeof input.record !== 'object' || Array.isArray(input.record)) actors.fail('invalid_consequence');
  if (actors.bytes(input.record) > MAX_RECORD_BYTES) actors.fail('authored_record_capacity');
  if (!text(input.record.authoredDefinitionId, 200) || !text(input.record.name, 200)) actors.fail('authored_review_not_wizard_record');
  const record = actors.clone(input.record);
  const recordHash = actors.hash(record);
  const contentHash = actors.hash({ recordHash, classId: input.classId });
  const map = requestsFor(room);
  const existing = map.get(input.requestId);
  if (existing) {
    if (existing.requesterUid !== uid || existing.contentHash !== contentHash) actors.fail('REQUEST_ID_CONFLICT');
    return { entry: existing, replay: true };
  }
  // A reconnecting client that lost its requestId must not create a second copy of the same bytes.
  const duplicate = [...map.values()].find(e => e.requesterUid === uid && e.contentHash === contentHash && e.status === 'pending');
  if (duplicate) return { entry: duplicate, replay: true };
  if ([...map.values()].filter(e => e.requesterUid === uid && e.status === 'pending').length >= MAX_OPEN_PER_REQUESTER) actors.fail('authored_review_capacity');
  // Refuse anything the existing compiler cannot admit, before it reaches the GM.
  const compiled = compileRecord(room.id, record, input.classId, nextVersion(registryEntries, record.authoredDefinitionId));
  const d = compiled.canonicalDefinition;
  const entry = {
    requestId: input.requestId,
    roomId: room.id,
    requesterUid: uid,
    requesterName: typeof player.name === 'string' ? player.name.slice(0, 120) : null,
    characterName: (player.characterName || player.character?.name || null),
    status: 'pending',
    spellName: record.name,
    definitionId: record.authoredDefinitionId,
    classId: input.classId,
    record: deepFreeze(record),
    recordHash,
    contentHash,
    summary: pure.definitionSummary(d),
    price: d.resourceCost ? { ap: d.resourceCost.actionPoints ?? 0, mana: d.resourceCost.mana ?? 0 } : null,
    submittedAt: new Date().toISOString(),
    decidedAt: null,
    declineReason: null,
    definitionRef: null,
    admissionRequestId: null
  };
  map.set(entry.requestId, entry);
  return { entry, replay: false };
}

function get(room, requestId) {
  const entry = requestsFor(room).get(requestId);
  if (!entry) actors.fail('authored_review_not_found');
  return entry;
}

function list(room, { uid, isGM }) {
  return [...requestsFor(room).values()]
    .filter(e => isGM || e.requesterUid === uid)
    .sort((a, b) => (a.status === 'pending') === (b.status === 'pending') ? a.submittedAt.localeCompare(b.submittedAt) : a.status === 'pending' ? -1 : 1)
    .map(e => view(e, { forGM: isGM }));
}

function validateDecision(input) {
  actors.keys(input, ['roomId', 'requestId', 'decision', 'expectedRegistryRevision', 'reason']);
  if (!UUID.test(input.requestId || '') || !['approve', 'decline'].includes(input.decision)) actors.fail('invalid_consequence');
  if (input.decision === 'approve' && !Number.isSafeInteger(input.expectedRegistryRevision)) actors.fail('invalid_consequence');
  if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > MAX_REASON)) actors.fail('invalid_consequence');
}

/** Admission input for the existing admit path, built only from the frozen submitted record. */
function admissionInput(room, entry, expectedRegistryRevision, registryEntries, newRequestId) {
  if (!entry.admissionRequestId) entry.admissionRequestId = newRequestId();
  return {
    roomId: room.id,
    requestId: entry.admissionRequestId,
    expectedRegistryRevision,
    record: actors.clone(entry.record),
    definitionVersion: nextVersion(registryEntries, entry.definitionId),
    classId: entry.classId
  };
}

/** If an earlier approve attempt already landed (lost ack), settle from the registry decision. */
function settledAdmission(room, entry) {
  if (!entry.admissionRequestId) return null;
  const registry = require('./installedAuthoredAbilities').registry(room);
  return registry.decisions.find(d => d.requestId === entry.admissionRequestId && d.action === 'admit')?.definitionRef || null;
}

function markApproved(entry, definitionRef) {
  entry.status = 'approved';
  entry.definitionRef = actors.clone(definitionRef);
  entry.decidedAt = entry.decidedAt || new Date().toISOString();
}

function markDeclined(entry, reason) {
  entry.status = 'declined';
  entry.declineReason = reason ? reason.slice(0, MAX_REASON) : null;
  entry.decidedAt = new Date().toISOString();
}

module.exports = { submit, get, list, view, validateDecision, admissionInput, settledAdmission, markApproved, markDeclined, compileRecord, MAX_RECORD_BYTES };
