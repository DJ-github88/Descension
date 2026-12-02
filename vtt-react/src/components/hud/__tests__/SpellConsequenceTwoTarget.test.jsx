import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SpellConsequencePanel from '../SpellConsequencePanel';
import useGameStore from '../../../store/gameStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { refOf } from '../../../services/actorConsequenceService';
import { useSpellConsequenceStore, sendSpellApproval, gmAcceptSpell, gmDeclineSpell, saveSpellDraft, readTargetRelationship } from '../../../services/spellConsequenceService';

let mockDraft = null;
let mockLatest = { draft: null };
let mockSupport = {
  supported: true,
  isTwoTarget: true,
  kind: 'two-target',
  name: 'Strike and Mend',
  definitionId: 'authored:11111111-2222-4333-8444-555555555555:1:abc',
  definitionHash: 'authored-two-target:v1/abc',
  damageTypes: ['ember'],
  formulas: { damage: '1d8', healing: '1d6' },
  readings: {
    damage: { dice: [{ count: 1, sides: 8 }], constant: 0, reading: '1d8' },
    healing: { dice: [{ count: 1, sides: 6 }], constant: 0, reading: '1d6' }
  },
  twoTargetTerms: {
    damage: { kind: 'damage', formula: '1d8', damageTypes: ['ember'], targeting: { kind: 'single', maxTargets: 1, rangeType: 'ranged', rangeFeet: 45, restriction: 'enemy' } },
    healing: { kind: 'healing', formula: '1d6', targeting: { kind: 'single', maxTargets: 1, rangeType: 'touch', rangeFeet: 5, restriction: 'ally' } }
  },
  price: { ap: 1, mana: 0 },
  payment: { affordable: true, classPayment: null },
  cooldown: { type: 'none', value: 0 }
};

jest.mock('../../../store/gameStore', () => ({ __esModule: true, default: require('zustand').create(() => ({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'r' }, gridSize: 50, feetPerTile: 5 })) }));
jest.mock('../../../store/characterStore', () => ({ __esModule: true, default: require('zustand').create(() => ({ currentCharacterId: 'caster' })) }));
jest.mock('../../../store/characterTokenStore', () => ({ __esModule: true, default: require('zustand').create(() => ({ characterTokens: [] })) }));
jest.mock('../../../store/creatureStore', () => ({ __esModule: true, getCreatureSizeMapping: () => ({ width: 1, height: 1 }), default: require('zustand').create(() => ({ creatureTokens: [], creatures: [] })) }));
jest.mock('../../../services/spellConsequence', () => ({
  ...jest.requireActual('../../../services/spellConsequence'),
  supportSpell: () => mockSupport
}));
jest.mock('../../../services/spellConsequenceCustody', () => ({
  loadLatestSpell: () => mockLatest,
  unresolvedSpell: () => false
}));
jest.mock('../../../services/spellConsequenceService', () => ({
  useSpellConsequenceStore: require('zustand').create(() => ({ owner: { spellId: 'authored:1', origin: {} }, ownerStatus: null, gmPending: {}, gmStatus: {}, draftVersion: 0 })),
  ownerSource: () => {
    const token = require('../../../store/characterTokenStore').default.getState().characterTokens[0];
    return { token, ref: require('../../../services/actorConsequenceService').refOf(token), mapId: 'm' };
  },
  restoreOwnerStatus: jest.fn(),
  spellDraftContext: () => ({ kind: 'spell', characterId: 'caster', spellId: 'authored:1' }),
  loadSpellDraft: () => mockDraft,
  loadDiscardedSpellDrafts: () => [],
  saveSpellDraft: jest.fn(value => {
    mockDraft = value;
    mockLatest = { draft: value };
    return value;
  }),
  retainedTargetResponses: () => [],
  creatureAttempt: () => null,
  sendSpellApproval: jest.fn().mockResolvedValue({ success: false, code: 'awaiting_gm' }),
  gmAcceptSpell: jest.fn().mockResolvedValue({ success: true }),
  gmDeclineSpell: jest.fn().mockResolvedValue({ success: true }),
  refreshSpellApprovals: jest.fn(),
  readTargetRelationship: jest.fn(async (_roomId, _a, b) => ({
    success: true,
    revision: 1,
    value: b.tokenId === 'enemy-1' ? 'enemy' : b.tokenId === 'ally-1' ? 'ally' : 'neutral'
  }))
}));

const pc = {
  id: 'pc-1',
  mapId: 'm',
  ownerUserId: 'owner',
  position: { x: 100, y: 100 },
  character: { id: 'caster', name: 'Lyra', actionPoints: { current: 4, max: 6 }, mana: { current: 20, max: 20 } },
  state: { conditions: [], actorContract: { version: 1, kind: 'character', roomId: 'r', mapId: 'm', tokenId: 'pc-1', instanceId: 'pc-1', ownerUid: 'owner', characterId: 'caster', primary: true, revision: 0 } }
};

const enemy = (pos = { x: 300, y: 100 }) => ({
  id: 'enemy-1',
  name: 'Ember Raider',
  mapId: 'm',
  position: pos,
  state: { currentHp: 24, maxHp: 24, tempHealth: 0, conditions: [], actorContract: { version: 1, kind: 'creature', roomId: 'r', mapId: 'm', tokenId: 'enemy-1', instanceId: 'enemy-1', revision: 0 } }
});

const ally = (pos = { x: 150, y: 100 }) => ({
  id: 'ally-1',
  name: 'Wounded Ally',
  mapId: 'm',
  position: pos,
  state: { currentHp: 12, maxHp: 20, tempHealth: 0, conditions: [], actorContract: { version: 1, kind: 'creature', roomId: 'r', mapId: 'm', tokenId: 'ally-1', instanceId: 'ally-1', revision: 0 } }
});

const pcAlly = {
  id: 'pc-ally-1',
  mapId: 'm',
  ownerUserId: 'ally-owner',
  position: { x: 150, y: 100 },
  character: { id: 'ally-c', name: 'Bram', health: { current: 14, max: 24 }, tempHealth: 0, actionPoints: { current: 4, max: 4 }, mana: { current: 10, max: 10 } },
  state: { conditions: [], actorContract: { version: 1, kind: 'character', roomId: 'r', mapId: 'm', tokenId: 'pc-ally-1', instanceId: 'pc-ally-1', ownerUid: 'ally-owner', characterId: 'ally-c', primary: true, revision: 0 } }
};

beforeEach(() => {
  jest.clearAllMocks();
  useGameStore.setState({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'r' }, gridSize: 50, feetPerTile: 5 });
  mockDraft = null;
  mockLatest = { draft: null };
  useCharacterTokenStore.setState({ characterTokens: [pc] });
  useCreatureStore.setState({ creatureTokens: [enemy(), ally()], creatures: [] });
  useSpellConsequenceStore.setState({ owner: { spellId: mockSupport.definitionId, origin: { producer: 'test' } }, ownerStatus: null, gmPending: {}, gmStatus: {}, draftVersion: 0 });
  saveSpellDraft.mockImplementation(value => {
    mockDraft = value;
    mockLatest = { draft: value };
    useSpellConsequenceStore.setState(s => ({ draftVersion: (s.draftVersion || 0) + 1 }));
    return value;
  });
  readTargetRelationship.mockImplementation(async (_roomId, _a, b) => ({
    success: true,
    revision: 1,
    value: b.tokenId === 'enemy-1' ? 'enemy' : b.tokenId === 'ally-1' ? 'ally' : 'neutral'
  }));
  sendSpellApproval.mockResolvedValue({ success: false, code: 'awaiting_gm' });
  gmAcceptSpell.mockResolvedValue({ success: true });
  gmDeclineSpell.mockResolvedValue({ success: true });
});

test('Owner panel selects enemy + ally, records two independent physical rolls, shows single price, and sends approval', async () => {
  render(<SpellConsequencePanel />);
  await act(async () => { await Promise.resolve(); });

  const dmgSelect = screen.getByTestId('p9-two-target-damage-select');
  const healSelect = screen.getByTestId('p9-two-target-healing-select');

  await act(async () => {
    fireEvent.change(dmgSelect, { target: { value: JSON.stringify(refOf(enemy())) } });
    fireEvent.change(healSelect, { target: { value: JSON.stringify(refOf(ally())) } });
  });

  fireEvent.change(screen.getByLabelText('Damage d8 face 1'), { target: { value: '7' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record physical damage roll' })); });

  fireEvent.change(screen.getByLabelText('Healing d6 face 1'), { target: { value: '5' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record physical healing roll' })); });

  expect(screen.getByTestId('p9-two-target-single-price').textContent).toContain('1 AP · 0 mana');
  expect(screen.getByTestId('p9-two-target-damage-roll-result').textContent).toContain('7');
  expect(screen.getByTestId('p9-two-target-healing-roll-result').textContent).toContain('5');

  const approveBtn = screen.getByTestId('p9-approve-two-target');
  await waitFor(() => expect(approveBtn.disabled).toBe(false));
  await act(async () => { fireEvent.click(approveBtn); });

  expect(sendSpellApproval).toHaveBeenCalledWith(expect.objectContaining({
    spellId: mockSupport.definitionId,
    targetRefs: [refOf(enemy()), refOf(ally())],
    rolls: expect.objectContaining({
      damage: expect.objectContaining({ total: 7, mode: 'physical' }),
      healing: expect.objectContaining({ total: 5, mode: 'physical' })
    })
  }));
});

test('GM card renders both damage and healing results plus single cast cost, warns when ally moves out of Touch range, and submits both outcomes on accept', async () => {
  useGameStore.setState({ isInMultiplayer: true, isGMMode: true, multiplayerRoom: { id: 'r' }, gridSize: 50, feetPerTile: 5 });
  // Simulate ally moved to 20 ft (> 5 ft Touch range) after approval
  useCreatureStore.setState({ creatureTokens: [enemy({ x: 300, y: 100 }), ally({ x: 300, y: 100 })], creatures: [] });
  const approval = {
    version: 1,
    roomId: 'r',
    approvalId: 'aaaa1111-2222-4333-8444-555555555555',
    actionEpoch: 'epoch-1',
    baseCommitSequence: 3,
    source: refOf(pc),
    targets: [refOf(enemy()), refOf(ally())],
    twoTargetTerms: mockSupport.twoTargetTerms,
    spell: { definitionId: mockSupport.definitionId, definitionHash: mockSupport.definitionHash, name: 'Strike and Mend', kind: 'two-target', damageTypes: ['ember'] },
    roll: null,
    rolls: {
      damage: { mode: 'physical', dice: [{ sides: 8, faces: [7] }], constant: 0, total: 7, reading: '1d8' },
      healing: { mode: 'physical', dice: [{ sides: 6, faces: [5] }], constant: 0, total: 5, reading: '1d6' }
    },
    price: { ap: 1, mana: 0 },
    classPayment: null
  };
  useSpellConsequenceStore.setState({
    owner: null,
    gmPending: { [approval.approvalId]: { approval, contentHash: 'h1' } },
    gmStatus: {}
  });

  render(<SpellConsequencePanel />);
  const card = screen.getByTestId('p9-gm-two-target-card');
  expect(card.textContent).toContain('Single cast price (paid once): 1 AP · 0 mana');
  expect(screen.getByTestId('p9-gm-two-target-damage').textContent).toContain('Ember Raider');
  expect(screen.getByTestId('p9-gm-two-target-damage').textContent).toContain('= 7');
  expect(screen.getByTestId('p9-gm-two-target-healing').textContent).toContain('Wounded Ally');
  expect(screen.getByTestId('p9-gm-two-target-healing').textContent).toContain('= 5');
  expect(screen.getByTestId('p9-gm-two-target-healing').textContent).toContain('Ally moved out of 5 ft range (20 ft)');

  fireEvent.click(screen.getByTestId('p9-gm-two-target-use-proposed'));
  fireEvent.click(screen.getByTestId('p9-gm-two-target-confirm'));
  await act(async () => { fireEvent.click(screen.getByTestId('p9-gm-two-target-accept')); });

  expect(gmAcceptSpell).toHaveBeenCalledWith(approval.approvalId, {
    adjudicated: true,
    twoTargetOutcomes: {
      damage: { finalAmount: 7, adjustmentReason: '' },
      healing: { finalAmount: 5, adjustmentReason: '' }
    }
  });
});

test('GM card with an allied PC waits for exact target acceptance before enabling the single two-target confirmation', async () => {
  useGameStore.setState({ isInMultiplayer: true, isGMMode: true, multiplayerRoom: { id: 'r' }, gridSize: 50, feetPerTile: 5 });
  useCharacterTokenStore.setState({ characterTokens: [pc, pcAlly] });
  const approval = {
    version: 1,
    roomId: 'r',
    approvalId: 'bbbb1111-2222-4333-8444-555555555555',
    actionEpoch: 'epoch-1',
    baseCommitSequence: 3,
    source: refOf(pc),
    targets: [refOf(enemy()), refOf(pcAlly)],
    twoTargetTerms: mockSupport.twoTargetTerms,
    spell: { definitionId: mockSupport.definitionId, definitionHash: mockSupport.definitionHash, name: 'Ashen Tether and Balm — Allied PC', kind: 'two-target', damageTypes: ['ember'] },
    roll: null,
    rolls: {
      damage: { mode: 'physical', dice: [{ sides: 8, faces: [7] }], constant: 0, total: 7, reading: '1d8' },
      healing: { mode: 'physical', dice: [{ sides: 6, faces: [5] }], constant: 0, total: 5, reading: '1d6' }
    },
    price: { ap: 1, mana: 0 },
    classPayment: null
  };
  const proposal = {
    proposalId: 'cccc1111-2222-4333-8444-555555555555',
    approvalId: approval.approvalId,
    termsHash: 'd'.repeat(64),
    target: refOf(pcAlly),
    price: approval.price,
    definitionId: approval.spell.definitionId,
    definitionVersionOrHash: approval.spell.definitionHash,
    sourceHandle: 'source-handle',
    source: 'GM-designated source (identity withheld)',
    mode: 'voluntary',
    accepted: false,
    withdrawn: false,
    twoTarget: true,
    healing: { formula: '1d6', proposedAmount: 5 },
    consent: 'required'
  };
  useSpellConsequenceStore.setState({
    owner: null,
    gmPending: { [approval.approvalId]: { approval, contentHash: 'h1', targetProposal: proposal } },
    gmStatus: {}
  });

  render(<SpellConsequencePanel />);
  expect(screen.getByTestId('p9-gm-two-target-pc-consent').textContent).toContain('waiting for explicit target acceptance');
  fireEvent.click(screen.getByTestId('p9-gm-two-target-use-proposed'));
  fireEvent.click(screen.getByTestId('p9-gm-two-target-confirm'));
  const accept = screen.getByTestId('p9-gm-two-target-accept');
  expect(accept.disabled).toBe(true);

  await act(async () => {
    useSpellConsequenceStore.setState({
      gmPending: { [approval.approvalId]: { approval, contentHash: 'h1', targetProposal: { ...proposal, accepted: true } } }
    });
  });
  await waitFor(() => expect(accept.disabled).toBe(false));

  await act(async () => { fireEvent.click(accept); });
  expect(gmAcceptSpell).toHaveBeenCalledWith(approval.approvalId, expect.objectContaining({
    adjudicated: true,
    twoTargetOutcomes: {
      damage: { finalAmount: 7, adjustmentReason: '' },
      healing: { finalAmount: 5, adjustmentReason: '' }
    }
  }));
});
