import {
  actionBarAdmissionState,
  admissionAttentionText,
  slotWithAdmission
} from '../actionBarAdmission';

const ROOM = 'room-b29-ui';
const DEF = '2179f6c4-4cd0-4713-b4ca-6fbcfc576203';
const entry = (version, { revoked = false, creatureOnly = false } = {}) => ({
  definitionRef: { roomId: ROOM, definitionId: DEF, definitionVersion: version, definitionHash: String(version).padStart(64, 'b') },
  canonicalDefinition: { name: 'Penitent Reckoning', binding: { classId: 'martyr' } },
  descriptor: { price: { ap: 0, mana: version === 1 ? 2 : 3 } },
  revoked,
  creatureOnly
});
const slot = overrides => ({ type: 'spell', id: 'penitent-reckoning-shared', name: 'Penitent Reckoning', authoredDefinitionId: DEF, ...overrides });

describe('Action Bar admitted-version attention', () => {
  test('a slot saved on the current admitted version needs no attention', () => {
    const state = actionBarAdmissionState(slot({ authoredDefinitionVersion: 1 }), [entry(1)], ROOM);
    expect(state).toMatchObject({ needsAttention: false, savedVersion: 1, latestVersion: 1 });
    expect(admissionAttentionText(state)).toBeNull();
  });

  test('a newer admitted version marks the saved slot and names the version to select', () => {
    const state = actionBarAdmissionState(slot({ authoredDefinitionVersion: 1 }), [entry(2), entry(1)], ROOM);
    expect(state).toMatchObject({ needsAttention: true, reason: 'replaced', savedVersion: 1, latestVersion: 2 });
    expect(state.current.definitionRef.definitionVersion).toBe(2);
    expect(admissionAttentionText(state)).toMatch(/newer admitted version 2/i);
  });

  test('a withdrawn saved version still offers the current admitted version', () => {
    const state = actionBarAdmissionState(slot({ authoredDefinitionVersion: 1 }), [entry(2), entry(1, { revoked: true })], ROOM);
    expect(state).toMatchObject({ needsAttention: true, reason: 'withdrawn', latestVersion: 2 });
    expect(admissionAttentionText(state)).toMatch(/withdrawn.*select.*2/i);
  });

  test('all revoked versions show a withdrawal with no selectable version', () => {
    const state = actionBarAdmissionState(slot({ authoredDefinitionVersion: 1 }), [entry(2, { revoked: true }), entry(1, { revoked: true })], ROOM);
    expect(state).toMatchObject({ needsAttention: true, reason: 'withdrawn', current: null });
    expect(admissionAttentionText(state)).toMatch(/ask the GM/i);
  });

  test('a legacy persisted slot without version still notices a replaced/revoked history', () => {
    const state = actionBarAdmissionState(slot({}), [entry(2), entry(1, { revoked: true })], ROOM);
    expect(state).toMatchObject({ needsAttention: true, reason: 'replaced', latestVersion: 2 });
    const currentOnly = actionBarAdmissionState(slot({}), [entry(2)], ROOM);
    expect(currentOnly.needsAttention).toBe(false);
    const ambiguous = actionBarAdmissionState(slot({}), [entry(2), entry(1)], ROOM);
    expect(ambiguous).toMatchObject({ needsAttention: true, reason: 'select', latestVersion: 2 });
  });

  test('an ordinary catalogue spell finds its admitted revisions by spell id and class', () => {
    const catalogue = (version, opts) => ({
      ...entry(version, opts),
      canonicalDefinition: {
        ...entry(version, opts).canonicalDefinition,
        catalogueSource: { spellId: 'minstrel_opening_chord', classId: 'minstrel', recordHash: 'a'.repeat(64) }
      }
    });
    const state = actionBarAdmissionState(
      { type: 'spell', id: 'minstrel_opening_chord', name: 'Opening Chord' },
      [catalogue(2), catalogue(1, { revoked: true })],
      ROOM,
      { className: 'Minstrel' }
    );
    expect(state).toMatchObject({ needsAttention: true, reason: 'replaced', latestVersion: 2 });
  });

  test('selecting the current version records the exact admitted ref on the slot', () => {
    const selected = slotWithAdmission(slot({}), entry(2));
    expect(selected).toMatchObject({
      authoredDefinitionId: DEF,
      authoredDefinitionVersion: 2,
      authoredDefinitionHash: String(2).padStart(64, 'b'),
      admittedDefinitionId: `authored:${DEF}:2:${String(2).padStart(64, 'b')}`,
      admittedRoomId: ROOM
    });
  });
});
