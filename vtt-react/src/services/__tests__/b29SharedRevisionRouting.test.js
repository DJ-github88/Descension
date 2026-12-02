import React from 'react';
import { render, act, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { registerStore } from '../../store/storeRegistry';
import { supportSpell } from '../spellConsequence';
import {
  definitionFromWizard,
  actionId,
  HEALTH_CAPABILITY
} from '../authoredAbility';
import { replaceAuthoredRegistry, catalogueEntry } from '../authoredAbilityRegistry';
import { selectOwnerAttachment } from '../actorConsequenceService';
import { registerSpellConsequenceHandlers } from '../spellConsequenceService';
import * as actorConsequenceService from '../actorConsequenceService';
import { resetBootstrapGateForTests, activatePrivateScope } from '../../persistence/bootstrapPrivacyGate';
import { createUserScope } from '../../persistence/scopeModel';
import {
  SpellLibraryProvider,
  useSpellLibrary,
  useSpellLibraryDispatch,
  libraryActionCreators
} from '../../components/spellcrafting-wizard/context/SpellLibraryContext';

let mockPersisted = null;
jest.mock('../../persistence/spellLibraryScopedStorage', () => ({
  loadSpellLibraryData: () => mockPersisted,
  saveSpellLibraryData: (data) => { mockPersisted = JSON.parse(JSON.stringify(data)); },
  loadCustomSpells: () => [],
  saveCustomSpells: () => {},
  loadDeletedSpellIds: () => [],
  saveDeletedSpellIds: () => {}
}));
jest.mock('../../services/firebase/userSpellService', () => ({
  loadUserSpells: () => Promise.resolve([])
}));

const clone = (v) => JSON.parse(JSON.stringify(v));

const ROOM_ID = 'room-b29-routing';
const MAP_ID = 'default';
const UID_B = 'player-b-uid';
const CHAR_ID_B = 'char-martyr-b';
const DEF_ID = '2179f6c4-4cd0-4713-b4ca-6fbcfc576203';

const PC_REF = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: MAP_ID,
  tokenId: 'pc-b',
  instanceId: 'inst-pc-b',
  ownerUid: UID_B,
  characterId: CHAR_ID_B
};

const STATS = {
  strength: 10,
  agility: 12,
  constitution: 14,
  intelligence: 10,
  spirit: 14,
  charisma: 12
};

const CASTER_B = {
  currentCharacterId: CHAR_ID_B,
  class: 'Martyr',
  stats: STATS,
  health: { current: 24, max: 40 },
  tempHealth: 6,
  mana: { current: 20, max: 20 },
  actionPoints: { current: 4, max: 4 }
};

const PC_TOKEN = {
  id: 'pc-b',
  mapId: MAP_ID,
  ownerUserId: UID_B,
  character: {
    id: CHAR_ID_B,
    name: 'Ilse',
    class: 'Martyr',
    stats: STATS,
    health: { current: 24, max: 40 },
    tempHealth: 6,
    mana: { current: 20, max: 20 },
    actionPoints: { current: 4, max: 4 },
    tempMana: 0,
    tempActionPoints: 0
  },
  state: {
    conditions: [],
    actorContract: { version: 1, ...PC_REF, primary: true, revision: 1 }
  }
};

function makePenitentDraft({ mana = 2, formula = '1d6 + caster_missing_health/4' } = {}) {
  return {
    name: 'Penitent Reckoning',
    description: 'Martyr Missing-Base-HP strike.',
    spellType: 'ACTION',
    icon: 'spell_holy_searinglight',
    typeConfig: { school: 'sacred', castTimeType: 'IMMEDIATE', castTime: 0 },
    effectTypes: ['damage'],
    effectsMap: { damage: true },
    damageConfig: {
      formula,
      damageType: 'direct',
      elementType: 'sacred',
      damageTypes: ['sacred'],
      resolution: 'DICE',
      globalResolution: 'DICE'
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 30,
      maxTargets: 1,
      targetRestrictions: ['enemy'],
      selectionMethod: 'manual',
      targetSelectionMethod: 'manual',
      movementBehavior: 'static'
    },
    targetingMode: 'unified',
    resourceCost: {
      components: [],
      actionPoints: 0,
      actionPointsSelected: true,
      mana,
      resourceTypes: ['actionPoints', 'mana'],
      resourceValues: { actionPoints: 0, mana }
    },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  };
}

function makeSavedRecord(draft, id = 'penitent-reckoning-shared') {
  return {
    ...clone(draft),
    id,
    isCustom: true,
    source: 'wizard',
    authoredDefinitionId: DEF_ID,
    authoredDraft: clone(draft),
    serializedData: JSON.stringify(draft, null, 2)
  };
}

function buildEntry(draft, { version = 1, revoked = false, creatureOnly = false } = {}) {
  const subject = {
    ...clone(draft),
    authoredDefinitionId: DEF_ID,
    authoredDraft: clone(draft)
  };
  const compiled = definitionFromWizard(subject, {
    roomId: ROOM_ID,
    classId: 'martyr',
    definitionVersion: version
  });
  expect(compiled.ok).toBe(true);
  const definitionHash = String(version).padStart(64, 'b');
  return {
    definitionRef: {
      roomId: ROOM_ID,
      definitionId: DEF_ID,
      definitionVersion: version,
      definitionHash
    },
    canonicalDefinition: compiled.definition,
    descriptor: {
      capabilityId: compiled.definition.capability || HEALTH_CAPABILITY,
      price: {
        ap: compiled.definition.resourceCost.actionPoints,
        mana: compiled.definition.resourceCost.mana
      },
      effect: {
        damageTypes: compiled.definition.effect?.damageTypes || []
      }
    },
    revoked,
    creatureOnly
  };
}

function registerOwnerStores(socket = null) {
  let charState = clone(CASTER_B);
  let gameState = {
    isInMultiplayer: true,
    multiplayerRoom: { id: ROOM_ID },
    multiplayerSocket: socket,
    actorConsequenceStatus: null
  };
  registerStore('authStore', { getState: () => ({ user: { uid: UID_B } }) });
  registerStore('characterStore', {
    getState: () => charState,
    setState: (patch) => { charState = { ...charState, ...(typeof patch === 'function' ? patch(charState) : patch) }; }
  });
  registerStore('gameStore', {
    getState: () => gameState,
    setState: (patch) => { gameState = { ...gameState, ...(typeof patch === 'function' ? patch(gameState) : patch) }; }
  });
  registerStore('creatureStore', { getState: () => ({ creatureTokens: [] }) });
  registerStore('characterTokenStore', { getState: () => ({ characterTokens: [clone(PC_TOKEN)] }) });
  registerStore('partyStore', { getState: () => ({ partyMembers: [] }), setState: () => {} });
  registerStore('combatStore', { getState: () => ({ turnOrder: [] }), setState: () => {} });
  registerStore('mapStore', { getState: () => ({ maps: [], currentMapId: MAP_ID }), setState: () => {} });
}

describe('B29 shared spell revision routing, slot reload, library re-import, and live sync', () => {
  beforeEach(() => {
    mockPersisted = null;
    resetBootstrapGateForTests();
    activatePrivateScope(createUserScope(UID_B));
    registerOwnerStores();
    expect(selectOwnerAttachment(PC_REF).success).toBe(true);
    replaceAuthoredRegistry(ROOM_ID, []);
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
    replaceAuthoredRegistry(null, []);
    resetBootstrapGateForTests();
  });

  test('slotted v1 routes to v1 before v2 approval, upgrades to v2 after approval, survives v1 revoke, and keeps local-edit/all-revoked refusals', () => {
    const v1Draft = makePenitentDraft({ mana: 2 });
    const v2Draft = makePenitentDraft({ mana: 3 });
    const slottedV1 = makeSavedRecord(v1Draft, 'player-b-slot-v1');

    const entryV1 = buildEntry(v1Draft, { version: 1, revoked: false });
    const entryV2 = buildEntry(v2Draft, { version: 2, revoked: false });

    // 1. Before v2 approval: second player's slotted v1 routes to v1 (0 AP, 2 mana, +4 missing base HP).
    replaceAuthoredRegistry(ROOM_ID, [entryV1]);
    const beforeV2 = supportSpell(slottedV1, CASTER_B);
    expect(beforeV2).toMatchObject({
      supported: true,
      definitionId: actionId(entryV1.definitionRef),
      price: { ap: 0, mana: 2 },
      reading: { constant: 4 },
      rollHealth: { current: 24, max: 40 }
    });

    // 2. After GM approves v2 (while v1 is still unrevoked): slotted v1 routes to v2 (0 AP, 3 mana).
    replaceAuthoredRegistry(ROOM_ID, [entryV2, entryV1]);
    const afterV2Approved = supportSpell(slottedV1, CASTER_B);
    expect(afterV2Approved).toMatchObject({
      supported: true,
      definitionId: actionId(entryV2.definitionRef),
      price: { ap: 0, mana: 3 },
      reading: { constant: 4 }
    });

    // 3. After GM revokes retired v1: slotted v1 STILL routes cleanly to active v2.
    const entryV1Revoked = buildEntry(v1Draft, { version: 1, revoked: true });
    replaceAuthoredRegistry(ROOM_ID, [entryV2, entryV1Revoked]);
    const afterV1Revoked = supportSpell(slottedV1, CASTER_B);
    expect(afterV1Revoked).toMatchObject({
      supported: true,
      definitionId: actionId(entryV2.definitionRef),
      price: { ap: 0, mana: 3 }
    });

    // 4. After both v1 and v2 are revoked: refuses clearly as revoked.
    const entryV2Revoked = buildEntry(v2Draft, { version: 2, revoked: true });
    replaceAuthoredRegistry(ROOM_ID, [entryV2Revoked, entryV1Revoked]);
    const allRevoked = supportSpell(slottedV1, CASTER_B);
    expect(allRevoked.supported).toBe(false);
    expect(allRevoked.reason).toMatch(/revoked/i);

    // 5. Unreviewed local edit (matches NO admitted entry) STILL refuses.
    replaceAuthoredRegistry(ROOM_ID, [entryV1]);
    const localEdit = makeSavedRecord(makePenitentDraft({ mana: 9 }), 'player-b-local-edit');
    const editRes = supportSpell(localEdit, CASTER_B);
    expect(editRes.supported).toBe(false);
    expect(editRes.reason).toMatch(/edited after GM admission/i);
  });

  test('an ordinary catalogue spell ignores a retired matching version and resolves the active revision', () => {
    const source = { spellId: 'catalogue-b29', classId: 'martyr', recordHash: 'a'.repeat(64) };
    const entry = (version, revoked) => ({
      definitionRef: { roomId: ROOM_ID, definitionId: 'catalogue-b29', definitionVersion: version, definitionHash: String(version).padStart(64, 'b') },
      canonicalDefinition: { catalogueSource: source, binding: { classId: 'martyr' } },
      descriptor: { capabilityId: HEALTH_CAPABILITY, price: { ap: 0, mana: version === 1 ? 2 : 3 } },
      revoked
    });
    replaceAuthoredRegistry(ROOM_ID, [entry(1, true), entry(2, false)]);
    expect(catalogueEntry(ROOM_ID, 'catalogue-b29', 'martyr', source.recordHash).definitionRef.definitionVersion).toBe(2);
  });

  test('persisted Action Bar slot without authoredDraft routes via authoredDefinitionId to latest active revision after reload', () => {
    const v1Draft = makePenitentDraft({ mana: 2 });
    const v2Draft = makePenitentDraft({ mana: 3 });
    const entryV1Revoked = buildEntry(v1Draft, { version: 1, revoked: true });
    const entryV2Active = buildEntry(v2Draft, { version: 2, revoked: false });

    // Matches the stripped shape persisted by actionBarPersistenceService.saveActionBarConfig.
    const reloadedSlot = {
      id: 'penitent-reckoning-shared',
      name: 'Penitent Reckoning',
      type: 'spell',
      icon: 'spell_holy_searinglight',
      definitionId: null,
      authoredDefinitionId: DEF_ID
    };

    replaceAuthoredRegistry(ROOM_ID, [entryV2Active, entryV1Revoked]);
    const res = supportSpell(reloadedSlot, CASTER_B);
    expect(res).toMatchObject({
      supported: true,
      definitionId: actionId(entryV2Active.definitionRef),
      price: { ap: 0, mana: 3 },
      reading: { constant: 4 }
    });

    replaceAuthoredRegistry(ROOM_ID, [entryV1Revoked]);
    const revokedOnly = supportSpell(reloadedSlot, CASTER_B);
    expect(revokedOnly.supported).toBe(false);
    expect(revokedOnly.reason).toMatch(/revoked/i);

    const entryCreatureOnly = buildEntry(v1Draft, { version: 1, creatureOnly: true });
    replaceAuthoredRegistry(ROOM_ID, [entryCreatureOnly]);
    const creatureRes = supportSpell(reloadedSlot, CASTER_B);
    expect(creatureRes.supported).toBe(false);
    expect(creatureRes.reason).toMatch(/placed creature only/i);
  });

  test('IMPORT_LIBRARY preserves exact shared identity on v2 revision collision while identical duplicate import still appends (Imported)', async () => {
    let api;
    function Probe() {
      api = { state: useSpellLibrary(), dispatch: useSpellLibraryDispatch() };
      return null;
    }
    mockPersisted = {
      version: 1,
      timestamp: '2026-11-28T00:00:00.000Z',
      data: { spells: [], categories: [], collections: [], selectedSpell: null }
    };
    render(
      <SpellLibraryProvider>
        <Probe />
      </SpellLibraryProvider>
    );

    const v1Record = makeSavedRecord(makePenitentDraft({ mana: 2 }), 'shared-penitent-id');
    const v2Record = makeSavedRecord(makePenitentDraft({ mana: 3 }), 'shared-penitent-id');

    await act(async () => {
      api.dispatch(libraryActionCreators.importLibrary({ spells: [clone(v1Record)], categories: [] }));
    });
    expect(api.state.spells).toHaveLength(1);

    // Import Creator's edited v2 (same library id + same authoredDefinitionId, changed mana 2 -> 3).
    await act(async () => {
      api.dispatch(libraryActionCreators.importLibrary({ spells: [clone(v2Record)], categories: [] }));
    });
    expect(api.state.spells).toHaveLength(2);
    const [importedV1, importedV2] = api.state.spells;
    expect(importedV1.id).toBe('shared-penitent-id');
    expect(importedV1.resourceCost.mana).toBe(2);
    expect(importedV2.id).not.toBe(importedV1.id);
    expect(importedV2.name).toBe('Penitent Reckoning');
    expect(importedV2.authoredDraft.name).toBe('Penitent Reckoning');
    expect(JSON.parse(importedV2.serializedData).name).toBe('Penitent Reckoning');
    expect(importedV2.authoredDefinitionId).toBe(DEF_ID);
    expect(importedV2.resourceCost.mana).toBe(3);

    const compiledV2 = definitionFromWizard(clone(importedV2), {
      roomId: ROOM_ID,
      classId: 'martyr',
      definitionVersion: 2
    });
    expect(compiledV2.ok).toBe(true);
    expect(compiledV2.definition.name).toBe('Penitent Reckoning');
    expect(compiledV2.definition.resourceCost.mana).toBe(3);

    // Identical v1 duplicate import still gets " (Imported)" to preserve existing import identity contract.
    await act(async () => {
      api.dispatch(libraryActionCreators.importLibrary({ spells: [clone(v1Record)], categories: [] }));
    });
    expect(api.state.spells).toHaveLength(3);
    expect(api.state.spells[2].name).toBe('Penitent Reckoning (Imported)');
    expect(api.state.spells[2].authoredDraft.name).toBe('Penitent Reckoning (Imported)');
    await waitFor(() => expect(mockPersisted.data.spells).toHaveLength(3));
  });

  test('registerSpellConsequenceHandlers refreshes admitted abilities on actor_authored_updated for active room only', () => {
    const handlers = {};
    const mockSocket = {
      connected: true,
      on: jest.fn((event, fn) => { handlers[event] = fn; }),
      off: jest.fn((event) => { delete handlers[event]; })
    };
    registerOwnerStores(mockSocket);
    const reqSpy = jest.spyOn(actorConsequenceService, 'requestActorEvent').mockResolvedValue({
      success: true,
      roomId: ROOM_ID,
      entries: [],
      creatureSources: [],
      revision: 2
    });

    const cleanupHandlers = registerSpellConsequenceHandlers({ socket: mockSocket });
    expect(typeof handlers.actor_authored_updated).toBe('function');

    handlers.actor_authored_updated({ roomId: 'other-room', revision: 1 });
    expect(reqSpy).not.toHaveBeenCalled();

    handlers.actor_authored_updated({ roomId: ROOM_ID, revision: 2 });
    expect(reqSpy).toHaveBeenCalledWith('actor_authored_list', { roomId: ROOM_ID });

    cleanupHandlers();
    expect(mockSocket.off).toHaveBeenCalledWith('actor_authored_updated', expect.any(Function));
  });
});
