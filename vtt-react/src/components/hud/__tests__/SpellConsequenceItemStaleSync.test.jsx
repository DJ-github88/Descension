import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const mockDismissGmStatus = jest.fn();
const mockDismissOwnerStatus = jest.fn();
let mockOwnerSourceResult = { token: null, ref: null, error: null };
let mockSpellSupportResult = {
  supported: true,
  definitionId: 'ember_pulse',
  name: 'Ember Pulse',
  kind: 'damage',
  damageTypes: ['ember'],
  targetingRangeFeet: 30,
  restriction: 'enemy',
  formula: '1d6',
  reading: { reading: '1d6', dice: [{ count: 1, sides: 6 }], constant: 0 },
  price: { ap: 1, mana: 1 },
  payment: { affordable: true, domain: 'none', classPayment: null },
  components: [],
  cooldown: { value: 0, type: 'turn_based' },
  rollAttributes: {}
};

jest.mock('../../../store/gameStore', () => {
  const { create } = require('zustand');
  const useGameStore = create(() => ({
    isInMultiplayer: true,
    isGMMode: false,
    multiplayerRoom: { id: 'room-1' },
    gridSize: 50,
    feetPerTile: 5,
    gridOffsetX: 0,
    gridOffsetY: 0,
    gridType: 'square'
  }));
  return { __esModule: true, default: useGameStore };
});

jest.mock('../../../store/characterStore', () => {
  const { create } = require('zustand');
  const useCharacterStore = create(() => ({
    currentCharacterId: 'char-1',
    equipment: {},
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
  const useCreatureStore = create(() => ({ creatureTokens: [], creatures: [] }));
  return { __esModule: true, default: useCreatureStore };
});

jest.mock('../../../store/targetingStore', () => {
  const { create } = require('zustand');
  const useTargetingStore = create(() => ({
    cancelTargetPickFor: () => {},
    startTargetPick: () => {}
  }));
  return { __esModule: true, default: useTargetingStore };
});

jest.mock('../../../services/spellConsequenceService', () => {
  const { create } = require('zustand');
  const useSpellConsequenceStore = create(() => ({
    owner: null,
    ownerStatus: null,
    gmPending: {},
    gmStatus: {},
    targetProposals: [],
    authoredRoomId: null,
    authoredEntries: [],
    triggerOffers: [],
    passives: {},
    placedEffects: {},
    creatureOpen: false,
    activeCreatureApprovalId: null,
    creatureMessage: '',
    creatureSources: [],
    ownPending: null,
    draftVersion: 0
  }));
  return {
    useSpellConsequenceStore,
    closeOwnerPanel: () => useSpellConsequenceStore.setState({ owner: null }),
    ownerSource: () => mockOwnerSourceResult,
    sendSpellApproval: async () => ({ success: false }),
    checkSpellApproval: async () => {},
    withdrawSpellApproval: async () => {},
    reapproveSpell: async () => {},
    restoreOwnerStatus: () => {},
    refreshSpellApprovals: async () => {},
    gmAcceptSpell: async () => {},
    gmDeclineSpell: async () => {},
    gmCheckSpellCommand: async () => {},
    markSpellReconciled: () => {},
    readTargetRelationship: async () => ({ eligible: true }),
    dismissGmStatus: (...args) => mockDismissGmStatus(...args),
    dismissOwnerStatus: (...args) => mockDismissOwnerStatus(...args),
    spellSupport: () => mockSpellSupportResult,
    spellDraftContext: () => ({}),
    loadSpellDraft: () => null,
    loadDiscardedSpellDrafts: () => [],
    saveSpellDraft: () => {},
    discardSpellDraft: () => {},
    refreshAuthoredAbilities: async () => ({ success: true }),
    changeAuthoredAdmission: async () => ({ success: true }),
    routeSpellCast: () => true,
    creatureAttempt: () => null,
    saveCreatureRoll: () => {},
    prepareCreatureAbility: async () => {},
    cancelCreatureAbility: async () => {},
    cancelPendingCreatureApproval: async () => {},
    revalidateCreatureContext: async () => {},
    saveCreatureResolution: () => {},
    designateVoluntaryCondition: async () => {},
    respondToVoluntaryCondition: async () => {},
    retainedTargetResponses: () => [],
    gmConditionResolution: () => null,
    saveGmConditionResolution: () => {},
    applyTriggerOffer: async () => {},
    activatePassiveAbility: async () => {},
    cancelPlacedEffect: async () => {}
  };
});

jest.mock('../../../services/authoredAbilityRegistry', () => ({
  installedEntries: () => []
}));

jest.mock('../../../services/weaponStrikeService', () => {
  const { create } = require('zustand');
  const useWeaponStrikeStore = create(() => ({ data: { creatures: [], abilities: {} } }));
  return { useWeaponStrikeStore, loadStrikeData: async () => {} };
});

jest.mock('../../../services/blockingService', () => {
  const { create } = require('zustand');
  const useBlockingStore = create(() => ({ gmPending: {}, offers: {} }));
  return { gmCheckOffer: () => {}, useBlockingStore, gmCheckBlockCommand: () => {} };
});

jest.mock('../../../services/sharedConditionService', () => {
  const { create } = require('zustand');
  const useSharedConditionStore = create(() => ({ views: {}, saved: { entries: {} }, combat: null }));
  return { useSharedConditionStore };
});

jest.mock('../../../services/acceptedResultFeed', () => {
  const { create } = require('zustand');
  const useCombatFeedStore = create(() => ({ entries: [] }));
  return { useCombatFeedStore, actorKey: (r) => `${r?.tokenId}` };
});

import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';
import { buildItemGrantForEquipped } from '../../../services/itemAbilityEligibility';
import { newItemAbility } from '../../../services/itemAuthoredAbility';
import SpellConsequenceHost from '../SpellConsequencePanel';

function makeAuthoredRing(id, name = 'Ember Ring', broken = false) {
  const association = newItemAbility('ember_pulse');
  association.record.name = 'Ember Pulse';
  association.record.authoredDraft.name = 'Ember Pulse';
  association.record.typeConfig.school = 'ember';
  association.record.authoredDraft.typeConfig.school = 'ember';
  association.record.damageConfig.elementType = 'ember';
  association.record.authoredDraft.damageConfig.elementType = 'ember';
  association.record.targetingConfig.targetRestrictions = ['enemy'];
  association.record.authoredDraft.targetingConfig.targetRestrictions = ['enemy'];
  association.record.resourceCost.mana = 1;
  association.record.authoredDraft.resourceCost.mana = 1;
  const item = {
    id,
    name,
    type: 'accessory',
    slots: ['ring1'],
    isEquipped: true,
    broken,
    durability: broken ? 'broken' : 'd8',
    maxDurability: 'd8',
    authoredAbility: association
  };
  return {
    item,
    grant: buildItemGrantForEquipped(item, 'ring1')
  };
}

describe('SpellConsequencePanel stale item closure & sync lifecycle', () => {
  const sourceRef = { kind: 'character', mapId: 'map-1', tokenId: 'tok-pc', instanceId: 'inst-1', characterId: 'char-1' };
  const enemyRef = { kind: 'creature', mapId: 'map-1', tokenId: 'mob-1', instanceId: 'inst-m1' };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDismissGmStatus.mockImplementation((id) => {
      useSpellConsequenceStore.setState(prev => {
        const next = { ...(prev.gmStatus || {}) };
        delete next[id];
        return { gmStatus: next };
      });
    });
    mockDismissOwnerStatus.mockImplementation(() => {
      useSpellConsequenceStore.setState({ ownerStatus: null });
    });

    const { item: ringA } = makeAuthoredRing('ring-a', 'Ember Ring A');
    const pcToken = {
      id: 'tok-pc',
      name: 'Lyra',
      mapId: 'map-1',
      ownerUserId: 'user-1',
      position: { x: 100, y: 100 },
      character: {
        id: 'char-1',
        name: 'Lyra',
        equipment: { ring1: ringA },
        actionPoints: { current: 4, max: 4 },
        mana: { current: 10, max: 10 }
      },
      state: { actorContract: { version: 1, kind: 'character', primary: true, roomId: 'room-1', mapId: 'map-1', characterId: 'char-1', tokenId: 'tok-pc', instanceId: 'inst-1', revision: 1 } }
    };
    const enemyToken = {
      id: 'mob-1',
      name: 'Goblin',
      mapId: 'map-1',
      position: { x: 150, y: 100 },
      state: { currentHp: 12, maxHp: 12, tempHealth: 0, actorContract: { version: 1, kind: 'creature', roomId: 'room-1', mapId: 'map-1', tokenId: 'mob-1', instanceId: 'inst-m1', revision: 1 } }
    };
    mockOwnerSourceResult = { token: pcToken, ref: sourceRef, error: null };

    useGameStore.setState({
      isInMultiplayer: true,
      isGMMode: false,
      multiplayerRoom: { id: 'room-1' },
      gridSize: 50,
      feetPerTile: 5
    });
    useCharacterStore.setState({
      currentCharacterId: 'char-1',
      equipment: { ring1: ringA }
    });
    useCharacterTokenStore.setState({ characterTokens: [pcToken] });
    useCreatureStore.setState({ creatureTokens: [enemyToken], creatures: [] });
    useSpellConsequenceStore.setState({
      owner: null,
      ownerStatus: null,
      gmPending: {},
      gmStatus: {},
      targetProposals: [],
      authoredRoomId: 'room-1',
      authoredEntries: [],
      ownPending: null,
      draftVersion: 0
    });
  });

  it('GM panel shows stale item diagnostics & disables Accept on generic and sub-cards, and shows closed gmStatus with Dismiss', () => {
    const { grant: grantA } = makeAuthoredRing('ring-a', 'Ember Ring A');
    const { item: brokenRingA } = makeAuthoredRing('ring-a', 'Ember Ring A', true);

    useGameStore.setState({ isGMMode: true });
    useCharacterTokenStore.setState({
      characterTokens: [{
        id: 'tok-pc',
        name: 'Lyra',
        mapId: 'map-1',
        character: { id: 'char-1', name: 'Lyra', equipment: { ring1: brokenRingA } },
        state: { actorContract: { version: 1, kind: 'character', primary: true, roomId: 'room-1', mapId: 'map-1', characterId: 'char-1', tokenId: 'tok-pc', instanceId: 'inst-1', revision: 2 } }
      }]
    });

    const genericApproval = {
      approvalId: 'app-gen-1',
      roomId: 'room-1',
      source: sourceRef,
      target: enemyRef,
      spell: { definitionId: 'ember_pulse', name: 'Ember Pulse', kind: 'damage', damageTypes: ['ember'] },
      price: { ap: 1, mana: 1 },
      classPayment: null,
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [5] }], constant: 0, total: 5, reading: '1d6' },
      itemGrant: grantA
    };
    const areaApproval = {
      approvalId: 'app-area-1',
      roomId: 'room-1',
      source: sourceRef,
      targets: [enemyRef],
      areaTerms: { aoeShape: 'circle', radiusFeet: 10, rangeFeet: 30, restriction: 'enemy' },
      areaOrigin: { x: 150, y: 100 },
      areaRollProcedure: 'roll-once',
      spell: { definitionId: 'ember_pulse', definitionHash: 'authored-area:v1/test', name: 'Ember Nova', kind: 'damage', damageTypes: ['ember'] },
      price: { ap: 1, mana: 1 },
      classPayment: null,
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6' },
      itemGrant: grantA
    };

    useSpellConsequenceStore.setState({
      gmPending: {
        'app-gen-1': { approval: genericApproval },
        'app-area-1': { approval: areaApproval }
      },
      gmStatus: {
        'app-closed-1': {
          phase: 'closed',
          code: 'item_broken',
          spellName: 'Ember Pulse',
          itemGrant: grantA,
          message: 'Approval stale — closed before acceptance: Ember Ring A broke. No payment was recorded.'
        }
      }
    });

    render(<SpellConsequenceHost />);

    expect(screen.getAllByText('Approval stale — item ineligible').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByRole('alert').some(el => /Approval stale:/i.test(el.textContent))).toBe(true);
    expect(screen.getByRole('button', { name: 'Accept one consequence' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Accept one area consequence' })).toBeDisabled();

    expect(screen.getByText(/Stale \/ closed — no payment was recorded/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(mockDismissGmStatus).toHaveBeenCalledWith('app-closed-1');
  });

  it('OwnerPanel & OwnerChip show item stale closure copy without roll-preserved claim, allow Dismiss, and isolate Copy B from Copy A closed status', () => {
    const { item: ringA, grant: grantA } = makeAuthoredRing('ring-a', 'Ember Ring A', true);
    const { item: ringB, grant: grantB } = makeAuthoredRing('ring-b', 'Ember Ring B', false);

    useCharacterStore.setState({ equipment: { ring1: ringA } });
    useSpellConsequenceStore.setState({
      ownerStatus: {
        phase: 'closed',
        message: 'Approval stale — closed before acceptance: Ember Ring A is broken. No payment was recorded.',
        latest: {
          phase: 'closed',
          closedCode: 'item_broken',
          origin: { producer: 'hud-item', itemId: 'ring-a', itemGrant: grantA },
          approval: {
            approvalId: 'app-a',
            spell: { definitionId: 'ember_pulse', name: 'Ember Pulse' },
            source: sourceRef,
            target: enemyRef,
            price: { ap: 1, mana: 1 },
            classPayment: null,
            itemGrant: grantA
          }
        }
      }
    });

    render(<SpellConsequenceHost />);
    expect(screen.getByText(/Ember Pulse: Approval stale — closed before acceptance/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();

    act(() => {
      useSpellConsequenceStore.setState({
        owner: {
          spellId: 'ember_pulse',
          itemGrant: grantA,
          origin: { producer: 'hud-item', itemId: 'ring-a', itemGrant: grantA }
        }
      });
    });

    const dialog = screen.getByRole('dialog', { name: 'Supported spell cast' });
    expect(dialog).toHaveTextContent('Stale / closed — no payment was recorded');
    expect(dialog).toHaveTextContent('Equip an eligible item copy and submit a fresh cast from that item or the Action Bar.');
    expect(dialog).not.toHaveTextContent('your recorded roll, if any, is preserved');

    act(() => {
      useCharacterStore.setState({ equipment: { ring1: ringB } });
      useSpellConsequenceStore.setState({
        owner: {
          spellId: 'ember_pulse',
          itemGrant: grantB,
          origin: { producer: 'hud-item', itemId: 'ring-b', itemGrant: grantB }
        }
      });
    });

    expect(screen.getByRole('dialog', { name: 'Supported spell cast' })).not.toHaveTextContent('Stale / closed — no payment was recorded');

    act(() => {
      useSpellConsequenceStore.setState({
        owner: {
          spellId: 'ember_pulse',
          itemGrant: grantA,
          origin: { producer: 'hud-item', itemId: 'ring-a', itemGrant: grantA }
        }
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(mockDismissOwnerStatus).toHaveBeenCalled();
  });
});
