import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellConsequencePanel, { GmPanel } from '../SpellConsequencePanel';
import { refOf } from '../../../services/actorConsequenceService';
import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';

let mockSupport;

jest.mock('../../../store/gameStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'room-1' }, gridSize: 50, feetPerTile: 5 }))
}));
jest.mock('../../../store/characterStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ currentCharacterId: 'caster' }))
}));
jest.mock('../../../store/characterTokenStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ characterTokens: [] }))
}));
jest.mock('../../../store/creatureStore', () => ({
  __esModule: true,
  default: require('zustand').create(() => ({ creatureTokens: [], creatures: [] }))
}));
jest.mock('../../../services/sharedConditionService', () => ({
  useSharedConditionStore: require('zustand').create(() => ({ combat: null }))
}));
jest.mock('../../../services/spellConsequence', () => ({
  ...jest.requireActual('../../../services/spellConsequence'),
  supportSpell: () => mockSupport
}));
jest.mock('../../../services/spellConsequenceService', () => ({
  useSpellConsequenceStore: require('zustand').create(() => ({
    owner: null, ownerStatus: null, gmPending: {}, gmStatus: {}, targetProposals: [], authoredEntries: []
  })),
  ownerSource: () => {
    const token = require('../../../store/characterTokenStore').default.getState().characterTokens[0];
    return token
      ? { token, ref: require('../../../services/actorConsequenceService').refOf(token), mapId: 'm' }
      : { error: 'Select your owner attachment in the Party HUD first.' };
  },
  restoreOwnerStatus: jest.fn(),
  spellDraftContext: () => ({ characterId: 'caster', spellId: 'spell-1' }),
  loadSpellDraft: () => null,
  loadDiscardedSpellDrafts: () => [],
  saveSpellDraft: jest.fn(),
  discardSpellDraft: jest.fn(),
  closeOwnerPanel: jest.fn(),
  sendSpellApproval: jest.fn(),
  checkSpellApproval: jest.fn(),
  withdrawSpellApproval: jest.fn(),
  reapproveSpell: jest.fn(),
  refreshSpellApprovals: jest.fn(),
  gmAcceptSpell: jest.fn(),
  gmDeclineSpell: jest.fn(),
  gmCheckSpellCommand: jest.fn(),
  markSpellReconciled: jest.fn(),
  gmConditionResolution: () => null,
  saveGmConditionResolution: jest.fn(),
  refreshAuthoredAbilities: jest.fn(),
  changeAuthoredAdmission: jest.fn(),
  routeSpellCast: jest.fn(),
  creatureAttempt: () => null,
  saveCreatureRoll: jest.fn(),
  prepareCreatureAbility: jest.fn(),
  cancelCreatureAbility: jest.fn(),
  revalidateCreatureContext: jest.fn(),
  saveCreatureResolution: jest.fn(),
  designateVoluntaryCondition: jest.fn(),
  respondToVoluntaryCondition: jest.fn(),
  retainedTargetResponses: () => []
}));

const pc = {
  id: 'caster',
  mapId: 'm',
  ownerUserId: 'owner-1',
  character: {
    id: 'caster',
    name: 'Sera',
    class: 'Martyr',
    stats: { spirit: 14 },
    actionPoints: { current: 2 },
    tempActionPoints: 0,
    mana: { current: 5 },
    tempMana: 0,
    health: { current: 30, max: 40 }
  },
  state: {
    conditions: [],
    authoredCooldowns: {},
    actorContract: {
      version: 1,
      kind: 'character',
      roomId: 'room-1',
      mapId: 'm',
      tokenId: 'caster',
      instanceId: 'i-caster',
      ownerUid: 'owner-1',
      characterId: 'caster',
      primary: true,
      revision: 0
    }
  }
};

const creature = {
  id: 'target-1',
  mapId: 'm',
  name: 'Bandit',
  state: {
    conditions: [],
    actorContract: {
      version: 1,
      kind: 'creature',
      roomId: 'room-1',
      mapId: 'm',
      tokenId: 'target-1',
      instanceId: 'i-target',
      revision: 0
    }
  }
};

describe('SpellConsequencePanel Player/GM Class Cost & Privacy Disclosure (A34)', () => {
  beforeEach(() => {
    useGameStore.setState({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'room-1' } });
    useCharacterStore.setState({ currentCharacterId: 'caster' });
    useCharacterTokenStore.setState({ characterTokens: [pc] });
    useCreatureStore.setState({ creatureTokens: [creature], creatures: [{ id: 'c1', name: 'Bandit' }] });
    useSpellConsequenceStore.setState({ owner: null, ownerStatus: null, gmPending: {}, gmStatus: {}, targetProposals: [], authoredEntries: [] });
  });

  test('owner sees full Martyr Devotion ledger + owner privacy notice, while GM sees only public Devotion count + privacy disclosure', () => {
    mockSupport = {
      supported: true,
      kind: 'damage',
      damageTypes: ['radiant'],
      reading: { dice: [{ count: 1, sides: 6 }], constant: 0, reading: '1d6' },
      price: { ap: 1, mana: 0 },
      cooldown: { type: 'none', value: 0 },
      payment: {
        domain: 'devotionGauge',
        affordable: true,
        classPayment: {
          domain: 'devotionGauge',
          before: { type: 'devotionGauge', current: 2, max: 6, damage: 25, earnedLevels: 2, spentLevels: 0, bonusLevels: 0 },
          after: { type: 'devotionGauge', current: 1, max: 6, damage: 25, earnedLevels: 2, spentLevels: 2, bonusLevels: 1 },
          price: { cost: 2, gain: 1, required: 2 }
        }
      }
    };

    useSpellConsequenceStore.setState({
      owner: {
        spellId: 'spell-1',
        spellName: 'Purging Vow',
        spell: { id: 'spell-1', name: 'Purging Vow' },
        origin: {}
      }
    });
    const { unmount } = render(<SpellConsequencePanel />);
    const ownerText = document.body.textContent;
    expect(ownerText).toContain('Devotion 2/6 (spent 0, damage bank 25)');
    expect(ownerText).toContain('Devotion 1/6 (spent 2, damage bank 25)');
    expect(ownerText).toMatch(/Private Devotion ledger stays owner-only/i);
    unmount();

    // GM panel view must receive ONLY public summary and never show damage bank/spentLevels internals
    useGameStore.setState({ isGMMode: true });
    useSpellConsequenceStore.setState({
      owner: null,
      ownerStatus: null,
      gmPending: {
        'apr-1': {
          approval: {
            approvalId: 'apr-1',
            roomId: 'room-1',
            source: refOf(pc),
            target: refOf(creature),
            spell: { definitionId: 'spell-1', definitionHash: 'p9-spell:v1/abc', name: 'Purging Vow', kind: 'damage', damageTypes: ['radiant'] },
            price: { ap: 1, mana: 0 },
            roll: { mode: 'digital', dice: [{ sides: 6, faces: [4] }], constant: 0, reading: '1d6', total: 4 },
            classPayment: {
              domain: 'devotionGauge',
              price: { cost: 2, gain: 1, required: 2 },
              beforePublic: { type: 'devotionGauge', current: 2, max: 6 },
              afterPublic: { type: 'devotionGauge', current: 1, max: 6 }
            }
          },
          contentHash: 'h-1'
        }
      },
      gmStatus: {},
      targetProposals: []
    });
    render(<GmPanel />);
    const gmText = document.body.textContent;
    expect(gmText).toContain('Devotion cost 2 (requires 2), gain 1');
    expect(gmText).toContain('class Devotion 2/6 → Devotion 1/6');
    expect(gmText).toMatch(/individual ledger fields remain owner-private/i);
    expect(gmText).not.toContain('damage bank 25');
    expect(gmText).not.toContain('spent 2');
  });
});
