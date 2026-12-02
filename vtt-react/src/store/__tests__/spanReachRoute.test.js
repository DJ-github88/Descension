import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import useCharacterStore from '../characterStore';
import useCharacterTokenStore from '../characterTokenStore';
import useCombatStore from '../combatStore';
import useGameStore from '../gameStore';
import useMapStore from '../mapStore';
import useLevelEditorStore from '../levelEditorStore';
import { registerStore } from '../storeRegistry';
import { assembleCharacterWorkingData } from '../characterHelpers';
import { buildCharacterResourceSnapshot } from '../../utils/characterResourceSnapshot';
import { getDerivedStatBreakdown } from '../../utils/statCalculationBreakdown';
import { movementBaseSpeed, resolveCharacterTokenSpeed } from '../../utils/conditionUtils';
import { buildPartyCharacterData } from '../../components/multiplayer/roomJoinHandler';
import CharacterManagement from '../../components/account/CharacterManagement';
import GeneralStatTooltip from '../../components/tooltips/GeneralStatTooltip';
import MovementVisualization from '../../components/grid/MovementVisualization';

jest.mock('../../services/subscriptionService', () => ({
  __esModule: true,
  default: {
    getSubscriptionStatus: jest.fn(async () => ({ tier: 'free' })),
    canCreateCharacter: jest.fn(async () => ({ canCreate: true, tierName: 'Free', limit: 10, currentCount: 0, isUnlimited: true }))
  }
}));

jest.mock('../../services/actorConsequenceService', () => ({
  inSharedRoom: jest.fn(() => false),
  refOf: jest.fn(() => null),
  roomResourceProjection: jest.fn(() => null),
  refreshActorSnapshot: jest.fn(async () => ({ success: true })),
  reconcileOwner: jest.fn(),
  routeTokenState: jest.fn(() => false)
}));

const BASE_STATS = { strength: 10, agility: 10, constitution: 10, intelligence: 10, spirit: 10, charisma: 10 };

const makeAncestry = (traversalPick) => ({
  heritageId: 'ithran_groven',
  core: 'ithran_vat_knit_flesh',
  catalogVersion: 1,
  finalizedAt: '2026-11-24T00:00:00.000Z',
  picks: {
    traversal: traversalPick,
    reading: 'toll_keepers_eye',
    hunt: 'fiber_cord_snare_ithran'
  }
});

const makeAmordjinInput = (name, ancestry) => ({
  name,
  race: 'groven',
  subrace: 'ithran_groven',
  class: 'Arcanoneer',
  level: 1,
  baseStats: { ...BASE_STATS },
  stats: { ...BASE_STATS },
  statsModel: 'base+earned@1',
  ancestry,
  equipment: {},
  inventory: { items: [], currency: { platinum: 0, gold: 0, silver: 0, copper: 0 }, encumbranceState: 'normal' }
});

describe('Amordjin (ithran_groven) Span Reach vs Chasm Leap vs Legacy full route', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    registerStore('characterStore', useCharacterStore);
    registerStore('characterTokenStore', useCharacterTokenStore);
    registerStore('gameStore', useGameStore);
    registerStore('mapStore', useMapStore);
    registerStore('levelEditorStore', useLevelEditorStore);
    registerStore('authStore', { getState: () => ({ user: { uid: 'owner-uid' } }) });
    registerStore('creatureStore', { getState: () => ({ tokens: [], creatures: [] }) });
    registerStore('partyStore', { getState: () => ({ partyMembers: [], updatePartyMember: jest.fn() }) });
    registerStore('conditionStore', { getState: () => ({ decrementRoundBasedConditions: jest.fn(), getActiveEffects: () => ({}) }) });
    useLevelEditorStore.getState().clearWeatherEffects?.();
    useCombatStore.getState().forceResetCombat();
    useCombatStore.getState().resetMovementState();
    useCombatStore.getState().initializeStore();
    useCharacterTokenStore.setState({ characterTokens: [] });
    useGameStore.setState({
      isInMultiplayer: false,
      multiplayerRoom: null,
      multiplayerSocket: { id: 'sock-1', connected: false, emit: jest.fn() },
      currentPlayer: { id: 'player-1', name: 'Player 1' },
      showMovementVisualization: true,
      feetPerTile: 5
    });
  });

  test('Hop 3: createCharacter, assembleCharacterWorkingData, and roster card resolve 40ft / 30ft / 40ft', async () => {
    const spanChar = await useCharacterStore.getState().createCharacter(
      makeAmordjinInput('Span Amordjin', makeAncestry('ithran_span_reach'))
    );
    const leapChar = await useCharacterStore.getState().createCharacter(
      makeAmordjinInput('Leap Amordjin', makeAncestry('ithran_chasm_leap'))
    );
    const legacyChar = await useCharacterStore.getState().createCharacter(
      makeAmordjinInput('Legacy Amordjin', null)
    );

    expect(spanChar.movementSpeed).toBe(40);
    expect(leapChar.movementSpeed).toBe(30);
    expect(legacyChar.movementSpeed).toBe(40);

    // Working data refresh keeps movementSpeed aligned across save
    const spanSaved = assembleCharacterWorkingData({ ...useCharacterStore.getState(), ...spanChar, characters: [spanChar] }, spanChar.inventory);
    const leapSaved = assembleCharacterWorkingData({ ...useCharacterStore.getState(), ...leapChar, characters: [leapChar] }, leapChar.inventory);
    const legacySaved = assembleCharacterWorkingData({ ...useCharacterStore.getState(), ...legacyChar, characters: [legacyChar] }, legacyChar.inventory);
    expect(spanSaved.movementSpeed).toBe(40);
    expect(leapSaved.movementSpeed).toBe(30);
    expect(legacySaved.movementSpeed).toBe(40);

    // Roster card uses snapshot even if an older record carried stale movementSpeed: 30
    const staleSpanRecord = { ...spanChar, movementSpeed: 30 };
    const staleLegacyRecord = { ...legacyChar, movementSpeed: undefined };
    useCharacterStore.setState({
      characters: [staleSpanRecord, leapChar, staleLegacyRecord],
      loadCharacters: jest.fn(async () => [staleSpanRecord, leapChar, staleLegacyRecord])
    });

    render(
      <MemoryRouter>
        <CharacterManagement user={{ uid: 'owner-uid' }} />
      </MemoryRouter>
    );

    expect(await screen.findByText('Span Amordjin')).toBeInTheDocument();
    const speedTexts = screen.getAllByText(/^(30|40)ft$/).map(el => el.textContent);
    expect(speedTexts).toEqual(['30ft', '40ft', '40ft']);
  });

  test('Hop 4: statCalculationBreakdown, GeneralStatTooltip, and infoSlice agree on 40ft / 30ft / 40ft without double-counting', () => {
    const spanBreakdown = getDerivedStatBreakdown('movement', makeAmordjinInput('Span', makeAncestry('ithran_span_reach')));
    const leapBreakdown = getDerivedStatBreakdown('movement', makeAmordjinInput('Leap', makeAncestry('ithran_chasm_leap')));
    const legacyBreakdown = getDerivedStatBreakdown('movement', makeAmordjinInput('Legacy', null));

    expect(spanBreakdown).toMatchObject({ baseValue: 30, racial: 10, racialLabel: 'Span-Reach Agility', finalValue: '40 ft' });
    expect(leapBreakdown).toMatchObject({ baseValue: 30, racial: 0, finalValue: '30 ft' });
    expect(legacyBreakdown).toMatchObject({ baseValue: 30, racial: 10, racialLabel: 'Span-Reach Agility', finalValue: '40 ft' });

    // Encumbrance & exhaustion match calculateDerivedStats (both 'movement' and 'Movement Speed' keys)
    const encumberedSpan = getDerivedStatBreakdown('Movement Speed', {
      ...makeAmordjinInput('Enc Span', makeAncestry('ithran_span_reach')),
      encumbranceState: 'encumbered'
    });
    expect(encumberedSpan).toMatchObject({
      baseValue: 30,
      racial: 10,
      racialLabel: 'Span-Reach Agility',
      encumbrance: -10,
      finalValue: '30 ft'
    });
    expect(getDerivedStatBreakdown('Movement Speed', makeAmordjinInput('Unenc Span', makeAncestry('ithran_span_reach'))).finalValue).toBe('40 ft');

    const exhaustedSpan = getDerivedStatBreakdown('movement', {
      ...makeAmordjinInput('Exh Span', makeAncestry('ithran_span_reach')),
      exhaustionLevel: 2
    });
    expect(exhaustedSpan.finalValue).toBe('20 ft');

    // Tooltip formats 30 (base) +10 (Span-Reach Agility) = 40 ft
    render(<GeneralStatTooltip stat="Movement Speed" value={40} breakdown={spanBreakdown} />);
    expect(screen.getByText(/30 \(base\) \+10 \(Span-Reach Agility\) = 40 ft/)).toBeInTheDocument();

    // infoSlice sets racialSpeed including permanent Span-Reach bonus
    useCharacterStore.setState({ race: 'groven', subrace: '', ancestry: makeAncestry('ithran_span_reach') });
    useCharacterStore.getState().updateCharacterInfo('subrace', 'ithran_groven');
    expect(useCharacterStore.getState().racialSpeed).toBe(40);
    useCharacterStore.getState().updateCharacterInfo('ancestry', makeAncestry('ithran_chasm_leap'));
    expect(useCharacterStore.getState().racialSpeed).toBe(30);
    useCharacterStore.getState().updateCharacterInfo('ancestry', null);
    expect(useCharacterStore.getState().racialSpeed).toBe(40);
  });

  test('Hop 5: combatStore, MovementVisualization, and movementBaseSpeed honor Span Reach 40ft vs Chasm Leap 30ft even for remote tokens', () => {
    window.gridSystem = {
      worldToGrid: (x, y) => ({ x: Math.round(x / 50), y: Math.round(y / 50) }),
      getGridState: () => ({ gridSize: 50 }),
      worldToScreen3D: (x, y) => ({ x, y }),
      findPath: (start, end) => {
        const tiles = Math.abs(Math.round((end.x - start.x) / 50)) + Math.abs(Math.round((end.y - start.y) / 50));
        return { totalFeet: tiles * 5, blocked: false, worldPath: [start, end] };
      }
    };

    try {
      useGameStore.setState({
        showMovementVisualization: true,
        feetPerTile: 5,
        isInMultiplayer: true,
        currentPlayer: { id: 'viewer-p' },
        multiplayerSocket: { id: 'viewer-sock' }
      });
      // Viewer locally has a 30ft character while inspecting/validating remote Span Reach & Legacy tokens
      useCharacterStore.setState({
        currentCharacterId: 'viewer-char',
        name: 'Viewer',
        derivedStats: { moveSpeed: 30, maxActionPoints: 3 },
        actionPoints: { current: 3, max: 3 }
      });

      const remoteSpanToken = {
        id: 'tok-span',
        ownerUserId: 'remote-uid-1',
        playerId: 'remote-p1',
        character: { id: 'char-span', name: 'Span Amordjin', movementSpeed: 40, stats: { agility: 10 }, actionPoints: { current: 3, max: 3 } },
        state: { conditions: [] }
      };
      const remoteLeapToken = {
        id: 'tok-leap',
        ownerUserId: 'remote-uid-2',
        playerId: 'remote-p2',
        character: { id: 'char-leap', name: 'Leap Amordjin', movementSpeed: 30, stats: { agility: 10 }, actionPoints: { current: 3, max: 3 } },
        state: { conditions: [] }
      };
      const remoteLegacyToken = {
        id: 'tok-legacy',
        ownerUserId: 'remote-uid-3',
        playerId: 'remote-p3',
        character: { id: 'char-legacy', name: 'Legacy Amordjin', movementSpeed: 40, stats: { agility: 10 }, actionPoints: { current: 3, max: 3 } },
        state: { conditions: [] }
      };

      expect(resolveCharacterTokenSpeed(remoteSpanToken)).toBe(40);
      expect(movementBaseSpeed(remoteSpanToken, [])).toBe(40);
      expect(movementBaseSpeed(remoteLeapToken, [])).toBe(30);
      expect(movementBaseSpeed({ creatureId: 'c1', stats: { speed: 20 } }, [{ id: 'c1', stats: { speed: 35 } }])).toBe(35);

      useCharacterTokenStore.setState({ characterTokens: [remoteSpanToken, remoteLeapToken, remoteLegacyToken] });
      useCombatStore.getState().startCombat([remoteSpanToken, remoteLeapToken, remoteLegacyToken], []);

      // 35ft move (7 tiles = 350px)
      const span35 = useCombatStore.getState().validateMovement('tok-span', { x: 0, y: 0 }, { x: 350, y: 0 }, [], 5);
      const leap35 = useCombatStore.getState().validateMovement('tok-leap', { x: 0, y: 0 }, { x: 350, y: 0 }, [], 5);
      const legacy35 = useCombatStore.getState().validateMovement('tok-legacy', { x: 0, y: 0 }, { x: 350, y: 0 }, [], 5);

      expect(span35).toMatchObject({ isValid: true, creatureSpeed: 40, additionalAPNeeded: 1, currentMoveFeet: 35 });
      expect(leap35).toMatchObject({ isValid: true, creatureSpeed: 30, additionalAPNeeded: 2, currentMoveFeet: 35 });
      expect(legacy35).toMatchObject({ isValid: true, creatureSpeed: 40, additionalAPNeeded: 1, currentMoveFeet: 35 });

      expect(useCombatStore.getState().getRemainingMovement('tok-span', [])).toBe(40);
      expect(useCombatStore.getState().getRemainingMovement('tok-leap', [])).toBe(30);
      expect(useCombatStore.getState().getMovementInfo('tok-span', [])).toMatchObject({ creatureSpeed: 40, remainingMovement: 40 });
      expect(useCombatStore.getState().getMovementInfo('tok-leap', [])).toMatchObject({ creatureSpeed: 30, remainingMovement: 30 });

      const { rerender } = render(
        <MovementVisualization
          tokenId="tok-span"
          startPosition={{ x: 0, y: 0 }}
          currentPosition={{ x: 350, y: 0 }}
          gridSystem={window.gridSystem}
          wallData={{}}
        />
      );
      expect(screen.getByText('35/40ft (+1 AP)')).toBeInTheDocument();

      rerender(
        <MovementVisualization
          tokenId="tok-leap"
          startPosition={{ x: 0, y: 0 }}
          currentPosition={{ x: 350, y: 0 }}
          gridSystem={window.gridSystem}
          wallData={{}}
        />
      );
      expect(screen.getByText('35/60ft (+2 AP)')).toBeInTheDocument();
    } finally {
      delete window.gridSystem;
    }
  });

  test('Hop 6: multiplayerSlice, characterTokenStore, and buildPartyCharacterData forward ancestry, subrace, and movementSpeed while keeping secondary tokens cosmetic-only', async () => {
    const emitted = [];
    const socket = {
      id: 'sock-1',
      connected: true,
      emit: jest.fn((event, payload, ack) => {
        emitted.push({ event, payload });
        if (typeof ack === 'function') ack({ success: true });
      })
    };

    useGameStore.setState({
      isInMultiplayer: true,
      multiplayerRoom: { id: 'room-1' },
      multiplayerSocket: socket,
      currentPlayer: { id: 'player-1', name: 'Amordjin Player' }
    });

    const spanAncestry = makeAncestry('ithran_span_reach');
    useCharacterStore.setState({
      currentCharacterId: 'char-span',
      name: 'Span Amordjin',
      race: 'groven',
      subrace: 'ithran_groven',
      ancestry: spanAncestry,
      class: 'Arcanoneer',
      level: 1,
      stats: { ...BASE_STATS },
      derivedStats: { moveSpeed: 40 },
      health: { current: 50, max: 50 },
      mana: { current: 50, max: 50 },
      actionPoints: { current: 3, max: 3 },
      racialTraits: []
    });

    useCharacterStore.getState().syncWithMultiplayer();
    const charSync = emitted.find(e => e.event === 'character_updated');
    expect(charSync.payload.character.movementSpeed).toBe(40);
    expect(charSync.payload.character.ancestry).toEqual(spanAncestry);
    expect(charSync.payload.character.subrace).toBe('ithran_groven');

    useCharacterTokenStore.setState({
      characterTokens: [
        {
          id: 'pc-primary',
          ownerUserId: 'owner-uid',
          name: 'Old',
          character: { id: 'char-span', name: 'Old' },
          state: { actorContract: { version: 1, primary: true, revision: 1, ownerUid: 'owner-uid', characterId: 'char-span' } }
        },
        {
          id: 'pc-secondary',
          ownerUserId: 'owner-uid',
          name: 'Old',
          character: { id: 'char-span', name: 'Old' },
          state: { actorContract: { version: 1, primary: false, revision: 1, ownerUid: 'owner-uid', characterId: 'char-span' } }
        }
      ]
    });

    useCharacterTokenStore.getState().refreshLocalPlayerSnapshot();
    await new Promise(resolve => setTimeout(resolve, 25));

    const primaryTokenEmit = emitted.find(e => e.event === 'character_token_updated' && e.payload.tokenId === 'pc-primary').payload;
    const secondaryTokenEmit = emitted.find(e => e.event === 'character_token_updated' && e.payload.tokenId === 'pc-secondary').payload;

    expect(primaryTokenEmit.character.movementSpeed).toBe(40);
    expect(primaryTokenEmit.character.subrace).toBe('ithran_groven');
    expect(primaryTokenEmit.character.ancestry).toEqual(spanAncestry);
    expect(secondaryTokenEmit.character.movementSpeed).toBeUndefined();
    expect(secondaryTokenEmit.character.ancestry).toBeUndefined();

    // Party/reconnect character builder preserves ancestry, subrace, movementSpeed, stats, and equipment
    const builtLeap = buildPartyCharacterData({
      id: 'char-leap',
      race: 'groven',
      subrace: 'ithran_groven',
      ancestry: makeAncestry('ithran_chasm_leap'),
      movementSpeed: 30,
      stats: { ...BASE_STATS },
      equipment: { mainHand: { name: 'Staff' } }
    });
    expect(builtLeap.ancestry.picks.traversal).toBe('ithran_chasm_leap');
    expect(builtLeap.movementSpeed).toBe(30);
    expect(builtLeap.subrace).toBe('ithran_groven');
    expect(buildCharacterResourceSnapshot(builtLeap).derivedStats.moveSpeed).toBe(30);
  });
});
