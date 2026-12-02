/** PROP-CHAIN-1 player + GM flow on the merged HUD panel: the owner's ordered-target preview (with the GM-decided tie proposed
 * explicitly) and the GM's confirmation (explicit primary Hit/Miss, tied-target ruling, per-target defenses and adjudication).
 * Scaffolding (module mocks) copied from SpellConsequenceDirectSave.test.jsx. */
import React from 'react';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import SpellConsequenceHost from '../SpellConsequencePanel';
import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';
import { useWeaponStrikeStore } from '../../../services/weaponStrikeService';
import { useTriggerOfferStore } from '../../../services/triggerOfferService';
import { usePassiveActivationStore } from '../../../services/passiveActivationService';
import { useCombatFeedStore, actorKey } from '../../../services/acceptedResultFeed';
import { refOf } from '../../../services/actorConsequenceService';

jest.mock('../../../services/spellConsequence', () => ({
  ...jest.requireActual('../../../services/spellConsequence'),
  supportSpell: jest.fn(() => ({
    supported: true,
    kind: 'damage',
    name: 'Arcane Bolt',
    definitionId: 'spell-1',
    definitionHash: 'h1',
    damageTypes: ['arcane'],
    reading: { reading: '1d8 + 4', dice: [{ count: 1, sides: 8 }], constant: 4 },
    price: { ap: 1, mana: 4 },
    cooldown: { value: 0, type: 'none' },
    payment: { affordable: true, domain: 'none', classPayment: null },
    raw: { targetingConfig: { rangeDistance: 30, rangeType: 'ranged' } }
  }))
}));

jest.mock('../../../services/spellConsequenceService', () => {
  const { create } = require('zustand');
  const store = create(() => ({
    owner: null,
    ownerStatus: null,
    gmPending: {},
    gmStatus: {},
    targetProposals: [],
    authoredEntries: [],
    authoredRoomId: 'room-1',
    draftVersion: 0,
    registryRevision: 0,
    relationshipRevision: 0,
    relationshipRevisions: {}
  }));
  return {
    useSpellConsequenceStore: store,
    ownerSource: jest.fn(() => ({ ref: null, token: null, error: 'none' })),
    restoreOwnerStatus: jest.fn(),
    refreshAuthoredAbilities: jest.fn().mockResolvedValue({ success: true }),
    refreshSpellApprovals: jest.fn().mockResolvedValue({ success: true }),
    retainedTargetResponses: jest.fn(() => []),
    loadSpellDraft: jest.fn(() => null),
    loadDiscardedSpellDrafts: jest.fn(() => []),
    spellDraftContext: jest.fn(() => ({ characterId: 'pc-1', spellId: 'spell-1' })),
    saveSpellDraft: jest.fn(),
    discardSpellDraft: jest.fn(),
    closeOwnerPanel: jest.fn(),
    sendSpellApproval: jest.fn(),
    checkSpellApproval: jest.fn(),
    withdrawSpellApproval: jest.fn(),
    reapproveSpell: jest.fn(),
    gmAcceptSpell: jest.fn(),
    gmDeclineSpell: jest.fn(),
    gmCheckSpellCommand: jest.fn(),
    markSpellReconciled: jest.fn(),
    gmConditionResolution: jest.fn(() => null),
    saveGmConditionResolution: jest.fn(),
    changeAuthoredAdmission: jest.fn(),
    routeSpellCast: jest.fn(() => true),
    creatureAttempt: jest.fn(() => null),
    saveCreatureRoll: jest.fn(),
    prepareCreatureAbility: jest.fn(),
    cancelCreatureAbility: jest.fn(),
    revalidateCreatureContext: jest.fn(),
    saveCreatureResolution: jest.fn(),
    designateVoluntaryCondition: jest.fn(),
    respondToVoluntaryCondition: jest.fn(),
    readTargetRelationship: jest.fn()
  };
});

jest.mock('../../../services/weaponStrikeService', () => {
  const { create } = require('zustand');
  return {
    useWeaponStrikeStore: create(() => ({
      owner: null,
      ownerStatus: null,
      gmPending: {},
      gmStatus: {},
      data: null,
      dataError: null
    })),
    loadStrikeData: jest.fn(() => Promise.resolve())
  };
});

jest.mock('../../../services/triggerOfferService', () => {
  const { create } = require('zustand');
  return {
    useTriggerOfferStore: create(() => ({
      projection: { roomId: 'room-1', viewerRole: 'gm', revision: 1, obligations: [], listeners: [] },
      loading: false,
      error: null,
      message: '',
      declined: [],
      setupRequest: null
    })),
    refreshTriggerLedger: jest.fn(),
    registerTriggerOfferHandlers: jest.fn(() => () => {}),
    registerFollowUp: jest.fn(),
    registerComponentWatch: jest.fn(),
    revokeTriggerListener: jest.fn(),
    dismissTriggerOffer: jest.fn(),
    declineTriggerOffer: jest.fn(),
    clearTriggerRegistrationSetup: jest.fn(),
    primaryPcSources: jest.fn(() => [
      { ref: { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' }, label: 'Ilse' }
    ]),
    FOLLOWUP_PREDICATE: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' },
    HEALING_FOLLOWUP_PREDICATE: { occurrence: 'immediate-healing', role: 'source', evidence: 'hpRestored' }
  };
});

jest.mock('../../../services/passiveActivationService', () => {
  const { create } = require('zustand');
  return {
    usePassiveActivationStore: create(() => ({
      projection: { success: true, roomId: 'room-1', viewerRole: 'gm', revision: 1, activations: [] },
      loading: false,
      error: null,
      message: ''
    })),
    refreshPassiveLedger: jest.fn(),
    registerPassiveHandlers: jest.fn(() => () => {}),
    activatePassive: jest.fn(),
    revokePassive: jest.fn(),
    primaryPcTargets: jest.fn(() => [
      {
        ref: { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' },
        label: 'Ilse',
        eligibility: { ok: true, rank: 'NOVICE', skillId: 'perception', minRank: 'NOVICE' }
      }
    ])
  };
});


const pcRef = { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-pc', ownerUid: 'owner', characterId: 'pc-1' };
const ref = id => ({ kind: 'creature', roomId: 'room-1', mapId: 'm', tokenId: id, instanceId: `i-${id}` });
const creatureToken = (id, name, x, extra = {}) => ({ id, mapId: 'm', name, creatureId: 'plain', position: { x, y: 300 },
  state: { currentHp: 30, maxHp: 40, tempHealth: 0, conditions: [], actorContract: { version: 1, ...ref(id), revision: 1 }, ...extra } });
const pcToken = { id: 'pc-1', mapId: 'm', name: 'Ilse', ownerUserId: 'owner', position: { x: 600, y: 300 },
  character: { id: 'pc-1', name: 'Ilse', actionPoints: { current: 5 }, mana: { current: 10 } }, state: { conditions: [], actorContract: { version: 1, ...pcRef, primary: true, revision: 1 } } };
// Alpha (primary, x=400) is exactly 100 px = 10 ft from both Beta (500) and Gamma (300): a tie at hop 1. Gamma to Beta is 20 ft.
const tokens = () => [creatureToken('A', 'Alpha', 400), creatureToken('B', 'Beta', 500), creatureToken('G', 'Gamma', 300, { tempHealth: 20 })];
const chainTerms = { primaryRangeFeet: 30, restriction: 'enemy', method: 'chain', behavior: 'nearest', maxJumps: 2, hopRangeFeet: 25, decayPercent: 20 };
const roll = { mode: 'physical', dice: [{ count: 2, sides: 6, faces: [5, 4] }], constant: 4, total: 13, reading: '2d6 + 4' };
const chainSupport = {
  supported: true, isChain: true, kind: 'damage', name: 'Forked Cinder', definitionId: 'spell-1', definitionHash: 'authored-chain:v1/' + 'c'.repeat(64),
  damageTypes: ['ember'], reading: { reading: '2d6 + 4', dice: [{ count: 2, sides: 6 }], constant: 4 }, price: { ap: 1, mana: 3 }, cooldown: { value: 0, type: 'none' },
  payment: { affordable: true, domain: 'none', classPayment: null }, targetingRestriction: 'enemy', targetingSelectionMethod: 'manual', targetingRangeFeet: 30, chainTerms,
  raw: { targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1, selectionMethod: 'manual' } }
};
let mockDraft;
const service = () => jest.requireMock('../../../services/spellConsequenceService');

beforeEach(() => {
  jest.clearAllMocks();
  const scs = service();
  scs.ownerSource.mockReturnValue({ ref: pcRef, token: pcToken, mapId: 'm' });
  scs.retainedTargetResponses.mockReturnValue([]);
  scs.refreshAuthoredAbilities.mockResolvedValue({ success: true });
  scs.refreshSpellApprovals.mockResolvedValue({ success: true });
  scs.readTargetRelationship.mockResolvedValue({ success: true, revision: 1, value: 'enemy' });
  scs.spellDraftContext.mockReturnValue({ characterId: 'pc-1', spellId: 'spell-1' });
  scs.loadSpellDraft.mockImplementation(() => mockDraft);
  scs.loadDiscardedSpellDrafts.mockReturnValue([]);
  scs.saveSpellDraft.mockImplementation(value => { mockDraft = value; });
  scs.routeSpellCast.mockReturnValue(true);
  scs.creatureAttempt.mockReturnValue(null);
  scs.gmConditionResolution.mockReturnValue(null);
  scs.gmAcceptSpell.mockResolvedValue({ success: true });
  scs.gmDeclineSpell.mockResolvedValue({ success: true });
  scs.sendSpellApproval.mockResolvedValue({ success: true });
  jest.requireMock('../../../services/spellConsequence').supportSpell.mockReturnValue(chainSupport);
  const tos = jest.requireMock('../../../services/triggerOfferService');
  tos.registerTriggerOfferHandlers.mockReturnValue(() => {});
  tos.primaryPcSources.mockReturnValue([]);
  const pas = jest.requireMock('../../../services/passiveActivationService');
  pas.registerPassiveHandlers.mockReturnValue(() => {});
  pas.primaryPcTargets.mockReturnValue([]);
  jest.requireMock('../../../services/weaponStrikeService').loadStrikeData.mockResolvedValue();
  // Known creature library (no defenses) so every target classifies with no listed defense unless the test adds one.
  useWeaponStrikeStore.setState({ data: { creatures: [{ id: 'plain', resistances: {}, vulnerabilities: {} }], abilities: {} }, dataError: null });
  useGameStore.setState({ isInMultiplayer: true, isGMMode: false, multiplayerRoom: { id: 'room-1' }, multiplayerSocket: { on: jest.fn(), off: jest.fn() }, gridSize: 50, feetPerTile: 5 });
  useCharacterStore.setState({ currentCharacterId: 'pc-1' });
  useCharacterTokenStore.setState({ characterTokens: [pcToken] });
  const all = tokens();
  useCreatureStore.setState({ creatures: [{ id: 'plain', resistances: {}, vulnerabilities: {} }], creatureTokens: all });
  useCombatFeedStore.setState({ rendered: Object.fromEntries(all.map(token => [actorKey(refOf(token)), 1])) });
  useSpellConsequenceStore.setState({ owner: null, ownerStatus: null, gmPending: {}, gmStatus: {}, targetProposals: [], authoredEntries: [], authoredRoomId: 'room-1' });
  useTriggerOfferStore.setState({ projection: { roomId: 'room-1', viewerRole: 'gm', revision: 1, obligations: [], listeners: [] }, declined: [], setupRequest: null });
  usePassiveActivationStore.setState({ projection: { success: true, roomId: 'room-1', viewerRole: 'gm', revision: 1, activations: [] }, error: null, message: '' });
  mockDraft = { context: { characterId: 'pc-1', spellId: 'spell-1' }, label: 'Forked Cinder', roll };
});

describe('owner: ordered-target preview', () => {
  const openOwner = () => {
    useSpellConsequenceStore.setState({ owner: { spellId: 'spell-1', origin: {} } });
    return render(<SpellConsequenceHost />);
  };
  const choosePrimary = async () => {
    const select = await screen.findByLabelText(/^Target/);
    await act(async () => { fireEvent.change(select, { target: { value: JSON.stringify(refOf(tokens()[0])) } }); });
  };
  const approveButton = () => screen.getByRole('button', { name: /^Approve one roll, one payment and \d+ ordered targets?$/ });

  test('lists primary, then the nearest eligible enemies, with each target\'s falloff amount from the one roll', async () => {
    openOwner();
    await choosePrimary();
    const order = await screen.findByRole('group', { name: 'Chain target order' });
    await waitFor(() => expect(within(order).getAllByRole('listitem')).toHaveLength(3));
    const text = order.textContent;
    expect(text).toMatch(/Ordered chain \(3 targets\)/);
    expect(text).toMatch(/Primary: Alpha/);
    expect(text).toMatch(/proposed 13 if the primary is hit/); // primary
    expect(text).toMatch(/proposed 10 if the primary is hit/); // floor(13 * 0.8)
    expect(text).toMatch(/proposed 8 if the primary is hit/); // floor(13 * 0.64) from the original roll
  });

  test('an exact tie holds approval until the owner proposes a tied target; the exact ordered refs and the one roll are then sent', async () => {
    openOwner();
    await choosePrimary();
    const order = await screen.findByRole('group', { name: 'Chain target order' });
    expect(order.textContent).toMatch(/Exact tie at 10 ft among 2 eligible enemies/);
    expect(order.textContent).toMatch(/The GM decides ties/);
    expect(screen.getAllByRole('alert').map(node => node.textContent).join(' ')).toMatch(/Choose a tied target for hop 1 before approving/);
    expect(approveButton().disabled).toBe(true);
    fireEvent.click(approveButton());
    expect(service().sendSpellApproval).not.toHaveBeenCalled();

    const tie = screen.getByLabelText(/^Tied target for hop 1/);
    const gamma = Array.from(tie.options).find(option => /Gamma/.test(option.textContent));
    expect(gamma).toBeTruthy();
    await act(async () => { fireEvent.change(tie, { target: { value: gamma.value } }); });
    await waitFor(() => expect(approveButton().disabled).toBe(false));
    expect(approveButton().textContent).toBe('Approve one roll, one payment and 3 ordered targets');
    const listed = within(screen.getByRole('group', { name: 'Chain target order' })).getAllByRole('listitem').map(item => item.textContent);
    expect(listed[1]).toMatch(/Hop 1: Gamma/);
    expect(listed[2]).toMatch(/Hop 2: Beta/);
    await act(async () => { fireEvent.click(approveButton()); });
    expect(service().sendSpellApproval).toHaveBeenCalledTimes(1);
    expect(service().sendSpellApproval).toHaveBeenCalledWith(expect.objectContaining({
      targetRefs: [ref('A'), ref('G'), ref('B')], roll }));
    expect(service().sendSpellApproval.mock.calls[0][0].targetRef).toBeUndefined();
  });

  test('stops the preview where no eligible visible enemy remains in hop range', async () => {
    useCreatureStore.setState(state => ({ creatureTokens: state.creatureTokens.filter(token => token.id === 'A') }));
    openOwner();
    await choosePrimary();
    const order = await screen.findByRole('group', { name: 'Chain target order' });
    expect(within(order).getAllByRole('listitem')).toHaveLength(1);
    expect(order.textContent).toMatch(/The chain stops after 1: no further eligible visible enemy is within 25 ft/);
    await waitFor(() => expect(approveButton().disabled).toBe(false));
    expect(approveButton().textContent).toBe('Approve one roll, one payment and 1 ordered target');
  });
});

describe('GM: chain confirmation', () => {
  const approval = (overrides = {}) => ({ approvalId: 'app-chain', roomId: 'room-1', source: pcRef, targets: [ref('A'), ref('G'), ref('B')], chainTerms,
    spell: { name: 'Forked Cinder', kind: 'damage', damageTypes: ['ember'], definitionId: 'spell-1', definitionHash: chainSupport.definitionHash },
    roll, price: { ap: 1, mana: 3 }, classPayment: null, ...overrides });
  const openGm = (overrides) => {
    useGameStore.setState({ isGMMode: true });
    useSpellConsequenceStore.setState({ gmPending: { 'app-chain': { approval: approval(overrides), targetProposal: null } } });
    return render(<SpellConsequenceHost />);
  };
  const card = () => screen.getByRole('article', { name: 'Chain adjudication for Forked Cinder' });
  const confirmButton = () => screen.getByRole('button', { name: 'Confirm one chain consequence' });
  const ready = async () => { await waitFor(() => expect(screen.queryByText(/Checking target relationships to verify the chain order/)).toBeNull()); };
  const radioOf = (group, pattern) => within(group).getAllByRole('radio').find(radio => pattern.test(radio.parentElement.textContent));

  test('requires an explicit primary Hit or Miss, the tied-target ruling and the adjudication before confirming', async () => {
    openGm();
    await ready();
    expect(card().textContent).toMatch(/\[Alpha → Gamma → Beta\]/);
    expect(card().textContent).toMatch(/one roll/i);
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /^Hit/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated/ }));
    expect(confirmButton().disabled).toBe(true); // the exact tie at hop 1 is still unruled
    const ties = screen.getByRole('group', { name: /Exact ties/ });
    expect(ties.textContent).toMatch(/Hop 1: 2 eligible enemies are exactly 10 ft from the previous target/);
    fireEvent.click(radioOf(ties, /Gamma/));
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    expect(screen.getByText(/Temporary HP absorbs all of this hit/).textContent).toMatch(/the chain continues/);
    await act(async () => { fireEvent.click(confirmButton()); });
    expect(service().gmAcceptSpell).toHaveBeenCalledTimes(1);
    const [id, options] = service().gmAcceptSpell.mock.calls[0];
    expect(id).toBe('app-chain');
    expect(options).toEqual(expect.objectContaining({ adjudicated: true, hit: true }));
    expect(options.tieRulings).toEqual([{ hopIndex: 1, ref: ref('G') }]);
    expect(options.targetOutcomes).toEqual([
      { ref: ref('A'), finalAmount: 13, adjustmentReason: '' },
      { ref: ref('G'), finalAmount: 10, adjustmentReason: '' },
      { ref: ref('B'), finalAmount: 8, adjustmentReason: '' }
    ]);
  });

  test('a tie ruling that differs from the approved order is refused: decline so the owner re-approves, nothing is sent', async () => {
    openGm();
    await ready();
    fireEvent.click(screen.getByRole('radio', { name: /^Hit/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated/ }));
    const ties = screen.getByRole('group', { name: /Exact ties/ });
    fireEvent.click(radioOf(ties, /Beta/)); // the owner approved Gamma
    expect(within(ties).getByRole('alert').textContent).toMatch(/needs a fresh owner approval/);
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(confirmButton());
    expect(service().gmAcceptSpell).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Decline' })); });
    expect(service().gmDeclineSpell).toHaveBeenCalledWith('app-chain');
  });

  test('a primary miss gives zero to the primary, marks later hops not reached, and still sends one confirmation', async () => {
    openGm();
    await ready();
    fireEvent.click(screen.getByRole('radio', { name: /^Miss/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated/ }));
    fireEvent.click(radioOf(screen.getByRole('group', { name: /Exact ties/ }), /Gamma/));
    expect(screen.getByText('Missed: no damage.')).toBeTruthy();
    expect(screen.getAllByText(/Not reached: the primary missed, so the chain stopped\./)).toHaveLength(2);
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    await act(async () => { fireEvent.click(confirmButton()); });
    const options = service().gmAcceptSpell.mock.calls[0][1];
    expect(options.hit).toBe(false);
    expect(options.targetOutcomes.map(outcome => outcome.finalAmount)).toEqual([0, 0, 0]);
    expect(options.targetOutcomes.every(outcome => outcome.adjustmentReason === '')).toBe(true);
  });

  test('applies each target\'s own approved defense to its own falloff amount; a GM ruling needs a reason', async () => {
    // Alpha has a flat DR 3 condition: 13 -> 10 by the existing Laws rounding. Gamma and Beta list no defense.
    useCreatureStore.setState(state => ({ creatureTokens: state.creatureTokens.map(token => token.id !== 'A' ? token
      : { ...token, state: { ...token.state, conditions: [{ id: 'ward', name: 'Ward', effects: { damageReduction: 3 } }] } }) }));
    openGm();
    await ready();
    fireEvent.click(screen.getByRole('radio', { name: /^Hit/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated/ }));
    fireEvent.click(radioOf(screen.getByRole('group', { name: /Exact ties/ }), /Gamma/));
    await waitFor(() => expect(screen.getByLabelText('Final damage for Alpha').value).toBe('10'));
    expect(card().textContent).toMatch(/Flat DR 3: 13 → 10/);
    expect(screen.getByLabelText('Final damage for Gamma').value).toBe('10'); // falloff 10, no defense
    expect(screen.getByLabelText('Final damage for Beta').value).toBe('8');
    // GM adjudication on the last target: a changed amount needs its own reason.
    fireEvent.change(screen.getByLabelText('Final damage for Beta'), { target: { value: '7' } });
    await waitFor(() => expect(confirmButton().disabled).toBe(true));
    fireEvent.change(screen.getByLabelText('Adjustment reason for Beta'), { target: { value: 'GM ruling: half cover' } });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    await act(async () => { fireEvent.click(confirmButton()); });
    const outcomes = service().gmAcceptSpell.mock.calls[0][1].targetOutcomes;
    expect(outcomes[0]).toEqual({ ref: ref('A'), finalAmount: 10, adjustmentReason: expect.stringMatching(/Flat DR 3: 13 → 10/) });
    expect(outcomes[1]).toEqual({ ref: ref('G'), finalAmount: 10, adjustmentReason: '' });
    expect(outcomes[2]).toEqual({ ref: ref('B'), finalAmount: 7, adjustmentReason: 'GM ruling: half cover' });
  });

  test('refuses confirmation when the nearest-enemy order on the map no longer matches the approved order', async () => {
    openGm();
    await ready();
    act(() => useCreatureStore.setState(state => ({ creatureTokens: state.creatureTokens.map(token => token.id === 'G' ? { ...token, position: { x: 120, y: 300 } } : token) })));
    fireEvent.click(screen.getByRole('radio', { name: /^Hit/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated/ }));
    await waitFor(() => expect(card().textContent).toMatch(/no longer matches the approved order|cannot be verified against the map/));
    expect(confirmButton().disabled).toBe(true);
    expect(service().gmAcceptSpell).not.toHaveBeenCalled();
  });
});
