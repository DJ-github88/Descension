import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import ManualRulingDialog from '../ManualRulingDialog';
import useGameStore from '../../../store/gameStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useChatStore from '../../../store/chatStore';
import { registerStore } from '../../../store/storeRegistry';
import { actorRefKey, useManualRulingStore } from '../../../services/manualRulingService';

registerStore('gameStore', useGameStore);
registerStore('characterTokenStore', useCharacterTokenStore);
registerStore('creatureStore', useCreatureStore);
registerStore('chatStore', useChatStore);

const mockRefreshActorSnapshot = jest.fn();
const mockRequestActorEvent = jest.fn();
const mockApplyAcceptedConsequence = jest.fn();

jest.mock('../../../services/actorConsequenceService', () => {
  const REF_KEYS = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];
  return {
    refOf: (token) => {
      const binding = token?.state?.actorContract;
      if (!binding || binding.version !== 1) return null;
      return Object.fromEntries(REF_KEYS.filter(k => binding[k] !== undefined).map(k => [k, binding[k]]));
    },
    refreshActorSnapshot: (...args) => mockRefreshActorSnapshot(...args),
    requestActorEvent: (...args) => mockRequestActorEvent(...args),
    applyAcceptedConsequence: (...args) => mockApplyAcceptedConsequence(...args)
  };
});

const ROOM_ID = 'room-ruling-test';
const ilseRef = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'pc1',
  instanceId: 'inst-ilse',
  ownerUid: 'uid-player',
  characterId: 'ilse'
};
const twin1Ref = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'g1',
  instanceId: 'inst-g1'
};
const twin2Ref = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'g2',
  instanceId: 'inst-g2'
};
const allyRef = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: 'a1',
  instanceId: 'inst-a1'
};

function seedActors() {
  useGameStore.setState({
    isGMMode: true,
    isInMultiplayer: true,
    multiplayerRoom: { id: ROOM_ID }
  });
  useCharacterTokenStore.setState({
    characterTokens: [
      {
        id: 'pc1',
        mapId: 'default',
        ownerUserId: 'uid-player',
        character: {
          id: 'ilse',
          name: 'Ilse',
          health: { current: 24, max: 40 },
          mana: { current: 10, max: 30 },
          actionPoints: { current: 4, max: 5 },
          tempHealth: 0,
          tempMana: 3,
          tempActionPoints: 1
        },
        state: { actorContract: { version: 1, primary: true, ...ilseRef, revision: 0 } }
      }
    ]
  });
  useCreatureStore.setState({
    creatures: [],
    creatureTokens: [
      {
        id: 'g1',
        mapId: 'default',
        name: 'Ash Goblin',
        stats: { maxHp: 25, maxMana: 10, maxAP: 4 },
        state: {
          customName: 'Ash Goblin',
          currentHp: 25,
          tempHealth: 2,
          currentMana: 0,
          tempMana: 0,
          currentActionPoints: 2,
          tempActionPoints: 0,
          actorContract: { version: 1, ...twin1Ref, revision: 0 }
        }
      },
      {
        id: 'g2',
        mapId: 'default',
        name: 'Ash Goblin',
        stats: { maxHp: 18, maxMana: 10, maxAP: 4 },
        state: {
          customName: 'Ash Goblin',
          currentHp: 18,
          tempHealth: 0,
          currentMana: 0,
          tempMana: 0,
          currentActionPoints: 2,
          tempActionPoints: 0,
          actorContract: { version: 1, ...twin2Ref, revision: 0 }
        }
      },
      {
        id: 'a1',
        mapId: 'default',
        name: 'Lantern Ward',
        stats: { maxHp: 30, maxMana: 10, maxAP: 4 },
        state: {
          customName: 'Lantern Ward',
          currentHp: 26,
          tempHealth: 0,
          currentMana: 0,
          tempMana: 0,
          currentActionPoints: 2,
          tempActionPoints: 0,
          actorContract: { version: 1, ...allyRef, revision: 0 }
        }
      }
    ]
  });
}

function makeNotice(overrides = {}) {
  return {
    id: 'notice-1',
    sender: 'Ilse',
    content: 'Ilse uses Searing Cone — manual: resolved at the table; nothing applied by the VTT (cone)',
    manualNotice: {
      version: 1,
      noticeId: 'notice-1',
      roomId: ROOM_ID,
      actionName: 'Searing Cone',
      reason: 'cone',
      casterRef: ilseRef,
      ...overrides
    }
  };
}

describe('ManualRulingDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useManualRulingStore.getState().resetManualRulings();
    seedActors();
    mockRefreshActorSnapshot.mockResolvedValue({
      success: true,
      roomId: ROOM_ID,
      actionEpoch: 'epoch-1',
      commitSequence: 4
    });
    mockApplyAcceptedConsequence.mockReturnValue(true);
  });

  it('pre-fills bound caster only, keeps target and result amount explicit, disambiguates duplicate names, and computes live preview', async () => {
    await useManualRulingStore.getState().openManualRuling(makeNotice());
    render(<ManualRulingDialog />);

    const dialog = screen.getByRole('dialog', { name: 'Record GM ruling' });
    const casterSelect = within(dialog).getByLabelText('Caster');
    const targetSelect = within(dialog).getByLabelText('Target');
    const apInput = within(dialog).getByLabelText('AP cost');
    const manaInput = within(dialog).getByLabelText('Mana cost');
    const kindSelect = within(dialog).getByLabelText('Effect type');
    const amountInput = within(dialog).getByLabelText('Result amount');
    const confirmBtn = within(dialog).getByRole('button', { name: 'Confirm ruling' });

    expect(casterSelect.value).toBe(actorRefKey(ilseRef));
    expect(targetSelect.value).toBe('');
    expect(apInput.value).toBe('0');
    expect(manaInput.value).toBe('0');
    expect(amountInput.value).toBe('');
    expect(confirmBtn).toBeDisabled();

    // Duplicate display names are disambiguated by exact mapId/tokenId.
    const twinOptions = within(targetSelect).getAllByRole('option', { name: /Ash Goblin/ });
    expect(twinOptions).toHaveLength(2);
    expect(twinOptions[0].textContent).toContain('default/g1');
    expect(twinOptions[1].textContent).toContain('default/g2');

    // Fill costs and damage on g1: temp-first AP, temp-first Mana, temp-first HP damage.
    fireEvent.change(apInput, { target: { value: '2' } });
    fireEvent.change(manaInput, { target: { value: '5' } });
    fireEvent.change(targetSelect, { target: { value: actorRefKey(twin1Ref) } });
    fireEvent.change(amountInput, { target: { value: '9' } });

    const preview = within(dialog).getByRole('region', { name: 'Ruling preview' });
    expect(preview.textContent).toContain('4 (+1 temp) → 3');
    expect(preview.textContent).toContain('10 (+3 temp) → 8');
    expect(preview.textContent).toContain('25 (+2 temp) / 25 → 18 / 25 (2 absorbed, 7 HP)');
    expect(confirmBtn).not.toBeDisabled();

    // Healing capped at max HP on a1 + Self label when targeting caster.
    fireEvent.change(targetSelect, { target: { value: actorRefKey(allyRef) } });
    fireEvent.change(kindSelect, { target: { value: 'healing' } });
    fireEvent.change(amountInput, { target: { value: '10' } });
    expect(preview.textContent).toContain('26 / 30 → 30 / 30 (+4 HP capped at max)');

    fireEvent.change(targetSelect, { target: { value: actorRefKey(ilseRef) } });
    expect(preview.textContent).toContain('Self');

    // Cancel closes cleanly with zero emits.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Record GM ruling' })).not.toBeInTheDocument();
    expect(mockRequestActorEvent).not.toHaveBeenCalled();
  });

  it('displays 4-jump Chain spellDraft verbatim including explicit 0% decay, prefills editable listed costs, keeps target and result explicit, and supports Cancel and Confirm', async () => {
    const notice = makeNotice({
      noticeId: 'notice-chain4-1',
      actionName: 'Four-Jump Storm Chain',
      reason: 'propagation (Chain runs up to 2 additional targets; this spell asks for 4, so it stays GM-managed and nothing is truncated): unsupported or conflicting mechanics; keep this ability manual.',
      spellDraft: {
        version: 1,
        rangeText: '40 ft',
        jumps: 4,
        hopRangeFeet: 25,
        jumpsText: '4 jumps (nearest, 25 ft hop)',
        decayPercent: 0,
        decayText: '0% (no decay)',
        dice: '2d6+4',
        effectKind: 'damage',
        diceText: '2d6+4 storm damage',
        listedCosts: { ap: 2, mana: 8 },
        costsText: '2 AP, 8 Mana',
        summaryText: 'Range: 40 ft · Chain: 4 jumps (nearest, 25 ft hop) · Decay: 0% (no decay) · Dice: 2d6+4 storm damage · Listed cost: 2 AP, 8 Mana'
      }
    });
    notice.id = 'notice-chain4-1';

    await useManualRulingStore.getState().openManualRuling(notice);
    render(<ManualRulingDialog />);

    const dialog = screen.getByRole('dialog', { name: 'Record GM ruling' });
    const draftList = dialog.querySelector('[aria-label="Submitted spell draft"]');
    expect(draftList).not.toBeNull();
    expect(draftList.textContent).toContain('40 ft');
    expect(draftList.textContent).toContain('4 jumps (nearest, 25 ft hop)');
    expect(draftList.textContent).toContain('0% (no decay)');
    expect(draftList.textContent).toContain('2d6+4 storm damage');
    expect(draftList.textContent).toContain('2 AP, 8 Mana');

    expect(within(dialog).getByLabelText('AP cost').value).toBe('2');
    expect(within(dialog).getByLabelText('Mana cost').value).toBe('8');
    expect(within(dialog).getByLabelText('Effect type').value).toBe('damage');
    expect(within(dialog).getByLabelText('Target').value).toBe('');
    expect(within(dialog).getByLabelText('Result amount').value).toBe('');
    expect(within(dialog).getByRole('button', { name: 'Confirm ruling' })).toBeDisabled();

    // Select target & amount, inspect preview, then Cancel with zero emits
    fireEvent.change(within(dialog).getByLabelText('Target'), { target: { value: actorRefKey(twin1Ref) } });
    fireEvent.change(within(dialog).getByLabelText('Result amount'), { target: { value: '11' } });
    const preview = within(dialog).getByRole('region', { name: 'Ruling preview' });
    expect(preview.textContent).toContain('4 (+1 temp) → 3');
    expect(preview.textContent).toContain('10 (+3 temp) → 5');
    expect(preview.textContent).toContain('25 (+2 temp) / 25 → 16 / 25 (2 absorbed, 9 HP)');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Record GM ruling' })).not.toBeInTheDocument();
    expect(mockRequestActorEvent).not.toHaveBeenCalled();

    // Reopen, fill Target & Result amount, and Confirm ruling
    await useManualRulingStore.getState().openManualRuling(notice);
    const reopened = screen.getByRole('dialog', { name: 'Record GM ruling' });
    fireEvent.change(within(reopened).getByLabelText('Target'), { target: { value: actorRefKey(twin1Ref) } });
    fireEvent.change(within(reopened).getByLabelText('Result amount'), { target: { value: '11' } });
    fireEvent.change(within(reopened).getByLabelText('GM note'), { target: { value: 'Primary + 4 jumps resolved manually' } });

    mockRequestActorEvent.mockResolvedValueOnce({
      success: true,
      delivery: 'sent',
      receipt: {
        version: 1,
        roomId: ROOM_ID,
        commandId: 'cmd-chain4-ruling',
        commitSequence: 5,
        source: ilseRef,
        target: twin1Ref,
        authorization: { kind: 'gm-manual-ruling', authorizerUid: 'uid-gm' },
        adjudication: {
          definitionId: 'gm-manual-ruling:v1',
          definitionVersionOrHash: 'gm-manual-ruling:v1',
          chosenResult: JSON.stringify({
            capability: 'gm-manual-ruling:v1',
            noticeId: 'notice-chain4-1',
            actionName: 'Four-Jump Storm Chain',
            costs: { ap: 2, mana: 8 },
            effect: { kind: 'damage', amount: 11, absorbed: 2, hpDamage: 9 },
            note: 'Primary + 4 jumps resolved manually',
            gmConfirmed: true
          })
        },
        actors: []
      }
    });

    fireEvent.click(within(reopened).getByRole('button', { name: 'Confirm ruling' }));
    await waitFor(() => {
      expect(mockRequestActorEvent).toHaveBeenCalledTimes(1);
    });
    const sent = mockRequestActorEvent.mock.calls[0][1];
    expect(mockRequestActorEvent.mock.calls[0][0]).toBe('actor_manual_ruling');
    expect(sent.noticeId).toBe('notice-chain4-1');
    expect(sent.costs).toEqual({ ap: 2, mana: 8 });
    expect(sent.effect).toEqual({ kind: 'damage', amount: 11 });
    expect(useManualRulingStore.getState().recordedByNoticeId['notice-chain4-1']?.commandId).toBe('cmd-chain4-ruling');
  });

  it('warns on insufficient resources and surfaces server refusals on alert without dropping pending notice', async () => {
    await useManualRulingStore.getState().openManualRuling(makeNotice());
    render(<ManualRulingDialog />);

    const dialog = screen.getByRole('dialog', { name: 'Record GM ruling' });
    fireEvent.change(within(dialog).getByLabelText('Mana cost'), { target: { value: '20' } });
    fireEvent.change(within(dialog).getByLabelText('Target'), { target: { value: actorRefKey(twin1Ref) } });
    fireEvent.change(within(dialog).getByLabelText('Result amount'), { target: { value: '6' } });

    const preview = within(dialog).getByRole('region', { name: 'Ruling preview' });
    expect(preview.textContent).toContain('Insufficient mana: requires 20, available 13 (10 + 3 temp)');

    mockRequestActorEvent.mockResolvedValueOnce({
      success: false,
      code: 'insufficient_resources',
      error: 'Insufficient mana: requires 20, available 13.'
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm ruling' }));
    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toContain('Insufficient mana: requires 20, available 13.');
    });
    expect(useManualRulingStore.getState().openNotice).not.toBeNull();
  });

  it('retains exact selected twin g2 even if g2 disappears concurrently so server rejects with actor_not_found instead of falling back to twin g1', async () => {
    await useManualRulingStore.getState().openManualRuling(makeNotice());
    render(<ManualRulingDialog />);

    const dialog = screen.getByRole('dialog', { name: 'Record GM ruling' });
    fireEvent.change(within(dialog).getByLabelText('Target'), { target: { value: actorRefKey(twin2Ref) } });
    fireEvent.change(within(dialog).getByLabelText('Result amount'), { target: { value: '5' } });

    // Simulate g2 removed locally while g1 (same display name) remains.
    useCreatureStore.setState(state => ({
      creatureTokens: state.creatureTokens.filter(t => t.id !== 'g2')
    }));

    mockRequestActorEvent.mockResolvedValueOnce({
      success: false,
      code: 'actor_not_found',
      error: 'actor_not_found'
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm ruling' }));
    await waitFor(() => {
      expect(mockRequestActorEvent).toHaveBeenCalledTimes(1);
    });
    const sent = mockRequestActorEvent.mock.calls[0][1];
    expect(sent.target.ref).toEqual(twin2Ref);
    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toContain('Selected caster or target is no longer present in this room');
    });
  });

  it('locks ruling inputs on outcome_unknown and resends identical frozen commandId via Confirm same ruling after reconnect', async () => {
    await useManualRulingStore.getState().openManualRuling(makeNotice());
    render(<ManualRulingDialog />);

    const dialog = screen.getByRole('dialog', { name: 'Record GM ruling' });
    fireEvent.change(within(dialog).getByLabelText('AP cost'), { target: { value: '1' } });
    fireEvent.change(within(dialog).getByLabelText('Mana cost'), { target: { value: '4' } });
    fireEvent.change(within(dialog).getByLabelText('Target'), { target: { value: actorRefKey(allyRef) } });
    fireEvent.change(within(dialog).getByLabelText('Effect type'), { target: { value: 'healing' } });
    fireEvent.change(within(dialog).getByLabelText('Result amount'), { target: { value: '10' } });

    mockRequestActorEvent.mockResolvedValueOnce({
      success: false,
      code: 'outcome_unknown',
      error: 'Outcome unknown'
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm ruling' }));
    await waitFor(() => {
      expect(within(dialog).getByRole('status').textContent).toContain('Outcome unknown for command');
    });

    const firstPayload = mockRequestActorEvent.mock.calls[0][1];
    expect(within(dialog).getByLabelText('Result amount')).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();

    const retryBtn = within(dialog).getByRole('button', { name: 'Confirm same ruling' });
    mockRequestActorEvent.mockResolvedValueOnce({
      success: true,
      replay: true,
      receipt: {
        version: 1,
        roomId: ROOM_ID,
        commandId: firstPayload.commandId,
        commitSequence: 5,
        source: ilseRef,
        target: allyRef,
        authorization: { kind: 'gm-manual-ruling', authorizerUid: 'uid-gm' },
        adjudication: {
          definitionId: 'gm-manual-ruling:v1',
          definitionVersionOrHash: 'gm-manual-ruling:v1',
          chosenResult: JSON.stringify({
            capability: 'gm-manual-ruling:v1',
            noticeId: 'notice-1',
            actionName: 'Searing Cone',
            costs: { ap: 1, mana: 4 },
            effect: { kind: 'healing', amount: 10, actualHealing: 4 },
            gmConfirmed: true
          })
        },
        actors: []
      }
    });

    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(mockRequestActorEvent).toHaveBeenCalledTimes(2);
    });
    expect(mockRequestActorEvent.mock.calls[1][0]).toBe('actor_manual_ruling');
    expect(mockRequestActorEvent.mock.calls[1][1]).toBe(firstPayload);
    expect(mockRequestActorEvent.mock.calls[1][1].commandId).toBe(firstPayload.commandId);
    expect(useManualRulingStore.getState().recordedByNoticeId['notice-1']?.commandId).toBe(firstPayload.commandId);
  });
});
