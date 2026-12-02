import { prepareCreatureAbility, cancelCreatureAbility, revalidateCreatureContext, saveCreatureRoll, useSpellConsequenceStore, gmCheckSpellCommand, refreshSpellApprovals, openCreatureAbility } from '../spellConsequenceService';
import { requestActorEvent, refreshActorSnapshot, submitPreparedActorCommand } from '../actorConsequenceService';
import { newItemAbility } from '../itemAuthoredAbility';
import { definitionFromWizard, actionId } from '../authoredAbility';
import { activatePrivateScope, resetBootstrapGateForTests } from '../../persistence/bootstrapPrivacyGate';

jest.mock('../../store/storeRegistry', () => {
  const room = { id: 'r' };
  const handlers = {};
  const socket = {
    connected: true,
    on: (event, fn) => { handlers[event] = fn; },
    off: event => { delete handlers[event]; },
    emit: (event, payload) => handlers[event]?.(payload)
  };
  return {
    getStore: name => ({
      getState: () =>
        name === 'gameStore'
          ? { isInMultiplayer: true, multiplayerRoom: room, multiplayerSocket: socket, isGMMode: true }
          : name === 'authStore'
            ? { user: { uid: 'gm' } }
            : {}
    })
  };
});
jest.mock('../spellConsequenceCustody', () => {
  const box = { latest: null };
  return { spellContext: () => ({ uid: 'gm', roomId: 'r', current: () => true }), loadLatestSpell: () => box.latest, unresolvedSpell: r => !!r?.approval && ['awaiting', 'unknown', 'prepared', 'unresolved'].includes(r.phase),
    retainLatestSpell: (_c, value) => { box.latest = JSON.parse(JSON.stringify({ ...value, custody: 'Device retained' })); return box.latest; }, __box: box };
});
jest.mock('../sharedConditionCustody', () => {
  const box = { entries: {} };
  return { conditionContext: () => ({ uid: 'gm', roomId: 'r', current: () => true }), loadConditionCustody: () => box, retainConditionCommand: (_c, k, v) => { box.entries[k] = { ...box.entries[k], ...v }; }, __box: box };
});
jest.mock('../actorConsequenceService', () => ({ requestActorEvent: jest.fn(), refreshActorSnapshot: jest.fn(), submitPreparedActorCommand: jest.fn(), findActor: () => ({ state: { actorContract: { revision: 3 } } }) }));
jest.mock('../acceptedResultFeed', () => ({ chatLineFor: () => null }));
jest.mock('../blockingService', () => {
  const box = { gm: {} };
  return { __box: box, loadBlockingCustody: () => box, gmOfferAuthoredAbility: jest.fn(), gmCancelOffer: jest.fn() };
});
const box = jest.requireMock('../spellConsequenceCustody').__box, commands = jest.requireMock('../sharedConditionCustody').__box;
let entry, grant, source, target, roll, association;
beforeEach(() => {
  jest.clearAllMocks(); commands.entries = {}; useSpellConsequenceStore.setState({ gmPending: {}, gmStatus: {} });
  const blocking = jest.requireMock('../blockingService'); blocking.__box.gm = {}; blocking.gmOfferAuthoredAbility.mockResolvedValue({ commandId: 'attempt-original' }); blocking.gmCancelOffer.mockResolvedValue({ success: true });
  source = { kind: 'creature', roomId: 'r', mapId: 'm', tokenId: 'source', instanceId: 'source-incarnation' }; target = { ...source, tokenId: 'target', instanceId: 'target-incarnation' };
  association = newItemAbility('33333333-3333-4333-8333-333333333333');
  entry = { canonicalDefinition: definitionFromWizard(association.record, { roomId: 'r', definitionVersion: 1, classId: 'arcanoneer' }).definition,
    definitionRef: { roomId: 'r', definitionId: association.record.authoredDefinitionId, definitionVersion: 1, definitionHash: 'a'.repeat(64) }, descriptor: { price: { ap: 1, mana: 0 }, effect: { damageTypes: ['arcane'] } } };
  grant = { requestId: 'old-admission', gmUid: 'gm', associationHash: 'b'.repeat(64), definitionRef: entry.definitionRef };
  roll = { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 0, total: 4, reading: '1d6' };
  box.latest = { route: 'creature', phase: 'draft', creature: { source, target, entry, grant, roll, attemptId: 'attempt-original', actionEpoch: 'epoch', baseCommitSequence: 0 }, draft: { roll }, custody: 'Device retained' };
  global.crypto = { randomUUID: () => 'fresh-validation-id' };
  refreshActorSnapshot.mockResolvedValue({ success: true, roomId: 'r', actionEpoch: 'epoch', commitSequence: 2 });
  requestActorEvent.mockImplementation(async e => e === 'actor_authored_list' ? { success: true, revision: 1, entries: [entry], creatureSources: [{ source, admission: { ...grant, requestId: 'fresh-admission' }, association }] } : e === 'actor_spell_withdraw' ? { success: true, code: 'withdrawn' } : { success: false, code: 'awaiting_gm', contentHash: 'hash' });
});
test('physical evidence and attempt bytes persist before emission and explicit repeated validation keeps faces/identity', async () => {
  await prepareCreatureAbility(); const original = JSON.parse(JSON.stringify(box.latest.approval));
  expect(box.latest.phase).toBe('awaiting'); expect(original.roll).toEqual(roll); expect(original.source.kind).toBe('creature');
  await prepareCreatureAbility(); expect(requestActorEvent.mock.calls.filter(([e]) => e === 'actor_spell_prepare_creature').map(([, a]) => a)).toEqual([original, original]);
});
test('A6 explicit self/distinct target changes retain faces; prepared target changes require positive closure', async () => {
  box.latest.creature.target = source; box.latest.creature.selfAllowed = true;
  saveCreatureRoll(roll, target); expect(box.latest.creature.roll).toEqual(roll);
  saveCreatureRoll(roll, source); await prepareCreatureAbility(); const original = JSON.parse(JSON.stringify(box.latest.approval));
  expect(original.target).toEqual(original.source); expect(jest.requireMock('../blockingService').gmOfferAuthoredAbility).not.toHaveBeenCalled();
  expect(() => saveCreatureRoll(roll, target)).toThrow(/immutable/);
  await revalidateCreatureContext(); expect(box.latest.attemptHistory[0].approval).toEqual(original); expect(box.latest.creature.roll).toEqual(roll);
});
test('pruned attempt is unresolved, blocks cancellation/material replacement and retains original faces', async () => {
  requestActorEvent.mockResolvedValue({ success: false, code: 'retry_window_expired' }); await prepareCreatureAbility();
  expect(box.latest.phase).toBe('unresolved'); await expect(cancelCreatureAbility()).rejects.toThrow(/unknown|unavailable/); await expect(revalidateCreatureContext()).rejects.toThrow(/Resolve/); expect(box.latest.creature.roll).toEqual(roll);
});
test('failed withdrawal never implies reconciliation or permits a replacement roll', async () => {
  await prepareCreatureAbility(); box.latest.phase = 'refused'; requestActorEvent.mockResolvedValue({ success: false, code: 'approval_consumed' });
  await expect(cancelCreatureAbility()).rejects.toThrow(/Cannot prove cancellation/); expect(box.latest.phase).toBe('refused'); expect(box.latest.creature.roll).toEqual(roll);
});
test('explicit material revalidation positively closes old approval and retains its bytes, target and faces under new identity', async () => {
  await prepareCreatureAbility(); const prior = JSON.parse(JSON.stringify(box.latest.approval)); await revalidateCreatureContext();
  expect(box.latest.phase).toBe('draft'); expect(box.latest.creature.roll).toEqual(roll); expect(box.latest.creature.target).toEqual(target); expect(box.latest.creature.grant.requestId).toBe('fresh-admission'); expect(box.latest.attemptHistory[0].approval).toEqual(prior);
  await prepareCreatureAbility(); expect(box.latest.approval.approvalId).toBe('fresh-validation-id'); expect(box.latest.approval.sourceAuthority.admissionId).toBe('fresh-admission'); expect(box.latest.approval.roll).toEqual(prior.roll);
});
test('reload retains pruned command as unresolved and exact checking never prepares another command', async () => {
  await prepareCreatureAbility(); const id = box.latest.approval.approvalId;
  const command = { commandId: 'original-command', approval: { approvalId: id }, source, adjudication: { definitionId: actionId(entry.definitionRef) } };
  commands.entries[`authored-spell:${id}`] = { kind: 'authored-execution', phase: 'failed', command, result: { success: false, code: 'retry_window_expired' } };
  requestActorEvent.mockResolvedValueOnce({ success: true, pending: [] }); await refreshSpellApprovals(); expect(useSpellConsequenceStore.getState().gmStatus[id].phase).toBe('unresolved');
  submitPreparedActorCommand.mockResolvedValue({ success: false, code: 'retry_window_expired' }); await gmCheckSpellCommand(id);
  expect(commands.entries[`authored-spell:${id}`].phase).toBe('unresolved'); expect(submitPreparedActorCommand).toHaveBeenCalledWith(command); await expect(revalidateCreatureContext()).rejects.toThrow(/cannot be replaced/);
});
test('A5 compatible material refresh closes the old offer then adopts current A4 admission with the same faces', async () => {
  target = { kind: 'character', roomId: 'r', mapId: 'm', tokenId: 'pc', instanceId: 'pc-incarnation', ownerUid: 'owner', characterId: 'pc-character' };
  box.latest.creature.target = target;
  await prepareCreatureAbility({ proposedAmount: 4, blockApplicable: true, ruling: 'GM rules blocking applicable' });
  const prior = JSON.parse(JSON.stringify(box.latest.approval)), blocking = jest.requireMock('../blockingService'); blocking.__box.gm['attempt-original'] = { phase: 'offered' };
  await revalidateCreatureContext();
  expect(blocking.gmCancelOffer).toHaveBeenCalledWith('attempt-original'); expect(box.latest.creature.grant.requestId).toBe('fresh-admission'); expect(box.latest.creature.roll).toEqual(roll);
  expect(box.latest.attemptHistory[0].approval).toEqual(prior); expect(box.latest.pcOffer).toBeUndefined();
  await prepareCreatureAbility({ proposedAmount: 5, blockApplicable: false, ruling: 'Revised proposal requires new owner acceptance' });
  expect(blocking.gmOfferAuthoredAbility.mock.calls[1][0]).toMatchObject({ approvalId: 'fresh-validation-id', sourceAuthority: { admissionId: 'fresh-admission' }, roll });
});
test('A5 pre-emission failure restores same-face draft, but retained unknown offer cannot be replaced', async () => {
  box.latest.creature.target = { ...target, kind: 'character', ownerUid: 'owner', characterId: 'pc-character' };
  const blocking = jest.requireMock('../blockingService'); blocking.gmOfferAuthoredAbility.mockRejectedValue(Error('snapshot unavailable before custody'));
  await expect(prepareCreatureAbility({ proposedAmount: 4, ruling: 'GM ruling' })).rejects.toThrow(/snapshot/);
  expect(box.latest.approval).toBeUndefined(); expect(box.latest.creature.roll).toEqual(roll);
  blocking.gmOfferAuthoredAbility.mockImplementation(async a => { blocking.__box.gm[a.approvalId] = { phase: 'unknown' }; throw Error('lost offer ACK'); });
  await expect(prepareCreatureAbility({ proposedAmount: 4, ruling: 'GM ruling' })).rejects.toThrow(/lost/);
  await expect(revalidateCreatureContext()).rejects.toThrow(/cannot be replaced/); expect(box.latest.creature.roll).toEqual(roll);
});
test.each([false, true])('A7 closed condition evidence/history survives the next launch and custody reload (prepared=%s)', async prepared => {
  const d = association.record.authoredDraft;
  delete d.damageConfig; delete association.record.damageConfig;
  d.effectTypes = ['control']; d.controlConfig = { authoredCondition: { profile: 'authored-condition:v1', conditionKey: 'stunned', expiryPolicy: 'gm-manual', durationText: 'Authored boundary', gmNote: 'Manual resolution' } };
  association.record.effectTypes = d.effectTypes; association.record.controlConfig = d.controlConfig;
  entry.canonicalDefinition = definitionFromWizard(association.record, { roomId: 'r', definitionVersion: 1, classId: 'arcanoneer' }).definition;
  entry.descriptor.capabilityId = 'authored-condition:v1';
  box.latest.creature.entry = entry; box.latest.creature.roll = null; box.latest.draft = null;
  const resolution = { gmConfirmed: true, timing: entry.canonicalDefinition.timing, timingNote: 'GM manual boundary', evidence: 'Physical save failed, software did not roll it' };
  box.latest.creature.resolution = resolution; box.latest.attemptHistory = [{ phase: 'refused', creature: { resolution: { evidence: 'Earlier ruling' } } }];
  if (prepared) await prepareCreatureAbility();
  await cancelCreatureAbility(); expect(box.latest.phase).toBe('reconciled');
  await openCreatureAbility(source);
  const reloaded = JSON.parse(JSON.stringify(box.latest));
  expect(reloaded.attemptHistory).toHaveLength(2); expect(reloaded.attemptHistory[1].creature.resolution).toEqual(resolution); expect(reloaded.attemptHistory[0].creature.resolution.evidence).toBe('Earlier ruling');
  if (prepared) expect(reloaded.attemptHistory[1].approval.resolution).toEqual(resolution);
  expect(reloaded.creature.resolution).toBeUndefined(); expect(reloaded.phase).toBe('draft');
});
test('openCreatureAbility never reopens another creature attempt for a twin/replacement, and allows checking them once accepted', async () => {
  useSpellConsequenceStore.setState({ creatureOpen: false });
  const twinRef = { ...source, tokenId: 'twin-2', instanceId: 'twin-2-incarnation' };
  const replacementRef = { ...source, instanceId: 'source-replacement-incarnation' };
  await prepareCreatureAbility();
  expect(box.latest.phase).toBe('awaiting');

  // Same creature reopens its own active dialog; a different creature must not inherit or open source's dialog.
  await expect(openCreatureAbility(twinRef)).rejects.toThrow(/Another creature ability action is still open/);
  expect(useSpellConsequenceStore.getState().creatureOpen).not.toBe(true);
  await openCreatureAbility(source);
  expect(useSpellConsequenceStore.getState().creatureOpen).toBe(true);

  // Once accepted (even if draft.roll were still present or cleared), an unadmitted twin or replacement refuses with admission required.
  box.latest = { ...box.latest, phase: 'accepted', draft: null };
  await expect(openCreatureAbility(twinRef)).rejects.toThrow(/Admit this exact placed creature and saved version first/);
  await expect(openCreatureAbility(replacementRef)).rejects.toThrow(/Admit this exact placed creature and saved version first/);
});

test('blockingService decline, cancel, and socket closure clear matching spellConsequenceCustody pcOffer: true so future creature actions are not locked out', async () => {
  resetBootstrapGateForTests();
  activatePrivateScope({ scopeKind: 'user', scopeId: 'gm' });
  localStorage.clear();
  const realBlocking = jest.requireActual('../blockingService');
  const { getStore } = jest.requireMock('../../store/storeRegistry');
  const socket = getStore('gameStore').getState().multiplayerSocket;
  const twinRef = { ...source, tokenId: 'twin-2', instanceId: 'twin-2-incarnation' };

  const seedPcOffer = attemptId => {
    box.latest = {
      route: 'creature',
      phase: 'awaiting',
      pcOffer: true,
      creature: { source, target, entry, grant, roll, attemptId, actionEpoch: 'epoch', baseCommitSequence: 0 },
      approval: { approvalId: attemptId, roomId: 'r', source, target, sourceAuthority: { gmUid: 'gm' } },
      draft: { roll },
      custody: 'Device retained'
    };
  };

  // 1. gmDeclineBlock clears matching pcOffer
  seedPcOffer('offer-decline-1');
  realBlocking.useBlockingStore.setState({
    gmPending: {
      'block-app-1': { approval: { approvalId: 'block-app-1', attack: { commandId: 'offer-decline-1' }, roll: { faces: [3] } } }
    },
    gmOffers: { 'offer-decline-1': { commandId: 'offer-decline-1', attack: { source, target } } }
  });
  requestActorEvent.mockResolvedValue({ success: true, code: 'declined', approvalId: 'block-app-1' });
  await realBlocking.gmDeclineBlock('block-app-1');
  expect(box.latest.phase).toBe('reconciled');
  expect(box.latest.draft).toBeNull();

  // 2. gmCancelOffer clears matching pcOffer
  seedPcOffer('offer-cancel-2');
  realBlocking.useBlockingStore.setState({ gmPending: {}, gmOffers: { 'offer-cancel-2': { commandId: 'offer-cancel-2', attack: { source, target } } } });
  requestActorEvent.mockImplementation(async event =>
    event === 'actor_block_list'
      ? { success: true, offered: [], pending: [], closedOffers: [] }
      : { success: true, code: 'offer_closed', commandId: 'offer-cancel-2' }
  );
  await realBlocking.gmCancelOffer('offer-cancel-2');
  expect(box.latest.phase).toBe('reconciled');
  expect(box.latest.draft).toBeNull();

  // 3. Socket closures (actor_block_offer_closed and actor_block_closed) clear matching pcOffer
  const unregister = realBlocking.registerBlockingHandlers({ socket });
  try {
    seedPcOffer('offer-socket-3');
    socket.emit('actor_block_offer_closed', { roomId: 'r', commandId: 'offer-socket-3', code: 'withdrawn_by_gm' });
    expect(box.latest.phase).toBe('reconciled');
    expect(box.latest.draft).toBeNull();

    seedPcOffer('offer-socket-4');
    realBlocking.useBlockingStore.setState({
      gmPending: {
        'block-app-4': { approval: { approvalId: 'block-app-4', attack: { commandId: 'offer-socket-4' }, roll: { faces: [4] } } }
      }
    });
    socket.emit('actor_block_closed', { roomId: 'r', approvalId: 'block-app-4', code: 'declined' });
    expect(box.latest.phase).toBe('reconciled');
    expect(box.latest.draft).toBeNull();
  } finally {
    unregister();
  }

  // Subsequent openCreatureAbility for another creature is no longer locked out by stale pcOffer: true
  requestActorEvent.mockImplementation(async event =>
    event === 'actor_authored_list'
      ? { success: true, revision: 1, entries: [entry], creatureSources: [{ source: twinRef, admission: { ...grant, requestId: 'twin-admission' }, association }] }
      : { success: true }
  );
  await openCreatureAbility(twinRef);
  expect(useSpellConsequenceStore.getState().creatureOpen).toBe(true);
  expect(box.latest.creature.source).toEqual(twinRef);
});
