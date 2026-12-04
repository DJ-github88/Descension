import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ClassResourceBar from '../ClassResourceBar';
import SpellConsequenceHost from '../SpellConsequencePanel';
import { createTileState } from '../../../data/classes/chaosWeaverRules';
import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useDiceStore from '../../../store/diceStore';
import useAuthStore from '../../../store/authStore';
import useChatStore from '../../../store/chatStore';
import useConditionStore from '../../../store/conditionStore';
import usePartyStore from '../../../store/partyStore';
import useInventoryStore from '../../../store/inventoryStore';
import { registerStore } from '../../../store/storeRegistry';
import * as spellConsequence from '../../../services/spellConsequence';
import { replaceAuthoredRegistry } from '../../../services/authoredAbilityRegistry';
import { definitionFromWizard } from '../../../services/authoredAbility';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';
import { useTriggerOfferStore } from '../../../services/triggerOfferService';
import { usePassiveActivationStore } from '../../../services/passiveActivationService';
import { activatePrivateScope, clearToSignedOut } from '../../../persistence/bootstrapPrivacyGate';
import { createUserScope } from '../../../persistence/scopeModel';
import { loadLatestSpell, retainLatestSpell, spellContext } from '../../../services/spellConsequenceCustody';

jest.setTimeout(20000);

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
  Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
}

const pcRef = {
  kind: 'character',
  roomId: 'room-1',
  mapId: 'm',
  tokenId: 'pc-1',
  instanceId: 'i-pc',
  ownerUid: 'owner-1',
  characterId: 'cw-1'
};

const foeRef = {
  kind: 'creature',
  roomId: 'room-1',
  mapId: 'm',
  tokenId: 'foe-1',
  instanceId: 'i-foe'
};

jest.mock('../../../services/actorConsequenceService', () => {
  const actual = jest.requireActual('../../../services/actorConsequenceService');
  return {
    ...actual,
    refreshActorSnapshot: jest.fn(),
    requestActorEvent: jest.fn(),
    roomResourceProjection: jest.fn()
  };
});

jest.mock('../../../services/triggerOfferService', () => {
  const { create } = require('zustand');
  return {
    useTriggerOfferStore: create(() => ({
      projection: { roomId: 'room-1', viewerRole: 'player', revision: 1, obligations: [], listeners: [] },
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
    primaryPcSources: jest.fn(() => []),
    FOLLOWUP_PREDICATE: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' },
    HEALING_FOLLOWUP_PREDICATE: { occurrence: 'immediate-healing', role: 'source', evidence: 'hpRestored' }
  };
});

jest.mock('../../../services/passiveActivationService', () => {
  const { create } = require('zustand');
  return {
    usePassiveActivationStore: create(() => ({
      projection: { success: true, roomId: 'room-1', viewerRole: 'player', revision: 1, activations: [] },
      loading: false,
      error: null,
      message: ''
    })),
    refreshPassiveLedger: jest.fn(),
    registerPassiveHandlers: jest.fn(() => () => {}),
    activatePassive: jest.fn(),
    revokePassive: jest.fn(),
    primaryPcTargets: jest.fn(() => [])
  };
});

function makeAdmittedEntry(wizardRecord, classId = 'chaos_weaver') {
  const compiled = definitionFromWizard(wizardRecord, { roomId: 'room-1', definitionVersion: 1, classId });
  expect(compiled.ok).toBe(true);
  const hashHex = spellConsequence.sha256Hex('mythrill:authored-outcome:v1\n' + JSON.stringify(compiled.definition));
  const definitionRef = {
    roomId: 'room-1',
    definitionId: compiled.definition.definitionId,
    definitionVersion: 1,
    definitionHash: hashHex
  };
  return {
    definitionRef,
    canonicalDefinition: compiled.definition,
    compilerVersion: 'p14-random-outcome-1',
    descriptor: {
      schemaVersion: 9,
      capabilityId: 'authored-outcome:v1',
      compilerVersion: 'p14-random-outcome-1',
      definitionRef,
      binding: compiled.definition.binding,
      price: { ap: compiled.definition.resourceCost.actionPoints, mana: compiled.definition.resourceCost.mana },
      targeting: compiled.definition.targeting,
      outcomeTable: compiled.definition.outcomeTable,
      executionEnabled: false
    },
    revoked: false,
    creatureOnly: false
  };
}

function chaosDieRecord() {
  const draft = {
    name: 'Wyrd Triplet',
    description: 'd6 branches across damage, healing, and spike damage',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    typeConfig: { school: 'wyrd', icon: 'x', castTimeType: 'IMMEDIATE', tags: [] },
    effectTypes: [],
    effectsMap: {},
    rollableTable: {
      enabled: true,
      name: 'Wyrd Triplet Table',
      description: '',
      resolutionType: 'DICE',
      resolutionConfig: { diceType: 'd6' },
      entries: [
        { id: 'cw-d1', name: 'Wyrd Fracture', range: { min: 1, max: 2 }, effectType: 'damage', effectConfig: { damageFormula: '2d6', damageType: 'wyrd' } },
        { id: 'cw-d2', name: 'Stabilizer Mend', range: { min: 3, max: 4 }, effectType: 'healing', effectConfig: { healingFormula: '8' } },
        { id: 'cw-d3', name: 'Chaos Surge', range: { min: 5, max: 6 }, effectType: 'damage', effectConfig: { damageFormula: '1d8+2', damageType: 'wyrd' } }
      ]
    },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['any'], maxTargets: 1, selectionMethod: 'manual' },
    resourceCost: { actionPoints: 1, mana: 2, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  };
  return {
    ...draft,
    source: 'wizard',
    isCustom: true,
    authoredDefinitionId: 'aaaaaaaa-1111-4111-8111-111111111111',
    authoredDraft: JSON.parse(JSON.stringify(draft)),
    serializedData: JSON.stringify(draft)
  };
}

function chaosTwoCoinRecord() {
  const draft = {
    name: 'Twin Coin Gale',
    description: 'Two fair coins split damage and healing',
    level: 1,
    spellType: 'ACTION',
    resolution: 'COINS',
    typeConfig: { school: 'wyrd', icon: 'x', castTimeType: 'IMMEDIATE', tags: [] },
    effectTypes: [],
    effectsMap: {},
    rollableTable: {
      enabled: true,
      name: 'Twin Coin Table',
      description: '',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount: 2, coinType: 'standard' },
      entries: [
        { id: 'cw-c1', name: 'Double Flare', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '10', damageType: 'wyrd' } },
        { id: 'cw-c2', name: 'Equilibrium Mend', coinPattern: 'Tie', effectType: 'healing', effectConfig: { healingFormula: '6' } },
        { id: 'cw-c3', name: 'Shadow Snap', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'wyrd' } }
      ]
    },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['any'], maxTargets: 1, selectionMethod: 'manual' },
    resourceCost: { actionPoints: 1, mana: 1, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  };
  return {
    ...draft,
    source: 'wizard',
    isCustom: true,
    authoredDefinitionId: 'bbbbbbbb-2222-4222-8222-222222222222',
    authoredDraft: JSON.parse(JSON.stringify(draft)),
    serializedData: JSON.stringify(draft)
  };
}

function foreignArcanoneerRecord() {
  const draft = {
    name: 'Arcanoneer Only Bolt',
    description: 'Should not appear on Chaos Weaver HUD',
    level: 1,
    spellType: 'ACTION',
    resolution: 'DICE',
    typeConfig: { school: 'ember', icon: 'x', castTimeType: 'IMMEDIATE', tags: [] },
    effectTypes: [],
    effectsMap: {},
    rollableTable: {
      enabled: true,
      name: 'Foreign Table',
      description: '',
      resolutionType: 'DICE',
      resolutionConfig: { diceType: 'd6' },
      entries: [
        { id: 'f1', name: 'Low', range: { min: 1, max: 3 }, effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'ember' } },
        { id: 'f2', name: 'High', range: { min: 4, max: 6 }, effectType: 'healing', effectConfig: { healingFormula: '4' } }
      ]
    },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['any'], maxTargets: 1, selectionMethod: 'manual' },
    resourceCost: { actionPoints: 1, mana: 1, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
  };
  return {
    ...draft,
    source: 'wizard',
    isCustom: true,
    authoredDefinitionId: 'cccccccc-3333-4333-8333-333333333333',
    authoredDraft: JSON.parse(JSON.stringify(draft)),
    serializedData: JSON.stringify(draft)
  };
}

function setupOfflineDefaults() {
  localStorage.clear();
  clearToSignedOut();
  jest.restoreAllMocks();
  replaceAuthoredRegistry(null, []);
  useDiceStore.setState({ coinFlip: null, lastCoinFlip: null, cardDraw: null, lastCardDraw: null });
  useAuthStore.setState({ user: null });
  useGameStore.setState({
    isInMultiplayer: false,
    isGMMode: false,
    multiplayerRoom: null,
    multiplayerSocket: null,
    gridSize: 50,
    feetPerTile: 5
  });
  useCharacterStore.setState({
    currentCharacterId: 'cw-1',
    class: 'Chaos Weaver',
    stats: { strength: 10, agility: 10, constitution: 10, intelligence: 14, spirit: 12, charisma: 10 },
    health: { current: 24, max: 30 },
    mana: { current: 10, max: 10 },
    actionPoints: { current: 4, max: 4 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    classResource: null,
    syncResourcesWithMultiplayer: () => {}
  });
  useCharacterTokenStore.setState({ characterTokens: [] });
  useCreatureStore.setState({ creatureTokens: [] });
  useSpellConsequenceStore.setState({
    owner: null,
    ownerStatus: null,
    gmPending: {},
    gmStatus: {},
    targetProposals: [],
    authoredEntries: [],
    authoredRoomId: null,
    draftVersion: 0,
    registryRevision: 0
  });
}

function setupMultiplayerRoom({ apCurrent = 4, manaCurrent = 10, hiddenFromPlayers = false, viewerUid = 'owner-1' } = {}) {
  activatePrivateScope(createUserScope(viewerUid));
  const acs = jest.requireMock('../../../services/actorConsequenceService');
  acs.refreshActorSnapshot.mockResolvedValue({
    success: true,
    roomId: 'room-1',
    actionEpoch: 'epoch-1',
    commitSequence: 5
  });
  acs.roomResourceProjection.mockImplementation(() => ({
    health: { current: 24, max: 30 },
    mana: { current: manaCurrent, max: 10 },
    actionPoints: { current: apCurrent, max: 4 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    roomActorProjection: {
      ref: pcRef,
      revision: 1,
      accountGeneration: 0
    }
  }));
  const tos = jest.requireMock('../../../services/triggerOfferService');
  tos.registerTriggerOfferHandlers.mockImplementation(() => () => {});
  tos.primaryPcSources.mockImplementation(() => []);
  const pas = jest.requireMock('../../../services/passiveActivationService');
  pas.registerPassiveHandlers.mockImplementation(() => () => {});
  pas.primaryPcTargets.mockImplementation(() => []);

  registerStore('gameStore', useGameStore);
  registerStore('characterStore', useCharacterStore);
  registerStore('characterTokenStore', useCharacterTokenStore);
  registerStore('creatureStore', useCreatureStore);
  registerStore('authStore', useAuthStore);
  registerStore('chatStore', useChatStore);
  registerStore('conditionStore', useConditionStore);
  registerStore('partyStore', usePartyStore);
  registerStore('inventoryStore', useInventoryStore);

  useAuthStore.setState({ user: { uid: viewerUid } });
  useGameStore.setState({
    isInMultiplayer: true,
    isGMMode: false,
    multiplayerRoom: { id: 'room-1' },
    multiplayerSocket: { connected: true, emit: jest.fn(), on: jest.fn(), off: jest.fn() },
    gridSize: 50,
    feetPerTile: 5
  });
  useCharacterStore.setState({
    currentCharacterId: 'cw-1',
    class: 'Chaos Weaver',
    actionPoints: { current: apCurrent, max: 4 },
    tempActionPoints: 0,
    mana: { current: manaCurrent, max: 10 },
    tempMana: 0
  });
  useCharacterTokenStore.setState({
    characterTokens: [{
      id: 'pc-1',
      mapId: 'm',
      name: 'Vespera',
      ownerUserId: 'owner-1',
      character: {
        id: 'cw-1',
        name: 'Vespera',
        class: 'Chaos Weaver',
        health: { current: 24, max: 30 },
        mana: { current: manaCurrent, max: 10 },
        actionPoints: { current: apCurrent, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'chaos-weaver-mayhem', current: 2, max: 10 }
      },
      state: {
        hiddenFromPlayers,
        conditions: [],
        actorContract: { version: 1, ...pcRef, revision: 1, primary: true }
      }
    }]
  });
  useCreatureStore.setState({
    creatureTokens: [{
      id: 'foe-1',
      mapId: 'm',
      name: 'Ash Construct',
      state: { currentHp: 25, maxHp: 25, tempHealth: 0, conditions: [], actorContract: { version: 1, ...foeRef, revision: 1 } }
    }]
  });
}

beforeEach(() => {
  setupOfflineDefaults();
});

afterEach(() => {
  try {
    if (loadLatestSpell()) retainLatestSpell(spellContext(), { phase: 'reconciled', draft: null, supersedes: true });
  } catch (_) {}
  cleanup();
});

describe('Chaos Weaver ClassResourceBar & full-turn HUD integration', () => {
  it('renders calm die+coin HUD via ClassResourceBar and preserves Warden max-0 hiding guard', () => {
    const { container: cwContainer } = render(
      <ClassResourceBar characterClass="Chaos Weaver" classResource={{ current: 0, max: 0 }} isOwner />
    );
    expect(cwContainer.querySelector('.cw-calm-bar-svg')).toBeInTheDocument();
    expect(screen.getByText('Mayhem 0')).toBeInTheDocument();
    expect(screen.getByText(/d\? · ±1/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));
    expect(screen.getByText(/No saved 6-tile rehearsal session/)).toBeInTheDocument();

    const { container: wardenContainer } = render(
      <ClassResourceBar characterClass="Warden" classResource={{ current: 0, max: 0 }} />
    );
    expect(wardenContainer.querySelector('.class-resource-wrapper')).toBeNull();
  });

  it('preserves read-only 6-tile rehearsal inside ClassResourceBar menu without ever mutating tiles or calling onClassResourceUpdate', () => {
    const onClassResourceUpdate = jest.fn();
    const resource = {
      current: 0,
      max: 0,
      initialized: true,
      rehearsalValid: true,
      tiles: createTileState(),
      pending: null,
      anomaly: null
    };
    const availableBefore = [...resource.tiles.available];

    render(
      <ClassResourceBar
        characterClass="Chaos Weaver"
        classResource={resource}
        onClassResourceUpdate={onClassResourceUpdate}
        isOwner
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));
    const legacyDisplay = document.querySelector('[data-cw-resource-display="true"]');
    expect(legacyDisplay).toBeTruthy();
    expect(legacyDisplay.textContent).toContain('Available');
    ['S1', 'S2', 'M1', 'M2', 'F1', 'F2'].forEach((tileId) => {
      expect(legacyDisplay.querySelector(`[data-tile-id="${tileId}"]`)).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Inspect tiles' })).toBeDisabled();
    expect(onClassResourceUpdate).not.toHaveBeenCalled();
    expect(resource.tiles.available).toEqual(availableBefore);
  });

  it('renders invalid legacy tile fallback cleanly inside ClassResourceBar menu without repair', () => {
    const invalidTiles = { ...createTileState(), available: ['S1', 'S1', 'M1', 'M2', 'F1', 'F2'] };
    render(
      <ClassResourceBar
        characterClass="Chaos Weaver"
        classResource={{ current: 0, max: 0, initialized: true, rehearsalValid: false, tiles: invalidTiles }}
        isOwner
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));
    const invalidNote = document.querySelector('[data-cw-invalid="true"]');
    expect(invalidNote).toBeTruthy();
    expect(invalidNote.textContent).toMatch(/Tile state invalid/);
  });

  it('conceals hidden Chaos Weaver actor state cleanly via ClassResourceBar for unrelated observers', () => {
    setupMultiplayerRoom({ hiddenFromPlayers: true, viewerUid: 'observer-2' });

    const { container } = render(
      <ClassResourceBar
        characterClass="Chaos Weaver"
        classResource={{ type: 'chaos-weaver-mayhem', mayhem: 4, tiles: createTileState() }}
        isOwner={false}
        ownerUid="owner-1"
        characterId="cw-1"
        tokenId="pc-1"
      />
    );

    expect(screen.getByText('Hidden')).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('Mayhem 4');
    expect(container.innerHTML).not.toContain('S1');
  });

  it('discovers admitted 1d6 and 2 Fair Coins spells in Chaos Weaver menu, casts via routeSpellCast into real SpellConsequencePanel, and approves without local pre-spend', async () => {
    setupMultiplayerRoom({ apCurrent: 4, manaCurrent: 10 });

    const dieEntry = makeAdmittedEntry(chaosDieRecord(), 'chaos_weaver');
    const coinEntry = makeAdmittedEntry(chaosTwoCoinRecord(), 'chaos_weaver');
    const foreignEntry = makeAdmittedEntry(foreignArcanoneerRecord(), 'arcanoneer');
    const roomEntries = [dieEntry, coinEntry, foreignEntry];

    const sentApprovals = [];
    const acs = jest.requireMock('../../../services/actorConsequenceService');
    acs.requestActorEvent.mockImplementation(async (event, payload) => {
      if (event === 'actor_authored_list') {
        return { success: true, entries: roomEntries, revision: 1, creatureSources: [] };
      }
      if (event === 'actor_spell_approve') {
        sentApprovals.push(payload);
        return { success: false, code: 'awaiting_gm', contentHash: 'h-cw' };
      }
      return { success: true };
    });

    const mathSpy = jest.spyOn(Math, 'random');

    render(
      <>
        <ClassResourceBar characterClass="Chaos Weaver" classResource={{ current: 0, max: 0 }} isOwner />
        <SpellConsequenceHost />
      </>
    );

    // Open Chaos Weaver HUD menu -> syncIfStale loads admitted room entries via actor_authored_list
    fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cast Wyrd Triplet' })).toBeInTheDocument();
    });
    expect(acs.requestActorEvent).toHaveBeenCalledWith('actor_authored_list', { roomId: 'room-1' });

    // Verify mechanic badges, AP/Mana cost, branch summaries, and class scoping inside Chaos Weaver HUD menu
    const dialog = screen.getByRole('dialog', { name: 'Chaos Weaver Menu' });
    expect(within(dialog).getByRole('button', { name: 'Cast Wyrd Triplet' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cast Twin Coin Gale' })).toBeInTheDocument();
    expect(within(dialog).queryByText('Arcanoneer Only Bolt')).toBeNull();
    expect(within(dialog).getByText('1d6')).toBeInTheDocument();
    expect(within(dialog).getByText('1 AP · 2 Mana')).toBeInTheDocument();
    expect(within(dialog).getByText('2 Fair Coins')).toBeInTheDocument();
    expect(within(dialog).getByText('1 AP · 1 Mana')).toBeInTheDocument();
    expect(within(dialog).getByText(/Wyrd Fracture/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Equilibrium Mend/)).toBeInTheDocument();

    // 1) Click Cast Wyrd Triplet -> menu closes, zero local pre-spend, OwnerPanel opens
    fireEvent.click(screen.getByRole('button', { name: 'Cast Wyrd Triplet' }));
    expect(screen.queryByRole('dialog', { name: 'Chaos Weaver Menu' })).toBeNull();
    expect(useCharacterStore.getState().actionPoints.current).toBe(4);
    expect(useCharacterStore.getState().mana.current).toBe(10);

    const panel = screen.getByRole('dialog', { name: 'Supported spell cast' });
    expect(within(panel).getByRole('heading', { name: 'Wyrd Triplet' })).toBeInTheDocument();
    expect(within(panel).getByText(/1 AP · 2 mana/)).toBeInTheDocument();
    expect(within(panel).getByText(/Wyrd Fracture/)).toBeInTheDocument();
    expect(within(panel).getByText(/Stabilizer Mend/)).toBeInTheDocument();
    expect(within(panel).getByText(/Chaos Surge/)).toBeInTheDocument();

    // Select target, roll d6 outcome = 2 (Wyrd Fracture: 2d6 wyrd damage), roll 2d6 = [4, 4] = 8, approve
    fireEvent.change(within(panel).getByLabelText(/^Target/), { target: { value: JSON.stringify(foeRef) } });
    mathSpy.mockReturnValue(0.2); // floor(0.2 * 6) + 1 = 2 -> Wyrd Fracture
    fireEvent.click(within(panel).getByRole('button', { name: /Roll 1d6 outcome/i }));
    expect(document.querySelector('.p9-roll-result[role="status"]')?.textContent).toMatch(/d6 = 2 → Branch: Wyrd Fracture \(2d6 wyrd damage\)/);

    mathSpy.mockReturnValue(0.5); // [4, 4] = 8
    fireEvent.click(within(panel).getByRole('button', { name: /Roll 2d6 once/i }));

    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: /Approve price, target and resolved outcome/i }));
    });
    expect(sentApprovals).toHaveLength(1);
    expect(sentApprovals[0].outcome.mechanic).toBe('dice');
    expect(sentApprovals[0].outcome.dice.total).toBe(2);
    expect(sentApprovals[0].chosenBranch.label).toBe('Wyrd Fracture');
    expect(sentApprovals[0].roll.total).toBe(8);
    expect(sentApprovals[0].classPayment).toBeNull();

    // Reset local custody for Turn 2 (2 Fair Coins)
    act(() => {
      localStorage.clear();
      if (loadLatestSpell()) retainLatestSpell(spellContext(), { phase: 'reconciled', draft: null, supersedes: true });
      useSpellConsequenceStore.setState({ owner: null, ownerStatus: null });
    });

    // 2) Open HUD menu, click Cast Twin Coin Gale -> OwnerPanel resolves 2 fair coins -> approves
    fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cast Twin Coin Gale' }));

    const coinPanel = screen.getByRole('dialog', { name: 'Supported spell cast' });
    expect(within(coinPanel).getByRole('heading', { name: 'Twin Coin Gale' })).toBeInTheDocument();
    expect(within(coinPanel).getByText(/1 AP · 1 mana/)).toBeInTheDocument();
    fireEvent.change(within(coinPanel).getByLabelText(/^Target/), { target: { value: JSON.stringify(foeRef) } });

    mathSpy.mockReturnValueOnce(0.1).mockReturnValueOnce(0.9); // heads + tails = Tie (Equilibrium Mend: 6 healing)
    fireEvent.click(within(coinPanel).getByRole('button', { name: /Flip 2 fair coins/i }));
    expect(document.querySelector('.p9-roll-result[role="status"]')?.textContent).toMatch(/2 coins: 1H\/1T \(H, T\) → Branch: Equilibrium Mend \(6 healing\)/);

    await act(async () => {
      fireEvent.click(within(coinPanel).getByRole('button', { name: /Approve price, target and resolved outcome/i }));
    });
    expect(sentApprovals).toHaveLength(2);
    expect(sentApprovals[1].outcome.mechanic).toBe('coin');
    expect(sentApprovals[1].outcome.coin).toEqual({
      count: 2,
      coinType: 'standard',
      flips: ['heads', 'tails'],
      heads: 1,
      tails: 1
    });
    expect(sentApprovals[1].chosenBranch.label).toBe('Equilibrium Mend');
    expect(sentApprovals[1].roll).toEqual({ mode: 'deterministic', dice: [], constant: 6, total: 6, reading: '6' });
    expect(sentApprovals[1].classPayment).toBeNull();
  });

  it('shows exact AP/Mana blocker and disables Cast in Chaos Weaver HUD menu when pools are insufficient', async () => {
    setupMultiplayerRoom({ apCurrent: 0, manaCurrent: 10 });
    const dieEntry = makeAdmittedEntry(chaosDieRecord(), 'chaos_weaver');
    replaceAuthoredRegistry('room-1', [dieEntry]);
    useSpellConsequenceStore.setState({ authoredEntries: [dieEntry], authoredRoomId: 'room-1' });

    render(<ClassResourceBar characterClass="Chaos Weaver" classResource={{ current: 0, max: 0 }} isOwner />);
    fireEvent.click(screen.getByRole('button', { name: /Chaos Weaver.*open menu/i }));

    const castBtn = screen.getByRole('button', { name: 'Cast Wyrd Triplet' });
    expect(castBtn).toBeDisabled();
    expect(screen.getByText(/Need 1 AP \(have 0\)/)).toBeInTheDocument();
  });

  it('useGameStore.getState().takeShortRest() preserves Chaos Weaver classResource untouched', () => {
    registerStore('gameStore', useGameStore);
    registerStore('characterStore', useCharacterStore);
    registerStore('partyStore', usePartyStore);
    registerStore('conditionStore', useConditionStore);

    const tileResource = {
      type: 'chaos-weaver-tiles',
      initialized: true,
      rehearsalValid: true,
      tiles: {
        ...createTileState(),
        available: ['S1', 'M1', 'F1'],
        committed: [],
        bound: [],
        spent: ['S2', 'M2', 'F2']
      },
      pending: null,
      anomaly: null,
      current: 3,
      max: 6
    };
    const tileSnapshot = JSON.stringify(tileResource);

    usePartyStore.setState({ partyMembers: [] });
    useCharacterStore.setState({
      currentCharacterId: 'cw-1',
      class: 'Chaos Weaver',
      stats: { spirit: 14 },
      health: { current: 10, max: 30 },
      mana: { current: 4, max: 10 },
      actionPoints: { current: 1, max: 4 },
      classResource: JSON.parse(tileSnapshot),
      syncResourcesWithMultiplayer: jest.fn()
    });

    act(() => {
      useGameStore.getState().takeShortRest();
    });
    expect(JSON.stringify(useCharacterStore.getState().classResource)).toBe(tileSnapshot);

    const mayhemResource = {
      type: 'chaos-weaver-mayhem',
      current: 4,
      max: 10,
      mayhem: 4
    };
    const mayhemSnapshot = JSON.stringify(mayhemResource);
    useCharacterStore.setState({ classResource: JSON.parse(mayhemSnapshot) });

    act(() => {
      useGameStore.getState().takeShortRest();
    });
    expect(JSON.stringify(useCharacterStore.getState().classResource)).toBe(mayhemSnapshot);
  });
});
