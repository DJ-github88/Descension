import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ActorConsequenceLayer from '../ActorConsequenceLayer';
import PendingCombatDecisionsHUD from '../PendingCombatDecisionsHUD';
import BlockingHost from '../BlockingPanel';
import { replaceAuthoredRegistry } from '../../../services/authoredAbilityRegistry';
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useCombatStore from '../../../store/combatStore';
import { registerStore } from '../../../store/storeRegistry';
import { useSharedConditionStore } from '../../../services/sharedConditionService';
import { useReactionWindowStore } from '../../../services/reactionWindowService';
import { activatePrivateScope, resetBootstrapGateForTests } from '../../../persistence/bootstrapPrivacyGate';
import {
  useSpellConsequenceStore,
  consumeSpellReceipt,
  refreshSpellApprovals
} from '../../../services/spellConsequenceService';
import {
  useBlockingStore,
  consumeBlockReceipt,
  refreshBlockLists
} from '../../../services/blockingService';
import {
  derivePendingCombatDecisions,
  evaluateAttackValidity,
  openPendingCombatDecision,
  OPEN_PENDING_DECISION_EVENT
} from '../../../services/pendingCombatDecisions';

jest.mock('../../../services/actorConsequenceService', () => {
  const actual = jest.requireActual('../../../services/actorConsequenceService');
  return {
    ...actual,
    requestActorEvent: jest.fn(),
    refreshActorSnapshot: jest.fn().mockResolvedValue({ success: true })
  };
});

jest.mock('../../../services/acceptedResultFeed', () => ({
  chatLineFor: jest.fn(() => null)
}));

const { requestActorEvent } = jest.requireMock('../../../services/actorConsequenceService');

const ROOM_ID = 'room-a40';
const MAP_ID = 'map-1';
const GM_UID = 'gm-uid';
const KAEL_UID = 'kael-uid';
const BRAM_UID = 'bram-uid';

const kaelRef = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: MAP_ID,
  tokenId: 'pc-kael',
  instanceId: 'inst-kael',
  ownerUid: KAEL_UID,
  characterId: 'char-kael'
};

const branvigRef = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: MAP_ID,
  tokenId: 'branvig',
  instanceId: 'inst-branvig'
};

function makeTokens(kaelX = 225) {
  return {
    characters: [
      {
        id: 'pc-kael',
        mapId: MAP_ID,
        ownerUserId: KAEL_UID,
        characterId: 'char-kael',
        position: { x: kaelX, y: 125 },
        character: { name: 'Kael', health: { current: 40, max: 40 }, equipment: {} },
        state: { actorContract: { version: 1, ...kaelRef } }
      }
    ],
    creatures: [
      {
        id: 'branvig',
        mapId: MAP_ID,
        name: 'Branvig',
        position: { x: 125, y: 125 },
        state: { currentHp: 50, maxHp: 50, actorContract: { version: 1, ...branvigRef } }
      }
    ]
  };
}

function makeAuthoredSpellApproval(approvalId = 'spell-app-1') {
  return {
    version: 1,
    roomId: ROOM_ID,
    approvalId,
    actionEpoch: 1,
    baseCommitSequence: 1,
    source: kaelRef,
    target: branvigRef,
    spell: {
      definitionId: 'authored:cinderbrand:1',
      definitionHash: 'authored-immediate:v1/abc',
      name: 'Shared Cinderbrand Bolt',
      kind: 'damage',
      damageTypes: ['ember']
    },
    price: { ap: 1, mana: 2 },
    classPayment: null,
    roll: { mode: 'digital', dice: [{ sides: 8, faces: [6] }], constant: 2, total: 8, reading: '1d8+2' }
  };
}

function makeBlockOffer(commandId = 'cmd-block-1') {
  return {
    commandId,
    attackHash: 'hash-attack-1',
    attack: {
      capability: 'p12b-attack:v1',
      source: branvigRef,
      target: kaelRef,
      sourceRevision: 1,
      ability: { id: 'authored:feather_slash:1', name: 'Feather Slash' },
      roll: { mode: 'physical', dice: '2d8+5', faces: [4, 6] },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 15,
      apCost: 1,
      authored: {
        attempt: {
          approvalId: commandId,
          spell: { definitionId: 'authored:feather_slash:1', name: 'Feather Slash', kind: 'damage', damageTypes: ['slicing'] },
          price: { ap: 1, mana: 0 },
          roll: { total: 15 }
        },
        targetRevision: 1,
        blockApplicable: true,
        ruling: 'Physical slashing hit',
        targeting: { rangeFeet: 10, rangeType: 'melee', restriction: 'enemy' }
      }
    }
  };
}

function makeBlockPendingEntry(commandId = 'cmd-block-1', approvalId = 'block-app-1') {
  return {
    approval: {
      version: 1,
      roomId: ROOM_ID,
      approvalId,
      source: branvigRef,
      target: kaelRef,
      attack: { commandId, attackHash: 'hash-attack-1' },
      blocking: { revision: 1, slot: 'chest', itemId: 'hide-1', die: 'd8' },
      roll: { mode: 'physical', faces: [2] }
    },
    contentHash: 'block-content-hash'
  };
}

function resetStores({ isGM = false, uid = KAEL_UID, characterId = 'char-kael', kaelX = 225 } = {}) {
  resetBootstrapGateForTests();
  activatePrivateScope({ scopeKind: 'user', scopeId: uid });
  const { characters, creatures } = makeTokens(kaelX);
  registerStore('gameStore', useGameStore);
  registerStore('authStore', useAuthStore);
  registerStore('characterStore', useCharacterStore);
  registerStore('characterTokenStore', useCharacterTokenStore);
  registerStore('creatureStore', useCreatureStore);
  registerStore('combatStore', useCombatStore);

  useGameStore.setState({
    isInMultiplayer: true,
    isGMMode: isGM,
    multiplayerRoom: { id: ROOM_ID },
    multiplayerSocket: { connected: true, on: jest.fn(), off: jest.fn() },
    gridSize: 50,
    feetPerTile: 5
  });
  useAuthStore.setState({ user: { uid } });
  useCharacterStore.setState({
    currentCharacterId: characterId,
    roomActorProjection: isGM ? null : { ref: kaelRef }
  });
  useCharacterTokenStore.setState({ characterTokens: characters });
  useCreatureStore.setState({ creatureTokens: creatures, creatures: [] });
  useCombatStore.setState({
    isInCombat: true,
    turnOrder: [
      { tokenId: 'branvig', actorRef: branvigRef },
      { tokenId: 'pc-kael', actorRef: kaelRef }
    ]
  });
  useSharedConditionStore.setState({
    combat: {
      isActive: true,
      turnOrder: [
        { tokenId: 'branvig', actorRef: branvigRef },
        { tokenId: 'pc-kael', actorRef: kaelRef }
      ]
    }
  });
  useReactionWindowStore.setState({ windows: [] });
  useSpellConsequenceStore.setState({
    owner: null,
    ownerStatus: null,
    ownPending: null,
    spellListRoomId: null,
    closedCodes: {},
    gmPending: {},
    gmStatus: {},
    targetProposals: []
  });
  useBlockingStore.setState({
    ownView: null,
    offers: {},
    ownPending: {},
    blockListRoomId: null,
    ownerStatus: null,
    ownerOpen: false,
    gmOffers: {},
    gmPending: {},
    gmStatus: {},
    gmViews: {},
    notice: null,
    closedOffers: []
  });
}

describe('MYTHRILL A40 | PendingCombatDecisionsHUD', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') return { success: true, roomId: ROOM_ID, pending: [], targetProposals: [] };
      if (event === 'actor_block_list') return { success: true, roomId: ROOM_ID, pending: [], offered: [], closedOffers: [] };
      if (event === 'actor_authored_list') return { success: true, entries: [], creatureSources: [], revision: 1 };
      if (event === 'actor_blocking_view') return { success: true, ref: kaelRef, declaration: null, contractRevision: 1 };
      return { success: true };
    });
  });

  test('shows pending spell and creature attack with exact actor-to-act and strict visibility per role', () => {
    const spellApp = makeAuthoredSpellApproval('spell-1');
    const offer = makeBlockOffer('cmd-1');
    const { characters, creatures } = makeTokens(225);

    const gmDecisions = derivePendingCombatDecisions({
      roomId: ROOM_ID,
      isGM: true,
      uid: GM_UID,
      spellState: { gmPending: { 'spell-1': { approval: spellApp, contentHash: 'h1' } }, gmStatus: {} },
      blockingState: { gmOffers: { 'cmd-1': offer }, gmPending: {}, gmStatus: {} },
      characterTokens: characters,
      creatureTokens: creatures
    });

    expect(gmDecisions).toHaveLength(2);
    const gmSpell = gmDecisions.find(d => d.category === 'spell');
    const gmOffer = gmDecisions.find(d => d.category === 'block');
    expect(gmSpell.needsMyResponse).toBe(true);
    expect(gmSpell.whoActs).toBe('You (GM)');
    expect(gmSpell.statusLabel).toBe('Needs GM approval');
    expect(gmOffer.needsMyResponse).toBe(false);
    expect(gmOffer.whoActs).toBe('Kael');
    expect(gmOffer.statusLabel).toMatch(/Waiting on Kael/);

    const kaelDecisions = derivePendingCombatDecisions({
      roomId: ROOM_ID,
      isGM: false,
      uid: KAEL_UID,
      characterId: 'char-kael',
      spellState: { ownPending: { approval: spellApp, contentHash: 'h1', own: true }, gmPending: {} },
      blockingState: { offers: { 'cmd-1': offer }, ownPending: {} },
      characterTokens: characters,
      creatureTokens: creatures
    });

    expect(kaelDecisions).toHaveLength(2);
    const kaelBlock = kaelDecisions.find(d => d.category === 'block');
    const kaelSpell = kaelDecisions.find(d => d.category === 'spell');
    expect(kaelBlock.needsMyResponse).toBe(true);
    expect(kaelBlock.whoActs).toBe('You');
    expect(kaelBlock.statusLabel).toBe('Needs your block response');
    expect(kaelSpell.needsMyResponse).toBe(false);
    expect(kaelSpell.whoActs).toBe('GM');
    expect(kaelSpell.statusLabel).toBe('Waiting on GM approval');

    // Uninvolved third player (Bram) sees 0 entries
    const bramDecisions = derivePendingCombatDecisions({
      roomId: ROOM_ID,
      isGM: false,
      uid: BRAM_UID,
      characterId: 'char-bram',
      spellState: { ownPending: null, gmPending: { 'spell-1': { approval: spellApp } } },
      blockingState: { offers: { 'cmd-1': offer }, gmOffers: { 'cmd-1': offer }, gmPending: {} },
      characterTokens: characters,
      creatureTokens: creatures
    });
    expect(bramDecisions).toEqual([]);
  });

  test('evaluates A32 attack range and encounter membership validity', () => {
    const offer = makeBlockOffer('cmd-1');
    const { characters, creatures } = makeTokens(275); // 15 ft away vs 10 ft authored range

    const customRange = jest.fn(() => ({
      applicable: true,
      outOfRange: true,
      crossMap: false,
      distanceFeet: 15,
      rangeFeet: 10,
      message: 'Target is 15.0 ft away, outside the authored 10 ft range. Nothing was applied or spent.'
    }));

    const outOfRange = evaluateAttackValidity({
      offer,
      sourceToken: creatures[0],
      targetToken: characters[0],
      combat: { isActive: true, turnOrder: [{ actorRef: branvigRef }, { actorRef: kaelRef }] },
      hasTokenUniverse: true,
      checkAttackRangeFn: customRange
    });
    expect(customRange).toHaveBeenCalled();
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.reasonCode).toBe('target_out_of_range');
    expect(outOfRange.detail).toMatch(/15\.0 ft away/);

    // Target removed from combat turnOrder
    const leftEncounter = evaluateAttackValidity({
      offer,
      sourceToken: creatures[0],
      targetToken: makeTokens(225).characters[0],
      combat: { isActive: true, turnOrder: [{ actorRef: branvigRef }] },
      hasTokenUniverse: true
    });
    expect(leftEncounter.valid).toBe(false);
    expect(leftEncounter.reasonCode).toBe('target_left_encounter');
  });

  test('browser reload restores still-pending actions from server lists and opens existing panels even when collapsed', async () => {
    const spellApp = makeAuthoredSpellApproval('spell-reload-1');
    const offer = makeBlockOffer('cmd-reload-1');

    // Player reload scenario: layer starts collapsed, ownerOpen starts false, stores start empty
    localStorage.setItem('mythrill.actorConsequenceLayer.collapsed', '1');
    resetStores({ isGM: false, uid: KAEL_UID, characterId: 'char-kael', kaelX: 225 });
    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ approval: spellApp, contentHash: 'h1', own: true }], targetProposals: [] };
      }
      if (event === 'actor_block_list') {
        return { success: true, roomId: ROOM_ID, pending: [], offered: [offer], closedOffers: [] };
      }
      if (event === 'actor_blocking_view') {
        return { success: true, ref: kaelRef, declaration: null, contractRevision: 1 };
      }
      return { success: true };
    });

    const onOpenEvent = jest.fn();
    window.addEventListener(OPEN_PENDING_DECISION_EVENT, onOpenEvent);

    render(
      <div className="party-hud-frames">
        <ActorConsequenceLayer>
          <PendingCombatDecisionsHUD />
        </ActorConsequenceLayer>
      </div>
    );

    await waitFor(() => {
      expect(screen.getByTestId('pending-combat-decisions-hud')).toBeInTheDocument();
      expect(screen.getAllByTestId('pcd-item')).toHaveLength(2);
    });

    expect(screen.getByTestId('pcd-action-count')).toHaveTextContent('1 need your response');
    expect(screen.getByText('Feather Slash')).toBeInTheDocument();
    expect(screen.getByText('Shared Cinderbrand Bolt')).toBeInTheDocument();
    expect(useBlockingStore.getState().ownerOpen).toBe(false);

    // Click Open block panel -> expands ActorConsequenceLayer and opens OwnerDialog
    const openBtns = screen.getAllByTestId('pcd-open-btn');
    fireEvent.click(openBtns[0]);
    expect(onOpenEvent).toHaveBeenCalled();
    expect(useBlockingStore.getState().ownerOpen).toBe(true);
    expect(screen.getByRole('button', { name: 'Hide combat adjudication' })).toHaveAttribute('aria-expanded', 'true');

    // Click Open spell status -> opens OwnerPanel for the exact spell
    fireEvent.click(openBtns[1]);
    expect(useSpellConsequenceStore.getState().owner?.spellId).toBe('authored:cinderbrand:1');
    window.removeEventListener(OPEN_PENDING_DECISION_EVENT, onOpenEvent);
  });

  test('GM reload restores spell & block confirmation, expands collapsed layer, and focuses exact existing GM card', async () => {
    const spellApp = makeAuthoredSpellApproval('spell-gm-1');
    const offer = makeBlockOffer('cmd-gm-1');
    const blockEntry = makeBlockPendingEntry('cmd-gm-1', 'block-app-1');

    localStorage.setItem('mythrill.actorConsequenceLayer.collapsed', '1');
    resetStores({ isGM: true, uid: GM_UID, characterId: null, kaelX: 225 });
    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ approval: spellApp, contentHash: 'h1' }], targetProposals: [] };
      }
      if (event === 'actor_block_list') {
        return { success: true, roomId: ROOM_ID, pending: [blockEntry], offered: [offer], closedOffers: [] };
      }
      if (event === 'actor_authored_list') {
        return { success: true, entries: [], creatureSources: [], revision: 1 };
      }
      return { success: true };
    });

    render(
      <div className="party-hud-frames">
        <ActorConsequenceLayer>
          <PendingCombatDecisionsHUD />
          <section className="p9-gm" aria-label="Spell adjudication">
            <article className="p9-gm-card">
              <h4>Kael → Branvig: Shared Cinderbrand Bolt</h4>
              <button type="button">Confirm spell</button>
            </article>
          </section>
          <section className="p12b-gm" aria-label="Creature attack block adjudication">
            <article className="p12-gm-card" aria-label="Pending block roll">
              <h4>Feather Slash: 15 slicing (hit)</h4>
              <button type="button">Confirm and apply</button>
            </article>
          </section>
        </ActorConsequenceLayer>
      </div>
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('pcd-item')).toHaveLength(2);
    });
    expect(screen.getByTestId('pcd-action-count')).toHaveTextContent('2 need your response');

    const openBtns = screen.getAllByTestId('pcd-open-btn');
    // First item sorted is block ('cmd-gm-1'), second is spell ('spell-gm-1')
    fireEvent.click(openBtns[1]);
    expect(screen.getByRole('button', { name: 'Hide combat adjudication' })).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Confirm spell' }));
    });
  });

  test('updates live when attack moves out of range, settles once, or expires on combat end', async () => {
    const spellApp = makeAuthoredSpellApproval('spell-live-1');
    const offer = makeBlockOffer('cmd-live-1');

    resetStores({ isGM: true, uid: GM_UID, characterId: null, kaelX: 225 });
    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ approval: spellApp, contentHash: 'h1' }], targetProposals: [] };
      }
      if (event === 'actor_block_list') {
        return { success: true, roomId: ROOM_ID, pending: [], offered: [offer], closedOffers: [] };
      }
      if (event === 'actor_authored_list') {
        return { success: true, entries: [], creatureSources: [], revision: 1 };
      }
      return { success: true };
    });

    render(
      <div className="party-hud-frames">
        <ActorConsequenceLayer>
          <PendingCombatDecisionsHUD />
        </ActorConsequenceLayer>
      </div>
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('pcd-item')).toHaveLength(2);
    });

    // Move Kael out of 10 ft authored range -> live invalidation banner
    act(() => {
      useCharacterTokenStore.setState({ characterTokens: makeTokens(275).characters });
    });
    expect(screen.getByTestId('pcd-validity-alert')).toHaveTextContent(/15\.0 ft away, outside the authored 10 ft range/);

    // Move Kael back into range -> alert clears
    act(() => {
      useCharacterTokenStore.setState({ characterTokens: makeTokens(225).characters });
    });
    expect(screen.queryByTestId('pcd-validity-alert')).toBeNull();

    // Settle the spell via authoritative receipt -> spell leaves active list and shows Settled notice
    act(() => {
      consumeSpellReceipt({
        success: true,
        status: 'accepted-live',
        receipt: {
          version: 1,
          roomId: ROOM_ID,
          commandId: 'cmd-receipt-1',
          submitterUid: GM_UID,
          acceptedAt: Date.now(),
          authorization: { kind: 'owner-approval-gm', proposalId: 'spell-live-1' },
          source: kaelRef,
          target: branvigRef,
          adjudication: {
            definitionId: 'authored:cinderbrand:1',
            definitionVersionOrHash: 'authored-immediate:v1/abc',
            finalAmount: 8,
            chosenResult: JSON.stringify({
              capability: 'authored-immediate:v1',
              approvalId: 'spell-live-1',
              spellName: 'Shared Cinderbrand Bolt',
              kind: 'damage',
              damageTypes: ['ember'],
              roll: spellApp.roll,
              sourceName: 'Kael',
              targetName: 'Branvig'
            })
          },
          actors: [{ ref: kaelRef }, { ref: branvigRef }]
        }
      });
    });

    await waitFor(() => {
      expect(screen.getAllByTestId('pcd-item')).toHaveLength(1);
    });
    expect(screen.getByTestId('pcd-recent-notice')).toHaveTextContent(/Shared Cinderbrand Bolt.*Settled/);

    // End combat (A33 lifecycle transition) -> refreshes lists & expires remaining offer
    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') return { success: true, roomId: ROOM_ID, pending: [], targetProposals: [] };
      if (event === 'actor_block_list') {
        return {
          success: true,
          roomId: ROOM_ID,
          pending: [],
          offered: [],
          closedOffers: [{ commandId: 'cmd-live-1', code: 'combat_clock_changed', ability: { name: 'Feather Slash' } }]
        };
      }
      return { success: true };
    });

    act(() => {
      useCombatStore.setState({ isInCombat: false, turnOrder: [] });
      useSharedConditionStore.setState({ combat: null });
    });

    await waitFor(() => {
      expect(screen.queryAllByTestId('pcd-item')).toHaveLength(0);
    });
    expect(screen.getAllByTestId('pcd-recent-notice').some(n => /Feather Slash.*Expired \(combat state changed\)/.test(n.textContent))).toBe(true);
  });

  test('explicit refreshSpellApprovals and refreshBlockLists populate ownPending for player reload', async () => {
    const spellApp = makeAuthoredSpellApproval('spell-own-1');
    const offer = makeBlockOffer('cmd-own-1');
    const blockEntry = makeBlockPendingEntry('cmd-own-1', 'block-own-1');
    resetStores({ isGM: false, uid: KAEL_UID, characterId: 'char-kael' });

    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ approval: spellApp, contentHash: 'h1', own: true }], targetProposals: [] };
      }
      if (event === 'actor_block_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ ...blockEntry, own: true }], offered: [offer], closedOffers: [] };
      }
      return { success: true };
    });

    await act(async () => {
      await refreshSpellApprovals();
      await refreshBlockLists();
    });

    expect(useSpellConsequenceStore.getState().ownPending?.approval?.approvalId).toBe('spell-own-1');
    expect(useBlockingStore.getState().ownPending?.['cmd-own-1']?.approval?.approvalId).toBe('block-own-1');
    expect(useBlockingStore.getState().offers?.['cmd-own-1']?.commandId).toBe('cmd-own-1');

    // Consuming block receipt clears both offers and ownPending
    act(() => {
      consumeBlockReceipt({
        success: true,
        receipt: {
          version: 1,
          roomId: ROOM_ID,
          commandId: 'cmd-own-1',
          acceptedAt: Date.now(),
          source: branvigRef,
          target: kaelRef,
          adjudication: {
            definitionId: 'creature-attack-block',
            definitionVersionOrHash: 'p12b-block:v1/creature-attack-block',
            finalAmount: 13,
            chosenResult: JSON.stringify({
              capability: 'p12b-block:v1',
              approvalId: 'block-own-1',
              names: { source: 'Branvig', target: 'Kael' },
              manual: [],
              attack: { ability: { name: 'Feather Slash' }, outcome: 'hit', damageType: 'slicing', proposedDamage: 15, apCost: 1 },
              block: { slot: 'chest', die: 'd8', face: 2, reduction: 2 }
            })
          },
          actors: [
            { ref: branvigRef, finalResources: { ap: { current: 4, max: 5, temp: 0 } } },
            { ref: kaelRef, blocking: null, finalResources: { hp: { current: 27, max: 40, temp: 0 } } }
          ]
        }
      });
    });

    expect(useBlockingStore.getState().offers?.['cmd-own-1']).toBeUndefined();
    expect(useBlockingStore.getState().ownPending?.['cmd-own-1']).toBeUndefined();
  });

  test('B33 two-target allied-PC healing proposal is the ally decision after reload, hidden from uninvolved players, and navigates to its original terms', async () => {
    const tokens = makeTokens();
    const proposal = {
      proposalId: 'proposal-b33-1',
      approvalId: 'approval-b33-1',
      mode: 'voluntary',
      source: 'Ilse',
      sourceHandle: 'src-1',
      target: kaelRef,
      twoTarget: true,
      consent: 'required',
      healing: { formula: '1d6+1', proposedAmount: 5 },
      price: { ap: 1, mana: 2 },
      classPayment: null,
      definitionId: 'authored:ashen-tether:1',
      definitionVersionOrHash: 'authored-two-target:v1/hash',
      termsHash: 'terms-b33-1'
    };
    const spellState = { gmPending: {}, gmStatus: {}, targetProposals: [proposal] };

    const kael = derivePendingCombatDecisions({
      roomId: ROOM_ID, isGM: false, uid: KAEL_UID, characterId: 'char-kael',
      spellState, characterTokens: tokens.characters, creatureTokens: tokens.creatures
    });
    const item = kael.find(d => d.proposalId === 'proposal-b33-1');
    expect(item).toMatchObject({
      title: 'Two-target cast: damage + allied healing',
      actionLabel: 'Review consent terms',
      whoActs: 'You',
      needsMyResponse: true,
      navigation: { panel: 'target-consent', proposalId: 'proposal-b33-1', twoTarget: true }
    });
    expect(item.statusLabel).toMatch(/healing 5/);
    expect(item.statusLabel).toMatch(/accept settles both effects with one payment/i);

    const bram = derivePendingCombatDecisions({
      roomId: ROOM_ID, isGM: false, uid: BRAM_UID, characterId: 'char-bram',
      spellState, characterTokens: tokens.characters, creatureTokens: tokens.creatures
    });
    expect(bram.some(d => d.proposalId === 'proposal-b33-1')).toBe(false);

    const accepted = derivePendingCombatDecisions({
      roomId: ROOM_ID, isGM: false, uid: KAEL_UID, characterId: 'char-kael',
      spellState: { ...spellState, targetProposals: [{ ...proposal, accepted: true }] },
      characterTokens: tokens.characters, creatureTokens: tokens.creatures
    });
    expect(accepted.some(d => d.proposalId === 'proposal-b33-1')).toBe(false);

    document.body.innerHTML = '<details><summary>Stunned notices</summary><section aria-label="Target Stunned notices" data-testid="terms"><div id="p9-target-proposal-proposal-b33-1" data-proposal-id="proposal-b33-1"><h4>Two-target allied-PC consent</h4><button type="button">Accept this two-target cast (exact healing)</button></div></section></details>';
    const events = [];
    const onOpen = event => events.push(event.detail);
    window.addEventListener(OPEN_PENDING_DECISION_EVENT, onOpen);
    try {
      act(() => { openPendingCombatDecision(item); });
      await new Promise(resolve => setTimeout(resolve, 80));
      const details = document.querySelector('details');
      expect(details.open).toBe(true);
      expect(events[0]).toMatchObject({ panel: 'target-consent', targetId: 'spell-target:proposal-b33-1' });
      expect(document.getElementById('p9-target-proposal-proposal-b33-1').classList.contains('pcd-focus-highlight')).toBe(true);
    } finally {
      window.removeEventListener(OPEN_PENDING_DECISION_EVENT, onOpen);
      document.body.innerHTML = '';
    }
  });

  test('resumes gm-spell creature pending decision after reload with empty localStorage and sets creatureOpen + activeCreatureApprovalId', async () => {
    const ashfangRef = {
      kind: 'creature',
      roomId: ROOM_ID,
      mapId: MAP_ID,
      tokenId: 'ashfang-1',
      instanceId: 'inst-ashfang-1'
    };
    const siblingRef = {
      kind: 'creature',
      roomId: ROOM_ID,
      mapId: MAP_ID,
      tokenId: 'ashfang-2',
      instanceId: 'inst-ashfang-2'
    };
    const creatureSpellApproval = {
      version: 1,
      roomId: ROOM_ID,
      approvalId: 'creature-spell-reload-1',
      actionEpoch: 1,
      baseCommitSequence: 1,
      source: ashfangRef,
      target: siblingRef,
      sourceAuthority: { admissionId: 'adm-1', associationHash: 'assoc-1', gmUid: GM_UID },
      spell: {
        definitionId: 'authored:cinder-lance:1:hash1',
        definitionHash: 'authored-immediate:v1/hash1',
        name: 'Cinder Lance',
        kind: 'damage',
        damageTypes: ['ember']
      },
      price: { ap: 2, mana: 3 },
      classPayment: null,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [5] }], constant: 2, total: 7, reading: '1d6+2' }
    };

    localStorage.clear();
    resetStores({ isGM: true, uid: GM_UID, characterId: null, kaelX: 225 });
    useSpellConsequenceStore.setState({ creatureOpen: false, activeCreatureApprovalId: null });
    useCreatureStore.setState({
      creatureTokens: [
        {
          id: 'ashfang-1',
          mapId: MAP_ID,
          name: 'Ashfang Stalker 1',
          position: { x: 125, y: 125 },
          state: { currentHp: 45, maxHp: 45, actorContract: { version: 1, ...ashfangRef } }
        },
        {
          id: 'ashfang-2',
          mapId: MAP_ID,
          name: 'Ashfang Stalker 2',
          position: { x: 225, y: 125 },
          state: { currentHp: 45, maxHp: 45, actorContract: { version: 1, ...siblingRef } }
        }
      ]
    });

    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ approval: creatureSpellApproval, contentHash: 'hc-1' }], targetProposals: [] };
      }
      if (event === 'actor_block_list') return { success: true, roomId: ROOM_ID, pending: [], offered: [], closedOffers: [] };
      if (event === 'actor_authored_list') return { success: true, entries: [], creatureSources: [], revision: 1 };
      return { success: true };
    });

    render(
      <div className="party-hud-frames">
        <ActorConsequenceLayer>
          <PendingCombatDecisionsHUD />
        </ActorConsequenceLayer>
      </div>
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('pcd-item')).toHaveLength(1);
    });
    expect(screen.getByText('Cinder Lance')).toBeInTheDocument();

    const openBtn = screen.getByRole('button', { name: 'Open creature action' });
    fireEvent.click(openBtn);

    expect(useSpellConsequenceStore.getState().creatureOpen).toBe(true);
    expect(useSpellConsequenceStore.getState().activeCreatureApprovalId).toBe('creature-spell-reload-1');
  });

  test('out-of-range detection marks gm-spell and gm-block-accept decisions invalid and disables Confirm and apply in BlockingPanel', async () => {
    const ashfangRef = {
      kind: 'creature',
      roomId: ROOM_ID,
      mapId: MAP_ID,
      tokenId: 'ashfang-1',
      instanceId: 'inst-ashfang-1'
    };
    const siblingRef = {
      kind: 'creature',
      roomId: ROOM_ID,
      mapId: MAP_ID,
      tokenId: 'ashfang-2',
      instanceId: 'inst-ashfang-2'
    };
    const cinderLanceDefId = 'authored:cinder-lance:1:hash-cinder';
    const cinderLanceEntry = {
      definitionRef: { roomId: ROOM_ID, definitionId: 'cinder-lance', definitionVersion: 1, definitionHash: 'hash-cinder' },
      canonicalDefinition: {
        name: 'Cinder Lance',
        targeting: { targetingType: 'single', rangeType: 'ranged', rangeFeet: 30, maxTargets: 1, restriction: 'any' }
      }
    };
    replaceAuthoredRegistry(ROOM_ID, [cinderLanceEntry]);

    const creatureSpellApproval = {
      version: 1,
      roomId: ROOM_ID,
      approvalId: 'creature-spell-range-1',
      actionEpoch: 1,
      baseCommitSequence: 1,
      source: ashfangRef,
      target: siblingRef,
      sourceAuthority: { admissionId: 'adm-1', associationHash: 'assoc-1', gmUid: GM_UID },
      spell: {
        definitionId: cinderLanceDefId,
        definitionHash: 'authored-immediate:v1/hash-cinder',
        name: 'Cinder Lance',
        kind: 'damage',
        damageTypes: ['ember']
      },
      price: { ap: 2, mana: 3 },
      classPayment: null,
      roll: { mode: 'physical', dice: [{ sides: 6, faces: [4] }], constant: 2, total: 6, reading: '1d6+2' }
    };

    const rakingOffer = {
      commandId: 'cmd-raking-1',
      attackHash: 'hash-raking-1',
      attack: {
        capability: 'p12b-attack:v1',
        source: ashfangRef,
        target: kaelRef,
        sourceRevision: 1,
        ability: { id: null, name: 'Raking Claw' },
        roll: { mode: 'physical', dice: '1d8+2', faces: [6] },
        outcome: 'hit',
        damageType: 'slicing',
        proposedDamage: 8,
        apCost: 1,
        rangeFeet: 10
      }
    };
    const rakingPending = {
      approval: {
        version: 1,
        roomId: ROOM_ID,
        approvalId: 'block-raking-1',
        source: ashfangRef,
        target: kaelRef,
        attack: { commandId: 'cmd-raking-1', attackHash: 'hash-raking-1' },
        blocking: { revision: 1, slot: 'offHand', itemId: 'oaken-bulwark', die: 'd8' },
        roll: { mode: 'physical', faces: [3] }
      },
      contentHash: 'block-raking-hash'
    };

    resetStores({ isGM: true, uid: GM_UID, characterId: null, kaelX: 100 });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          ...makeTokens(100).characters[0],
          position: { x: 100, y: 0 }
        }
      ]
    });
    useCreatureStore.setState({
      creatureTokens: [
        {
          id: 'ashfang-1',
          mapId: MAP_ID,
          name: 'Ashfang Stalker 1',
          position: { x: 0, y: 0 },
          state: { currentHp: 45, maxHp: 45, actorContract: { version: 1, ...ashfangRef } }
        },
        {
          id: 'ashfang-2',
          mapId: MAP_ID,
          name: 'Ashfang Stalker 2',
          position: { x: 100, y: 0 },
          state: { currentHp: 45, maxHp: 45, actorContract: { version: 1, ...siblingRef } }
        }
      ]
    });

    requestActorEvent.mockImplementation(async event => {
      if (event === 'actor_spell_list') {
        return { success: true, roomId: ROOM_ID, pending: [{ approval: creatureSpellApproval, contentHash: 'hc-range' }], targetProposals: [] };
      }
      if (event === 'actor_block_list') {
        return { success: true, roomId: ROOM_ID, pending: [rakingPending], offered: [rakingOffer], closedOffers: [] };
      }
      if (event === 'actor_authored_list') return { success: true, entries: [cinderLanceEntry], creatureSources: [], revision: 1 };
      return { success: true };
    });

    render(
      <div className="party-hud-frames">
        <PendingCombatDecisionsHUD />
        <BlockingHost />
      </div>
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('pcd-item')).toHaveLength(2);
      expect(screen.getByRole('button', { name: 'Confirm and apply' })).toBeEnabled();
    });
    expect(screen.queryAllByTestId('pcd-validity-alert')).toHaveLength(0);

    // Move Ashfang Stalker 2 to 50 ft (x=500) and Kael to 20 ft (x=200)
    act(() => {
      useCreatureStore.setState(s => ({
        creatureTokens: s.creatureTokens.map(t => (t.id === 'ashfang-2' ? { ...t, position: { x: 500, y: 0 } } : t))
      }));
      useCharacterTokenStore.setState(s => ({
        characterTokens: s.characterTokens.map(t => (t.id === 'pc-kael' ? { ...t, position: { x: 200, y: 0 } } : t))
      }));
    });

    const derived = derivePendingCombatDecisions({
      roomId: ROOM_ID,
      isGM: true,
      uid: GM_UID,
      spellState: useSpellConsequenceStore.getState(),
      blockingState: useBlockingStore.getState(),
      characterTokens: useCharacterTokenStore.getState().characterTokens,
      creatureTokens: useCreatureStore.getState().creatureTokens,
      gridSize: 50,
      feetPerTile: 5
    });
    const spellDecision = derived.find(d => d.id === 'gm-spell:creature-spell-range-1');
    const blockDecision = derived.find(d => d.id === 'gm-block-pending:block-raking-1');
    expect(spellDecision.validity).toMatchObject({ valid: false, status: 'invalid', reasonCode: 'target_out_of_range', code: 'target_out_of_range' });
    expect(blockDecision.validity).toMatchObject({ valid: false, status: 'invalid', reasonCode: 'target_out_of_range', code: 'target_out_of_range' });

    expect(screen.getAllByTestId('pcd-validity-alert')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Confirm and apply' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Void attack (nothing applied)' })).toBeEnabled();
    expect(screen.getByText(/Out of range: target is 20 ft away \(allowed 10 ft\)/i)).toBeInTheDocument();

    // Move both back within range -> alerts clear and Confirm and apply re-enables
    act(() => {
      useCreatureStore.setState(s => ({
        creatureTokens: s.creatureTokens.map(t => (t.id === 'ashfang-2' ? { ...t, position: { x: 100, y: 0 } } : t))
      }));
      useCharacterTokenStore.setState(s => ({
        characterTokens: s.characterTokens.map(t => (t.id === 'pc-kael' ? { ...t, position: { x: 100, y: 0 } } : t))
      }));
    });
    expect(screen.queryAllByTestId('pcd-validity-alert')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Confirm and apply' })).toBeEnabled();
    replaceAuthoredRegistry(null, []);
  });
});
