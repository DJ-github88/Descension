import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

let mockActionSlots = Array(12).fill(null);
const mockSlotListeners = new Set();
const mockUpdateSlot = jest.fn();

jest.mock('../../../hooks/useActionBarPersistence', () => {
  const mockReact = require('react');
  return {
    useActionBarPersistence: () => {
      const [, forceUpdate] = mockReact.useReducer(x => x + 1, 0);
      mockReact.useEffect(() => {
        mockSlotListeners.add(forceUpdate);
        return () => mockSlotListeners.delete(forceUpdate);
      }, []);
      return {
        actionSlots: mockActionSlots,
        updateSlot: (...args) => mockUpdateSlot(...args),
        clearSlot: () => {},
        updateActionSlots: () => {},
        isLoading: false
      };
    }
  };
});

jest.mock('../../../hooks/useActionBarAsset', () => ({
  useActionBarAsset: () => null
}));

jest.mock('../../../contexts/RoomContext', () => ({
  useRoomContext: () => ({ currentRoomId: 'room-1' })
}));

jest.mock('../../spellcrafting-wizard/context/SpellLibraryContext', () => ({
  useSpellLibrary: () => ({ spells: [] })
}));

jest.mock('../../../hooks/useCharacterSpells', () => ({
  useCharacterSpells: () => ({ allSpells: [] })
}));

jest.mock('../../../store/gameStore', () => {
  const { create } = require('zustand');
  const useGameStore = create(() => ({
    isInMultiplayer: true,
    multiplayerRoom: { id: 'room-1', persistentRoomId: 'room-1' },
    activeCooldowns: {},
    setCooldown: () => {},
    clearCooldown: () => {},
    clearAllCooldowns: () => {},
    restoreCooldowns: () => {}
  }));
  return { __esModule: true, default: useGameStore };
});

jest.mock('../../../store/characterStore', () => {
  const { create } = require('zustand');
  const useCharacterStore = create(() => ({
    currentCharacterId: 'char-1',
    name: 'Kael',
    equipment: {},
    mana: { current: 10, max: 10 },
    actionPoints: { current: 3, max: 3 },
    health: { current: 20, max: 20 },
    classResource: null,
    class: null,
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    experience: 0,
    skillRanks: {},
    skillProgress: {},
    updateResource: () => {},
    updateClassResource: () => {},
    gainClassResource: () => {},
    consumeClassResource: () => {},
    updateTempResource: () => {}
  }));
  return { __esModule: true, default: useCharacterStore };
});

jest.mock('../../../store/inventoryStore', () => {
  const { create } = require('zustand');
  const useInventoryStore = create(() => ({
    items: [],
    removeItem: () => {}
  }));
  return { __esModule: true, default: useInventoryStore };
});

jest.mock('../../../store/conditionStore', () => {
  const { create } = require('zustand');
  const useConditionStore = create(() => ({
    addCondition: () => {}
  }));
  return { __esModule: true, default: useConditionStore };
});

jest.mock('../../../store/combatStore', () => {
  const { create } = require('zustand');
  const useCombatStore = create(() => ({
    isInCombat: false,
    getCurrentCombatant: () => null,
    round: 0,
    currentTurnIndex: 0,
    turnOrder: []
  }));
  return { __esModule: true, default: useCombatStore };
});

const mockShowWarning = jest.fn();
jest.mock('../../../store/notificationStore', () => {
  const fn = () => ({ showWarning: mockShowWarning });
  fn.getState = () => ({ showWarning: mockShowWarning });
  return { __esModule: true, default: fn };
});

const mockRouteSpellCast = jest.fn();
const mockIsP9Routed = jest.fn();
jest.mock('../../../services/spellConsequenceService', () => {
  const { create } = require('zustand');
  const useSpellConsequenceStore = create(() => ({
    authoredRoomId: 'room-1',
    authoredEntries: []
  }));
  return {
    useSpellConsequenceStore,
    routeSpellCast: (...args) => mockRouteSpellCast(...args),
    isP9Routed: (...args) => mockIsP9Routed(...args)
  };
});

jest.mock('../../../services/weaponStrikeService', () => ({
  routeWeaponStrike: () => false
}));

import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import { getActionsForSlot } from '../../../data/weaponActionSpells';
import { buildItemGrantForEquipped, projectItemAuthoredAbility } from '../../../services/itemAbilityEligibility';
import { itemAbilitySupport, newItemAbility } from '../../../services/itemAuthoredAbility';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';
import { actionId } from '../../../services/authoredAbility';
import ActionBar from '../ActionBar';

function makeAuthoredRing(broken = false) {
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
  return {
    id: 'ring-1',
    name: 'Emberband',
    type: 'accessory',
    slots: ['ring1'],
    isEquipped: true,
    broken,
    durability: broken ? 'broken' : 'd8',
    maxDurability: 'd8',
    authoredAbility: association
  };
}

describe('ActionBarGearSync: canonical durability, broken states, item-granted abilities & stale blocking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActionSlots = Array(12).fill(null);
    mockSlotListeners.clear();
    mockUpdateSlot.mockImplementation((idx, data) => {
      mockActionSlots[idx] = data;
      mockSlotListeners.forEach(fn => fn());
    });
    mockRouteSpellCast.mockImplementation(() => true);
    mockIsP9Routed.mockImplementation(() => true);
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: 'room-1', persistentRoomId: 'room-1' },
      activeCooldowns: {}
    });
    useCharacterStore.setState({
      currentCharacterId: 'char-1',
      name: 'Kael',
      equipment: {}
    });
  });

  it('weaponActionSpells enforces offHand disabled, empty broken shield actions, live shield die in Raise Shield, and equipped authoredAbility actions', () => {
    const d6Shield = { id: 'sh-1', name: 'Heater Shield', type: 'shield', subtype: 'shield', durability: 'd6', maxDurability: 'd8', broken: false };
    const brokenShield = { ...d6Shield, broken: true, durability: 'broken' };
    const twoHandedAxe = { id: 'axe-1', name: 'Greataxe', type: 'weapon', slots: ['mainHand', 'offHand'], weaponSlot: 'TWO_HANDED', broken: false, durability: 'd10' };

    const shieldActions = getActionsForSlot('offHand', { offHand: d6Shield });
    const raiseShield = shieldActions.find(a => a.id === 'oh_raise_shield');
    expect(raiseShield).toBeDefined();
    expect(raiseShield.description).toContain('(d6)');
    expect(raiseShield.description).toContain('Current shield die: d6/d8');

    expect(getActionsForSlot('offHand', { offHand: brokenShield })).toEqual([]);
    expect(getActionsForSlot('offHand', { mainHand: twoHandedAxe, offHand: d6Shield })).toEqual([]);

    const abilitySword = {
      id: 'sw-1',
      name: 'Sunblade',
      type: 'weapon',
      slots: ['mainHand'],
      durability: 'd8',
      broken: false,
      authoredAbility: makeAuthoredRing(false).authoredAbility
    };
    const mhActions = getActionsForSlot('mainHand', { mainHand: abilitySword });
    const granted = mhActions.find(a => a.source === 'equipped_item');
    expect(granted).toBeDefined();
    expect(granted.itemGrant.slot).toBe('mainHand');
    expect(granted.itemGrant.itemId).toBe('sw-1');
  });

  it('renders canonical string shield die pill (no 5/5) and transitions to Broken state', () => {
    const shield = { id: 'sh-1', name: 'Oak Shield', type: 'shield', subtype: 'shield', durability: 'd6', broken: false };
    useCharacterStore.setState({ equipment: { offHand: shield } });

    render(<ActionBar />);
    expect(screen.getByText(/🛡️ d6/)).toBeInTheDocument();
    expect(screen.queryByText(/5\/5/)).not.toBeInTheDocument();

    act(() => {
      useCharacterStore.setState({ equipment: { offHand: { ...shield, broken: true, durability: 'broken' } } });
    });

    expect(screen.getByText(/🛡️ Broken/)).toBeInTheDocument();
    expect(screen.getByLabelText('Oak Shield')).toHaveAttribute('data-broken', 'true');
  });

  it('shows equipped item ability tray, handles mythrill:assign-action-slot, and blocks stale slotted item-grants on unequip/break', () => {
    const ring = makeAuthoredRing(false);
    const grant = buildItemGrantForEquipped(ring, 'ring1');
    useCharacterStore.setState({ equipment: { ring1: ring } });

    render(<ActionBar />);

    const region = screen.getByRole('region', { name: 'Equipped item abilities' });
    const trayBtn = screen.getByRole('button', { name: /Ember Pulse/i });
    expect(region).toContainElement(trayBtn);

    fireEvent.click(trayBtn);
    expect(mockRouteSpellCast).toHaveBeenCalledWith(
      expect.objectContaining({ id: grant.definitionId }),
      expect.objectContaining({ producer: 'hud-item', itemId: 'ring-1', itemGrant: grant })
    );

    act(() => {
      window.dispatchEvent(new CustomEvent('mythrill:assign-action-slot', {
        detail: {
          id: grant.definitionId,
          name: 'Ember Pulse',
          itemId: 'ring-1',
          slotName: 'ring1',
          itemGrant: grant,
          source: 'equipped_item'
        }
      }));
    });

    const slot0 = screen.getByRole('button', { name: 'Ember Pulse' });
    expect(slot0).not.toHaveAttribute('data-item-grant-ineligible', 'true');

    mockRouteSpellCast.mockClear();
    act(() => {
      useCharacterStore.setState({ equipment: {} });
    });

    expect(screen.queryByRole('region', { name: 'Equipped item abilities' })).not.toBeInTheDocument();
    expect(slot0).toHaveAttribute('data-item-grant-ineligible', 'true');

    fireEvent.click(slot0);
    expect(mockRouteSpellCast).not.toHaveBeenCalled();
    expect(mockShowWarning).toHaveBeenCalled();
    expect(screen.queryByText(/Cast Spell/i)).not.toBeInTheDocument();
  });

  it('keeps rendering equipped item ability tray and weaponActionSpells for 5-field projected descriptors after reconnect/re-equip', () => {
    const rawRing = makeAuthoredRing(false);
    const definition = itemAbilitySupport(rawRing.authoredAbility).definition;
    const projectedAbility = projectItemAuthoredAbility(rawRing.authoredAbility);
    expect(projectedAbility.record).toBeUndefined();

    const projectedRing = { ...rawRing, authoredAbility: projectedAbility };
    const grant = buildItemGrantForEquipped(projectedRing, 'ring1');
    const admittedRef = {
      roomId: 'room-1',
      definitionId: projectedAbility.definitionId,
      definitionVersion: 1,
      definitionHash: 'admitted-hash-1'
    };
    useSpellConsequenceStore.setState({
      authoredRoomId: 'room-1',
      authoredEntries: [{
        definitionRef: admittedRef,
        canonicalDefinition: definition,
        revoked: false,
        itemGranted: true
      }]
    });
    useCharacterStore.setState({ equipment: { ring1: projectedRing } });

    render(<ActionBar />);

    const region = screen.getByRole('region', { name: 'Equipped item abilities' });
    const trayBtn = screen.getByRole('button', { name: /Ember Pulse/i });
    expect(region).toContainElement(trayBtn);

    fireEvent.click(trayBtn);
    expect(mockRouteSpellCast).toHaveBeenCalledWith(
      expect.objectContaining({ id: actionId(admittedRef), name: 'Ember Pulse' }),
      expect.objectContaining({ producer: 'hud-item', itemId: 'ring-1', itemGrant: grant })
    );

    const projectedMainHand = {
      id: 'blade-1',
      name: 'Emberblade',
      type: 'weapon',
      slots: ['mainHand'],
      durability: 'd8',
      broken: false,
      authoredAbility: projectedAbility
    };
    const mhActions = getActionsForSlot('mainHand', { mainHand: projectedMainHand });
    const granted = mhActions.find(a => a.source === 'equipped_item');
    expect(granted).toBeDefined();
    expect(granted.name).toBe('Ember Pulse');
    expect(granted.itemGrant).toEqual(buildItemGrantForEquipped(projectedMainHand, 'mainHand'));
  });
});
