import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../TriggerOfferPanel', () => () => null);
jest.mock('../PassiveActivationPanel', () => () => null);
jest.mock('../PlacedEffectPanel', () => () => null);

import InscriptorResourceDisplay, {
  INSCRIPTOR_DEFAULT_SLOTS,
  INSCRIPTOR_WITHHELD_REASON,
  extractLegacyRunicResonance,
  normalizeInscriptionSlots
} from '../InscriptorResourceDisplay';
import ClassResourceBar from '../ClassResourceBar';
import SpellConsequenceHost from '../SpellConsequencePanel';
import { registerStore } from '../../../store/storeRegistry';
import useGameStore from '../../../store/gameStore';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import useConditionStore from '../../../store/conditionStore';
import useInventoryStore from '../../../store/inventoryStore';
import useLevelEditorStore from '../../../store/levelEditorStore';
import useChatStore from '../../../store/chatStore';
import useSpellbookStore from '../../../store/spellbookStore';
import usePartyStore from '../../../store/partyStore';
import { selectOwnerAttachment, reconcileOwner } from '../../../services/actorConsequenceService';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';
import { replaceAuthoredRegistry } from '../../../services/authoredAbilityRegistry';
import * as placedEffectService from '../../../services/placedEffectService';
import { usePlacedEffectStore } from '../../../services/placedEffectService';
import { definitionFromWizard, actionId, definitionSummary, EFFECT_CAPABILITY } from '../../../services/authoredAbility';
import { canonical, sha256Hex } from '../../../services/canonicalHash';

const ROOM_ID = 'room-inscriptor-hud-1';
const OWNER_UID = 'uid-insc-owner';
const CHAR_ID = 'char-inscriptor-1';
const TOKEN_ID = 'tok-inscriptor-1';

const CASTER_REF = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: TOKEN_ID,
  instanceId: TOKEN_ID,
  ownerUid: OWNER_UID,
  characterId: CHAR_ID
};

function makeInscriptorCharacter(extra = {}) {
  const baseStats = { strength: 10, agility: 12, constitution: 12, intelligence: 16, spirit: 14, charisma: 10 };
  return {
    id: CHAR_ID,
    currentCharacterId: CHAR_ID,
    name: 'Theron',
    class: 'Inscriptor',
    level: 1,
    statsModel: 'base+earned@1',
    baseStats,
    stats: { ...baseStats },
    levelUpHistory: {},
    race: null,
    subrace: null,
    background: null,
    talents: [],
    equipment: {},
    health: { current: 26, max: 26 },
    mana: { current: 12, max: 12 },
    actionPoints: { current: 6, max: 6 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    exhaustionLevel: 0,
    conditions: [],
    activeEffects: {},
    traitConditions: {},
    classResource: {
      type: 'inscriptor-slots',
      current: 4,
      max: 4,
      slots: ['available', 'available', 'available', 'available']
    },
    ...extra
  };
}

function buildAdmittedInscriptorEntry({
  defId = '11111111-1111-4111-8111-111111111111',
  name = 'Frostbite Inscription',
  ap = 1,
  mana = 2,
  classId = 'inscriptor',
  movementFeet = -15,
  label = 'Runic Hobble'
} = {}) {
  const draft = {
    name,
    description: 'Etches a runic snare that slows an enemy by 15 ft on voluntary entry.',
    level: 1,
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['control'],
    controlConfig: {
      authoredCondition: {
        profile: EFFECT_CAPABILITY,
        effect: 'movement',
        movementFeet,
        label,
        expiryPolicy: 'gm-manual',
        durationText: 'Until GM clears it',
        gmNote: 'Inscriptor ground inscription movement penalty.'
      }
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 60,
      maxTargets: 1,
      targetRestrictions: ['enemy']
    },
    resourceCost: { actionPoints: ap, mana },
    authoredDefinitionId: defId
  };
  const compiled = definitionFromWizard(
    {
      ...draft,
      authoredDraft: { ...draft },
      authoredDefinitionId: defId
    },
    {
      roomId: ROOM_ID,
      classId,
      definitionVersion: 1
    }
  );
  expect(compiled.ok).toBe(true);
  const definition = compiled.definition;
  const hashHex = sha256Hex(canonical(definition));
  const definitionRef = {
    roomId: ROOM_ID,
    definitionId: defId,
    definitionVersion: 1,
    definitionHash: hashHex
  };
  const id = actionId(definitionRef);
  return {
    id,
    abilityId: defId,
    definitionVersion: 1,
    definitionHash: `${definition.capability}/${hashHex}`,
    capabilityId: definition.capability,
    defVersion: definition.capability,
    classId,
    classIds: [classId],
    definitionRef,
    canonicalDefinition: definition,
    descriptor: {
      schemaVersion: definition.schemaVersion || 3,
      capabilityId: definition.capability,
      compilerVersion: 'p14-a1-wizard-1',
      definitionRef,
      binding: definition.binding,
      price: { ap, mana },
      targeting: definition.targeting,
      effect: definition.effects,
      timing: definition.timing
    },
    raw: definition,
    summary: definitionSummary(definition),
    admission: {
      admitted: true,
      capability: definition.capability,
      compiler: 'p14-a1-wizard-1',
      gmUid: 'gm-uid',
      at: 1000
    },
    installedAt: 1000,
    revoked: false,
    creatureOnly: false,
    approval: {
      version: 1,
      roomId: ROOM_ID,
      spell: {
        id,
        name: definition.name,
        definitionVersion: 1,
        definitionHash: `${definition.capability}/${hashHex}`,
        capability: definition.capability
      }
    }
  };
}

function registerStores() {
  [
    ['characterStore', useCharacterStore],
    ['conditionStore', useConditionStore],
    ['characterTokenStore', useCharacterTokenStore],
    ['creatureStore', useCreatureStore],
    ['gameStore', useGameStore],
    ['authStore', useAuthStore],
    ['inventoryStore', useInventoryStore],
    ['levelEditorStore', useLevelEditorStore],
    ['chatStore', useChatStore],
    ['spellbookStore', useSpellbookStore],
    ['partyStore', usePartyStore]
  ].forEach(([name, store]) => registerStore(name, store));
}

function makeRoomSocket(handlers = {}) {
  return {
    connected: true,
    emit: jest.fn((event, payload, cb) => {
      if (handlers[event]) {
        const res = handlers[event](payload);
        cb?.(res);
        return;
      }
      if (event === 'actor_relationship_list') {
        cb?.({ success: true, relationship: 'enemy', revision: 1 });
        return;
      }
      if (event === 'actor_spell_approval_list') {
        cb?.({ success: true, approvals: [], targetProposals: [] });
        return;
      }
      cb?.({ success: true });
    })
  };
}

function resetStores() {
  useGameStore.setState({
    isInMultiplayer: false,
    multiplayerRoom: null,
    multiplayerSocket: null,
    isGMMode: false,
    gridSize: 40,
    feetPerTile: 5
  });
  reconcileOwner();
  useAuthStore.setState({ user: null, isAuthenticated: false });
  useCharacterTokenStore.setState({ characterTokens: [] });
  useCreatureStore.setState({ creatures: [], creatureTokens: [], tokens: [] });
  useConditionStore.setState({ activeBuffs: [], activeDebuffs: [] });
  useCharacterStore.setState({
    ...makeInscriptorCharacter(),
    characters: [],
    roomActorProjection: null
  });
  usePartyStore.setState({ partyMembers: [] });
  usePlacedEffectStore.setState({
    projection: null,
    roomId: null,
    loading: false,
    error: null,
    message: null,
    placementDraft: null
  });
  useSpellConsequenceStore.setState({
    owner: null,
    authoredRoomId: null,
    approvals: [],
    targetProposals: []
  });
  replaceAuthoredRegistry(ROOM_ID, []);
}

describe('InscriptorResourceDisplay', () => {
  beforeAll(async () => {
    for (const store of [
      useCharacterStore,
      useConditionStore,
      useCharacterTokenStore,
      useCreatureStore,
      useGameStore,
      useAuthStore,
      useInventoryStore,
      usePartyStore
    ]) {
      await store.persist?.rehydrate?.();
    }
    await new Promise(r => setTimeout(r, 0));
  });

  beforeEach(() => {
    registerStores();
    resetStores();
    jest.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
    resetStores();
  });

  test('renders finite Inscription Slot SVG tablets and supports offline slot cycling and 4-6 cap config', () => {
    const onUpdate = jest.fn();
    const { container } = render(
      <InscriptorResourceDisplay
        isOwner={true}
        resource={{
          type: 'inscriptor-slots',
          max: 4,
          slots: ['available', 'gear', 'ground', 'expended']
        }}
        onClassResourceUpdate={onUpdate}
      />
    );

    const svg = screen.getByRole('img', {
      name: /Inscription Slots: 1\/4 Available \(1 Gear Enchantment, 1 Ground Mark, 1 Expended\*\)/i
    });
    expect(svg).toBeInTheDocument();

    const tablets = container.querySelectorAll('.inscriptor-slot-tablet');
    expect(tablets).toHaveLength(4);
    expect(Array.from(tablets).map(el => el.getAttribute('data-slot-state'))).toEqual([
      'available',
      'gear',
      'ground',
      'expended'
    ]);

    const trigger = screen.getByRole('button', { name: /Inscriptor Inscription Slots — open menu/i });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Inscription Slots Menu' });
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '5' }));
    expect(onUpdate).toHaveBeenCalledWith('slots', ['available', 'gear', 'ground', 'expended', 'available']);
    expect(onUpdate).toHaveBeenCalledWith('max', 5);

    const slot1Btn = screen.getByRole('button', { name: 'Slot 1: Available — cycle state' });
    fireEvent.click(slot1Btn);
    expect(onUpdate).toHaveBeenCalledWith('slots', ['gear', 'gear', 'ground', 'expended']);
    expect(onUpdate).toHaveBeenCalledWith('current', 0);
  });

  test('routes inscriptor-slots and inscription-slots through ClassResourceBar', () => {
    const { rerender } = render(
      <ClassResourceBar
        characterClass="Inscriptor"
        classResource={{ type: 'inscriptor-slots', current: 2, max: 4, slots: ['available', 'gear', 'ground', 'available'] }}
      />
    );
    expect(screen.getByRole('img', { name: /Inscription Slots: 2\/4 Available/i })).toBeInTheDocument();

    rerender(
      <ClassResourceBar
        characterClass="Inscriptor"
        classResource={{ type: 'inscription-slots', current: 3, max: 5, slots: ['available', 'available', 'available', 'ground', 'expended'] }}
      />
    );
    expect(screen.getByRole('img', { name: /Inscription Slots: 3\/5 Available/i })).toBeInTheDocument();
  });

  test('ClassTip hover/focus/? button and portal menu Escape focus restore work cleanly', () => {
    render(
      <InscriptorResourceDisplay
        resource={{ type: 'inscriptor-slots', max: 4, slots: ['available', 'gear', 'ground', 'expended'] }}
      />
    );

    const trigger = screen.getByRole('button', { name: /Inscriptor Inscription Slots — open menu/i });
    const infoBtn = screen.getByRole('button', { name: 'Inscriptor Inscription Slots info' });

    fireEvent.mouseEnter(trigger);
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent(/Gear Enchantment/i);
    expect(tip).toHaveTextContent(/Ground Mark/i);
    expect(tip).toHaveTextContent(/Expended\*.*§18:269/i);

    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.focus(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.blur(trigger);

    fireEvent.click(infoBtn);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.click(infoBtn);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Inscription Slots Menu' });
    expect(dialog).toBeInTheDocument();

    const maxBtn = screen.getByRole('button', { name: '6' });
    maxBtn.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Inscription Slots Menu' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  test('multiplayer filters live placed-effect:v1 inscriptions, indicates owner match, refreshes via placedEffectService, and withholds unapproved automation', async () => {
    const refreshCalls = [];
    const socket = makeRoomSocket({
      actor_placed_effect_list: () => {
        refreshCalls.push('actor_placed_effect_list');
        return {
          success: true,
          revision: 4,
          placements: [
            {
              placementId: 'pl-insc-armed',
              family: 'inscription',
              abilityName: 'Runic Hobble',
              armed: true,
              state: 'armed',
              targetRelationship: 'enemy',
              effectSummary: 'Movement Speed -15 ft (GM removes)',
              location: { mapId: 'default', position: { x: 400, y: 300 }, radiusFeet: 10 },
              owner: CASTER_REF
            },
            {
              placementId: 'pl-insc-2',
              family: 'inscription',
              abilityName: 'Warding Glyph',
              armed: true,
              state: 'armed',
              targetRelationship: 'enemy',
              effectSummary: 'Slows trespassers by 10 ft',
              location: { mapId: 'default', position: { x: 480, y: 300 }, radiusFeet: 15 },
              owner: CASTER_REF
            }
          ]
        };
      }
    });

    const spyRefresh = jest.spyOn(placedEffectService, 'refreshPlacedEffects');

    useAuthStore.setState({ user: { uid: OWNER_UID }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: socket,
      isGMMode: false
    });
    const char = makeInscriptorCharacter();
    useCharacterStore.setState({ ...char, characters: [char] });
    useSpellConsequenceStore.setState({ authoredRoomId: ROOM_ID });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: TOKEN_ID,
          name: 'Theron',
          ownerUserId: OWNER_UID,
          mapId: 'default',
          position: { x: 100, y: 100 },
          character: char,
          state: {
            hiddenFromPlayers: false,
            conditions: [],
            actorContract: {
              version: 1,
              ...CASTER_REF,
              primary: true,
              revision: 2
            }
          }
        }
      ]
    });

    usePlacedEffectStore.setState({
      roomId: ROOM_ID,
      projection: {
        revision: 3,
        placements: [
          {
            placementId: 'pl-insc-armed',
            family: 'inscription',
            abilityName: 'Runic Hobble',
            armed: true,
            state: 'armed',
            targetRelationship: 'enemy',
            effectSummary: 'Movement Speed -15 ft (GM removes)',
            location: { mapId: 'default', position: { x: 400, y: 300 }, radiusFeet: 10 },
            owner: CASTER_REF
          },
          {
            placementId: 'pl-insc-disarmed',
            family: 'inscription',
            abilityName: 'Frost Seal',
            armed: false,
            state: 'disarmed',
            disarmedReason: 'triggered',
            targetRelationship: 'enemy',
            effectSummary: 'Movement Speed -10 ft',
            location: { mapId: 'default', position: { x: 520, y: 300 }, radiusFeet: 15 },
            owner: {
              kind: 'character',
              roomId: ROOM_ID,
              mapId: 'default',
              tokenId: 'other-tok',
              instanceId: 'other-tok',
              ownerUid: 'other-uid',
              characterId: 'other-char'
            }
          },
          {
            placementId: 'pl-trap-ignored',
            family: 'trap',
            abilityName: 'Bear Trap',
            armed: true,
            state: 'armed',
            targetRelationship: 'enemy',
            location: { mapId: 'default', position: { x: 600, y: 300 }, radiusFeet: 5 },
            owner: CASTER_REF
          }
        ]
      }
    });

    const { container } = render(
      <InscriptorResourceDisplay
        characterId={CHAR_ID}
        tokenId={TOKEN_ID}
        instanceId={TOKEN_ID}
        ownerUid={OWNER_UID}
        isOwner={true}
      />
    );

    const badge = container.querySelector('[data-inscriptor-armed-badge="true"]');
    expect(badge).toHaveTextContent('1 Armed');
    expect(
      screen.getByRole('img', { name: /Inscription Slots: 4\/4 Available.*1 Armed on map/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Inscriptor Inscription Slots — open menu/i }));

    const placedSection = document.querySelector('[data-inscriptor-placed-section="true"]');
    expect(placedSection).toHaveTextContent('Runic Hobble');
    expect(placedSection).toHaveTextContent('Owner match');
    expect(placedSection).toHaveTextContent('10 ft radius');
    expect(placedSection).toHaveTextContent('Target: enemy');
    expect(placedSection).toHaveTextContent('Movement Speed -15 ft (GM removes)');
    expect(placedSection).toHaveTextContent('Frost Seal');
    expect(placedSection).toHaveTextContent('Revealed room inscription');
    expect(placedSection).toHaveTextContent('Disarmed reason: triggered');
    expect(placedSection).not.toHaveTextContent('Bear Trap');

    const offlineSection = document.querySelector('[data-inscriptor-offline-tracker="true"]');
    expect(offlineSection).toHaveTextContent(INSCRIPTOR_WITHHELD_REASON);
    expect(screen.getByRole('button', { name: 'Slot 1: Available — cycle state' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '5' })).toBeDisabled();

    const withheldSection = document.querySelector('[data-inscriptor-withheld-section="true"]');
    expect(withheldSection).toHaveTextContent(INSCRIPTOR_WITHHELD_REASON);
    for (const label of [
      'Automated Slot Payment',
      'Free Movement-Drop Inscription',
      'Geometric Formation Detonation'
    ]) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
    }

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    });

    await waitFor(() => {
      expect(spyRefresh).toHaveBeenCalled();
      expect(refreshCalls).toEqual(['actor_placed_effect_list']);
      expect(container.querySelector('[data-inscriptor-armed-badge="true"]')).toHaveTextContent('2 Armed');
    });
    expect(document.querySelector('[data-inscriptor-placed-section="true"]')).toHaveTextContent('Warding Glyph');
  });

  test('routes admitted Inscriptor spells into real SpellConsequencePanel without local resource spend', async () => {
    const socket = makeRoomSocket();
    useAuthStore.setState({ user: { uid: OWNER_UID }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: socket,
      isGMMode: false
    });

    const affordableEntry = buildAdmittedInscriptorEntry({
      defId: '22222222-2222-4222-8222-222222222222',
      name: 'Frostbite Inscription',
      ap: 1,
      mana: 2,
      classId: 'inscriptor'
    });
    const priceyEntry = buildAdmittedInscriptorEntry({
      defId: '33333333-3333-4333-8333-333333333333',
      name: 'Grand Citadel Ward',
      ap: 1,
      mana: 99,
      classId: 'inscriptor'
    });
    const otherClassEntry = buildAdmittedInscriptorEntry({
      defId: '44444444-4444-4444-8444-444444444444',
      name: 'Pyre Spark',
      ap: 1,
      mana: 1,
      classId: 'pyrofiend'
    });

    const char = makeInscriptorCharacter({
      mana: { current: 12, max: 12 },
      actionPoints: { current: 6, max: 6 }
    });
    useCharacterStore.setState({ ...char, characters: [char] });
    useSpellConsequenceStore.setState({ authoredRoomId: ROOM_ID });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: TOKEN_ID,
          name: 'Theron',
          ownerUserId: OWNER_UID,
          mapId: 'default',
          position: { x: 100, y: 100 },
          character: char,
          state: {
            hiddenFromPlayers: false,
            conditions: [],
            actorContract: {
              version: 1,
              ...CASTER_REF,
              primary: true,
              revision: 1
            }
          }
        }
      ]
    });
    useCreatureStore.setState({
      creatures: [],
      creatureTokens: [
        {
          id: 'enemy-1',
          name: 'Ash Raider',
          mapId: 'default',
          position: { x: 140, y: 100 },
          stats: { maxHp: 30 },
          state: {
            currentHp: 30,
            conditions: [],
            actorContract: {
              version: 1,
              kind: 'creature',
              roomId: ROOM_ID,
              mapId: 'default',
              tokenId: 'enemy-1',
              instanceId: 'enemy-1',
              primary: false,
              revision: 1
            }
          }
        }
      ],
      tokens: []
    });

    replaceAuthoredRegistry(ROOM_ID, [affordableEntry, priceyEntry, otherClassEntry]);
    useSpellConsequenceStore.setState({
      owner: null,
      authoredEntries: [affordableEntry, priceyEntry, otherClassEntry],
      authoredRoomId: ROOM_ID,
      registryRevision: 1
    });
    expect(selectOwnerAttachment(CASTER_REF).success).toBe(true);

    render(
      <>
        <InscriptorResourceDisplay
          characterId={CHAR_ID}
          tokenId={TOKEN_ID}
          instanceId={TOKEN_ID}
          ownerUid={OWNER_UID}
          isOwner={true}
        />
        <SpellConsequenceHost />
      </>
    );

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('button', { name: /Inscriptor Inscription Slots — open menu/i }));

    const spellsSection = document.querySelector('[data-inscriptor-spells-section="true"]');
    expect(spellsSection).toHaveTextContent('Frostbite Inscription');
    expect(spellsSection).toHaveTextContent('Grand Citadel Ward');
    expect(spellsSection).not.toHaveTextContent('Pyre Spark');

    const priceyBtn = screen.getByRole('button', { name: 'Cast Grand Citadel Ward' });
    expect(priceyBtn).toBeDisabled();
    const castBtn = screen.getByRole('button', { name: 'Cast Frostbite Inscription' });
    expect(castBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(castBtn);
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Inscription Slots Menu' })).not.toBeInTheDocument();
      const ownerState = useSpellConsequenceStore.getState().owner;
      expect(ownerState).toBeTruthy();
      expect(ownerState.spellId).toBe(affordableEntry.id);
      expect(ownerState.origin?.producer).toBe('inscriptor-hud');
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Frostbite Inscription', level: 3 })).toBeInTheDocument();
    });
    expect(useCharacterStore.getState().mana.current).toBe(12);
    expect(useCharacterStore.getState().actionPoints.current).toBe(6);
    expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(12);
    expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(6);
  });

  test('preserves legacy runic_resonance read-only without mutation', () => {
    const onUpdate = jest.fn();
    expect(extractLegacyRunicResonance({ type: 'runic_resonance', resonance: 5, current: 5, max: 10 })).toBe(5);
    expect(normalizeInscriptionSlots({ type: 'runic_resonance', current: 5, max: 10 }).maxSlots).toBe(INSCRIPTOR_DEFAULT_SLOTS);

    render(
      <InscriptorResourceDisplay
        resource={{ type: 'runic_resonance', resonance: 5, current: 5, max: 10 }}
        onClassResourceUpdate={onUpdate}
      />
    );

    const svg = screen.getByRole('img', { name: /Legacy Runic Resonance: 5\/10/i });
    expect(svg).toBeInTheDocument();
    expect(svg.getAttribute('aria-label')).toMatch(/Inscription Slots: 4\/4 Available/i);

    fireEvent.click(screen.getByRole('button', { name: /Inscriptor Inscription Slots — open menu/i }));
    const legacyNotice = document.querySelector('[data-inscriptor-legacy-notice="true"]');
    expect(legacyNotice).toHaveTextContent('Legacy Runic Resonance (5/10) preserved read-only without mutation.');
    expect(onUpdate).not.toHaveBeenCalled();
  });

  test('conceals slot states, armed placements, tooltip details, and menu content for hidden actors', () => {
    useAuthStore.setState({ user: { uid: 'viewer-uid' }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: makeRoomSocket(),
      isGMMode: false
    });

    const char = makeInscriptorCharacter({
      classResource: {
        type: 'inscriptor-slots',
        max: 4,
        slots: ['gear', 'ground', 'expended', 'available']
      }
    });
    useCharacterStore.setState({ ...char, characters: [char] });
    useSpellConsequenceStore.setState({ authoredRoomId: ROOM_ID });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: TOKEN_ID,
          name: 'Theron',
          ownerUserId: OWNER_UID,
          mapId: 'default',
          position: { x: 100, y: 100 },
          character: char,
          state: {
            hiddenFromPlayers: true,
            conditions: [],
            actorContract: {
              version: 1,
              ...CASTER_REF,
              primary: true,
              revision: 1
            }
          }
        }
      ]
    });
    usePlacedEffectStore.setState({
      roomId: ROOM_ID,
      projection: {
        revision: 1,
        placements: [
          {
            placementId: 'pl-hidden-1',
            family: 'inscription',
            abilityName: 'Secret Snare',
            armed: true,
            state: 'armed',
            location: { mapId: 'default', position: { x: 400, y: 300 }, radiusFeet: 10 },
            owner: CASTER_REF
          }
        ]
      }
    });

    const { container } = render(
      <InscriptorResourceDisplay
        characterId={CHAR_ID}
        tokenId={TOKEN_ID}
        instanceId={TOKEN_ID}
        ownerUid={OWNER_UID}
        isOwner={false}
      />
    );

    expect(screen.getByRole('img', { name: 'Inscription Slots: Concealed' })).toBeInTheDocument();
    expect(container.querySelector('[data-inscriptor-armed-badge="true"]')).not.toBeInTheDocument();
    const tablets = container.querySelectorAll('.inscriptor-slot-tablet');
    expect(tablets.length).toBe(4);
    for (const tablet of tablets) {
      expect(tablet.getAttribute('data-slot-state')).toBe('hidden');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Inscriptor Inscription Slots info' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Concealed/i);

    fireEvent.click(screen.getByRole('button', { name: /Inscription Slots Concealed — open menu/i }));
    const dialog = screen.getByRole('dialog', { name: 'Inscription Slots Menu' });
    expect(dialog).toHaveTextContent('Concealed');
    expect(dialog).not.toHaveTextContent('Secret Snare');
    expect(dialog).not.toHaveTextContent('Gear Enchantment');
  });

  test('is excluded from Short Rest recovery and preserves both Inscription Slots and legacy resonance', () => {
    const initialResource = {
      type: 'inscriptor-slots',
      current: 2,
      max: 5,
      slots: ['gear', 'ground', 'expended', 'available', 'available'],
      resonance: 5
    };
    const char = makeInscriptorCharacter({
      health: { current: 20, max: 26 },
      mana: { current: 8, max: 12 },
      classResource: initialResource
    });
    useCharacterStore.setState({ ...char, characters: [char] });

    act(() => {
      useGameStore.getState().takeShortRest();
    });

    const after = useCharacterStore.getState().classResource;
    expect(after).toEqual(initialResource);
  });
});
