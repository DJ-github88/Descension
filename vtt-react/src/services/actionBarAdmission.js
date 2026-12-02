/** Action Bar admission binding: the slot names one room-admitted definition version.
 * A GM replacement/withdrawal changes the installed registry, not the slot by itself; the
 * player sees the exact saved version and can explicitly select the current admitted one. */
const ACTION_ID = /^authored:([0-9a-f-]{36}):(\d+):([0-9a-f]{64})$/i;

export function parseActionId(value) {
  const match = ACTION_ID.exec(String(value || ''));
  if (!match) return null;
  return { definitionId: match[1], definitionVersion: Number(match[2]), definitionHash: match[3] };
}

export function slotDefinitionId(slot) {
  if (!slot || slot.type !== 'spell') return null;
  if (typeof slot.authoredDefinitionId === 'string' && slot.authoredDefinitionId) return slot.authoredDefinitionId;
  const parsed = parseActionId(slot.id);
  if (parsed) return parsed.definitionId;
  if (typeof slot.definitionId === 'string' && slot.definitionId && !slot.definitionId.startsWith('authored:')) return slot.definitionId;
  return null;
}

export function slotAdmissionVersion(slot) {
  if (!slot) return 0;
  const parsed = parseActionId(slot.id);
  const explicit = Number(slot.authoredDefinitionVersion ?? slot.admittedVersion ?? slot.definitionVersion);
  if (Number.isSafeInteger(explicit) && explicit > 0) return explicit;
  return parsed?.definitionVersion || 0;
}

const versionOf = entry => Number(entry?.definitionRef?.definitionVersion) || 0;
const byVersion = (a, b) => versionOf(b) - versionOf(a);
const classKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** The slot's saved version versus the currently usable admitted versions for the same definition. */
export function actionBarAdmissionState(slot, entries = [], roomId = null, options = {}) {
  const definitionId = slotDefinitionId(slot);
  const source = Array.isArray(entries) ? entries : [];
  let all = definitionId ? source.filter(entry =>
    entry?.definitionRef?.definitionId === definitionId &&
    (!roomId || entry.definitionRef.roomId === roomId)
  ) : [];
  // Ordinary class/catalogue cards are keyed by their spell id in the room registry, not by
  // the saved library id. Match the pinned catalogue source and the caster's class.
  if (!all.length && slot?.type === 'spell' && slot?.id) {
    const wantedClass = classKey(options.className);
    all = source.filter(entry => {
      const catalogue = entry?.canonicalDefinition?.catalogueSource;
      return catalogue?.spellId === slot.id &&
        (!roomId || entry.definitionRef?.roomId === roomId) &&
        (!wantedClass || classKey(catalogue.classId) === wantedClass);
    });
  }
  if (!all.length) return null;
  const versions = all.filter(entry => !entry.revoked && !entry.creatureOnly).sort(byVersion);
  const current = versions[0] || null;
  const savedVersion = slotAdmissionVersion(slot);
  const saved = savedVersion ? all.find(entry => versionOf(entry) === savedVersion) || null : null;
  const revoked = all.filter(entry => entry.revoked).sort(byVersion);
  const newer = current && (!saved || versionOf(current) > versionOf(saved));
  // Legacy stripped slots have no saved version. Do not accuse a current-only slot, but do
  // surface a withdrawal that happened after the old slot was persisted.
  const legacyWithdrawn = !savedVersion && !current && revoked.length > 0;
  const legacyReplaced = !savedVersion && !!current && revoked.length > 0;
  const legacyAmbiguous = !savedVersion && versions.length > 1;
  const needsAttention = Boolean(!current || saved?.revoked || (newer && !!saved) || legacyWithdrawn || legacyReplaced || legacyAmbiguous);
  let reason = null;
  if (!current) reason = revoked.length ? 'withdrawn' : 'unavailable';
  else if (saved?.revoked) reason = 'withdrawn';
  else if ((newer && saved) || legacyReplaced) reason = 'replaced';
  else if (legacyAmbiguous) reason = 'select';
  return {
    definitionId: definitionId || all[0]?.definitionRef?.definitionId || null,
    savedVersion: savedVersion || null,
    current,
    versions,
    revoked,
    needsAttention,
    reason,
    latestVersion: versionOf(current) || null
  };
}

/** Persist the explicitly selected admitted version on the slot (never invents terms). */
export function slotWithAdmission(slot, entry) {
  if (!slot || !entry?.definitionRef) return slot;
  const { definitionId, definitionVersion, definitionHash, roomId } = entry.definitionRef;
  return {
    ...slot,
    ...(entry.canonicalDefinition?.name ? { name: entry.canonicalDefinition.name } : {}),
    authoredDefinitionId: slot.authoredDefinitionId || definitionId,
    authoredDefinitionVersion: definitionVersion,
    authoredDefinitionHash: definitionHash,
    admittedDefinitionId: `authored:${definitionId}:${definitionVersion}:${definitionHash}`,
    admittedRoomId: roomId || slot.admittedRoomId || null
  };
}

export function admissionAttentionText(state) {
  if (!state?.needsAttention) return null;
  if (!state.current) return 'Needs attention — admission withdrawn; ask the GM to admit a current version.';
  if (state.reason === 'withdrawn') return `Needs attention — saved version ${state.savedVersion || ''} was withdrawn; select the currently admitted version ${state.latestVersion}.`;
  if (state.reason === 'select') return `Needs attention — multiple admitted versions are available; select the current admitted version ${state.latestVersion}.`;
  return `Needs attention — a newer admitted version ${state.latestVersion} is available; select it before casting.`;
}
