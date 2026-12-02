import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const mockGmReadDeclaration = jest.fn(async () => {});
const mockGmPlanBlock = jest.fn();
const mockSubmitDeclaration = jest.fn(async () => {});
const mockOwnEligiblePieces = jest.fn();
let mockOwnerSourceValue = { token: null, ref: null, error: null };

jest.mock('../../../store/gameStore', () => {
  const { create } = require('zustand');
  const useGameStore = create(() => ({
    isInMultiplayer: true,
    isGMMode: false,
    multiplayerRoom: { id: 'room-1' },
    multiplayerSocket: {},
    gridSize: 50,
    feetPerTile: 5
  }));
  return { __esModule: true, default: useGameStore };
});

jest.mock('../../../store/authStore', () => {
  const { create } = require('zustand');
  const useAuthStore = create(() => ({ user: { uid: 'user-1' } }));
  return { __esModule: true, default: useAuthStore };
});

jest.mock('../../../store/characterStore', () => {
  const { create } = require('zustand');
  const useCharacterStore = create(() => ({
    currentCharacterId: 'char-1',
    equipment: {},
    roomEquipmentCustody: null,
    roomActorProjection: null
  }));
  return { __esModule: true, default: useCharacterStore };
});

jest.mock('../../../store/characterTokenStore', () => {
  const { create } = require('zustand');
  const useCharacterTokenStore = create(() => ({ characterTokens: [] }));
  return { __esModule: true, default: useCharacterTokenStore };
});

jest.mock('../../../store/creatureStore', () => {
  const { create } = require('zustand');
  const useCreatureStore = create(() => ({ creatureTokens: [] }));
  return { __esModule: true, default: useCreatureStore };
});

jest.mock('../../../services/blockingService', () => {
  const { create } = require('zustand');
  const useBlockingStore = create(() => ({
    ownerOpen: false,
    ownView: null,
    gmViews: {},
    offers: {},
    gmOffers: {},
    gmPending: {},
    gmStatus: {},
    ownerStatus: null,
    closedOffers: [],
    notice: null
  }));
  return {
    useBlockingStore,
    refreshOwnBlocking: async () => {},
    refreshBlockLists: async () => {},
    ownEligiblePieces: (...args) => mockOwnEligiblePieces(...args),
    submitDeclaration: (...args) => mockSubmitDeclaration(...args),
    checkDeclaration: async () => {},
    resolveOwnConflict: async () => {},
    settleUnequip: async () => {},
    approveBlock: async () => {},
    checkBlockApproval: async () => {},
    withdrawBlock: async () => {},
    rejectCreatureOffer: async () => {},
    loadBlockingCustody: () => ({ owner: null, gm: {} }),
    gmOfferBlock: async () => {},
    gmPlanBlock: (...args) => mockGmPlanBlock(...args),
    gmAcceptBlock: async () => {},
    gmCheckBlockCommand: async () => {},
    gmDeclineBlock: async () => {},
    gmCancelOffer: async () => {},
    gmReadDeclaration: (...args) => mockGmReadDeclaration(...args),
    ownerOffer: () => null,
    ownerBlocks: () => []
  };
});

jest.mock('../../../services/spellConsequenceService', () => ({
  ownerSource: () => mockOwnerSourceValue
}));

jest.mock('../../../services/sharedConditionService', () => {
  const { create } = require('zustand');
  const useSharedConditionStore = create(() => ({ views: {}, saved: { entries: {} }, combat: null }));
  return {
    useSharedConditionStore,
    conditionKey: (ref) => (ref ? `${ref.kind}:${ref.mapId}:${ref.tokenId}` : ''),
    performDefendAction: async () => {},
    checkConditionCommand: async () => {}
  };
});

jest.mock('../../../services/blockingCustody', () => ({
  findEntry: () => null,
  pendingUnequips: () => []
}));

jest.mock('../../../services/reactionWindowService', () => {
  const { create } = require('zustand');
  const useReactionWindowStore = create(() => ({ windows: [] }));
  return { useReactionWindowStore };
});

import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { useBlockingStore } from '../../../services/blockingService';
import { refOf } from '../../../services/actorConsequenceService';
import { makeDefendingRecord } from '../../../services/sharedConditionProfile';
import BlockingHost from '../BlockingPanel';

function makeShield(overrides = {}) {
  return {
    id: 'shield-1',
    name: 'Oak Buckler',
    type: 'shield',
    subtype: 'shield',
    durability: 'd8',
    maxDurability: 'd8',
    broken: false,
    ...overrides
  };
}

function makeArmor(overrides = {}) {
  return {
    id: 'armor-1',
    name: 'Chain Hauberk',
    type: 'armor',
    subtype: 'mail',
    durability: 'd6',
    maxDurability: 'd6',
    broken: false,
    ...overrides
  };
}

function setupPcAndMap({ equipment, conditions = [], revision = 1, isGMMode = false } = {}) {
  const eq = equipment || { offHand: makeShield(), chest: makeArmor() };
  const token = {
    id: 'tok-pc',
    name: 'Aldric',
    mapId: 'map-1',
    ownerUserId: 'user-1',
    position: { x: 100, y: 100 },
    character: {
      id: 'char-1',
      name: 'Aldric',
      equipment: eq,
      actionPoints: { current: 3, max: 3 }
    },
    state: {
      conditions,
      actorContract: {
        version: 1,
        kind: 'character',
        primary: true,
        roomId: 'room-1',
        mapId: 'map-1',
        characterId: 'char-1',
        tokenId: 'tok-pc',
        instanceId: 'inst-pc',
        ownerUid: 'user-1',
        revision
      }
    }
  };
  const ownerRef = refOf(token);
  mockOwnerSourceValue = { token, ref: ownerRef, error: null };

  useAuthStore.setState({ user: { uid: 'user-1' } });
  useGameStore.setState({
    isInMultiplayer: true,
    isGMMode,
    multiplayerRoom: { id: 'room-1' },
    gridSize: 50,
    feetPerTile: 5
  });
  useCharacterStore.setState({
    currentCharacterId: 'char-1',
    equipment: eq,
    roomEquipmentCustody: null
  });
  useCharacterTokenStore.setState({ characterTokens: [token] });
  useCreatureStore.setState({ creatureTokens: [] });

  return { token, ownerRef };
}

describe('BlockingPanel A18 lifecycle, live previews & A43 critical copy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useBlockingStore.setState({
      ownerOpen: false,
      ownView: null,
      gmViews: {},
      offers: {},
      gmOffers: {},
      gmPending: {},
      gmStatus: {},
      ownerStatus: null,
      closedOffers: [],
      notice: null
    });
    mockOwnEligiblePieces.mockImplementation(() => []);
    mockGmReadDeclaration.mockImplementation(async () => {});
    mockGmPlanBlock.mockImplementation(async () => ({
      preview: {
        piece: { name: 'Oak Buckler', currentDie: 'd8' },
        face: 6,
        defending: false,
        reduction: 6,
        broken: false,
        afterDie: 'd8',
        afterBlock: 6
      }
    }));
    mockSubmitDeclaration.mockImplementation(async () => {});
  });

  it('A18: handles backup activation and empty/broken declaration safely in chip & open OwnerDialog without crashing', () => {
    const shield = makeShield();
    const armor = makeArmor();
    setupPcAndMap({ equipment: { offHand: shield, chest: armor } });

    const shieldDecl = { slot: 'offHand', itemId: 'shield-1', name: 'Oak Buckler', kind: 'shield', currentDie: 'd8', broken: false };
    const armorDecl = { slot: 'chest', itemId: 'armor-1', name: 'Chain Hauberk', kind: 'armor', currentDie: 'd6', broken: false };
    mockOwnEligiblePieces.mockReturnValue([shieldDecl, armorDecl]);

    render(<BlockingHost />);

    act(() => {
      useBlockingStore.setState({
        ownView: {
          declaration: {
            version: 1,
            mode: 'block',
            revision: 1,
            pieces: [shieldDecl, armorDecl]
          }
        }
      });
    });

    const chipBtn = screen.getByRole('button', { name: /Blocking:/i });
    expect(chipBtn).toHaveTextContent('Oak Buckler d8 (+1 backup)');

    fireEvent.click(chipBtn);
    expect(screen.getByRole('dialog', { name: 'Blocking and wear' })).toBeInTheDocument();

    const brokenShield = makeShield({ durability: 'broken', broken: true });
    mockOwnEligiblePieces.mockReturnValue([armorDecl]);
    act(() => {
      setupPcAndMap({ equipment: { offHand: brokenShield, chest: armor } });
      useBlockingStore.setState({
        ownView: {
          declaration: {
            version: 1,
            mode: 'block',
            revision: 2,
            pieces: [{ ...shieldDecl, broken: true, currentDie: 'broken' }, armorDecl]
          }
        }
      });
    });

    expect(screen.getByRole('button', { name: /Blocking:/i })).toHaveTextContent('Chain Hauberk d6 (backup active)');
    const preview = screen.getByRole('region', { name: 'Next defense preview' });
    expect(preview).toHaveTextContent('Chain Hauberk · armor · d6');
    expect(preview).toHaveTextContent('Armor wears on natural 1–2; bypassed on critical hits.');

    const list = screen.getByRole('list', { name: 'Room blocking order' });
    expect(list).toHaveTextContent('(Broken)');
    expect(list).toHaveTextContent('(Active next)');

    act(() => {
      mockOwnEligiblePieces.mockReturnValue([]);
      setupPcAndMap({
        equipment: {
          offHand: brokenShield,
          chest: makeArmor({ durability: 'broken', broken: true })
        }
      });
      useBlockingStore.setState({
        ownView: {
          declaration: {
            version: 1,
            mode: 'block',
            revision: 3,
            pieces: [
              { ...shieldDecl, broken: true, currentDie: 'broken' },
              { ...armorDecl, broken: true, currentDie: 'broken' }
            ]
          }
        }
      });
    });

    expect(screen.getByRole('button', { name: /Blocking:/i })).toHaveTextContent('Oak Buckler broken (no backup left)');
    expect(screen.getByRole('region', { name: 'Next defense preview' })).toHaveTextContent('No available blocking piece');
  });

  it('A43 & Next defense preview: shows shield critical rules, Defending note, and critical OfferCard copy', () => {
    const shield = makeShield({ durability: 'd10', maxDurability: 'd10' });
    const defendCond = makeDefendingRecord({
      kind: 'character',
      roomId: 'room-1',
      mapId: 'map-1',
      tokenId: 'tok-pc',
      instanceId: 'inst-pc',
      ownerUid: 'user-1',
      characterId: 'char-1'
    }, '00000000-0000-4000-8000-000000000001', 'defend-action');
    const { ownerRef } = setupPcAndMap({ equipment: { offHand: shield }, conditions: [defendCond] });

    const shieldDecl = { slot: 'offHand', itemId: 'shield-1', name: 'Oak Buckler', kind: 'shield', currentDie: 'd10', broken: false };
    mockOwnEligiblePieces.mockReturnValue([shieldDecl]);

    const offer = {
      commandId: 'cmd-crit-1',
      attack: {
        ability: { name: 'Giant Club' },
        proposedDamage: 14,
        damageType: 'smashing',
        outcome: 'critical',
        roll: { dice: '1d12', faces: [12] },
        source: { kind: 'creature', mapId: 'map-1', tokenId: 'mob-1', instanceId: 'im1' },
        target: { ...ownerRef, ownerUid: 'user-1' },
        authored: {
          ruling: 'Direct hit',
          blockApplicable: true,
          targeting: { rangeFeet: 5, restriction: 'enemy' },
          attempt: { price: { ap: 1, mana: 0 }, roll: { total: 14 } }
        }
      }
    };

    render(<BlockingHost />);

    act(() => {
      useBlockingStore.setState({
        ownView: { declaration: { version: 1, mode: 'block', revision: 1, pieces: [shieldDecl] } },
        offers: { 'cmd-crit-1': offer }
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Blocking:/i }));

    const preview = screen.getByRole('region', { name: 'Next defense preview' });
    expect(preview).toHaveTextContent('Oak Buckler · shield · d10');
    expect(preview).toHaveTextContent('Shield wears on natural 1 only; applies usual DR & wear on critical hits.');
    expect(preview).toHaveTextContent('Defending: 2× DR, no wear');

    const offerCard = screen.getByRole('article', { name: 'Block roll for Giant Club' });
    expect(offerCard).toHaveTextContent('armor is bypassed on criticals; eligible shields apply usual DR and wear');
    expect(offerCard).toHaveTextContent('Critical hit vs shield: usual DR roll applies; wears on natural 1 only.');
  });

  it('GM Target defense preview & GmPendingCard stale plan reset and live blockingMismatch warning', async () => {
    const shield = makeShield({ durability: 'd8', maxDurability: 'd8' });
    const { token: pcToken, ownerRef } = setupPcAndMap({
      equipment: { offHand: shield },
      revision: 4,
      isGMMode: true
    });
    const creatureToken = {
      id: 'mob-1',
      name: 'Ogre',
      mapId: 'map-1',
      position: { x: 100, y: 100 },
      state: {
        actorContract: {
          version: 1,
          kind: 'creature',
          roomId: 'room-1',
          mapId: 'map-1',
          tokenId: 'mob-1',
          instanceId: 'im1',
          revision: 1
        }
      }
    };
    const creatureRef = refOf(creatureToken);
    useCreatureStore.setState({ creatureTokens: [creatureToken] });

    const shieldDecl = { slot: 'offHand', itemId: 'shield-1', name: 'Oak Buckler', kind: 'shield', currentDie: 'd8', broken: false };
    const attack = {
      commandId: 'cmd-1',
      source: creatureRef,
      target: ownerRef,
      ability: { id: null, name: 'Sweeping Smash' },
      damageType: 'smashing',
      outcome: 'critical',
      proposedDamage: 12,
      roll: { mode: 'physical', dice: '1d12', faces: [12] }
    };
    const approval = {
      approvalId: 'app-1',
      source: creatureRef,
      target: ownerRef,
      attack,
      roll: { mode: 'physical', faces: [6] },
      blocking: { slot: 'offHand', itemId: 'shield-1', die: 'd8', revision: 4 }
    };

    render(<BlockingHost />);

    act(() => {
      useBlockingStore.setState({
        gmViews: {
          'map-1:tok-pc': {
            version: 1,
            mode: 'block',
            revision: 4,
            pieces: [shieldDecl]
          }
        },
        gmOffers: { 'cmd-1': { commandId: 'cmd-1', attack } },
        gmPending: { 'app-1': { approval } }
      });
    });

    const targetSelect = screen.getByLabelText(/Target character/i);
    fireEvent.change(targetSelect, { target: { value: 'character:map-1:tok-pc' } });
    expect(mockGmReadDeclaration).toHaveBeenCalled();

    const targetPreview = screen.getByLabelText('Target defense preview');
    expect(targetPreview).toHaveTextContent('Oak Buckler (shield d8)');

    const pendingCard = screen.getByRole('article', { name: 'Pending block roll' });
    expect(pendingCard).not.toHaveTextContent('Live blocking state changed');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Review block' }));
    });
    expect(pendingCard).toHaveTextContent('Oak Buckler: face 6');

    act(() => {
      const brokenPc = {
        ...pcToken,
        character: { ...pcToken.character, equipment: { offHand: makeShield({ durability: 'broken', broken: true }) } },
        state: { ...pcToken.state, actorContract: { ...pcToken.state.actorContract, revision: 5 } }
      };
      useCharacterTokenStore.setState({ characterTokens: [brokenPc] });
      useBlockingStore.setState({
        gmViews: {
          'map-1:tok-pc': {
            version: 1,
            mode: 'block',
            revision: 5,
            pieces: [{ ...shieldDecl, broken: true, currentDie: 'broken' }]
          }
        }
      });
    });

    const updatedPendingCard = screen.getByRole('article', { name: 'Pending block roll' });
    expect(updatedPendingCard).toHaveTextContent('Live blocking state changed');
    expect(updatedPendingCard).not.toHaveTextContent('Oak Buckler: face 6');
  });
});
