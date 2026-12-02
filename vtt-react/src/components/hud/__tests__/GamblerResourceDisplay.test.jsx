import React from 'react';
import { render, screen, fireEvent, within, act, waitFor, cleanup } from '@testing-library/react';
import GamblerResourceDisplay from '../GamblerResourceDisplay';
import ClassResourceBar from '../ClassResourceBar';
import SpellConsequenceHost from '../SpellConsequencePanel';
import { GAMBLER_CARD_IDS, validateGamblerState } from '../../../data/classes/gamblerData';
import { initStoreRegistry } from '../../../store/initStoreRegistry';
import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useAuthStore from '../../../store/authStore';
import { createResourceSlice } from '../../../store/characterSlices/resourceSlice';
import {
  useSpellConsequenceStore,
  consumeSpellReceipt,
  closeOwnerPanel,
} from '../../../services/spellConsequenceService';
import { selectOwnerAttachment } from '../../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../../services/authoredAbilityRegistry';
import { OUTCOME_CAPABILITY } from '../../../services/authoredAbility';
import { compileOutcomeTable } from '../../../services/randomOutcome';
import { whenHandoffIdle } from '../../../persistence/authBootstrapGateBinding';

const state = () => ({ version: 1, type: 'gambler-hand', fortune: 3, escrow: 0, pending: null,
  cards: { hand: ['1C', '2D', '3H', '4S', '5C'], deck: GAMBLER_CARD_IDS.filter(card => !['1C', '2D', '3H', '4S', '5C'].includes(card)), discard: [], 'pending-wager': [] } });

test('integrated ClassResourceBar renders the explicit uninitialized state without inventing a hand', () => {
  render(<ClassResourceBar characterClass="Gambler" classResource={{ type: 'gambler-hand', max: 0, state: null }} isOwner />);
  expect(screen.getByText(/not initialized/)).toBeInTheDocument();
  expect(screen.queryByLabelText(/Socket 1/)).toBeNull();
});

test('owner has five actual sockets and readable focus/touch inspection without mutation', () => {
  const resource = { type: 'gambler-hand', state: state() };
  const before = JSON.stringify(resource);
  const onUpdate = jest.fn();
  render(<ClassResourceBar characterClass="Gambler" classResource={{ ...resource, current: 3, max: 7 }} isOwner onClassResourceUpdate={onUpdate} />);
  expect(screen.getByLabelText('Socket 1: 1C')).toBeInTheDocument();
  expect(screen.getByText('Fortune 3/7')).toBeInTheDocument();
  const inspection = screen.getByText('Inspect hand and rules');
  expect(inspection.tagName).toBe('SUMMARY');
  expect(inspection.style.minHeight).toBe('44px');
  fireEvent.click(inspection);
  fireEvent.keyDown(inspection, { key: 'Enter' });
  expect(onUpdate).not.toHaveBeenCalled();
  expect(JSON.stringify(resource)).toBe(before);
});

test('observer markup, ARIA and titles exclude actual hand, deck order, pending choices/results and actor refs', () => {
  const raw = state();
  raw.cards['pending-wager'] = [raw.cards.hand.shift()];
  raw.fortune = 1; raw.escrow = 2;
  raw.pending = { id: 'PRIVATE-INTENT', kind: 'underwrite', stake: 2, cardIds: [...raw.cards['pending-wager']], targetRef: { actorId: 'PRIVATE-ALLY' }, recordedFaces: [8], privateChoice: 'PRIVATE-CHOICE' };
  expect(validateGamblerState(raw).ok).toBe(true);
  const { container } = render(<ClassResourceBar characterClass="Gambler" classResource={{ type: 'gambler-hand', state: raw, current: 1, max: 7 }} />);
  expect(screen.getAllByText('Card back')).toHaveLength(4);
  expect(screen.getByText(/Wager locked/)).toBeInTheDocument();
  const html = container.innerHTML;
  [...GAMBLER_CARD_IDS, 'PRIVATE-INTENT', 'PRIVATE-ALLY', 'PRIVATE-CHOICE', 'recordedFaces'].forEach(secret => expect(html).not.toContain(secret));
  fireEvent.click(screen.getByText('Inspect hand and rules'));
  expect(container.innerHTML).not.toContain('PRIVATE');
});

test.each(['committed', 'outcome-unknown', 'face-recorded'])('valid %s state renders safely with no fabricated result', phase => {
  const raw = state();
  raw.cards['pending-wager'] = [raw.cards.hand.shift()];
  raw.fortune = 2; raw.escrow = 1;
  raw.pending = { id: 'bet', kind: 'attack', stake: 1, cardIds: [...raw.cards['pending-wager']], phase };
  render(<GamblerResourceDisplay resource={{ state: raw }} isOwner />);
  expect(screen.getByText(/Wager locked/)).toBeInTheDocument();
  expect(screen.queryByText(/state needs review/)).toBeNull();
});

test('partially settled Compact remains one locked parent, with only outstanding card/escrow counts', () => {
  const raw = state();
  const cardIds = raw.cards.hand.splice(0, 2);
  raw.cards.discard = [cardIds[0]]; raw.cards['pending-wager'] = [cardIds[1]];
  raw.fortune = 3; raw.escrow = 1;
  raw.pending = { id: 'parent', kind: 'house-compact', cardIds, legs: [
    { id: 'leg-a', cardId: cardIds[0], stake: 1, status: 'won', targetRef: { actorId: 'a' } },
    { id: 'leg-b', cardId: cardIds[1], stake: 1, status: 'pending', targetRef: { actorId: 'b' } }
  ] };
  expect(validateGamblerState(raw).ok).toBe(true);
  render(<GamblerResourceDisplay resource={{ state: raw }} />);
  expect(screen.getByText(/1 Compact leg\(s\) pending/)).toBeInTheDocument();
  expect(screen.getByText('Escrow 1')).toBeInTheDocument();
});

test('invalid state is reported without leaking malformed private values to observers or repairing it', () => {
  const raw = state(); raw.cards.hand[0] = 'PRIVATE-BAD-CARD';
  const before = JSON.stringify(raw);
  const { container } = render(<GamblerResourceDisplay resource={{ state: raw }} />);
  expect(screen.getByText(/State requires owner review/)).toBeInTheDocument();
  expect(container.innerHTML).not.toContain('PRIVATE-BAD-CARD');
  expect(JSON.stringify(raw)).toBe(before);
});

describe('Gambler signed class loop UI, outcome spells & rest guards', () => {
  const ROOM_ID = 'room-gambler-jest-1';
  const MAP_ID = 'map-1';
  const OWNER_UID = 'uid-gambler-owner';
  const OBSERVER_UID = 'uid-gambler-observer';
  const CHAR_ID = 'char-gambler-jest';
  const OWNER_TOKEN_ID = 'tok-gambler-jest';
  const FOE_TOKEN_ID = 'tok-foe-jest';
  const COIN_DEF_ID = '11111111-1111-4111-8111-111111111111';
  const DIE_DEF_ID = '22222222-2222-4222-8222-222222222222';
  const COIN_HASH = 'a'.repeat(64);
  const DIE_HASH = 'b'.repeat(64);

  let initialAuthState;
  let initialGameState;
  let initialCharState;
  let initialCharTokenState;
  let initialCreatureState;
  let initialSpellState;
  let origRandomUUID;

  function buildAdmittedOutcomeEntry({ defId, defHash, name, rollableTable, ap = 1, mana = 2 }) {
    const compiled = compileOutcomeTable(rollableTable);
    if (!compiled.ok) throw new Error(compiled.reason);
    const definitionRef = {
      roomId: ROOM_ID,
      definitionId: defId,
      definitionVersion: 1,
      definitionHash: defHash,
    };
    const canonicalDefinition = {
      schemaVersion: 9,
      capability: OUTCOME_CAPABILITY,
      scope: { roomId: ROOM_ID },
      definitionId: defId,
      definitionVersion: 1,
      name,
      description: 'Gambler fair outcome spell.',
      binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: 'gambler' },
      spellType: 'ACTION',
      castTimeType: 'IMMEDIATE',
      targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'any' },
      resourceCost: { actionPoints: ap, mana },
      outcomeTable: compiled.outcomeTable,
    };
    return {
      definitionRef,
      canonicalDefinition,
      compilerVersion: 'p14-random-outcome-1',
      revoked: false,
      creatureOnly: false,
      itemGranted: false,
      descriptor: {
        schemaVersion: 9,
        capabilityId: OUTCOME_CAPABILITY,
        compilerVersion: 'p14-random-outcome-1',
        definitionRef,
        binding: canonicalDefinition.binding,
        price: { ap, mana },
        targeting: canonicalDefinition.targeting,
        outcomeTable: canonicalDefinition.outcomeTable,
        executionEnabled: false,
      },
    };
  }

  const TWO_COIN_TABLE = {
    enabled: true,
    name: 'Two-Coin Odds',
    resolutionType: 'COINS',
    resolutionConfig: { coinCount: 2, coinType: 'standard' },
    entries: [
      {
        name: 'Double Heads',
        coinPattern: 'All Heads',
        effectType: 'damage',
        effectConfig: { damageFormula: '2d6', damageType: 'wyrd' },
      },
      {
        name: 'Split Odd',
        coinPattern: 'Tie',
        effectType: 'healing',
        effectConfig: { healingFormula: '6' },
      },
      {
        name: 'Double Tails',
        coinPattern: 'All Tails',
        effectType: 'damage',
        effectConfig: { damageFormula: '1d4', damageType: 'wyrd' },
      },
    ],
  };

  const DIE_TABLE = {
    enabled: true,
    name: 'House Die',
    resolutionType: 'DICE',
    resolutionConfig: { diceType: 'd6' },
    entries: [
      {
        name: 'Low House Edge',
        range: { min: 1, max: 3 },
        effectType: 'damage',
        effectConfig: { damageFormula: '2d4', damageType: 'wyrd' },
      },
      {
        name: 'High House Payoff',
        range: { min: 4, max: 6 },
        effectType: 'healing',
        effectConfig: { healingFormula: '8' },
      },
    ],
  };

  beforeAll(() => {
    initStoreRegistry();
  });

  beforeEach(() => {
    initStoreRegistry();
    localStorage.clear();
    initialAuthState = useAuthStore.getState();
    initialGameState = useGameStore.getState();
    initialCharState = useCharacterStore.getState();
    initialCharTokenState = useCharacterTokenStore.getState();
    initialCreatureState = useCreatureStore.getState();
    initialSpellState = useSpellConsequenceStore.getState();
    origRandomUUID = global.crypto?.randomUUID;
    let uuidSeq = 1;
    if (!global.crypto) {
      global.crypto = {};
    }
    global.crypto.randomUUID = () => `00000000-0000-4000-8000-${String(uuidSeq++).padStart(12, '0')}`;
  });

  afterEach(async () => {
    act(() => {
      cleanup();
      jest.restoreAllMocks();
      closeOwnerPanel();
      replaceAuthoredRegistry(ROOM_ID, []);
      useAuthStore.setState(initialAuthState, true);
    });
    await whenHandoffIdle();
    act(() => {
      useSpellConsequenceStore.setState(initialSpellState, true);
      useCharacterTokenStore.setState(initialCharTokenState, true);
      useCreatureStore.setState(initialCreatureState, true);
      useCharacterStore.setState(initialCharState, true);
      useGameStore.setState(initialGameState, true);
    });
    if (origRandomUUID) {
      global.crypto.randomUUID = origRandomUUID;
    }
  });

  test('renders calm Coins/Padlock/Debt SVG without filters, reflects lock state, and ignores legacy Gambit fields', () => {
    const raw = state();
    const { container, rerender } = render(
      <GamblerResourceDisplay
        isOwner
        resource={{ fortunePoints: 99, karmicDebt: 99, state: raw }}
      />
    );
    const svg = container.querySelector('.gambler-meter-svg');
    expect(svg).toBeInTheDocument();
    expect(svg.querySelector('filter')).toBeNull();
    expect(svg.querySelector('animate, animateTransform')).toBeNull();
    expect(svg).toHaveAttribute('data-gambler-lock', 'open');
    expect(svg).toHaveAttribute('data-gambler-debt-pip', 'clear');
    expect(screen.getByText('Fortune 3/7')).toBeInTheDocument();
    expect(container.textContent).not.toContain('99');

    const lockedRaw = state();
    const wagerCard = lockedRaw.cards.hand.shift();
    lockedRaw.cards['pending-wager'] = [wagerCard];
    lockedRaw.fortune = 1;
    lockedRaw.escrow = 2;
    lockedRaw.pending = {
      id: 'wager-locked',
      kind: 'underwrite',
      stake: 2,
      cardIds: [wagerCard],
      targetRef: { actorId: 'ally-1' },
      recordedFaces: [8],
      privateChoice: 'PRIVATE-CHOICE',
    };
    expect(validateGamblerState(lockedRaw).ok).toBe(true);
    rerender(<GamblerResourceDisplay isOwner resource={{ state: lockedRaw }} />);
    const lockedSvg = container.querySelector('.gambler-meter-svg');
    expect(lockedSvg).toHaveAttribute('data-gambler-lock', 'locked');
    expect(lockedSvg).toHaveAttribute('data-gambler-debt-pip', 'active');
    expect(lockedSvg.querySelector('[data-padlock-state="locked"]')).toBeInTheDocument();
  });

  test('ClassTip tooltip opens via ? and closes on Escape; portal menu enforces observer privacy & withheld automation', () => {
    const raw = state();
    const { rerender } = render(<GamblerResourceDisplay isOwner resource={{ state: raw }} />);

    // ClassTip tooltip opens on ? click and closes on Escape
    const infoBtn = screen.getByRole('button', { name: 'Hand & Fortune info' });
    fireEvent.click(infoBtn);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Hand & Fortune');
    expect(tooltip).toHaveTextContent('Coins · Escrow Padlock · Mael-Zhul Debt');
    expect(tooltip).toHaveTextContent('3/7');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();

    // Portal click menu lists read-only summary + disabled withheld automation
    const trigger = screen.getByRole('button', { name: /Gambler hand and wager — open menu/i });
    fireEvent.click(trigger);
    const menu = screen.getByRole('dialog', { name: 'Hand & Fortune Menu' });
    expect(menu).toHaveTextContent('Read-Only Table Ledger');
    expect(menu).toHaveTextContent('Admitted Fair-Coin & Fair-Die Spells');
    expect(menu).toHaveTextContent('Withheld Card & Wager Automation');
    const withheldMsgs = within(menu).getAllByText(/Withheld — awaiting D-GM1\.\.D-GM10 & N6-CARDS/);
    expect(withheldMsgs.length).toBeGreaterThanOrEqual(3);
    within(menu).getAllByRole('button').forEach((btn) => {
      if (btn.textContent.includes('Recut') || btn.textContent.includes('Escrow') || btn.textContent.includes('Debt')) {
        expect(btn).toBeDisabled();
      }
    });

    // Observer in portal menu sees zero private hand card IDs
    fireEvent.keyDown(document, { key: 'Escape' });
    rerender(<GamblerResourceDisplay isOwner={false} resource={{ state: raw }} />);
    fireEvent.click(screen.getByRole('button', { name: /Gambler hand and wager — open menu/i }));
    const observerMenu = screen.getByRole('dialog', { name: 'Hand & Fortune Menu' });
    expect(observerMenu).toHaveTextContent('Observer privacy active');
    GAMBLER_CARD_IDS.forEach((cardId) => {
      expect(observerMenu.textContent).not.toContain(cardId);
    });
  });

  test('conceals Gambler bar, tooltip, and portal menu for hidden actors observed by non-owner players', async () => {
    const raw = state();
    useAuthStore.setState({ user: { uid: OBSERVER_UID } });
    await whenHandoffIdle();
    useGameStore.setState({
      isInMultiplayer: true,
      isGMMode: false,
      currentRoomId: ROOM_ID,
      multiplayerRoom: { id: ROOM_ID },
    });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: OWNER_TOKEN_ID,
          ownerUserId: OWNER_UID,
          characterId: CHAR_ID,
          hiddenFromPlayers: true,
          state: {
            actorContract: {
              version: 1,
              kind: 'character',
              roomId: ROOM_ID,
              mapId: MAP_ID,
              tokenId: OWNER_TOKEN_ID,
              instanceId: 'inst-gambler-1',
              ownerUid: OWNER_UID,
              characterId: CHAR_ID,
              primary: true,
              revision: 0,
            },
          },
          character: {
            id: CHAR_ID,
            class: 'Gambler',
            classResource: { type: 'gambler-hand', current: 3, max: 7, state: raw },
          },
        },
      ],
    });

    const { container } = render(
      <GamblerResourceDisplay
        isOwner={false}
        tokenId={OWNER_TOKEN_ID}
        characterId={CHAR_ID}
        ownerUid={OWNER_UID}
      />
    );
    expect(screen.getAllByText('Hidden').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Hidden actor — Gambler hand, stake, and ledger values are concealed/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Socket 1/)).toBeNull();
    GAMBLER_CARD_IDS.forEach((cardId) => expect(container.innerHTML).not.toContain(cardId));

    fireEvent.click(screen.getByRole('button', { name: 'Hand & Fortune info' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Hidden');
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: /Gambler hand and wager — open menu/i }));
    const menu = screen.getByRole('dialog', { name: 'Hand & Fortune Menu' });
    expect(menu).toHaveTextContent('Hidden Actor');
    expect(menu).not.toHaveTextContent('Fortune Coins:');
  });

  test('launches admitted fair-coin outcome spell via routeSpellCast into SpellConsequencePanel and settles via receipt', async () => {
    const raw = state();
    const emitted = [];
    const coinEntry = buildAdmittedOutcomeEntry({
      defId: COIN_DEF_ID,
      defHash: COIN_HASH,
      name: 'Two-Coin Wager',
      rollableTable: TWO_COIN_TABLE,
      ap: 1,
      mana: 2,
    });
    const dieEntry = buildAdmittedOutcomeEntry({
      defId: DIE_DEF_ID,
      defHash: DIE_HASH,
      name: 'House Die Cast',
      rollableTable: DIE_TABLE,
      ap: 1,
      mana: 1,
    });
    const entries = [coinEntry, dieEntry];

    const gamblerRef = {
      kind: 'character',
      roomId: ROOM_ID,
      mapId: MAP_ID,
      tokenId: OWNER_TOKEN_ID,
      instanceId: 'inst-gambler-1',
      ownerUid: OWNER_UID,
      characterId: CHAR_ID,
    };
    const foeRef = {
      kind: 'creature',
      roomId: ROOM_ID,
      mapId: MAP_ID,
      tokenId: FOE_TOKEN_ID,
      instanceId: 'inst-foe-1',
    };

    const gamblerToken = {
      id: OWNER_TOKEN_ID,
      name: 'Vesper',
      mapId: MAP_ID,
      ownerUserId: OWNER_UID,
      characterId: CHAR_ID,
      position: { x: 100, y: 100 },
      state: {
        actorContract: { version: 1, ...gamblerRef, primary: true, revision: 0 },
        conditions: [],
      },
      character: {
        id: CHAR_ID,
        name: 'Vesper',
        class: 'Gambler',
        ownerUid: OWNER_UID,
        health: { current: 40, max: 40 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'gambler-hand', current: 3, max: 7, state: raw },
      },
    };
    const foeToken = {
      id: FOE_TOKEN_ID,
      name: 'Gilded Gargoyle',
      creatureId: 'cre-gargoyle',
      mapId: MAP_ID,
      position: { x: 200, y: 100 },
      state: {
        actorContract: { version: 1, ...foeRef, revision: 0 },
        currentHp: 40,
        maxHp: 40,
        currentMana: 0,
        maxMana: 0,
        currentActionPoints: 2,
        maxAP: 2,
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        conditions: [],
      },
    };

    let capturedApproval = null;
    const mockSocket = {
      connected: true,
      on: jest.fn(),
      off: jest.fn(),
      removeListener: jest.fn(),
      emit: jest.fn((event, payload, ack) => {
        emitted.push({ event, payload });
        if (typeof ack !== 'function') return;
        if (event === 'actor_authored_list') {
          ack({ success: true, entries, revision: 1, creatureSources: [] });
          return;
        }
        if (event === 'actor_snapshot') {
          ack({
            success: true,
            roomId: ROOM_ID,
            actionEpoch: 'epoch-gambler-1',
            commitSequence: 0,
            replayFloor: 0,
            actorProjection: { version: 1, roomId: ROOM_ID, epoch: 'proj-epoch-1', cut: 1 },
            maps: {
              [MAP_ID]: {
                id: MAP_ID,
                characterTokens: { [OWNER_TOKEN_ID]: gamblerToken },
                tokens: { [FOE_TOKEN_ID]: foeToken },
              },
            },
          });
          return;
        }
        if (event === 'actor_spell_list') {
          ack({ success: true, pending: [], targetProposals: [] });
          return;
        }
        if (event === 'actor_spell_approve') {
          capturedApproval = payload;
          ack({ success: false, code: 'awaiting_gm', approvalId: payload.approvalId, contentHash: 'c'.repeat(64) });
          return;
        }
        ack({ success: true });
      }),
    };

    useAuthStore.setState({ user: { uid: OWNER_UID } });
    await whenHandoffIdle();
    useCharacterStore.setState({
      id: CHAR_ID,
      currentCharacterId: CHAR_ID,
      name: 'Vesper',
      class: 'Gambler',
      health: { current: 40, max: 40 },
      mana: { current: 20, max: 20 },
      actionPoints: { current: 4, max: 4 },
      tempHealth: 0,
      tempMana: 0,
      tempActionPoints: 0,
      classResource: { type: 'gambler-hand', current: 3, max: 7, state: raw },
    });
    useCharacterTokenStore.setState({ characterTokens: [gamblerToken] });
    useCreatureStore.setState({
      creatureTokens: [foeToken],
      creatures: [{ id: 'cre-gargoyle', name: 'Gilded Gargoyle', maxHealth: 40 }],
    });
    useGameStore.setState({
      isInMultiplayer: true,
      isGMMode: false,
      currentRoomId: ROOM_ID,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: mockSocket,
      currentMapId: MAP_ID,
      gridType: 'square',
      gridSize: 50,
      feetPerTile: 5,
    });
    selectOwnerAttachment(gamblerRef);
    replaceAuthoredRegistry(ROOM_ID, entries);
    useSpellConsequenceStore.setState({
      authoredEntries: entries,
      authoredRoomId: ROOM_ID,
      registryRevision: 1,
      creatureSources: [],
    });

    render(
      <>
        <GamblerResourceDisplay
          isOwner
          tokenId={OWNER_TOKEN_ID}
          characterId={CHAR_ID}
          ownerUid={OWNER_UID}
        />
        <SpellConsequenceHost />
      </>
    );

    // Open Gambler menu & verify both fair coin and 1d6 spells appear cleanly
    fireEvent.click(screen.getByRole('button', { name: /Gambler hand and wager — open menu/i }));
    const menu = screen.getByRole('dialog', { name: 'Hand & Fortune Menu' });
    const coinBtn = within(menu).getByRole('button', { name: /Two-Coin Wager/i });
    expect(coinBtn).toBeEnabled();
    expect(within(menu).getByRole('button', { name: /House Die Cast/i })).toBeEnabled();

    // Launch admitted Two-Coin Wager via routeSpellCast & close menu
    fireEvent.click(coinBtn);
    expect(screen.queryByRole('dialog', { name: 'Hand & Fortune Menu' })).toBeNull();
    expect(useSpellConsequenceStore.getState().owner?.origin?.producer).toBe('gambler-hud');

    // Select distinct creature target inside SpellConsequencePanel
    const targetSelect = await screen.findByLabelText(/^Target/i);
    const targetOption = Array.from(targetSelect.options).find((opt) => /Gilded Gargoyle/i.test(opt.textContent));
    expect(targetOption).toBeTruthy();
    fireEvent.change(targetSelect, { target: { value: targetOption.value } });

    // Deterministic fair-coin flip (0.1 -> all heads -> Double Heads -> 2d6 wyrd damage)
    const randSpy = jest.spyOn(Math, 'random').mockReturnValue(0.1);
    const flipBtn = screen.getByRole('button', { name: /Flip 2 fair coins/i });
    fireEvent.click(flipBtn);
    expect(screen.getByText(/Resolved outcome:/i)).toHaveTextContent('Double Heads');

    // Roll 2d6 branch formula once (0.5 -> 4 on each d6 -> total 8)
    randSpy.mockReturnValue(0.5);
    const rollBtn = screen.getByRole('button', { name: /Roll 2d6 once/i });
    fireEvent.click(rollBtn);
    expect(screen.queryByRole('button', { name: /Flip 2 fair coins/i })).toBeNull();

    // Zero pre-spend before receipt acceptance
    expect(useCharacterStore.getState().actionPoints.current).toBe(4);
    expect(useCharacterStore.getState().mana.current).toBe(20);

    // Approve & verify server submission payload
    const approveBtn = screen.getByRole('button', { name: /Approve price, target and resolved outcome/i });
    await act(async () => {
      fireEvent.click(approveBtn);
    });
    await waitFor(() => expect(capturedApproval).not.toBeNull());
    expect(capturedApproval.outcome.mechanic).toBe('coin');
    expect(capturedApproval.outcome.coin.heads).toBe(2);
    expect(capturedApproval.chosenBranch.label).toBe('Double Heads');
    expect(emitted.filter((e) => e.event === 'actor_spell_approve')).toHaveLength(1);

    // Simulate GM commit receipt consumption -> updates status to Accepted cleanly
    act(() => {
      consumeSpellReceipt({
        success: true,
        status: 'accepted-live / checkpoint pending',
        receipt: {
          version: 1,
          roomId: ROOM_ID,
          commandId: '99999999-9999-4999-8999-999999999999',
          commitSequence: 1,
          submitterUid: 'uid-gambler-gm',
          acceptedAt: Date.now(),
          checkpointRevision: 1,
          authorization: {
            kind: 'owner-approval-gm',
            proposalId: capturedApproval.approvalId,
          },
          source: gamblerRef,
          target: foeRef,
          adjudication: {
            definitionId: capturedApproval.spell.definitionId,
            definitionVersionOrHash: capturedApproval.spell.definitionHash,
            chosenResult: JSON.stringify({
              capability: OUTCOME_CAPABILITY,
              approvalId: capturedApproval.approvalId,
              gmConfirmed: true,
              outcome: capturedApproval.outcome,
              chosenBranch: capturedApproval.chosenBranch,
              roll: capturedApproval.roll,
              kind: capturedApproval.chosenBranch.effect.kind,
              damageTypes: capturedApproval.chosenBranch.effect.damageTypes || [],
              spellName: capturedApproval.spell.name,
              sourceName: 'Vesper',
              targetName: 'Gilded Gargoyle',
            }),
            finalAmount: 8,
            adjustmentReason: '',
          },
          actors: [
            { ref: gamblerRef, revision: 1, finalResources: { ap: { current: 3, temp: 0 }, mana: { current: 18, temp: 0 } } },
            { ref: foeRef, revision: 1, finalResources: { hp: { current: 32, temp: 0 } } },
          ],
        },
      });
    });

    expect(screen.getByText(/Accepted ·.*Double Heads\. GM final 8\./i)).toBeInTheDocument();
  });

  test('Short Rest leaves Gambler hand untouched and Long Rest enforces settled-wager gate', () => {
    const rawWithPending = state();
    rawWithPending.fortune = 2;
    rawWithPending.escrow = 1;
    rawWithPending.cards.hand = ['1C', '2D', '3H', '4S'];
    rawWithPending.cards['pending-wager'] = ['5C'];
    rawWithPending.cards.deck = GAMBLER_CARD_IDS.filter((c) => !['1C', '2D', '3H', '4S', '5C'].includes(c));
    rawWithPending.pending = {
      id: 'wager-short-rest',
      kind: 'single',
      phase: 'committed',
      stakesEscrowed: 1,
      committedCardIds: ['5C'],
      remainingCards: ['5C'],
      choiceId: 'CHOICE-1',
    };

    const initialResource = { type: 'gambler-hand', current: 2, max: 7, state: rawWithPending };
    useCharacterStore.setState({
      class: 'Gambler',
      stats: { spirit: 10 },
      health: { current: 20, max: 40 },
      mana: { current: 10, max: 20 },
      actionPoints: { current: 1, max: 4 },
      classResource: JSON.parse(JSON.stringify(initialResource)),
    });

    // Short Rest excludes gambler-hand completely
    const updateSpy = jest.fn();
    useCharacterStore.setState({ updateClassResource: updateSpy });
    useGameStore.getState().takeShortRest();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(useCharacterStore.getState().classResource).toEqual(initialResource);

    // Long Rest (resetClassResource) refuses while pending != null
    let sliceState = {
      class: 'Gambler',
      classResource: JSON.parse(JSON.stringify(initialResource)),
      syncResourcesWithMultiplayer: jest.fn(),
      syncClassResourceWithMultiplayer: jest.fn(),
    };
    const set = jest.fn((updater) => {
      sliceState = { ...sliceState, ...(typeof updater === 'function' ? updater(sliceState) : updater) };
    });
    const get = () => sliceState;
    const slice = createResourceSlice(set, get);

    slice.resetClassResource();
    expect(set).not.toHaveBeenCalled();
    expect(sliceState.classResource.state.pending).not.toBeNull();
    expect(sliceState.classResource.state.fortune).toBe(2);

    // Once wager is settled (pending == null), resetClassResource cleanly resets Fortune=3 & 5-card hand
    const settledRaw = state();
    settledRaw.fortune = 0;
    settledRaw.escrow = 0;
    settledRaw.cards.hand = ['1C'];
    settledRaw.cards.discard = ['2D', '3H', '4S', '5C'];
    settledRaw.cards.deck = GAMBLER_CARD_IDS.filter((c) => !['1C', '2D', '3H', '4S', '5C'].includes(c));
    sliceState = {
      class: 'Gambler',
      classResource: { type: 'gambler-hand', current: 0, max: 7, state: settledRaw },
      syncResourcesWithMultiplayer: jest.fn(),
      syncClassResourceWithMultiplayer: jest.fn(),
    };

    slice.resetClassResource();
    expect(set).toHaveBeenCalledTimes(1);
    const resetState = sliceState.classResource.state;
    expect(resetState.fortune).toBe(3);
    expect(resetState.escrow).toBe(0);
    expect(resetState.pending).toBeNull();
    expect(resetState.cards.hand).toHaveLength(5);
    expect(resetState.cards.deck).toHaveLength(15);
    expect(resetState.cards.discard).toHaveLength(0);
    expect(resetState.cards['pending-wager']).toHaveLength(0);
    expect(validateGamblerState(resetState).ok).toBe(true);
  });
});
