/**
 * MYTHRILL X04 | Client Gear Wear Settlement, Resistances, Reconnect Parity & Stale Item-Grant Closure UX
 */
import useCharacterStore from '../../store/characterStore';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import { registerStore } from '../../store/storeRegistry';
import { create } from 'zustand';
import { consumeBlockReceipt, useBlockingStore } from '../blockingService';
import { emptyCustody, recordDeclaration } from '../blockingCustody';
import { CAPABILITY, DEFINITION_ID, DEFINITION_HASH, eligiblePieces } from '../equipmentBlocking';
import {
  useSpellConsequenceStore,
  routeSpellCast,
  sendSpellApproval,
  saveSpellDraft,
  loadSpellDraft,
  dismissGmStatus,
  dismissOwnerStatus,
  refreshSpellApprovals,
  gmDeclineSpell,
  registerSpellConsequenceHandlers,
  spellDraftContext
} from '../spellConsequenceService';
import { requestActorEvent, refreshActorSnapshot } from '../actorConsequenceService';
import { retainLatestSpell, spellContext } from '../spellConsequenceCustody';
import { replaceAuthoredRegistry } from '../authoredAbilityRegistry';
import { actionId } from '../authoredAbility';
import { buildItemGrantForEquipped, projectEquipmentForSync, ITEM_GRANT_INELIGIBLE_CODES } from '../itemAbilityEligibility';
import { describeTerminalOutcome, derivePendingCombatDecisions, openPendingCombatDecision } from '../pendingCombatDecisions';
import { resolveReconnectCharacterState } from '../../components/multiplayer/roomJoinHandler';

jest.mock('../../persistence/scopedNativeFamily', () => {
  const mem = new Map();
  return {
    createScopedNativeFamily: ({ familyId }) => ({
      load: keys => mem.get(`${familyId}:${JSON.stringify(keys)}`) || null,
      save: (value, keys) => {
        mem.set(`${familyId}:${JSON.stringify(keys)}`, JSON.parse(JSON.stringify(value)));
        return { status: 'OK' };
      }
    }),
    __reset: () => mem.clear()
  };
});

jest.mock('../../persistence/scopedConsumer', () => {
  const actual = jest.requireActual('../../persistence/scopedConsumer');
  return {
    ...actual,
    captureOwnerGuard: () => ({ ok: true, isCurrent: () => true }),
    resolveActiveScope: () => {
      const uid = require('../../store/authStore').default.getState()?.user?.uid || 'owner-uid';
      return { scopeKind: 'user', scopeId: uid };
    }
  };
});

let mockSupportOverride = null;
jest.mock('../spellConsequence', () => {
  const actual = jest.requireActual('../spellConsequence');
  return {
    ...actual,
    supportSpell: (spellLike, character) => {
      if (mockSupportOverride && spellLike?.id === mockSupportOverride.definitionId) {
        return mockSupportOverride;
      }
      return actual.supportSpell(spellLike, character);
    }
  };
});

jest.mock('../actorConsequenceService', () => ({
  refOf: t => (t?.state?.actorContract ? {
    kind: t.state.actorContract.kind,
    roomId: t.state.actorContract.roomId,
    mapId: t.state.actorContract.mapId,
    tokenId: t.state.actorContract.tokenId,
    instanceId: t.state.actorContract.instanceId,
    ...(t.state.actorContract.ownerUid ? { ownerUid: t.state.actorContract.ownerUid } : {}),
    ...(t.state.actorContract.characterId ? { characterId: t.state.actorContract.characterId } : {})
  } : null),
  findActor: ref => {
    if (!ref) return null;
    const pcs = require('../../store/characterTokenStore').default.getState().characterTokens || [];
    const npcs = require('../../store/creatureStore').default.getState().creatureTokens || [];
    return [...pcs, ...npcs].find(t =>
      t?.state?.actorContract?.tokenId === ref.tokenId &&
      t?.state?.actorContract?.instanceId === ref.instanceId &&
      t?.state?.actorContract?.mapId === ref.mapId
    ) || null;
  },
  inSharedRoom: () => true,
  refreshActorSnapshot: jest.fn(async () => ({
    success: true,
    roomId: require('../../store/gameStore').default.getState().multiplayerRoom?.id || 'room-1',
    actionEpoch: 'epoch-1',
    commitSequence: 1
  })),
  prepareActorCommand: jest.fn(),
  submitPreparedActorCommand: jest.fn(),
  retryActorCommand: jest.fn(),
  requestActorEvent: jest.fn(async () => ({ success: true })),
  roomResourceProjection: () => {
    const pc = require('../../store/characterTokenStore').default.getState().characterTokens?.[0];
    if (!pc?.state?.actorContract) return null;
    const c = pc.state.actorContract;
    return {
      roomActorProjection: {
        ref: {
          kind: c.kind,
          roomId: c.roomId,
          mapId: c.mapId,
          tokenId: c.tokenId,
          instanceId: c.instanceId,
          ...(c.ownerUid ? { ownerUid: c.ownerUid } : {}),
          ...(c.characterId ? { characterId: c.characterId } : {})
        }
      }
    };
  },
  applyAcceptedConsequence: jest.fn()
}));

jest.mock('../acceptedResultFeed', () => ({ chatLineFor: (_r, line) => line }));

const mockConditionStore = create(() => ({ getActiveEffects: () => [] }));
const mockInventoryStore = create((set) => ({
  items: [],
  addItem: jest.fn(item => {
    set(s => ({ items: [...s.items, item] }));
    return { success: true };
  })
}));
const mockChatStore = create(() => ({
  notifications: { combat: [] },
  addNotification: jest.fn()
}));

const ROOM_ID = 'room-1';
const OWNER_UID = 'owner-uid';
const GM_UID = 'gm-uid';
const CHAR_ID = 'char-1';
const makePcRef = (roomId = ROOM_ID) => ({
  kind: 'character',
  roomId,
  mapId: 'default',
  tokenId: 'pc-tok',
  instanceId: 'pc-tok',
  ownerUid: OWNER_UID,
  characterId: CHAR_ID
});
const makeFoeRef = (roomId = ROOM_ID) => ({
  kind: 'creature',
  roomId,
  mapId: 'default',
  tokenId: 'foe-tok',
  instanceId: 'foe-tok'
});

const PC_REF = makePcRef(ROOM_ID);
const FOE_REF = makeFoeRef(ROOM_ID);

const EMBER_DEF_REF = { definitionId: 'ember-pulse-def', definitionHash: 'hash-ember-1' };
const EMBER_SPELL_ID = actionId(EMBER_DEF_REF);

function makeItemSignet(itemId, durability = 'd8') {
  const draft = {
    name: 'Ember Pulse',
    description: 'Released ember burst from Emberbrand Signet',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'ember' },
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d6+2', resolution: 'DICE' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['enemy'] },
    resourceCost: { actionPoints: 1, mana: 2 }
  };
  return {
    id: itemId,
    name: 'Emberbrand Signet',
    type: 'accessory',
    subtype: 'RING',
    slots: ['ring'],
    durability,
    maxDurability: 'd8',
    isEquipped: true,
    authoredAbility: {
      schemaVersion: 1,
      librarySpellId: 'spell-ember-pulse',
      record: {
        ...draft,
        authoredDraft: draft,
        authoredDefinitionId: 'ember-pulse-def'
      }
    }
  };
}

function seedRoomActors(roomId = ROOM_ID) {
  const pcRef = makePcRef(roomId);
  const foeRef = makeFoeRef(roomId);
  useCharacterTokenStore.setState({
    characterTokens: [{
      id: 'pc-tok',
      mapId: 'default',
      ownerUserId: OWNER_UID,
      character: {
        id: CHAR_ID,
        name: 'Kaelen',
        class: 'Arcanoneer',
        health: { current: 30, max: 30 },
        mana: { current: 10, max: 20 },
        actionPoints: { current: 3, max: 5 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        equipment: {}
      },
      state: {
        conditions: [],
        actorContract: { version: 1, ...pcRef, revision: 1, primary: true }
      }
    }]
  });
  useCreatureStore.setState({
    creatureTokens: [{
      id: 'foe-tok',
      mapId: 'default',
      name: 'Ashclaw',
      stats: { maxHp: 30, maxMana: 10, maxAP: 4 },
      state: {
        currentHp: 30,
        currentMana: 10,
        currentActionPoints: 4,
        tempHealth: 0,
        conditions: [],
        actorContract: { version: 1, ...foeRef, revision: 1 }
      }
    }]
  });
  return { pcRef, foeRef };
}

function resetStores() {
  jest.requireMock('../../persistence/scopedNativeFamily').__reset();
  mockSupportOverride = null;
  replaceAuthoredRegistry(null, []);
  mockInventoryStore.setState({
    items: [],
    addItem: jest.fn(item => {
      mockInventoryStore.setState(s => ({ items: [...s.items, item] }));
      return { success: true };
    })
  });
  mockChatStore.setState({ notifications: { combat: [] } });
  mockChatStore.getState().addNotification.mockClear();
  requestActorEvent.mockReset().mockResolvedValue({ success: true });
  refreshActorSnapshot.mockReset().mockImplementation(async () => ({
    success: true,
    roomId: useGameStore.getState().multiplayerRoom?.id || ROOM_ID,
    actionEpoch: 'epoch-1',
    commitSequence: 1
  }));

  registerStore('authStore', useAuthStore);
  registerStore('gameStore', useGameStore);
  registerStore('characterStore', useCharacterStore);
  registerStore('characterTokenStore', useCharacterTokenStore);
  registerStore('creatureStore', useCreatureStore);
  registerStore('conditionStore', mockConditionStore);
  registerStore('inventoryStore', mockInventoryStore);
  registerStore('chatStore', mockChatStore);

  useAuthStore.setState({ user: { uid: OWNER_UID } });
  useGameStore.setState({
    isInMultiplayer: true,
    isGMMode: false,
    multiplayerRoom: { id: ROOM_ID },
    multiplayerSocket: { id: 'sock-1', connected: true, emit: jest.fn() },
    gridSize: 50,
    feetPerTile: 5
  });
  seedRoomActors(ROOM_ID);
  useCharacterStore.setState({
    currentCharacterId: CHAR_ID,
    id: CHAR_ID,
    name: 'Kaelen',
    class: 'Arcanoneer',
    race: '',
    subrace: '',
    stats: { strength: 10, constitution: 10, agility: 10, intelligence: 10, spirit: 10, charisma: 10 },
    exhaustionLevel: 0,
    health: { current: 30, max: 30 },
    mana: { current: 10, max: 20 },
    actionPoints: { current: 3, max: 5 },
    equipment: {},
    equipmentBonuses: { armor: 0, resistances: {} },
    resistances: {},
    _equipmentResistanceApplied: undefined,
    roomEquipmentCustody: emptyCustody(),
    derivedStats: { racialResistances: {} },
    inventory: { items: [], currency: { platinum: 0, gold: 0, silver: 0, copper: 0 }, encumbranceState: 'normal' },
    saveCurrentCharacter: jest.fn(async () => ({ status: 'OK' }))
  });
  useBlockingStore.setState({
    ownView: null,
    offers: {},
    ownPending: {},
    blockListRoomId: ROOM_ID,
    ownerStatus: null,
    ownerOpen: false,
    gmOffers: {},
    gmPending: {},
    gmStatus: {},
    gmViews: {},
    notice: null,
    closedOffers: []
  });
  useSpellConsequenceStore.setState({
    owner: null,
    ownerStatus: null,
    gmPending: {},
    gmStatus: {},
    ownPending: null,
    spellListRoomId: ROOM_ID,
    closedCodes: {},
    relationshipRevision: 0,
    relationshipRevisions: {},
    activeCreatureApprovalId: null,
    targetProposals: []
  });
}

beforeAll(() => {
  if (typeof global.crypto !== 'object' || typeof global.crypto.randomUUID !== 'function') {
    const nodeCrypto = require('crypto');
    global.crypto = { ...(global.crypto || {}), randomUUID: () => nodeCrypto.randomUUID() };
  }
});

beforeEach(() => {
  jest.useRealTimers();
  resetStores();
});

describe('blockingService.consumeBlockReceipt + wear settlement & GM refresh', () => {
  function buildWearReceipt({ commandId, blockingRevision, beforeDie, afterDie, broken }) {
    return {
      success: true,
      receipt: {
        version: 1,
        roomId: ROOM_ID,
        commandId,
        acceptedAt: Date.now(),
        source: FOE_REF,
        target: PC_REF,
        actors: [
          { ref: FOE_REF, finalResources: { ap: { current: 2, temp: 0 } } },
          {
            ref: PC_REF,
            finalResources: { hp: { current: 25, temp: 0 } },
            equipmentWear: {
              slot: 'chest',
              itemId: 'hide-1',
              name: 'Hide Jerkin',
              beforeDie,
              afterDie,
              broken,
              blockingRevision
            }
          }
        ],
        adjudication: {
          definitionId: DEFINITION_ID,
          definitionVersionOrHash: DEFINITION_HASH,
          finalAmount: 5,
          chosenResult: JSON.stringify({
            capability: CAPABILITY,
            approvalId: `app-${commandId}`,
            names: { source: 'Ashclaw', target: 'Kaelen' },
            attack: { ability: { name: 'Claw' }, apCost: 2 },
            block: { slot: 'chest', name: 'Hide Jerkin', kind: 'armor', die: beforeDie, face: 1, defending: false, reduction: 1 },
            manual: []
          })
        }
      }
    };
  }

  test('applies non-breaking wear strictly once, unequips broken gear to pack with recomputed equipmentBonuses + multiplayer sync, and refreshes GM gmViews', async () => {
    const chestArmor = {
      id: 'hide-1',
      name: 'Hide Jerkin',
      type: 'armor',
      subtype: 'LEATHER',
      durability: 'd6',
      maxDurability: 'd8',
      combatStats: { armorClass: { value: 3 } }
    };
    const equipment = { chest: chestArmor };
    const decl = {
      version: 1,
      revision: 1,
      mode: 'block',
      pieces: [{ slot: 'chest', itemId: 'hide-1', name: 'Hide Jerkin', kind: 'armor', currentDie: 'd6', broken: false }]
    };
    const declaredCustody = recordDeclaration({ equipment, items: [], custody: emptyCustody() }, PC_REF, decl, eligiblePieces(equipment)).state.custody;

    const socketEmit = jest.fn();
    useGameStore.setState({ multiplayerSocket: { id: 'sock-1', connected: true, emit: socketEmit } });
    useCharacterStore.setState({
      equipment,
      equipmentBonuses: { armor: 3, resistances: {} },
      roomEquipmentCustody: declaredCustody
    });

    // 1. Non-breaking wear: d6 -> d4
    const wear1 = buildWearReceipt({ commandId: 'cmd-1', blockingRevision: 1, beforeDie: 'd6', afterDie: 'd4', broken: false });
    consumeBlockReceipt(wear1);

    expect(useCharacterStore.getState().equipment.chest.durability).toBe('d4');
    const syncCallsAfterHit1 = socketEmit.mock.calls.filter(([ev]) => ev === 'character_updated');
    expect(syncCallsAfterHit1).toHaveLength(1);

    // Duplicate/replay delivery must NOT apply wear twice
    consumeBlockReceipt(wear1);
    expect(useCharacterStore.getState().equipment.chest.durability).toBe('d4');
    expect(socketEmit.mock.calls.filter(([ev]) => ev === 'character_updated')).toHaveLength(1);

    // 2. Breaking wear: d4 -> broken unequips to inventoryStore, recomputes equipmentBonuses, and syncs
    const wear2 = buildWearReceipt({ commandId: 'cmd-2', blockingRevision: 2, beforeDie: 'd4', afterDie: 'broken', broken: true });
    consumeBlockReceipt(wear2);

    expect(mockInventoryStore.getState().addItem).toHaveBeenCalledTimes(1);
    expect(useCharacterStore.getState().roomEquipmentCustody.entries[0].pendingUnequip).toEqual([]);
    expect(useCharacterStore.getState().equipment.chest).toBeNull();
    expect(useCharacterStore.getState().equipmentBonuses.armor || 0).toBe(0);
    expect(mockInventoryStore.getState().items[0]).toMatchObject({ id: 'hide-1', durability: 'broken' });
    expect(socketEmit.mock.calls.filter(([ev]) => ev === 'character_updated').length).toBeGreaterThanOrEqual(2);

    // 3. GM view refresh when consumeBlockReceipt observes view.wear
    useAuthStore.setState({ user: { uid: GM_UID } });
    useGameStore.setState({ isInMultiplayer: true, isGMMode: true, multiplayerRoom: { id: ROOM_ID } });
    requestActorEvent.mockClear();
    const updatedDecl = { version: 1, revision: 3, mode: 'block', pieces: [] };
    requestActorEvent.mockResolvedValueOnce({ success: true, ref: PC_REF, declaration: updatedDecl });

    consumeBlockReceipt(buildWearReceipt({ commandId: 'cmd-3', blockingRevision: 2, beforeDie: 'd4', afterDie: 'broken', broken: true }));
    expect(requestActorEvent).toHaveBeenCalledWith('actor_blocking_view', { roomId: ROOM_ID, ref: PC_REF });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(useBlockingStore.getState().gmViews['default:pc-tok']).toEqual(updatedDecl);
  });
});

describe('statsSlice.updateEquipment resistance reset parity', () => {
  test('clears equipment resistances cleanly on unequip without leaving stuck resistant/immune strings, while preserving non-equipment base resistances', () => {
    const store = useCharacterStore.getState();

    // Seed pre-existing non-equipment racial resistance on rime (frost) and a stale legacy string entry
    useCharacterStore.setState({
      resistances: {
        rime: { level: 50, multiplier: 0.5 },
        blight: { level: 'resistant', multiplier: 0.5 }
      }
    });

    const ring = {
      id: 'resist-ring',
      name: 'Ring of Ember & Ward',
      type: 'accessory',
      subtype: 'RING',
      combatStats: {
        resistances: {
          fire: { level: 50, multiplier: 0.5 },
          arcane: { value: 100, isPercentage: true },
          cold: { level: 25, multiplier: 0.25 }
        }
      }
    };

    store.updateEquipment('ring1', ring);
    let state = useCharacterStore.getState();
    expect(state.resistances.ember).toEqual({ level: 50, multiplier: 0.5 });
    expect(state.resistances.arcane).toEqual({ level: 0, multiplier: 0 });
    expect(state.resistances.rime).toEqual({ level: 25, multiplier: 0.25 });
    // Stale legacy string normalized cleanly
    expect(state.resistances.blight.level).toBe(100);

    // Unequip ring -> ember & arcane clear cleanly; rime restores pre-existing 50/0.5 base
    store.updateEquipment('ring1', null);
    state = useCharacterStore.getState();
    expect(state.resistances.ember).toBeUndefined();
    expect(state.resistances.arcane).toBeUndefined();
    expect(state.resistances.rime).toEqual({ level: 50, multiplier: 0.5 });
  });
});

describe('multiplayerSlice.syncWithMultiplayerAsync', () => {
  test('resolves on ack callback, preserves synchronous syncWithMultiplayer, and falls back after 1500ms timeout', async () => {
    const emitAck = jest.fn((ev, payload, cb) => {
      if (typeof cb === 'function') cb({ success: true, revision: 9 });
    });
    useGameStore.setState({
      multiplayerSocket: { id: 'sock-1', connected: true, emit: emitAck }
    });

    useCharacterStore.getState().syncWithMultiplayer();
    expect(emitAck).toHaveBeenCalledTimes(1);
    expect(emitAck.mock.calls[0]).toHaveLength(2);

    const ackResult = await useCharacterStore.getState().syncWithMultiplayerAsync();
    expect(ackResult).toEqual({ success: true, revision: 9 });
    expect(emitAck).toHaveBeenCalledTimes(2);
    expect(typeof emitAck.mock.calls[1][2]).toBe('function');

    // Timeout fallback when socket never calls ack
    jest.useFakeTimers();
    const silentEmit = jest.fn();
    useGameStore.setState({
      multiplayerSocket: { id: 'sock-1', connected: true, emit: silentEmit }
    });
    const pendingPromise = useCharacterStore.getState().syncWithMultiplayerAsync();
    jest.advanceTimersByTime(1500);
    const timeoutResult = await pendingPromise;
    expect(timeoutResult).toEqual({ success: false, code: 'ack_timeout', timedOut: true });
    jest.useRealTimers();
  });
});

describe('roomJoinHandler.resolveReconnectCharacterState', () => {
  test('adopts committed server broken shield when canonical cloud has pristine d8 and no local custody exists', () => {
    const room = {
      id: ROOM_ID,
      gameState: {
        maps: {
          default: {
            characterTokens: {
              'pc-tok': {
                id: 'pc-tok',
                ownerUserId: OWNER_UID,
                character: {
                  id: CHAR_ID,
                  equipment: {
                    offHand: { id: 'buckler-1', name: 'Oak Buckler', type: 'armor', subtype: 'SHIELD', durability: 'broken', broken: true }
                  }
                },
                state: { actorContract: { ...PC_REF, primary: true } }
              }
            }
          }
        }
      }
    };

    const resolved = resolveReconnectCharacterState({
      room,
      userId: OWNER_UID,
      canonicalCharacter: {
        id: CHAR_ID,
        equipment: {
          offHand: { id: 'buckler-1', name: 'Oak Buckler', type: 'armor', subtype: 'SHIELD', durability: 'd8', broken: false }
        }
      },
      liveCharacter: null,
      runtimeDraftEntry: null
    });

    expect(resolved.adoptedFromServer).toBe(true);
    expect(resolved.wireEquipment.offHand).toMatchObject({ durability: 'broken', broken: true });
    expect(resolved.sheetEquipment.offHand).toMatchObject({ durability: 'broken', broken: true });
  });

  test('preserves local runtime custody over stale canonical cloud while keeping wireEquipment aligned with unreconciled server wear', () => {
    const custodyArmor = { id: 'hide-1', name: 'Hide', type: 'armor', subtype: 'LEATHER', durability: 'd6', maxDurability: 'd8' };
    const custody = recordDeclaration(
      { equipment: { chest: custodyArmor }, items: [], custody: emptyCustody() },
      PC_REF,
      { version: 1, revision: 1, mode: 'block', pieces: [{ slot: 'chest', itemId: 'hide-1', name: 'Hide', kind: 'armor', currentDie: 'd6', broken: false }] },
      eligiblePieces({ chest: custodyArmor })
    ).state.custody;

    const room = {
      id: ROOM_ID,
      gameState: {
        maps: {
          default: {
            characterTokens: {
              'pc-tok': {
                id: 'pc-tok',
                ownerUserId: OWNER_UID,
                character: {
                  id: CHAR_ID,
                  equipment: {
                    chest: { ...custodyArmor, durability: 'd4', broken: false }
                  }
                },
                state: { actorContract: { ...PC_REF, primary: true } }
              }
            }
          }
        }
      }
    };

    const resolved = resolveReconnectCharacterState({
      room,
      userId: OWNER_UID,
      canonicalCharacter: {
        id: CHAR_ID,
        equipment: { chest: { ...custodyArmor, durability: 'd8', broken: false } }
      },
      liveCharacter: null,
      runtimeDraftEntry: {
        status: 'pending',
        payload: {
          equipment: { chest: custodyArmor },
          roomEquipmentCustody: custody
        }
      }
    });

    expect(resolved.runtimeApplies).toBe(true);
    expect(resolved.hasUnreconciledServerWear).toBe(true);
    expect(resolved.sheetEquipment.chest.durability).toBe('d6');
    expect(resolved.wireEquipment.chest.durability).toBe('d4');
  });

  test('preserves matching local authoredAbility.record on server adoption while rejecting mismatched records', () => {
    const copyA = makeItemSignet('signet-a', 'd8');
    const mismatched = makeItemSignet('signet-a', 'd8');
    mismatched.authoredAbility.record.authoredDefinitionId = 'different-def-id';
    const projectedEquip = projectEquipmentForSync({
      ring1: { ...copyA, durability: 'd6', broken: false },
      ring2: mismatched
    });
    expect(projectedEquip.ring1.authoredAbility.record).toBeUndefined();

    const room = {
      id: ROOM_ID,
      gameState: {
        maps: {
          default: {
            characterTokens: {
              'pc-tok': {
                id: 'pc-tok',
                ownerUserId: OWNER_UID,
                character: {
                  id: CHAR_ID,
                  equipment: projectedEquip
                },
                state: { actorContract: { ...PC_REF, primary: true } }
              }
            }
          }
        }
      }
    };

    const resolved = resolveReconnectCharacterState({
      room,
      userId: OWNER_UID,
      canonicalCharacter: {
        id: CHAR_ID,
        equipment: {
          ring1: copyA,
          ring2: makeItemSignet('signet-a', 'd8')
        }
      },
      liveCharacter: null,
      runtimeDraftEntry: null
    });

    expect(resolved.adoptedFromServer).toBe(true);
    expect(resolved.wireEquipment.ring1.durability).toBe('d6');
    expect(resolved.wireEquipment.ring1.authoredAbility.record).toEqual(copyA.authoredAbility.record);
    expect(resolved.wireEquipment.ring2.authoredAbility.record).toBeUndefined();
    expect(resolved.wireEquipment.ring2.authoredAbility.definitionId).toBe('different-def-id');
  });
});

describe('spellConsequenceService & pendingCombatDecisions stale item-grant UX & Copy B recovery', () => {
  test('socket actor_spell_closed & recentClosed populate GM gmStatus, clear owner stale draft, and respect dismissals', async () => {
    const copyA = makeItemSignet('signet-a');
    const grantA = buildItemGrantForEquipped(copyA, 'ring1');
    expect(grantA).not.toBeNull();

    const approvalId = '11111111-1111-4111-8111-111111111111';

    // 1. Owner side retains draft & pending approval for Copy A
    useCharacterStore.setState({ equipment: { ring1: copyA } });
    saveSpellDraft({
      context: spellDraftContext({ characterId: CHAR_ID, sourceRef: PC_REF, spellId: EMBER_SPELL_ID }),
      label: 'Ember Pulse',
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [4] }] },
      targetKey: 'creature:foe-tok'
    });
    expect(loadSpellDraft()).not.toBeNull();

    const ctx = spellContext();
    retainLatestSpell(ctx, {
      phase: 'awaiting',
      approval: {
        approvalId,
        roomId: ROOM_ID,
        source: PC_REF,
        target: FOE_REF,
        spell: { definitionId: EMBER_SPELL_ID, name: 'Ember Pulse', kind: 'damage' },
        itemGrant: grantA,
        roll: { mode: 'digital', dice: [{ sides: 6, faces: [4] }], total: 6 }
      },
      origin: { producer: 'test', itemGrant: grantA },
      sent: true
    });

    const handlers = {};
    const mockSocket = {
      id: 'sock-1',
      connected: true,
      on: (ev, fn) => { handlers[ev] = fn; },
      off: jest.fn(),
      emit: jest.fn()
    };
    useGameStore.setState({ multiplayerSocket: mockSocket });
    const cleanup = registerSpellConsequenceHandlers({ socket: mockSocket });

    // 2. Owner receives actor_spell_closed (item_copy_mismatch) -> clears draft & sets stale ownerStatus
    handlers.actor_spell_closed({
      roomId: ROOM_ID,
      approvalId,
      code: 'item_copy_mismatch',
      reason: 'The item equipped in ring1 is not the exact Emberbrand Signet copy that granted this action.',
      spellName: 'Ember Pulse',
      itemGrant: grantA
    });

    expect(loadSpellDraft()).toBeNull();
    const ownerStatus = useSpellConsequenceStore.getState().ownerStatus;
    expect(ownerStatus).not.toBeNull();
    expect(ownerStatus.phase).toBe('closed');
    expect(ownerStatus.message).toMatch(/Approval stale/);
    expect(ownerStatus.message).toMatch(/not the exact Emberbrand Signet copy/);
    expect(ownerStatus.message).toMatch(/No payment was recorded/);

    dismissOwnerStatus();
    expect(useSpellConsequenceStore.getState().ownerStatus).toBeNull();

    // 3. GM side (separate GM session registering socket handlers under GM_UID, no pre-existing gmStatus entry) still shows stale status!
    cleanup();
    useAuthStore.setState({ user: { uid: GM_UID } });
    const gmHandlers = {};
    const gmSocket = {
      id: 'sock-gm',
      connected: true,
      on: (ev, fn) => { gmHandlers[ev] = fn; },
      off: jest.fn(),
      emit: jest.fn()
    };
    useGameStore.setState({ isInMultiplayer: true, isGMMode: true, multiplayerRoom: { id: ROOM_ID }, multiplayerSocket: gmSocket });
    const cleanupGm = registerSpellConsequenceHandlers({ socket: gmSocket });

    const gmClosureId = '22222222-2222-4222-8222-222222222222';
    gmHandlers.actor_spell_closed({
      roomId: ROOM_ID,
      approvalId: gmClosureId,
      code: 'item_broken',
      reason: 'Emberbrand Signet in ring1 is broken and cannot grant its ability.',
      spellName: 'Ember Pulse',
      itemGrant: grantA
    });

    const gmStatusEntry = useSpellConsequenceStore.getState().gmStatus[gmClosureId];
    expect(gmStatusEntry).toMatchObject({
      phase: 'closed',
      code: 'item_broken',
      spellName: 'Ember Pulse',
      itemGrant: grantA
    });
    expect(gmStatusEntry.message).toMatch(/Approval stale/);

    // Dismissing keeps it hidden even if actor_spell_list recentClosed still contains it
    dismissGmStatus(gmClosureId);
    expect(useSpellConsequenceStore.getState().gmStatus[gmClosureId]).toBeUndefined();

    const gmRecentId = '33333333-3333-4333-8333-333333333333';
    requestActorEvent.mockResolvedValueOnce({
      success: true,
      pending: [],
      targetProposals: [],
      recentClosed: [
        {
          approvalId: gmClosureId,
          code: 'item_broken',
          reason: 'broken',
          spellName: 'Ember Pulse',
          itemGrant: grantA
        },
        {
          approvalId: gmRecentId,
          code: 'item_not_equipped',
          reason: 'Ring removed before confirmation.',
          spellName: 'Ember Pulse',
          itemGrant: grantA
        }
      ]
    });
    const refreshRes = await refreshSpellApprovals();
    expect(refreshRes.success).toBe(true);
    expect(useSpellConsequenceStore.getState().gmStatus[gmClosureId]).toBeUndefined();
    expect(useSpellConsequenceStore.getState().gmStatus[gmRecentId]).toMatchObject({
      phase: 'closed',
      code: 'item_not_equipped',
      spellName: 'Ember Pulse'
    });

    // 4. gmDeclineSpell handling approval_(item_.*) refusal
    const gmDeclineId = '44444444-4444-4444-8444-444444444444';
    requestActorEvent.mockResolvedValueOnce({
      success: false,
      code: 'approval_item_broken',
      error: 'Item in ring1 broke before confirmation.'
    });
    await gmDeclineSpell(gmDeclineId);
    expect(useSpellConsequenceStore.getState().gmStatus[gmDeclineId]).toMatchObject({
      phase: 'closed',
      code: 'item_broken',
      reason: 'Item in ring1 broke before confirmation.'
    });

    cleanupGm();
  });

  test('routeSpellCast clears stale Copy A draft on Copy B swap and sendSpellApproval awaits async equipment sync before submitting Copy B', async () => {
    const roomId = 'room-copy-b';
    useGameStore.setState({ multiplayerRoom: { id: roomId } });
    const { pcRef, foeRef } = seedRoomActors(roomId);

    const copyA = makeItemSignet('signet-a');
    const grantA = buildItemGrantForEquipped(copyA, 'ring1');
    const copyB = makeItemSignet('signet-b');
    const grantB = buildItemGrantForEquipped(copyB, 'ring1');
    expect(grantA).not.toBeNull();
    expect(grantB).not.toBeNull();

    replaceAuthoredRegistry(roomId, [{
      definitionRef: EMBER_DEF_REF,
      itemGranted: true,
      canonicalDefinition: { name: 'Ember Pulse', targeting: { rangeFeet: 30, restriction: 'enemy' } },
      descriptor: { capabilityId: 'authored-immediate:v1', price: { ap: 1, mana: 2 } }
    }]);

    mockSupportOverride = {
      supported: true,
      definitionId: EMBER_SPELL_ID,
      definitionHash: `authored-immediate:v1/${EMBER_DEF_REF.definitionHash}`,
      name: 'Ember Pulse',
      kind: 'damage',
      damageTypes: ['ember'],
      reading: { dice: [{ count: 1, sides: 6 }], constant: 2, reading: '1d6+2' },
      price: { ap: 1, mana: 2 },
      targeting: { restriction: 'enemy', rangeFeet: 30 },
      components: [],
      payment: { affordable: true, ap: 1, mana: 2, classPayment: null, reason: '' },
      cooldown: null
    };

    // Route & roll with Copy A equipped (records itemId on the retained draft)
    useCharacterStore.setState({ equipment: { ring1: copyA } });
    expect(routeSpellCast({ id: EMBER_SPELL_ID }, { producer: 'test', itemId: 'signet-a', itemGrant: grantA })).toBe(true);
    saveSpellDraft({
      context: spellDraftContext({ characterId: CHAR_ID, sourceRef: pcRef, spellId: EMBER_SPELL_ID }),
      label: 'Ember Pulse',
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [3] }] }
    });
    expect(loadSpellDraft()).not.toBeNull();
    expect(loadSpellDraft().itemId).toBe('signet-a');

    // Swap to Copy B locally while server token still holds Copy A initially
    useCharacterStore.setState({ equipment: { ring1: copyB } });
    const routed = routeSpellCast({ id: EMBER_SPELL_ID }, { producer: 'test', itemId: 'signet-b', itemGrant: grantB });
    expect(routed).toBe(true);
    // Stale Copy A draft cleared immediately on routing Copy B
    expect(loadSpellDraft()).toBeNull();

    const ackSync = jest.fn((ev, _payload, cb) => {
      if (ev === 'character_updated') {
        useCharacterTokenStore.setState(s => ({
          characterTokens: s.characterTokens.map(t => ({
            ...t,
            character: { ...t.character, equipment: { ring1: copyB } }
          }))
        }));
        if (typeof cb === 'function') cb({ success: true });
      }
    });
    useCharacterTokenStore.setState(s => ({
      characterTokens: s.characterTokens.map(t => ({
        ...t,
        character: { ...t.character, equipment: { ring1: copyA } }
      }))
    }));
    useGameStore.setState({
      multiplayerSocket: { id: 'sock-1', connected: true, emit: ackSync }
    });

    requestActorEvent.mockResolvedValueOnce({
      success: true,
      code: 'awaiting_gm',
      contentHash: 'hash-copy-b'
    });

    await sendSpellApproval({
      spellId: EMBER_SPELL_ID,
      targetRef: foeRef,
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [5] }], constant: 2, total: 7, reading: '1d6+2' },
      itemGrant: grantB
    });

    // Waited for async equipment sync and refreshed snapshot twice before emitting actor_spell_approve
    expect(ackSync.mock.calls.some(([ev]) => ev === 'character_updated')).toBe(true);
    expect(refreshActorSnapshot).toHaveBeenCalledTimes(2);
    expect(useSpellConsequenceStore.getState().ownerStatus).toMatchObject({ phase: 'awaiting' });
    const approveCall = requestActorEvent.mock.calls.find(([ev]) => ev === 'actor_spell_approve');
    expect(approveCall).toBeDefined();
    expect(approveCall[1].itemGrant).toEqual(grantB);
  });

  test('pendingCombatDecisions describes all stale item codes and preserves itemGrant on owner-spell navigation', () => {
    for (const code of ITEM_GRANT_INELIGIBLE_CODES) {
      expect(describeTerminalOutcome(code)).toMatch(/^Invalidated \(/);
    }

    const grant = buildItemGrantForEquipped(makeItemSignet('signet-b'), 'ring1');
    expect(grant).not.toBeNull();
    const decisions = derivePendingCombatDecisions({
      roomId: ROOM_ID,
      isGM: false,
      uid: OWNER_UID,
      characterId: CHAR_ID,
      characterTokens: useCharacterTokenStore.getState().characterTokens,
      creatureTokens: useCreatureStore.getState().creatureTokens,
      spellState: {
        ownPending: {
          approval: {
            approvalId: 'app-owner-1',
            roomId: ROOM_ID,
            source: PC_REF,
            target: FOE_REF,
            spell: { definitionId: EMBER_SPELL_ID, name: 'Ember Pulse', kind: 'damage' },
            itemGrant: grant
          }
        },
        ownerStatus: null
      }
    });

    const ownDecision = decisions.find(d => d.id === 'owner-spell:app-owner-1');
    expect(ownDecision).toBeDefined();
    expect(ownDecision.navigation.itemGrant).toEqual(grant);

    expect(openPendingCombatDecision(ownDecision)).toBe(true);
    expect(useSpellConsequenceStore.getState().owner).toMatchObject({
      spellId: EMBER_SPELL_ID,
      itemGrant: grant
    });
  });
});
