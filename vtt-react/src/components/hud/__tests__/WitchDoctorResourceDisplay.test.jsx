import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import WitchDoctorResourceDisplay from '../WitchDoctorResourceDisplay';
import ClassResourceBar from '../ClassResourceBar';
import SpellConsequenceHost from '../SpellConsequencePanel';
import { CANONICAL_VISUAL_TYPES } from '../useCommittedRoomResource';
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useInventoryStore from '../../../store/inventoryStore';
import useDiceStore from '../../../store/diceStore';
import useChatStore from '../../../store/chatStore';
import useConditionStore from '../../../store/conditionStore';
import { getStore, registerStore } from '../../../store/storeRegistry';
import { selectOwnerAttachment } from '../../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../../services/authoredAbilityRegistry';
import {
  useSpellConsequenceStore,
  consumeSpellReceipt
} from '../../../services/spellConsequenceService';
import { actionId, definitionFromWizard, OUTCOME_CAPABILITY } from '../../../services/authoredAbility';
import * as spellConsequence from '../../../services/spellConsequence';
import { activatePrivateScope, clearToSignedOut } from '../../../persistence/bootstrapPrivacyGate';
import { createUserScope } from '../../../persistence/scopeModel';
import { loadLatestSpell, retainLatestSpell, spellContext } from '../../../services/spellConsequenceCustody';

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
  Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
}

jest.mock('../../../services/actorConsequenceService', () => {
  const actual = jest.requireActual('../../../services/actorConsequenceService');
  return {
    ...actual,
    refreshActorSnapshot: jest.fn(),
    requestActorEvent: jest.fn()
  };
});

jest.mock('../../../services/triggerOfferService', () => {
  const { create } = require('zustand');
  return {
    useTriggerOfferStore: create(() => ({
      projection: { roomId: 'room-wd', viewerRole: 'player', revision: 1, obligations: [], listeners: [] },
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
      projection: { success: true, roomId: 'room-wd', viewerRole: 'player', revision: 1, activations: [] },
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

jest.mock('../../../services/placedEffectService', () => {
  const { create } = require('zustand');
  return {
    FAMILIES: ['placed', 'trap', 'inscription', 'totem'],
    usePlacedEffectStore: create(() => ({
      projection: { success: true, roomId: 'room-wd', viewerRole: 'player', revision: 1, effects: [] },
      loading: false,
      error: null,
      message: '',
      placementDraft: null
    })),
    refreshPlacedEffects: jest.fn(),
    registerPlacedEffectHandlers: jest.fn(() => () => {}),
    resetPlacedEffects: jest.fn(),
    startMapPlacement: jest.fn(),
    cancelMapPlacement: jest.fn(),
    disarmPlacedEffect: jest.fn(),
    removePlacedEffect: jest.fn(),
    primaryPcOwners: jest.fn(() => [])
  };
});

function makeThreeCoinAdmittedEntry(roomId = 'room-wd') {
  const draft = {
    name: 'Ember Petition',
    description: 'Three fair coins petitioning ember spirit damage.',
    level: 1,
    spellType: 'ACTION',
    resolution: 'COINS',
    typeConfig: { school: 'ember', icon: 'spell_fire_flamebolt', castTimeType: 'IMMEDIATE', tags: ['outcome', 'witch_doctor'] },
    effectTypes: [],
    effectsMap: {},
    rollableTable: {
      enabled: true,
      name: 'Ember Petition Coins',
      description: '3 fair coins',
      resolutionType: 'COINS',
      resolutionConfig: { coinCount: 3, coinType: 'standard' },
      entries: [
        { id: 'b0', name: 'All Tails (Fizzle)', coinPattern: 'All Tails', effectType: 'damage', effectConfig: { damageFormula: '0', damageType: 'ember' } },
        { id: 'b1', name: 'One Head Spark', coinPattern: 'Exactly 1 Heads', effectType: 'damage', effectConfig: { damageFormula: '1d6', damageType: 'ember' } },
        { id: 'b2', name: 'Two Heads Surge', coinPattern: 'Exactly 2 Heads', effectType: 'damage', effectConfig: { damageFormula: '2d6', damageType: 'ember' } },
        { id: 'b3', name: 'Three Heads Pyre', coinPattern: 'All Heads', effectType: 'damage', effectConfig: { damageFormula: '3d6', damageType: 'ember' } }
      ]
    },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['any'], maxTargets: 1, selectionMethod: 'manual' },
    resourceCost: { actionPoints: 1, mana: 3, components: [] },
    durationConfig: { durationType: 'instant' },
    cooldownConfig: { cooldownType: 'none', cooldownValue: 0 },
    tags: ['outcome', 'witch_doctor']
  };
  const record = {
    ...draft,
    source: 'wizard',
    isCustom: true,
    authoredDefinitionId: '11111111-1111-4111-8111-111111111111',
    authoredDraft: JSON.parse(JSON.stringify(draft)),
    serializedData: JSON.stringify(draft)
  };
  const compiled = definitionFromWizard(record, { roomId, definitionVersion: 1, classId: 'witch_doctor' });
  expect(compiled.ok).toBe(true);
  const hashHex = spellConsequence.sha256Hex(`${OUTCOME_CAPABILITY}\n${JSON.stringify(compiled.definition)}`);
  const definitionRef = {
    roomId,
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
      capabilityId: OUTCOME_CAPABILITY,
      compilerVersion: 'p14-random-outcome-1',
      definitionRef,
      binding: compiled.definition.binding,
      price: { ap: 1, mana: 3 },
      targeting: compiled.definition.targeting,
      outcomeTable: compiled.definition.outcomeTable,
      executionEnabled: false
    },
    revoked: false,
    creatureOnly: false
  };
}

describe('WitchDoctorResourceDisplay (Witch Doctor Juju & 3-Fair-Coin Invocation)', () => {
  const originalGame = {
    isInMultiplayer: useGameStore.getState().isInMultiplayer,
    multiplayerRoom: useGameStore.getState().multiplayerRoom,
    isGMMode: useGameStore.getState().isGMMode,
    multiplayerSocket: useGameStore.getState().multiplayerSocket
  };
  const originalAuth = { user: useAuthStore.getState().user };
  const originalChar = {
    currentCharacterId: useCharacterStore.getState().currentCharacterId,
    class: useCharacterStore.getState().class,
    actionPoints: useCharacterStore.getState().actionPoints,
    mana: useCharacterStore.getState().mana,
    tempActionPoints: useCharacterStore.getState().tempActionPoints,
    tempMana: useCharacterStore.getState().tempMana,
    classResource: useCharacterStore.getState().classResource
  };
  const originalTokens = { characterTokens: useCharacterTokenStore.getState().characterTokens };
  const originalCreatures = { creatureTokens: useCreatureStore.getState().creatureTokens };

  beforeEach(() => {
    localStorage.clear();
    clearToSignedOut();
    jest.restoreAllMocks();
    const acs = jest.requireMock('../../../services/actorConsequenceService');
    acs.refreshActorSnapshot.mockResolvedValue({
      success: true,
      roomId: 'room-wd',
      actionEpoch: 'epoch-wd',
      commitSequence: 1
    });
    acs.requestActorEvent.mockResolvedValue({ success: true });
    act(() => {
      useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null, isGMMode: false });
      useAuthStore.setState({ user: null });
      useCharacterTokenStore.setState({ characterTokens: [] });
      useCreatureStore.setState({ creatureTokens: [] });
      useDiceStore.setState({ coinFlip: null, lastCoinFlip: null, cardDraw: null, lastCardDraw: null });
      useSpellConsequenceStore.setState({
        owner: null,
        ownerStatus: null,
        gmPending: {},
        gmStatus: {},
        authoredEntries: [],
        authoredRoomId: null,
        registryRevision: 0
      });
    });
  });

  afterEach(() => {
    try {
      if (loadLatestSpell()) retainLatestSpell(spellContext(), { phase: 'reconciled', draft: null, supersedes: true });
    } catch (_) { /* noop */ }
    cleanup();
    replaceAuthoredRegistry(null, []);
    act(() => {
      useSpellConsequenceStore.setState({
        owner: null,
        ownerStatus: null,
        gmPending: {},
        gmStatus: {},
        authoredEntries: [],
        authoredRoomId: null,
        registryRevision: 0
      });
      useGameStore.setState(originalGame);
      useAuthStore.setState(originalAuth);
      useCharacterStore.setState(originalChar);
      useCharacterTokenStore.setState(originalTokens);
      useCreatureStore.setState(originalCreatures);
    });
  });

  it('renders calm Juju SVG with 4 carved vessels, 1 dashed 5th talent vessel, and stamped fair-coin glyph', () => {
    const { container, rerender } = render(
      <WitchDoctorResourceDisplay resource={{ juju: 2 }} isOwner={true} />
    );

    const region = screen.getByRole('region', { name: 'Witch Doctor Juju Pool' });
    expect(region).toHaveAttribute('data-witchdoctor-juju', '2');
    expect(region).toHaveAttribute('data-witchdoctor-max-juju', '4');
    expect(region).toHaveAttribute('data-witchdoctor-fifth-slot', 'false');
    expect(screen.getByText('2/4 Juju')).toBeInTheDocument();

    const svg = container.querySelector('svg[data-witchdoctor-svg="true"]');
    expect(svg).toBeInTheDocument();
    expect(svg.querySelector('filter')).toBeNull();
    expect(svg.querySelectorAll('[data-witchdoctor-vessel]')).toHaveLength(5);
    expect(svg.querySelector('[data-witchdoctor-vessel="1"]')).toHaveAttribute('data-vessel-state', 'lit');
    expect(svg.querySelector('[data-witchdoctor-vessel="2"]')).toHaveAttribute('data-vessel-state', 'lit');
    expect(svg.querySelector('[data-witchdoctor-vessel="3"]')).toHaveAttribute('data-vessel-state', 'unlit');
    expect(svg.querySelector('[data-witchdoctor-vessel="4"]')).toHaveAttribute('data-vessel-state', 'unlit');
    const fifthVessel = svg.querySelector('[data-witchdoctor-vessel="5"]');
    expect(fifthVessel).toHaveAttribute('data-vessel-state', 'locked-talent');
    expect(fifthVessel.querySelector('circle')).toHaveAttribute('stroke-dasharray', '2.5 2');
    expect(svg.querySelector('[data-witchdoctor-coin-glyph="true"]')).toBeInTheDocument();
    expect(svg.textContent).toContain('50/50');
    expect(svg.textContent).toContain('COINS');

    // Unlocking 5th talent slot expands capacity to 5
    rerender(<WitchDoctorResourceDisplay resource={{ juju: 5, hasFifthSlot: true }} isOwner={true} />);
    expect(region).toHaveAttribute('data-witchdoctor-juju', '5');
    expect(region).toHaveAttribute('data-witchdoctor-max-juju', '5');
    expect(region).toHaveAttribute('data-witchdoctor-fifth-slot', 'true');
    expect(screen.getByText('5/5 Juju')).toBeInTheDocument();
    expect(svg.querySelector('[data-witchdoctor-vessel="5"]')).toHaveAttribute('data-vessel-state', 'lit');
  });

  it('shows ClassTip on hover, focus, and ? button, and restores focus to trigger on Escape from portal menu', () => {
    render(<WitchDoctorResourceDisplay resource={{ juju: 3 }} isOwner={true} />);

    const trigger = screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i });
    const infoBtn = screen.getByRole('button', { name: /Witch Doctor Juju Pool info/i });

    // Hover shows ClassTip portal
    fireEvent.mouseEnter(trigger);
    let tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Witch Doctor Juju Pool');
    expect(tip).toHaveTextContent('How it works');
    expect(tip).toHaveTextContent('Available Juju: 3/4');
    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // Focus shows ClassTip portal; blur hides it
    fireEvent.focus(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.blur(trigger);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // '?' info button pins/unpins ClassTip
    fireEvent.click(infoBtn);
    expect(infoBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.click(infoBtn);
    expect(infoBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // Clicking trigger opens portal dialog; Escape closes and restores focus to trigger
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    expect(menu).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Juju & Spirit Coins Menu/i })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('supports offline Juju calibration (-1/+1/5th Slot) solo and disables it cleanly in multiplayer', () => {
    const onUpdate = jest.fn();
    const { rerender } = render(
      <WitchDoctorResourceDisplay resource={{ type: 'juju', juju: 1 }} isOwner={true} onClassResourceUpdate={onUpdate} />
    );

    fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
    let menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    const plusBtn = within(menu).getByRole('button', { name: 'Offline +1 Juju' });
    const minusBtn = within(menu).getByRole('button', { name: 'Offline -1 Juju' });
    const fifthBtn = within(menu).getByRole('button', { name: '5th Slot' });

    expect(plusBtn).toBeEnabled();
    expect(minusBtn).toBeEnabled();
    expect(fifthBtn).toBeEnabled();

    const region = screen.getByRole('region', { name: 'Witch Doctor Juju Pool' });
    fireEvent.click(plusBtn);
    expect(onUpdate).toHaveBeenCalledWith('juju', 2);
    expect(within(region).getByText('2/4 Juju')).toBeInTheDocument();

    fireEvent.click(fifthBtn);
    expect(onUpdate).toHaveBeenCalledWith('hasFifthSlot', true);
    expect(within(region).getByText('2/5 Juju')).toBeInTheDocument();

    fireEvent.click(minusBtn);
    expect(onUpdate).toHaveBeenCalledWith('juju', 1);

    // Multiplayer disables offline calibration cleanly
    act(() => {
      useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-wd' }, isGMMode: false });
    });
    rerender(<WitchDoctorResourceDisplay resource={{ type: 'juju', juju: 1 }} isOwner={true} onClassResourceUpdate={onUpdate} />);
    menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    expect(within(menu).getByRole('button', { name: 'Offline +1 Juju' })).toBeDisabled();
    expect(within(menu).getByRole('button', { name: 'Offline -1 Juju' })).toBeDisabled();
    expect(within(menu).getByRole('button', { name: '5th Slot' })).toBeDisabled();
    expect(within(menu).getByText(/Offline calibration is disabled in multiplayer/i)).toBeInTheDocument();
  });

  it('enforces hidden token guard and routes via ClassResourceBar for both Witch Doctor and WitchDoctor slugs', () => {
    act(() => {
      useAuthStore.setState({ user: { uid: 'viewer-2' } });
      useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-1' }, isGMMode: false });
      useCharacterTokenStore.setState({
        characterTokens: [{
          id: 'tok-wd',
          name: 'Mirela',
          ownerUserId: 'owner-1',
          character: {
            id: 'char-wd',
            name: 'Mirela',
            class: 'Witch Doctor',
            classResource: {
              type: 'bog_tallow',
              current: 65,
              max: 100,
              juju: 3,
              preparedSpirits: [{ id: 'ember_petition', name: 'Ember Petition', requiredJuju: 3 }]
            }
          },
          state: {
            hiddenFromPlayers: true,
            actorContract: {
              version: 1,
              primary: true,
              kind: 'character',
              roomId: 'room-1',
              tokenId: 'tok-wd',
              instanceId: 'inst-wd',
              ownerUid: 'owner-1',
              characterId: 'char-wd',
              revision: 1
            }
          }
        }]
      });
    });

    const { container } = render(
      <WitchDoctorResourceDisplay ownerUid="owner-1" characterId="char-wd" isOwner={false} />
    );
    const region = screen.getByRole('region', { name: 'Witch Doctor Juju Pool' });
    expect(region).toHaveAttribute('data-witchdoctor-hidden', 'true');
    expect(region).toHaveAttribute('data-witchdoctor-juju', '0');
    expect(region).not.toHaveAttribute('data-witchdoctor-legacy-tallow');
    expect(screen.getByText('Hidden')).toBeInTheDocument();
    expect(container.querySelector('[data-witchdoctor-vessel="1"]')).toHaveAttribute('data-vessel-state', 'concealed');

    fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
    const menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    expect(within(menu).getByText(/Token is hidden from players — Juju pool is withheld/i)).toBeInTheDocument();
    expect(menu.textContent).not.toMatch(/Ember Petition|65|bog_tallow/);

    cleanup();
    act(() => {
      useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null });
      useCharacterTokenStore.setState({ characterTokens: [] });
    });
    render(<ClassResourceBar characterClass="WitchDoctor" classResource={{ current: 0, max: 0 }} isOwner={true} />);
    expect(screen.getByRole('region', { name: 'Witch Doctor Juju Pool' })).toBeInTheDocument();
  });

  it('fixes the WD-JUJU-3 loadout citation and surfaces actionable insufficient vs sufficient Juju feedback', () => {
    const { rerender } = render(
      <WitchDoctorResourceDisplay resource={{ juju: 2 }} isOwner={true} />
    );

    fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
    const menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    expect(within(menu).getAllByText(/3-spirit loadout provisional · WD-JUJU-3/i).length).toBeGreaterThanOrEqual(1);
    expect(within(menu).queryByText(/3-spirit loadout provisional · WD-JUJU-4/i)).not.toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: /Spend 1 Juju — Reliable Enhancement/i })).toBeDisabled();
    expect(within(menu).getAllByText('Awaiting WD-JUJU-1..WD-JUJU-4').length).toBe(2);

    fireEvent.click(within(menu).getByRole('button', { name: '3 Coins' }));
    const commitFeedback = menu.querySelector('[data-witchdoctor-commit-eligibility]');
    expect(commitFeedback).toHaveAttribute('data-witchdoctor-commit-eligibility', 'insufficient');
    expect(commitFeedback).toHaveTextContent('Insufficient Juju — have 2/4, need 3 Juju.');

    rerender(<WitchDoctorResourceDisplay resource={{ juju: 0 }} isOwner={true} />);
    const reliableFeedback = menu.querySelector('[data-witchdoctor-reliable-eligibility]');
    expect(reliableFeedback).toHaveAttribute('data-witchdoctor-reliable-eligibility', 'insufficient');
    expect(reliableFeedback).toHaveTextContent('Insufficient Juju — have 0/4, need 1 Juju.');

    rerender(<WitchDoctorResourceDisplay resource={{ juju: 3 }} isOwner={true} />);
    expect(menu.querySelector('[data-witchdoctor-commit-eligibility]')).toHaveAttribute('data-witchdoctor-commit-eligibility', 'sufficient');
    expect(menu.querySelector('[data-witchdoctor-commit-eligibility]')).toHaveTextContent('Juju available (3/4 for 3 fair coins).');
  });

  it('displays prepared spirits with required Juju to owner/GM while sealing details from unrelated observers', () => {
    const spirits = [
      { id: 'ember_petition', name: 'Ember Petition', requiredJuju: 3, category: 'immediate-effect' },
      { id: 'mire_ward', name: 'Mire Ward', requiredJuju: 2, category: 'persistent-effect' }
    ];

    act(() => {
      useAuthStore.setState({ user: { uid: 'owner-wd' } });
      useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-1' }, isGMMode: false });
    });

    const { rerender } = render(
      <WitchDoctorResourceDisplay resource={{ juju: 3, preparedSpirits: spirits }} isOwner={true} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
    let menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    let preparedEl = menu.querySelector('[data-witchdoctor-prepared-spirits]');
    expect(preparedEl).toHaveAttribute('data-witchdoctor-prepared-spirits', 'visible');
    expect(preparedEl).toHaveTextContent('Ember Petition (3 Juju)');
    expect(preparedEl).toHaveTextContent('Mire Ward (2 Juju)');

    // Unrelated multiplayer observer sees sealed count only (no spirit names)
    act(() => {
      useAuthStore.setState({ user: { uid: 'observer-1' } });
      useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-1' }, isGMMode: false });
    });
    rerender(<WitchDoctorResourceDisplay resource={{ juju: 3, preparedSpirits: spirits }} isOwner={false} />);
    menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    preparedEl = menu.querySelector('[data-witchdoctor-prepared-spirits]');
    expect(preparedEl).toHaveAttribute('data-witchdoctor-prepared-spirits', 'sealed');
    expect(preparedEl).toHaveTextContent('Prepared spirits: 2 sealed (owner & GM only).');
    expect(menu.textContent).not.toMatch(/Ember Petition|Mire Ward/);

    // GM sees prepared spirits
    act(() => {
      useGameStore.setState({ isGMMode: true });
    });
    rerender(<WitchDoctorResourceDisplay resource={{ juju: 3, preparedSpirits: spirits }} isOwner={false} />);
    menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    preparedEl = menu.querySelector('[data-witchdoctor-prepared-spirits]');
    expect(preparedEl).toHaveAttribute('data-witchdoctor-prepared-spirits', 'visible');
    expect(preparedEl).toHaveTextContent('Ember Petition (3 Juju)');

    // Standalone non-owner observer (even outside multiplayer) still seals prepared spirits
    act(() => {
      useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null, isGMMode: false });
    });
    rerender(<WitchDoctorResourceDisplay resource={{ juju: 3, preparedSpirits: spirits }} isOwner={false} />);
    menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    preparedEl = menu.querySelector('[data-witchdoctor-prepared-spirits]');
    expect(preparedEl).toHaveAttribute('data-witchdoctor-prepared-spirits', 'sealed');
    expect(preparedEl).toHaveTextContent('Prepared spirits: 2 sealed (owner & GM only).');
    expect(menu.textContent).not.toMatch(/Ember Petition|Mire Ward/);
  });

  it('routes canonical juju, witch-doctor-juju, and witch_doctor slugs via ClassResourceBar and preserves bog_tallow read-only', () => {
    expect(CANONICAL_VISUAL_TYPES.has('juju')).toBe(true);
    expect(CANONICAL_VISUAL_TYPES.has('witch-doctor-juju')).toBe(true);

    render(<ClassResourceBar characterClass="Witch Doctor" classResource={{ type: 'juju', juju: 3 }} isOwner={true} />);
    expect(screen.getByRole('region', { name: 'Witch Doctor Juju Pool' })).toHaveAttribute('data-witchdoctor-juju', '3');

    cleanup();
    render(<ClassResourceBar characterClass="witch_doctor" classResource={{ type: 'witch-doctor-juju', juju: 4 }} isOwner={true} />);
    expect(screen.getByRole('region', { name: 'Witch Doctor Juju Pool' })).toHaveAttribute('data-witchdoctor-juju', '4');

    cleanup();
    const legacyInput = { type: 'bog_tallow', current: 65, max: 100 };
    const snapshotBefore = JSON.stringify(legacyInput);
    render(<ClassResourceBar characterClass="Witch Doctor" classResource={legacyInput} isOwner={true} />);
    const legacyRegion = screen.getByRole('region', { name: 'Witch Doctor Juju Pool' });
    expect(legacyRegion).toHaveAttribute('data-witchdoctor-juju', '0');
    expect(legacyRegion).toHaveAttribute('data-witchdoctor-legacy-tallow', '65');

    fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
    const menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
    const disclosure = menu.querySelector('[data-witchdoctor-legacy-disclosure="true"]');
    expect(disclosure).toHaveTextContent(/Saved legacy bog_tallow count \(65\/100\) preserved read-only — superseded by Juju/i);
    expect(JSON.stringify(legacyInput)).toBe(snapshotBefore);
  });

  it('executes full routeSpellCast -> SpellConsequencePanel 3-coin flip turn, enforces AP/observer checks, and never pre-spends', async () => {
    activatePrivateScope(createUserScope('owner-wd'));
    const admittedEntry = makeThreeCoinAdmittedEntry('room-wd');
    const defId = actionId(admittedEntry.definitionRef);

    const pcRef = {
      kind: 'character',
      roomId: 'room-wd',
      mapId: 'default',
      tokenId: 'tok-wd-1',
      instanceId: 'inst-wd-1',
      ownerUid: 'owner-wd',
      characterId: 'char-wd'
    };
    const foeRef = {
      kind: 'creature',
      roomId: 'room-wd',
      mapId: 'default',
      tokenId: 'foe-1',
      instanceId: 'inst-foe-1'
    };

    const makeWdToken = (apCurrent) => ({
      id: 'tok-wd-1',
      name: 'Mirela',
      mapId: 'default',
      ownerUserId: 'owner-wd',
      isPlayerToken: true,
      character: {
        id: 'char-wd',
        name: 'Mirela',
        class: 'Witch Doctor',
        health: { current: 24, max: 30 },
        actionPoints: { current: apCurrent, max: 3 },
        mana: { current: 10, max: 10 },
        tempHealth: 0,
        tempActionPoints: 0,
        tempMana: 0,
        classResource: { type: 'juju', juju: 3 }
      },
      state: {
        conditions: [],
        actorContract: { version: 1, primary: true, ...pcRef, revision: 1 }
      }
    });

    const storeEntries = [
      ['gameStore', useGameStore],
      ['authStore', useAuthStore],
      ['characterStore', useCharacterStore],
      ['characterTokenStore', useCharacterTokenStore],
      ['creatureStore', useCreatureStore],
      ['inventoryStore', useInventoryStore],
      ['chatStore', useChatStore],
      ['conditionStore', useConditionStore]
    ];
    const priorStores = storeEntries.map(([k]) => [k, getStore(k)]);
    storeEntries.forEach(([k, s]) => registerStore(k, s));

    const acs = jest.requireMock('../../../services/actorConsequenceService');
    const sentApprovals = [];
    acs.requestActorEvent.mockImplementation(async (event, payload) => {
      if (event === 'actor_spell_approve') {
        sentApprovals.push(payload);
        return { success: false, code: 'awaiting_gm', contentHash: 'h-wd-3coin' };
      }
      return { success: true };
    });

    const coinSpy = jest.spyOn(useDiceStore.getState(), 'startCoinFlip');
    const cardSpy = jest.spyOn(useDiceStore.getState(), 'startCardDraw');
    const mathSpy = jest.spyOn(Math, 'random');

    try {
      act(() => {
        useAuthStore.setState({ user: { uid: 'owner-wd' } });
        useGameStore.setState({
          isInMultiplayer: true,
          multiplayerRoom: { id: 'room-wd' },
          isGMMode: false,
          multiplayerSocket: { connected: true, emit: jest.fn(), on: jest.fn(), off: jest.fn() },
          gridSize: 50,
          feetPerTile: 5
        });
        useCharacterStore.setState({
          currentCharacterId: 'char-wd',
          class: 'Witch Doctor',
          actionPoints: { current: 3, max: 3 },
          mana: { current: 10, max: 10 },
          tempActionPoints: 0,
          tempMana: 0
        });
        useCharacterTokenStore.setState({ characterTokens: [makeWdToken(3)] });
        useCreatureStore.setState({
          creatureTokens: [{
            id: 'foe-1',
            mapId: 'default',
            name: 'Bog Stalker',
            state: {
              currentHp: 30,
              maxHp: 40,
              tempHealth: 4,
              conditions: [],
              actorContract: { version: 1, ...foeRef, revision: 1 }
            }
          }]
        });
        replaceAuthoredRegistry('room-wd', [admittedEntry]);
        useSpellConsequenceStore.setState({
          owner: null,
          authoredEntries: [admittedEntry],
          authoredRoomId: 'room-wd',
          registryRevision: 1
        });
        selectOwnerAttachment(makeWdToken(3).state.actorContract);
      });

      const { rerender } = render(
        <>
          <WitchDoctorResourceDisplay ownerUid="owner-wd" characterId="char-wd" isOwner={true} />
          <SpellConsequenceHost />
        </>
      );
      await act(async () => {
        await Promise.resolve();
      });

      // Launch from Witch Doctor menu
      fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
      let menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
      const invokeBtn = within(menu).getByRole('button', { name: /Invoke Ember Petition \(3 Fair Coins\)/i });
      expect(invokeBtn).toBeEnabled();

      fireEvent.click(invokeBtn);
      expect(screen.queryByRole('dialog', { name: /Juju & Spirit Coins Menu/i })).not.toBeInTheDocument();
      expect(useSpellConsequenceStore.getState().owner).toEqual(
        expect.objectContaining({
          spellId: defId,
          origin: { producer: 'witch-doctor-hud', slotIndex: null }
        })
      );
      // Zero local AP/Mana pre-spend on launch
      expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(3);
      expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);

      // Complete 3-coin flip turn inside SpellConsequencePanel
      const panel = screen.getByRole('dialog', { name: 'Supported spell cast' });
      fireEvent.change(within(panel).getByLabelText(/^Target/), { target: { value: JSON.stringify(foeRef) } });

      // 3 fair coins -> heads, tails, heads (2 heads -> Two Heads Surge 2d6 ember)
      mathSpy
        .mockReturnValueOnce(0.1)
        .mockReturnValueOnce(0.8)
        .mockReturnValueOnce(0.1);
      fireEvent.click(within(panel).getByRole('button', { name: /Flip 3 fair coins/i }));
      expect(coinSpy).toHaveBeenCalledTimes(1);
      expect(coinSpy).toHaveBeenCalledWith(3);
      expect(cardSpy).toHaveBeenCalledTimes(0);
      expect(panel.querySelector('.p9-roll-result[role="status"]')?.textContent).toMatch(/3 coins: 2H\/1T \(H, T, H\) → Branch: Two Heads Surge \(2d6 ember damage\)/);

      // Roll 2d6 damage -> [4, 5] = 9 ember
      mathSpy
        .mockReturnValueOnce(0.55)
        .mockReturnValueOnce(0.72);
      fireEvent.click(within(panel).getByRole('button', { name: /Roll 2d6 once/i }));

      await act(async () => {
        fireEvent.click(within(panel).getByRole('button', { name: /Approve price, target and resolved outcome/i }));
      });
      expect(sentApprovals).toHaveLength(1);
      expect(sentApprovals[0].target).toEqual(foeRef);
      expect(sentApprovals[0].outcome.coin).toEqual({
        count: 3,
        coinType: 'standard',
        flips: ['heads', 'tails', 'heads'],
        heads: 2,
        tails: 1
      });
      expect(sentApprovals[0].chosenBranch.label).toBe('Two Heads Surge');
      expect(sentApprovals[0].price).toEqual({ ap: 1, mana: 3 });
      expect(sentApprovals[0].classPayment).toBeNull();

      // GM acceptance receipt settles cleanly
      await act(async () => {
        consumeSpellReceipt({
          success: true,
          status: 'checkpoint-confirmed',
          receipt: {
            version: 1,
            roomId: 'room-wd',
            submitterUid: 'gm-1',
            commandId: 'cmd-wd-3coin-1',
            commitSequence: 2,
            acceptedAt: Date.now(),
            checkpointRevision: 1,
            source: pcRef,
            target: foeRef,
            authorization: { kind: 'owner-approval-gm', proposalId: sentApprovals[0].approvalId },
            actors: [
              { ref: pcRef, finalResources: { ap: { current: 2, temp: 0 }, mana: { current: 7, temp: 0 } } },
              { ref: foeRef, finalResources: { hp: { current: 25, temp: 0 } } }
            ],
            adjudication: {
              definitionId: sentApprovals[0].spell.definitionId,
              definitionVersionOrHash: sentApprovals[0].spell.definitionHash,
              finalAmount: sentApprovals[0].roll.total,
              adjustmentReason: '',
              chosenResult: JSON.stringify({
                capability: OUTCOME_CAPABILITY,
                approvalId: sentApprovals[0].approvalId,
                roll: sentApprovals[0].roll,
                kind: 'damage',
                outcome: sentApprovals[0].outcome,
                chosenBranch: sentApprovals[0].chosenBranch,
                damageTypes: ['ember'],
                spellName: 'Ember Petition',
                sourceName: 'Mirela',
                targetName: 'Bog Stalker',
                gmConfirmed: true
              })
            }
          }
        });
      });
      expect(within(panel).getByText(/Accepted and paid/i)).toBeInTheDocument();

      // Close consequence panel, drop AP to 0 -> disabled with actionable AP reason
      fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
      act(() => {
        useCharacterStore.setState({ actionPoints: { current: 0, max: 3 } });
        useCharacterTokenStore.setState({ characterTokens: [makeWdToken(0)] });
      });
      rerender(
        <>
          <WitchDoctorResourceDisplay ownerUid="owner-wd" characterId="char-wd" isOwner={true} />
          <SpellConsequenceHost />
        </>
      );
      fireEvent.click(screen.getByRole('button', { name: /Witch Doctor Juju Pool — open menu/i }));
      menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
      expect(within(menu).getByRole('button', { name: /Invoke Ember Petition \(3 Fair Coins\)/i })).toBeDisabled();
      expect(within(menu).getByText('Need 1 AP (have 0).')).toBeInTheDocument();

      // Observer viewer -> disabled with Owner only
      act(() => {
        useAuthStore.setState({ user: { uid: 'observer-2' } });
        useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-wd' }, isGMMode: false });
      });
      rerender(
        <>
          <WitchDoctorResourceDisplay ownerUid="owner-wd" characterId="char-wd" isOwner={false} />
          <SpellConsequenceHost />
        </>
      );
      menu = screen.getByRole('dialog', { name: /Juju & Spirit Coins Menu/i });
      expect(within(menu).getByRole('button', { name: /Invoke Ember Petition \(3 Fair Coins\)/i })).toBeDisabled();
      expect(within(menu).getAllByText(/Owner only/i).length).toBeGreaterThanOrEqual(1);
      await act(async () => {
        await Promise.resolve();
      });
    } finally {
      cleanup();
      priorStores.forEach(([k, prev]) => {
        if (prev) registerStore(k, prev);
      });
    }
  });

  it('excludes Witch Doctor juju and legacy bog_tallow resources from gameStore.takeShortRest generic healing', () => {
    const excludedSamples = [
      { type: 'juju', current: 2, max: 4 },
      { type: 'witch-doctor-juju', current: 1, max: 4 },
      { type: 'bog_tallow', current: 65, max: 100 },
      { type: 'witch-doctor-tallow', current: 50, max: 100 }
    ];

    const previousStores = ['characterStore', 'partyStore', 'conditionStore'].map((key) => [key, getStore(key)]);
    registerStore('partyStore', { getState: () => ({ partyMembers: [] }) });
    registerStore('conditionStore', { getState: () => ({ clearAllConditions: jest.fn() }) });

    try {
      for (const sample of excludedSamples) {
        const updateSpy = jest.fn();
        const syncSpy = jest.fn();
        registerStore('characterStore', {
          getState: () => ({
            class: 'Witch Doctor',
            classResource: { ...sample },
            stats: { spirit: 18 },
            updateClassResource: updateSpy,
            syncResourcesWithMultiplayer: syncSpy
          })
        });

        useGameStore.getState().takeShortRest();
        expect(updateSpy).not.toHaveBeenCalled();
        expect(syncSpy).not.toHaveBeenCalled();
      }
    } finally {
      previousStores.forEach(([key, prev]) => registerStore(key, prev));
    }
  });
});
