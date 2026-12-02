import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('../TriggerOfferPanel', () => () => null);
jest.mock('../PassiveActivationPanel', () => () => null);
jest.mock('../PlacedEffectPanel', () => () => null);

import TotemistResourceDisplay, {
  AWAKENING_DIE_STEPS,
  DIE_SHAPE_META,
  TOTEMIST_WITHHELD_REASON,
  extractLegacyTotemicAttunement,
  normalizeTotemVessels,
} from '../TotemistResourceDisplay';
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

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
  Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
}

const ROOM_ID = 'room-totemist-hud-1';
const OWNER_UID = 'uid-totem-owner';
const CHAR_ID = 'char-totemist-1';
const TOKEN_ID = 'tok-totemist-1';

const CASTER_REF = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: 'default',
  tokenId: TOKEN_ID,
  instanceId: TOKEN_ID,
  ownerUid: OWNER_UID,
  characterId: CHAR_ID,
};

function makeTotemistCharacter(extra = {}) {
  const baseStats = { strength: 12, agility: 10, constitution: 16, intelligence: 12, spirit: 14, charisma: 10 };
  return {
    id: CHAR_ID,
    currentCharacterId: CHAR_ID,
    name: 'Kaelen',
    class: 'Totemist',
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
    health: { current: 28, max: 28 },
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
      type: 'totemist-vessels',
      current: 0,
      max: 3,
      vessels: [
        { id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' },
        { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
        { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
      ],
    },
    ...extra,
  };
}

function buildAdmittedTotemistEntry({
  defId = '11111111-1111-4111-8111-111111111111',
  name = 'Cragmire Totem',
  ap = 1,
  mana = 2,
  classId = 'totemist',
  effect = 'movement',
  movementFeet = -10,
  drAmount = 2,
  label = 'Earth Bind',
  restriction = 'enemy',
} = {}) {
  const authoredCondition = {
    profile: EFFECT_CAPABILITY,
    effect,
    label,
    expiryPolicy: 'gm-manual',
    durationText: 'Until GM clears it',
    gmNote: 'Totemist authored placed-effect ability.',
    ...(effect === 'movement' ? { movementFeet } : {}),
    ...(effect === 'damageReduction' ? { drAmount } : {}),
  };
  const draft = {
    name,
    description: 'Plants a totem with an authored manual-expiry condition.',
    level: 1,
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE' },
    effectTypes: ['control'],
    controlConfig: { authoredCondition },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 60,
      maxTargets: 1,
      targetRestrictions: [restriction],
    },
    resourceCost: { actionPoints: ap, mana },
    authoredDefinitionId: defId,
  };
  const compiled = definitionFromWizard(
    {
      ...draft,
      authoredDraft: { ...draft },
      authoredDefinitionId: defId,
    },
    {
      roomId: ROOM_ID,
      classId,
      definitionVersion: 1,
    }
  );
  expect(compiled.ok).toBe(true);
  const definition = compiled.definition;
  const hashHex = sha256Hex(canonical(definition));
  const definitionRef = {
    roomId: ROOM_ID,
    definitionId: defId,
    definitionVersion: 1,
    definitionHash: hashHex,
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
      timing: definition.timing,
    },
    raw: definition,
    summary: definitionSummary(definition),
    admission: {
      admitted: true,
      capability: definition.capability,
      compiler: 'p14-a1-wizard-1',
      gmUid: 'gm-uid',
      at: 1000,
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
        capability: definition.capability,
      },
    },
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
    ['partyStore', usePartyStore],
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
      if (event === 'actor_authored_list') {
        cb?.({ success: true, entries: [], creatureSources: [], revision: 1 });
        return;
      }
      cb?.({ success: true });
    }),
  };
}

function resetStores() {
  useGameStore.setState({
    isInMultiplayer: false,
    multiplayerRoom: null,
    multiplayerSocket: null,
    isGMMode: false,
    gridSize: 40,
    feetPerTile: 5,
  });
  reconcileOwner();
  useAuthStore.setState({ user: null, isAuthenticated: false });
  useCharacterTokenStore.setState({ characterTokens: [] });
  useCreatureStore.setState({ creatures: [], creatureTokens: [], tokens: [] });
  useConditionStore.setState({ activeBuffs: [], activeDebuffs: [] });
  useCharacterStore.setState({
    ...makeTotemistCharacter(),
    characters: [],
    roomActorProjection: null,
  });
  usePartyStore.setState({ partyMembers: [] });
  usePlacedEffectStore.setState({
    projection: null,
    roomId: null,
    loading: false,
    error: null,
    message: null,
    placementDraft: null,
  });
  useSpellConsequenceStore.setState({
    owner: null,
    authoredRoomId: null,
    authoredEntries: [],
    approvals: [],
    targetProposals: [],
  });
  replaceAuthoredRegistry(ROOM_ID, []);
}

describe('TotemistResourceDisplay', () => {
  beforeAll(async () => {
    for (const store of [
      useCharacterStore,
      useConditionStore,
      useCharacterTokenStore,
      useCreatureStore,
      useGameStore,
      useAuthStore,
      useInventoryStore,
      usePartyStore,
    ]) {
      await store.persist?.rehydrate?.();
    }
    await new Promise((r) => setTimeout(r, 0));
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

  test('renders non-geometric polyhedral die-shape SVG (d4..d12) with zero inter-totem lines or connecting polygons', () => {
    const { container, rerender } = render(
      <TotemistResourceDisplay
        isOwner={true}
        resource={{
          type: 'totemist-vessels',
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' },
            { id: 'earth', name: 'Earth', die: 'd6', state: 'awake' },
            { id: 'storm', name: 'Storm', die: 'd8', state: 'awake' },
          ],
        }}
      />
    );

    const shellSection = container.querySelector('section[data-non-geometric="true"]');
    expect(shellSection).toBeInTheDocument();

    const svg = container.querySelector('svg[data-non-geometric="true"]');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg.getAttribute('aria-label')).toMatch(/Totem Vessels: Hearth d4 Dormant, Earth d6 Awake, Storm d8 Awake/i);

    // Zero connecting lines, paths, polylines, or filters anywhere in the calm non-geometric SVG
    expect(svg.querySelectorAll('line')).toHaveLength(0);
    expect(svg.querySelectorAll('path')).toHaveLength(0);
    expect(svg.querySelectorAll('polyline')).toHaveLength(0);
    expect(svg.querySelectorAll('filter')).toHaveLength(0);

    // Every polygon must be a polyhedral die silhouette inside its own vessel group
    const allPolygons = Array.from(svg.querySelectorAll('polygon'));
    expect(allPolygons).toHaveLength(3);
    allPolygons.forEach((poly) => {
      expect(poly.closest('[data-totem-vessel]')).toBeTruthy();
      expect(poly).toHaveAttribute('data-die-silhouette');
      expect(poly).toHaveAttribute('data-die-shape');
    });

    expect(svg.querySelector('[data-die-silhouette="d4"]')).toHaveAttribute('data-die-shape', 'triangle');
    expect(svg.querySelector('[data-die-silhouette="d6"]')).toHaveAttribute('data-die-shape', 'square');
    expect(svg.querySelector('[data-die-silhouette="d8"]')).toHaveAttribute('data-die-shape', 'diamond');

    // Verify d10 (kite) and d12 (pentagon) silhouettes too
    rerender(
      <TotemistResourceDisplay
        isOwner={true}
        resource={{
          type: 'totemist-vessels',
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd10', state: 'awake' },
            { id: 'earth', name: 'Earth', die: 'd12', state: 'awake' },
            { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
          ],
        }}
      />
    );
    expect(svg.querySelector('[data-die-silhouette="d10"]')).toHaveAttribute('data-die-shape', 'kite');
    expect(svg.querySelector('[data-die-silhouette="d12"]')).toHaveAttribute('data-die-shape', 'pentagon');
    expect(DIE_SHAPE_META.d10.shape).toBe('kite');
    expect(DIE_SHAPE_META.d12.shape).toBe('pentagon');
    expect(AWAKENING_DIE_STEPS).toEqual(['d4', 'd6', 'd8', 'd10', 'd12']);
  });

  test('supports offline per-vessel Awakening Die stepping and Dormant/Awake toggling', () => {
    const onUpdate = jest.fn();
    render(
      <TotemistResourceDisplay
        isOwner={true}
        resource={{
          type: 'totemist-vessels',
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' },
            { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
            { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
          ],
        }}
        onClassResourceUpdate={onUpdate}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Totemist Totem Vessels — open menu/i }));
    const dialog = screen.getByRole('dialog', { name: 'Totem Vessels Menu' });
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+Hearth (d4)' }));
    expect(onUpdate).toHaveBeenCalledWith('vessels', [
      { id: 'hearth', name: 'Hearth', die: 'd6', state: 'dormant' },
      { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
      { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
    ]);
    expect(screen.getByRole('button', { name: '+Hearth (d6)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+Die' }));
    expect(screen.getByRole('button', { name: '+Hearth (d8)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '-Die' }));
    expect(screen.getByRole('button', { name: '+Hearth (d6)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle Awake/Dormant' }));
    expect(onUpdate).toHaveBeenLastCalledWith('current', 1);

    fireEvent.click(screen.getByRole('button', { name: '+Earth (d4)' }));
    expect(screen.getByRole('button', { name: '+Earth (d6)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+Storm (d4)' }));
    expect(screen.getByRole('button', { name: '+Storm (d6)' })).toBeInTheDocument();
  });

  test('routes totemist-vessels, totem-vessels, totemic_attunement, and totemist-attunement through ClassResourceBar', () => {
    const { rerender } = render(
      <ClassResourceBar
        characterClass="Totemist"
        classResource={{
          type: 'totemist-vessels',
          current: 1,
          max: 3,
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd6', state: 'awake' },
            { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
            { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
          ],
        }}
      />
    );
    expect(screen.getByRole('img', { name: /Totem Vessels: Hearth d6 Awake/i })).toBeInTheDocument();

    rerender(
      <ClassResourceBar
        characterClass="Totemist"
        classResource={{
          type: 'totem-vessels',
          current: 1,
          max: 3,
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd8', state: 'awake' },
            { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
            { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
          ],
        }}
      />
    );
    expect(screen.getByRole('img', { name: /Totem Vessels: Hearth d8 Awake/i })).toBeInTheDocument();

    rerender(
      <ClassResourceBar
        characterClass="Totemist"
        classResource={{ type: 'totemic_attunement', current: 4, max: 10, attunement: 4, activePylons: 2 }}
      />
    );
    expect(screen.getByRole('img', { name: /Legacy Totemic Attunement: 4\/10 Attunement · 2\/3 Pylons/i })).toBeInTheDocument();

    rerender(
      <ClassResourceBar
        characterClass="Totemist"
        classResource={{ type: 'totemist-attunement', current: 3, max: 10, attunement: 3 }}
      />
    );
    expect(screen.getByRole('img', { name: /Legacy Totemic Attunement: 3\/10 Attunement/i })).toBeInTheDocument();
  });

  test('ClassTip hover/focus/? button and portal menu Escape focus restore work cleanly', () => {
    render(
      <TotemistResourceDisplay
        resource={{
          type: 'totemist-vessels',
          vessels: [
            { id: 'hearth', name: 'Hearth', die: 'd6', state: 'awake' },
            { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
            { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
          ],
        }}
      />
    );

    const trigger = screen.getByRole('button', { name: /Totemist Totem Vessels — open menu/i });
    const infoBtn = screen.getByRole('button', { name: 'Totemist Totem Vessels info' });

    fireEvent.mouseEnter(trigger);
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent(/Hearth: d6 \(Awake\)/i);
    expect(tip).toHaveTextContent(/Awakening Die/i);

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
    const dialog = screen.getByRole('dialog', { name: 'Totem Vessels Menu' });
    expect(dialog).toBeInTheDocument();

    const refreshBtn = screen.getByRole('button', { name: 'Refresh' });
    refreshBtn.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Totem Vessels Menu' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  test('multiplayer filters live placed-effect:v1 totems, prioritizes owner match, refreshes via placedEffectService, and withholds unapproved automation', async () => {
    const refreshCalls = [];
    const socket = makeRoomSocket({
      actor_placed_effect_list: () => {
        refreshCalls.push('actor_placed_effect_list');
        return {
          success: true,
          revision: 4,
          placements: [
            {
              placementId: 'pl-totem-armed',
              family: 'totem',
              abilityName: 'Hearthward Totem',
              armed: true,
              state: 'armed',
              targetRelationship: 'ally',
              effectSummary: 'Hearth Ward (+2 DR)',
              location: { mapId: 'default', position: { x: 400, y: 300 }, radiusFeet: 10 },
              owner: CASTER_REF,
            },
            {
              placementId: 'pl-totem-2',
              family: 'totem',
              abilityName: 'Cragmire Totem',
              armed: true,
              state: 'armed',
              targetRelationship: 'enemy',
              effectSummary: 'Earth Bind (−10 ft)',
              location: { mapId: 'default', position: { x: 480, y: 300 }, radiusFeet: 15 },
              owner: CASTER_REF,
            },
          ],
        };
      },
    });

    const spyRefresh = jest.spyOn(placedEffectService, 'refreshPlacedEffects');

    useAuthStore.setState({ user: { uid: OWNER_UID }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: socket,
      isGMMode: false,
    });
    const char = makeTotemistCharacter();
    useCharacterStore.setState({ ...char, characters: [char] });
    useSpellConsequenceStore.setState({ authoredRoomId: ROOM_ID });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: TOKEN_ID,
          name: 'Kaelen',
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
              revision: 2,
            },
          },
        },
      ],
    });

    usePlacedEffectStore.setState({
      roomId: ROOM_ID,
      projection: {
        revision: 3,
        placements: [
          {
            placementId: 'pl-totem-disarmed-other',
            family: 'totem',
            abilityName: 'Stormspire Totem',
            armed: false,
            state: 'disarmed',
            disarmedReason: 'triggered',
            targetRelationship: 'enemy',
            effectSummary: 'Movement Speed −10 ft',
            location: { mapId: 'default', position: { x: 520, y: 300 }, radiusFeet: 15 },
            owner: {
              kind: 'character',
              roomId: ROOM_ID,
              mapId: 'default',
              tokenId: 'other-tok',
              instanceId: 'other-tok',
              ownerUid: 'other-uid',
              characterId: 'other-char',
            },
          },
          {
            placementId: 'pl-totem-armed',
            family: 'totem',
            abilityName: 'Hearthward Totem',
            armed: true,
            state: 'armed',
            targetRelationship: 'ally',
            effectSummary: 'Hearth Ward (+2 DR)',
            location: { mapId: 'default', position: { x: 400, y: 300 }, radiusFeet: 10 },
            owner: CASTER_REF,
          },
          {
            placementId: 'pl-insc-ignored',
            family: 'inscription',
            abilityName: 'Runic Hobble',
            armed: true,
            state: 'armed',
            targetRelationship: 'enemy',
            location: { mapId: 'default', position: { x: 600, y: 300 }, radiusFeet: 10 },
            owner: CASTER_REF,
          },
        ],
      },
    });

    const { container } = render(
      <TotemistResourceDisplay
        characterId={CHAR_ID}
        tokenId={TOKEN_ID}
        instanceId={TOKEN_ID}
        ownerUid={OWNER_UID}
        isOwner={true}
      />
    );

    const badge = container.querySelector('[data-totemist-armed-badge="true"]');
    expect(badge).toHaveTextContent('1 Armed');
    expect(
      screen.getByRole('img', { name: /Totem Vessels:.*1 Armed on map/i })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Totemist Totem Vessels — open menu/i }));

    const placedSection = document.querySelector('[data-totemist-placed-section="true"]');
    expect(placedSection).toHaveTextContent('Hearthward Totem');
    expect(placedSection).toHaveTextContent('Owner match');
    expect(placedSection).toHaveTextContent('10 ft radius');
    expect(placedSection).toHaveTextContent('Target: ally');
    expect(placedSection).toHaveTextContent('Hearth Ward (+2 DR)');
    expect(placedSection).toHaveTextContent('Stormspire Totem');
    expect(placedSection).toHaveTextContent('Revealed room totem');
    expect(placedSection).toHaveTextContent('Disarmed reason: triggered');
    expect(placedSection).not.toHaveTextContent('Runic Hobble');

    // Owner match sorts before revealed non-owner totem
    const placementNodes = Array.from(placedSection.querySelectorAll('[data-totemist-placement]'));
    expect(placementNodes.map((n) => n.getAttribute('data-totemist-placement'))).toEqual([
      'pl-totem-armed',
      'pl-totem-disarmed-other',
    ]);

    const offlineSection = document.querySelector('[data-totemist-offline-tracker="true"]');
    expect(offlineSection).toHaveTextContent(TOTEMIST_WITHHELD_REASON);
    for (const label of ['+Hearth (d4)', '+Earth (d4)', '+Storm (d4)', '+Die', 'Toggle Awake/Dormant']) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
    }

    const withheldSection = document.querySelector('[data-totemist-withheld-section="true"]');
    expect(withheldSection).toHaveTextContent(TOTEMIST_WITHHELD_REASON);
    expect(screen.getByRole('button', { name: 'Automated Category-Cast Awakening' })).toBeDisabled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    });

    await waitFor(() => {
      expect(spyRefresh).toHaveBeenCalled();
      expect(refreshCalls).toEqual(['actor_placed_effect_list']);
      expect(container.querySelector('[data-totemist-armed-badge="true"]')).toHaveTextContent('2 Armed');
    });
    expect(document.querySelector('[data-totemist-placed-section="true"]')).toHaveTextContent('Cragmire Totem');
  });

  test('routes admitted Totemist spells into real SpellConsequencePanel without local resource spend', async () => {
    const socket = makeRoomSocket();
    useAuthStore.setState({ user: { uid: OWNER_UID }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: socket,
      isGMMode: false,
    });

    const affordableEntry = buildAdmittedTotemistEntry({
      defId: '22222222-2222-4222-8222-222222222222',
      name: 'Cragmire Totem',
      ap: 1,
      mana: 2,
      classId: 'totemist',
      effect: 'movement',
      movementFeet: -10,
      label: 'Earth Bind',
      restriction: 'enemy',
    });
    const priceyEntry = buildAdmittedTotemistEntry({
      defId: '33333333-3333-4333-8333-333333333333',
      name: 'World-Root Bastion',
      ap: 1,
      mana: 99,
      classId: 'totemist',
      effect: 'damageReduction',
      drAmount: 4,
      label: 'Bastion Ward',
      restriction: 'ally',
    });
    const otherClassEntry = buildAdmittedTotemistEntry({
      defId: '44444444-4444-4444-8444-444444444444',
      name: 'Frostbite Inscription',
      ap: 1,
      mana: 1,
      classId: 'inscriptor',
    });

    const char = makeTotemistCharacter({
      mana: { current: 12, max: 12 },
      actionPoints: { current: 6, max: 6 },
    });
    useCharacterStore.setState({ ...char, characters: [char] });
    useSpellConsequenceStore.setState({ authoredRoomId: ROOM_ID });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: TOKEN_ID,
          name: 'Kaelen',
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
              revision: 1,
            },
          },
        },
      ],
    });
    useCreatureStore.setState({
      creatures: [],
      creatureTokens: [
        {
          id: 'enemy-1',
          name: 'Bog Stalker',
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
              revision: 1,
            },
          },
        },
      ],
      tokens: [],
    });

    replaceAuthoredRegistry(ROOM_ID, [affordableEntry, priceyEntry, otherClassEntry]);
    useSpellConsequenceStore.setState({
      owner: null,
      authoredEntries: [affordableEntry, priceyEntry, otherClassEntry],
      authoredRoomId: ROOM_ID,
      registryRevision: 1,
    });
    expect(selectOwnerAttachment(CASTER_REF).success).toBe(true);

    render(
      <>
        <TotemistResourceDisplay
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

    fireEvent.click(screen.getByRole('button', { name: /Totemist Totem Vessels — open menu/i }));

    const spellsSection = document.querySelector('[data-totemist-spells-section="true"]');
    expect(spellsSection).toHaveTextContent('Cragmire Totem');
    expect(spellsSection).toHaveTextContent('World-Root Bastion');
    expect(spellsSection).not.toHaveTextContent('Frostbite Inscription');

    const priceyBtn = screen.getByRole('button', { name: 'Cast World-Root Bastion' });
    expect(priceyBtn).toBeDisabled();
    const castBtn = screen.getByRole('button', { name: 'Cast Cragmire Totem' });
    expect(castBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(castBtn);
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Totem Vessels Menu' })).not.toBeInTheDocument();
      const ownerState = useSpellConsequenceStore.getState().owner;
      expect(ownerState).toBeTruthy();
      expect(ownerState.spellId).toBe(affordableEntry.id);
      expect(ownerState.origin?.producer).toBe('totemist-hud');
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Cragmire Totem', level: 3 })).toBeInTheDocument();
    });
    expect(useCharacterStore.getState().mana.current).toBe(12);
    expect(useCharacterStore.getState().actionPoints.current).toBe(6);
    expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(12);
    expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(6);
  });

  test('preserves legacy totemic_attunement read-only without converting or mutating it', () => {
    const legacyInput = { type: 'totemic_attunement', attunement: 4, activePylons: 2, current: 4, max: 10 };
    const beforeSnapshot = JSON.stringify(legacyInput);
    const onUpdate = jest.fn();

    expect(extractLegacyTotemicAttunement(legacyInput)).toEqual({
      attunement: 4,
      maxAttunement: 10,
      activePylons: 2,
      maxPylons: 3,
    });
    expect(normalizeTotemVessels(legacyInput).vessels).toEqual([
      { id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' },
      { id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' },
      { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
    ]);

    render(
      <TotemistResourceDisplay
        resource={legacyInput}
        onClassResourceUpdate={onUpdate}
      />
    );

    const svg = screen.getByRole('img', { name: /Legacy Totemic Attunement: 4\/10 Attunement · 2\/3 Pylons/i });
    expect(svg).toBeInTheDocument();
    expect(svg.getAttribute('aria-label')).toMatch(/Totem Vessels: Hearth d4 Dormant, Earth d4 Dormant, Storm d4 Dormant/i);

    const trigger = screen.getByRole('button', { name: /Totemist Totem Vessels — open menu/i });
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Legacy Totemic Attunement: 4\/10 Attunement · 2\/3 Pylons \(read-only\)/i);
    fireEvent.mouseLeave(trigger);

    fireEvent.click(trigger);
    const legacyNotice = document.querySelector('[data-totemist-legacy-notice="true"]');
    expect(legacyNotice).toHaveTextContent('Legacy Totemic Attunement (4/10 Attunement · 2/3 Pylons) preserved read-only without mutation.');
    expect(onUpdate).not.toHaveBeenCalled();
    expect(JSON.stringify(legacyInput)).toBe(beforeSnapshot);
  });

  test('conceals vessel states, armed placements, tooltip details, and menu content for hidden actors', () => {
    useAuthStore.setState({ user: { uid: 'viewer-uid' }, isAuthenticated: true });
    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: makeRoomSocket(),
      isGMMode: false,
    });

    const char = makeTotemistCharacter({
      classResource: {
        type: 'totemist-vessels',
        current: 2,
        max: 3,
        vessels: [
          { id: 'hearth', name: 'Hearth', die: 'd10', state: 'awake' },
          { id: 'earth', name: 'Earth', die: 'd8', state: 'awake' },
          { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
        ],
      },
    });
    useCharacterStore.setState({ ...char, characters: [char] });
    useSpellConsequenceStore.setState({ authoredRoomId: ROOM_ID });
    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: TOKEN_ID,
          name: 'Kaelen',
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
              revision: 1,
            },
          },
        },
      ],
    });
    usePlacedEffectStore.setState({
      roomId: ROOM_ID,
      projection: {
        revision: 1,
        placements: [
          {
            placementId: 'pl-hidden-totem',
            family: 'totem',
            abilityName: 'Secret Hearth Totem',
            armed: true,
            state: 'armed',
            location: { mapId: 'default', position: { x: 400, y: 300 }, radiusFeet: 10 },
            owner: CASTER_REF,
          },
        ],
      },
    });

    const { container } = render(
      <TotemistResourceDisplay
        characterId={CHAR_ID}
        tokenId={TOKEN_ID}
        instanceId={TOKEN_ID}
        ownerUid={OWNER_UID}
        isOwner={false}
      />
    );

    expect(screen.getByRole('img', { name: 'Totem Vessels: Concealed' })).toBeInTheDocument();
    expect(container.querySelector('[data-totemist-armed-badge="true"]')).not.toBeInTheDocument();
    const vesselNodes = container.querySelectorAll('[data-totem-vessel]');
    expect(vesselNodes).toHaveLength(3);
    vesselNodes.forEach((node) => {
      expect(node.getAttribute('data-vessel-state')).toBe('hidden');
      expect(node.getAttribute('data-vessel-die')).toBe('hidden');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Totemist Totem Vessels info' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Concealed/i);

    fireEvent.click(screen.getByRole('button', { name: /Totem Vessels Concealed — open menu/i }));
    const dialog = screen.getByRole('dialog', { name: 'Totem Vessels Menu' });
    expect(dialog).toHaveTextContent('Concealed');
    expect(dialog).not.toHaveTextContent('Secret Hearth Totem');
    expect(dialog).not.toHaveTextContent('d10');
  });

  test('is excluded from Short Rest recovery and preserves Totem Vessels and legacy totemic_attunement', () => {
    const vesselsResource = {
      type: 'totemist-vessels',
      current: 1,
      max: 3,
      vessels: [
        { id: 'hearth', name: 'Hearth', die: 'd8', state: 'awake' },
        { id: 'earth', name: 'Earth', die: 'd6', state: 'dormant' },
        { id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' },
      ],
      attunement: 4,
      activePylons: 2,
    };
    const char = makeTotemistCharacter({
      health: { current: 20, max: 28 },
      mana: { current: 8, max: 12 },
      classResource: vesselsResource,
    });
    useCharacterStore.setState({ ...char, characters: [char] });

    act(() => {
      useGameStore.getState().takeShortRest();
    });

    expect(useCharacterStore.getState().classResource).toEqual(vesselsResource);

    const legacyResource = {
      type: 'totemic_attunement',
      current: 5,
      max: 10,
      attunement: 5,
      activePylons: 2,
    };
    useCharacterStore.setState({
      ...char,
      classResource: legacyResource,
    });

    act(() => {
      useGameStore.getState().takeShortRest();
    });

    expect(useCharacterStore.getState().classResource).toEqual(legacyResource);
  });
});
