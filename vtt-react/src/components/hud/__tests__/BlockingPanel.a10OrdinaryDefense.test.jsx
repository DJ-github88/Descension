import React from 'react';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import nodeCrypto from 'crypto';
import BlockingHost from '../BlockingPanel';

if (!global.crypto || typeof global.crypto.randomUUID !== 'function') {
  Object.defineProperty(global, 'crypto', {
    value: { ...(global.crypto || {}), randomUUID: () => nodeCrypto.randomUUID() },
    configurable: true
  });
}
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { registerStore } from '../../../store/storeRegistry';
import { useBlockingStore, gmOfferBlock } from '../../../services/blockingService';
import { requestActorEvent, refreshActorSnapshot, findActor } from '../../../services/actorConsequenceService';

jest.mock('../../../persistence/scopedNativeFamily', () => {
  const mem = new Map();
  return {
    createScopedNativeFamily: ({ familyId }) => ({
      load: keys => mem.get(`${familyId}:${JSON.stringify(keys)}`) || null,
      save: (value, keys) => { mem.set(`${familyId}:${JSON.stringify(keys)}`, JSON.parse(JSON.stringify(value))); return { status: 'OK' }; }
    }),
    __mem: mem
  };
});

jest.mock('../../../store/gameStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ isInMultiplayer: true, multiplayerRoom: { id: 'room-1' }, multiplayerSocket: { connected: true }, isGMMode: true }))
}));
jest.mock('../../../store/authStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ user: { uid: 'gm-1' } }))
}));
jest.mock('../../../store/characterStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ equipment: {}, roomEquipmentCustody: {}, roomActorProjection: null }))
}));
jest.mock('../../../store/characterTokenStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ characterTokens: [] }))
}));
jest.mock('../../../store/creatureStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ creatureTokens: [] }))
}));
jest.mock('../../../services/spellConsequenceService', () => ({
  ownerSource: () => ({ error: 'not owner' }),
  useSpellConsequenceStore: require('zustand').create(() => ({ draftVersion: 0 }))
}));
jest.mock('../../../services/spellConsequenceCustody', () => ({
  spellContext: () => ({ uid: 'gm-1', roomId: 'room-1', current: () => true }),
  loadLatestSpell: () => null,
  retainLatestSpell: () => null
}));
jest.mock('../../../services/sharedConditionService', () => ({
  useSharedConditionStore: () => ({ saved: {}, views: {}, combat: null }),
  conditionKey: () => '',
  performDefendAction: jest.fn(),
  checkConditionCommand: jest.fn()
}));
jest.mock('../../../services/reactionWindowService', () => ({
  useReactionWindowStore: require('zustand').create(() => ({ windows: [] }))
}));
jest.mock('../../../services/actorProjectionOrder', () => ({
  captureActorDelivery: () => ({ token: 1 }),
  currentActorDelivery: () => true
}));
jest.mock('../../../services/acceptedResultFeed', () => ({
  chatLineFor: (_r, line) => line
}));
jest.mock('../../../services/roomRejoinBus', () => ({
  onRoomRejoined: () => () => {}
}));
jest.mock('../../../services/actorConsequenceService', () => {
  const refKeys = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];
  const refOf = token => {
    const binding = token?.state?.actorContract;
    return binding?.version === 1
      ? Object.fromEntries(refKeys.filter(k => binding[k] !== undefined).map(k => [k, binding[k]]))
      : null;
  };
  return {
    refOf,
    findActor: jest.fn(),
    refreshActorSnapshot: jest.fn(async () => ({ success: true })),
    prepareActorCommand: jest.fn(),
    submitPreparedActorCommand: jest.fn(),
    requestActorEvent: jest.fn(async () => ({ success: true, offered: [], pending: [], closedOffers: [] }))
  };
});

const PC_CONTRACT = {
  version: 1,
  kind: 'character',
  roomId: 'room-1',
  mapId: 'default',
  tokenId: 'pc-1',
  instanceId: 'inc-pc-1',
  ownerUid: 'owner-1',
  characterId: 'ilsa',
  revision: 3,
  primary: true
};

const FOE_CONTRACT = {
  version: 1,
  kind: 'creature',
  roomId: 'room-1',
  mapId: 'default',
  tokenId: 'foe-1',
  instanceId: 'inc-foe-1',
  revision: 2
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.requireMock('../../../persistence/scopedNativeFamily').__mem.clear();
  registerStore('gameStore', useGameStore);
  registerStore('authStore', useAuthStore);
  registerStore('characterStore', useCharacterStore);
  registerStore('characterTokenStore', useCharacterTokenStore);
  registerStore('creatureStore', useCreatureStore);
  useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-1' }, multiplayerSocket: { connected: true }, isGMMode: true });
  useAuthStore.setState({ user: { uid: 'gm-1' } });
  useCharacterTokenStore.setState({ characterTokens: [] });
  useCreatureStore.setState({ creatureTokens: [] });
  useBlockingStore.setState({ ownView: null, offers: {}, ownerStatus: null, gmOffers: {}, gmPending: {}, gmStatus: {}, gmViews: {}, notice: null, closedOffers: [] });
  refreshActorSnapshot.mockResolvedValue({ success: true });
  requestActorEvent.mockImplementation(async (event) => {
    if (event === 'actor_block_list') return { success: true, offered: [], pending: [], closedOffers: [] };
    return { success: true };
  });
});

test('GmPendingCard resolves approval.target when gmOffers[commandId] is missing and renders active Flat DR reminder', async () => {
  const commandId = 'cmd-missing-offer-1';
  const approvalId = 'app-flat-dr-1';

  useCharacterTokenStore.setState({
    characterTokens: [{
      id: 'pc-1',
      name: 'Ilsa',
      state: {
        actorContract: PC_CONTRACT,
        conditions: [
          { id: 'cond-iron-bark', recordId: 'cond-iron-bark', name: 'Iron Bark', effects: { damageReduction: 3 } }
        ]
      }
    }]
  });

  await act(async () => {
    render(<BlockingHost />);
  });

  act(() => {
    useBlockingStore.setState({
      gmOffers: {},
      gmPending: {
        [approvalId]: {
          approval: {
            approvalId,
            target: { kind: 'character', roomId: 'room-1', mapId: 'default', tokenId: 'pc-1', instanceId: 'inc-pc-1', ownerUid: 'owner-1', characterId: 'ilsa' },
            attack: { commandId },
            blocking: { slot: 'chest', die: 'd8' },
            roll: { mode: 'physical', faces: [2] }
          }
        }
      },
      gmStatus: {}
    });
  });

  expect(screen.getByRole('note')).toHaveTextContent('Active flat DR on target: Iron Bark (Flat DR +3)');
});

test('gmOfferBlock handles attack_missed_natural_1 and attack_missed_evasion without throwing and BlockingHost renders miss status card', async () => {
  const pcToken = { id: 'pc-1', name: 'Ilsa', state: { actorContract: PC_CONTRACT, conditions: [] } };
  const foeToken = { id: 'foe-1', name: 'Goblin', state: { actorContract: FOE_CONTRACT, conditions: [] } };
  findActor.mockImplementation(ref => (ref?.kind === 'creature' ? foeToken : pcToken));

  const sourceRef = { kind: 'creature', roomId: 'room-1', mapId: 'default', tokenId: 'foe-1', instanceId: 'inc-foe-1' };
  const targetRef = { kind: 'character', roomId: 'room-1', mapId: 'default', tokenId: 'pc-1', instanceId: 'inc-pc-1', ownerUid: 'owner-1', characterId: 'ilsa' };

  await act(async () => {
    render(<BlockingHost />);
  });

  // Case 1: Natural-1 miss before Parry
  requestActorEvent.mockImplementation(async (event, payload) => {
    if (event === 'actor_block_list') return { success: true, offered: [], pending: [], closedOffers: [] };
    if (event === 'actor_block_offer') {
      return {
        success: false,
        code: 'attack_missed_natural_1',
        details: {
          commandId: payload.commandId,
          evasionEvaluation: {
            evasion: { reason: 'Natural 1 always misses on an ordinary single-die attack before Parry.' },
            parry: { reason: 'Attack missed on natural 1 before Parry; Parry reaction does not open and 0 AP is spent.' }
          }
        }
      };
    }
    return { success: true };
  });

  let nat1Result;
  await act(async () => {
    nat1Result = await gmOfferBlock({
      source: sourceRef,
      target: targetRef,
      ability: { id: null, name: 'Goblin Shortsword' },
      roll: { mode: 'physical', dice: '1d6+1', faces: [1] },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 2,
      apCost: 2
    });
  });

  expect(nat1Result.missed).toBe(true);
  expect(nat1Result.code).toBe('attack_missed_natural_1');
  expect(useBlockingStore.getState().gmStatus[nat1Result.commandId]).toMatchObject({
    phase: 'missed',
    code: 'attack_missed_natural_1'
  });
  expect(useBlockingStore.getState().gmStatus[nat1Result.commandId].message).toMatch(/0 AP is spent|0 Parry AP/);

  // Case 2: Evasion miss before Parry
  requestActorEvent.mockImplementation(async (event, payload) => {
    if (event === 'actor_block_list') return { success: true, offered: [], pending: [], closedOffers: [] };
    if (event === 'actor_block_offer') {
      return {
        success: false,
        code: 'attack_missed_evasion',
        details: {
          commandId: payload.commandId,
          evasionEvaluation: {
            evasion: { reason: 'Attack missed via Evasion +1 before Parry.' },
            parry: { reason: 'Attack missed via Evasion before Parry; Parry reaction does not open and 0 AP is spent.' }
          }
        }
      };
    }
    return { success: true };
  });

  let evResult;
  await act(async () => {
    evResult = await gmOfferBlock({
      source: sourceRef,
      target: targetRef,
      ability: { id: null, name: 'Goblin Shortsword' },
      roll: { mode: 'physical', dice: '1d6+1', faces: [2] },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 3,
      apCost: 2
    });
  });

  expect(evResult.missed).toBe(true);
  expect(evResult.code).toBe('attack_missed_evasion');
  expect(useBlockingStore.getState().gmStatus[evResult.commandId]).toMatchObject({
    phase: 'missed',
    code: 'attack_missed_evasion'
  });

  const missedCards = screen.getAllByRole('status').filter(el => el.getAttribute('data-defense-outcome') === 'missed');
  expect(missedCards).toHaveLength(2);
  expect(missedCards[0]).toHaveTextContent(/0 AP is spent|0 Parry AP/);
  expect(missedCards[1]).toHaveTextContent(/0 AP is spent|0 Parry AP/);
});
