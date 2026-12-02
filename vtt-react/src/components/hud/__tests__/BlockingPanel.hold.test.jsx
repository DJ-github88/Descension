import React from 'react';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import BlockingHost from '../BlockingPanel';
import useGameStore from '../../../store/gameStore';
import { useBlockingStore } from '../../../services/blockingService';
import { useReactionWindowStore } from '../../../services/reactionWindowService';

jest.mock('../../../store/gameStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ isInMultiplayer: true, multiplayerRoom: { id: 'room-1' }, multiplayerSocket: { connected: true }, isGMMode: true }))
}));
jest.mock('../../../store/authStore', () => ({ __esModule: true, default: selector => selector({ user: { uid: 'gm-1' } }) }));
jest.mock('../../../store/characterStore', () => ({ __esModule: true, default: selector => selector({ equipment: {}, roomEquipmentCustody: {}, roomActorProjection: null }) }));
jest.mock('../../../store/characterTokenStore', () => ({ __esModule: true, default: selector => selector({ characterTokens: [] }) }));
jest.mock('../../../store/creatureStore', () => ({ __esModule: true, default: selector => selector({ creatureTokens: [] }) }));
jest.mock('../../../services/spellConsequenceService', () => ({ ownerSource: () => ({ error: 'not owner' }) }));
jest.mock('../../../services/sharedConditionService', () => ({
  useSharedConditionStore: () => ({ saved: {}, views: {}, combat: null }),
  conditionKey: () => '',
  performDefendAction: jest.fn(),
  checkConditionCommand: jest.fn()
}));
jest.mock('../../../services/blockingService', () => ({
  useBlockingStore: require('zustand').create(() => ({
    ownView: null, offers: {}, ownerStatus: null, gmOffers: {}, gmPending: {}, gmStatus: {}, gmViews: {}, notice: null, closedOffers: []
  })),
  refreshOwnBlocking: jest.fn(),
  refreshBlockLists: jest.fn(),
  ownEligiblePieces: () => [],
  submitDeclaration: jest.fn(),
  checkDeclaration: jest.fn(),
  resolveOwnConflict: jest.fn(),
  settleUnequip: jest.fn(),
  approveBlock: jest.fn(),
  checkBlockApproval: jest.fn(),
  withdrawBlock: jest.fn(),
  rejectCreatureOffer: jest.fn(),
  loadBlockingCustody: () => ({}),
  gmOfferBlock: jest.fn(),
  gmPlanBlock: jest.fn(),
  gmAcceptBlock: jest.fn(),
  gmCheckBlockCommand: jest.fn(),
  gmDeclineBlock: jest.fn(),
  gmCancelOffer: jest.fn()
}));
jest.mock('../../../services/reactionWindowService', () => ({
  useReactionWindowStore: require('zustand').create(() => ({ windows: [] }))
}));

test('GmPendingCard disables Confirm and apply while an open reaction window holds the attack and re-enables on close', () => {
  const commandId = 'cmd-strike-1';
  const approvalId = 'app-block-1';
  render(<BlockingHost />);

  act(() => {
    useBlockingStore.setState({
      gmOffers: {
        [commandId]: {
          commandId,
          attack: {
            source: { kind: 'creature', mapId: 'm', tokenId: 'foe', instanceId: 'i1' },
            target: { kind: 'character', mapId: 'm', tokenId: 'pc', instanceId: 'i2', ownerUid: 'u1', characterId: 'c1' },
            ability: { id: null, name: 'Rusted Cleaver' },
            roll: { dice: '1d10', faces: [7] },
            outcome: 'hit',
            damageType: 'slicing',
            proposedDamage: 7
          }
        }
      },
      gmPending: {
        [approvalId]: {
          approval: {
            approvalId,
            attack: { commandId },
            blocking: { slot: 'chest', die: 'd8' },
            roll: { mode: 'physical', faces: [2] }
          }
        }
      },
      gmStatus: {}
    });
    useReactionWindowStore.setState({
      windows: [{ windowId: 'win-12345678', moment: 'on_hit', status: 'open', trigger: { causeId: commandId } }]
    });
  });
  expect(screen.getByRole('button', { name: 'Confirm and apply' })).toBeDisabled();
  expect(screen.getByText(/Action held by open on hit reaction window \(win-1234\)/)).toBeInTheDocument();

  act(() => {
    useReactionWindowStore.setState({
      windows: [{ windowId: 'win-12345678', moment: 'on_hit', status: 'closed', trigger: { causeId: commandId } }]
    });
  });
  expect(screen.getByRole('button', { name: 'Confirm and apply' })).toBeEnabled();
});
