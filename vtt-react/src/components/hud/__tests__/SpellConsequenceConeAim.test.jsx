import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SpellConsequencePanel from '../SpellConsequencePanel';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { refOf } from '../../../services/actorConsequenceService';
import { pickKey } from '../../../services/targetPick';
import { useCombatFeedStore, actorKey } from '../../../services/acceptedResultFeed';
import { sendSpellApproval, saveSpellDraft } from '../../../services/spellConsequenceService';

let mockDraft;
const mockRoll = { mode: 'physical', dice: [{ count: 2, sides: 6, faces: [4, 5] }], constant: 8, total: 17, reading: '2d6 + 8' };
jest.mock('../../../store/gameStore', () => ({ __esModule: true, default: require('zustand').create(() => ({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'r' }, gridSize: 50, feetPerTile: 5 })) }));
jest.mock('../../../store/characterStore', () => ({ __esModule: true, default: require('zustand').create(() => ({ currentCharacterId: 'caster' })) }));
jest.mock('../../../store/characterTokenStore', () => ({ __esModule: true, default: require('zustand').create(() => ({ characterTokens: [] })) }));
jest.mock('../../../store/creatureStore', () => ({ __esModule: true, getCreatureSizeMapping: () => ({ width: 1, height: 1 }), default: require('zustand').create(() => ({ creatureTokens: [], creatures: [] })) }));
jest.mock('../../../services/spellConsequence', () => ({ ...jest.requireActual('../../../services/spellConsequence'), supportSpell: () => ({
  supported: true, isArea: true, kind: 'damage', name: 'Caster Cone', definitionId: 'witness', definitionHash: 'authored-area:v1/test', damageTypes: ['arcane'],
  areaTerms: { kind: 'area', aoeShape: 'cone', rangeFeet: 15, maxTargets: 8, restriction: 'enemy' }, price: { ap: 1, mana: 2 }, payment: { affordable: true },
  reading: { dice: [{ count: 2, sides: 6 }], reading: '2d6 + 8' }, cooldown: { value: 0 }, rollAttributes: {} }) }));
jest.mock('../../../services/spellConsequenceCustody', () => ({ loadLatestSpell: () => ({ draft: mockDraft }), unresolvedSpell: () => false }));
jest.mock('../../../services/spellConsequenceService', () => ({
  useSpellConsequenceStore: require('zustand').create(() => ({ owner: { spellId: 'witness', origin: {} }, ownerStatus: null, gmPending: {}, gmStatus: {} })),
  ownerSource: () => { const token = require('../../../store/characterTokenStore').default.getState().characterTokens[0]; return { token, ref: require('../../../services/actorConsequenceService').refOf(token), mapId: 'm' }; },
  restoreOwnerStatus: jest.fn(), spellDraftContext: () => ({ spellId: 'witness' }), loadSpellDraft: () => mockDraft, loadDiscardedSpellDrafts: () => [],
  saveSpellDraft: jest.fn(value => { mockDraft = value; }),
  retainedTargetResponses: () => [], creatureAttempt: () => null, sendSpellApproval: jest.fn(), refreshSpellApprovals: jest.fn()
}));
// Caster at (625,325), aiming East. A is 5 ft East; B is (10 ft East, 10 ft North) = exact 45° boundary
// at 14.14 ft; C is 20 ft East (beyond the 15 ft authored reach).
const POS = { A: { x: 675, y: 325 }, B: { x: 725, y: 425 }, C: { x: 825, y: 325 } };
const creature = (id, instanceId = id, hidden = false) => ({ id, mapId: 'm', name: hidden ? 'SECRET CONE' : id, position: POS[id], state: { conditions: [], ...(hidden ? { hiddenFromPlayers: true } : {}),
  actorContract: { version: 1, kind: 'creature', roomId: 'r', mapId: 'm', tokenId: id, instanceId, revision: 0 } } });
const pc = { id: 'pc', mapId: 'm', ownerUserId: 'owner', position: { x: 625, y: 325 },
  character: { id: 'caster', name: 'Caster', actionPoints: { current: 4 }, mana: { current: 10 } }, state: { conditions: [],
    actorContract: { version: 1, kind: 'character', roomId: 'r', mapId: 'm', tokenId: 'pc', instanceId: 'pc', ownerUid: 'owner', characterId: 'caster', primary: true, revision: 0 } } };
const approve = () => screen.getByRole('button', { name: /Approve one source payment/ });
beforeEach(() => {
  jest.clearAllMocks();
  saveSpellDraft.mockImplementation(value => { mockDraft = value; });
  const targets = ['A', 'B', 'C'].map(id => creature(id));
  const hidden = creature('A', 'hidden-inst', true);
  useCharacterTokenStore.setState({ characterTokens: [pc] });
  useCreatureStore.setState({ creatureTokens: [...targets, hidden] });
  useCombatFeedStore.setState({ rendered: Object.fromEntries([...targets, hidden].map(t => [actorKey(refOf(t)), 1])) });
  // A stale off-caster origin from a saved draft must not be reused; only the aim survives.
  mockDraft = { context: { spellId: 'witness' }, label: 'Caster Cone', roll: mockRoll, targetKeys: [pickKey(refOf(creature('A')))], areaOrigin: { x: 725, y: 325 }, areaTarget: { x: 875, y: 325 } };
});

test('X04 cone panel derives the same edge-inclusive target centres and submits the caster origin + aim', async () => {
  render(<SpellConsequencePanel />);
  expect(screen.getAllByText(/90° cone/).length).toBeGreaterThan(0);
  expect(screen.queryByText(/SECRET CONE/)).toBeNull();
  expect(approve().disabled).toBe(false);
  await act(async () => fireEvent.click(approve()));
  expect(sendSpellApproval).toHaveBeenCalledTimes(1);
  const sent = sendSpellApproval.mock.calls[0][0];
  expect(sent.areaOrigin).toEqual(pc.position);
  expect(sent.areaTarget).toEqual({ x: 875, y: 325 });
  expect(sent.targetRefs).toEqual(['A', 'B'].map(id => refOf(creature(id))));
});
