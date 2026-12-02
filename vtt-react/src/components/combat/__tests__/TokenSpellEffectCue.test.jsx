import React from 'react';
import { render, act } from '@testing-library/react';
import { TokenCombatFloats } from '../FloatingCombatText';
import useAuthStore from '../../../store/authStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCombatStore from '../../../store/combatStore';
import useConditionStore from '../../../store/conditionStore';
import useCreatureStore from '../../../store/creatureStore';
import useGameStore from '../../../store/gameStore';
import useMapStore from '../../../store/mapStore';
import usePartyStore from '../../../store/partyStore';
import { registerStore } from '../../../store/storeRegistry';
import {
  actorKey,
  buildFeed,
  hydrateAcceptedReceipts,
  publishAcceptedResult,
  resetCombatFeed,
  useCombatFeedStore
} from '../../../services/acceptedResultFeed';
import { applyAcceptedConsequence } from '../../../services/actorConsequenceService';
import { applyRoomSnapshot } from '../../../services/silentRoomHydration';

const ROOM_ID = 'room-b46-cue-1';
const MAP_ID = 'map-b46-1';
const DEF_HASH = 'p9-spell:v1/599898d64f316c34af68f1e94fa0aa4aa5c8c6f30ad1483eaf16eda444f243ca';

const pcRef = {
  kind: 'character',
  roomId: ROOM_ID,
  mapId: MAP_ID,
  tokenId: 'pc-tok-1',
  instanceId: 'pc-inc-1',
  ownerUid: 'owner-1',
  characterId: 'char-ilse'
};

const foeRef = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: MAP_ID,
  tokenId: 'foe-tok-1',
  instanceId: 'foe-inc-1'
};

const hiddenFoeRef = {
  kind: 'creature',
  roomId: ROOM_ID,
  mapId: MAP_ID,
  tokenId: 'hidden-foe-tok-1',
  instanceId: 'hidden-foe-inc-1'
};

function makePcToken(overrides = {}) {
  return {
    id: pcRef.tokenId,
    mapId: MAP_ID,
    name: 'Ilse',
    ownerUserId: pcRef.ownerUid,
    character: {
      id: pcRef.characterId,
      name: 'Ilse',
      class: 'Arcanoneer',
      health: { current: 24, max: 30 },
      mana: { current: 10, max: 30 },
      actionPoints: { current: 3, max: 4 }
    },
    state: {
      currentHp: 24,
      maxHp: 30,
      currentMana: 10,
      maxMana: 30,
      currentActionPoints: 3,
      maxAP: 4,
      actorContract: { version: 1, ...pcRef, revision: 1, primary: true }
    },
    ...overrides
  };
}

function makeCreatureToken(ref, name, hp = 50, { hidden = false } = {}) {
  return {
    id: ref.tokenId,
    mapId: MAP_ID,
    name,
    creatureId: `${ref.tokenId}-tpl`,
    ...(hidden ? { hiddenFromPlayers: true } : {}),
    state: {
      currentHp: hp,
      maxHp: 50,
      currentMana: 0,
      maxMana: 0,
      currentActionPoints: 3,
      maxAP: 3,
      ...(hidden ? { hiddenFromPlayers: true } : {}),
      actorContract: { version: 1, ...ref, revision: 1 }
    }
  };
}

function makeArcSparkReceipt({
  commandId = 'cmd-arc-1',
  commitSequence = 11,
  targetRef = foeRef,
  targetAfterHp = 40,
  definitionId = 'arc_spark_bolt',
  definitionVersionOrHash = DEF_HASH,
  spellName = 'Marrow-Piercing Slug',
  targets = null,
  extraActors = [],
  includeTarget = true,
  includeAdjudication = true
} = {}) {
  const chosenPayload = targets
    ? {
        capability: 'authored-area:v1',
        spellName,
        kind: 'damage',
        targets: targets.map((t) => ({ ref: t, finalAmount: 10, adjustmentReason: '' }))
      }
    : {
        capability: 'p9-spell:v1',
        spellName,
        kind: 'damage',
        damageTypes: ['arcane']
      };

  const actors = [
    {
      ref: pcRef,
      beforeRevision: 1,
      afterRevision: 2,
      finalResources: { hp: { current: 24, temp: 0 }, mana: { current: 6, temp: 0 }, ap: { current: 2, temp: 0 } }
    }
  ];
  if (targets) {
    for (const ref of targets) {
      actors.push({
        ref,
        beforeRevision: 1,
        afterRevision: 2,
        finalResources: { hp: { current: targetAfterHp, temp: 0 }, mana: { current: 0, temp: 0 }, ap: { current: 3, temp: 0 } }
      });
    }
  } else if (includeTarget && targetRef) {
    actors.push({
      ref: targetRef,
      beforeRevision: 1,
      afterRevision: 2,
      finalResources: { hp: { current: targetAfterHp, temp: 0 }, mana: { current: 0, temp: 0 }, ap: { current: 3, temp: 0 } }
    });
  }
  actors.push(...extraActors);

  return {
    version: 1,
    roomId: ROOM_ID,
    commandId,
    admissionEpoch: 'epoch-b46-1',
    commitSequence,
    checkpointRevision: 1,
    acceptedAt: 1795210000000 + commitSequence,
    authorization: { kind: 'gm', authorizerUid: 'gm-1' },
    source: pcRef,
    ...(targets ? { targets } : includeTarget && targetRef ? { target: targetRef } : {}),
    ...(includeAdjudication
      ? {
          adjudication: {
            definitionId,
            definitionVersionOrHash,
            chosenResult: JSON.stringify(chosenPayload),
            finalAmount: 10,
            adjustmentReason: ''
          }
        }
      : {}),
    actors
  };
}

function makeBeforeSnapshot({ includeHidden = false } = {}) {
  const before = {
    [actorKey(pcRef)]: {
      revision: 1,
      name: 'Ilse',
      pools: { hp: { current: 24, temp: 0 }, mana: { current: 10, temp: 0 }, ap: { current: 3, temp: 0 } }
    },
    [actorKey(foeRef)]: {
      revision: 1,
      name: 'Ashbound Hound',
      pools: { hp: { current: 50, temp: 0 }, mana: { current: 0, temp: 0 }, ap: { current: 3, temp: 0 } }
    }
  };
  if (includeHidden) {
    before[actorKey(hiddenFoeRef)] = {
      revision: 1,
      name: 'Veiled Stalker',
      pools: { hp: { current: 50, temp: 0 }, mana: { current: 0, temp: 0 }, ap: { current: 3, temp: 0 } }
    };
  }
  return before;
}

describe('TokenSpellEffectCue B46 map playback proofs', () => {
  let pcToken;
  let foeToken;
  let hiddenFoeToken;

  beforeEach(() => {
    jest.useFakeTimers();
    registerStore('authStore', useAuthStore);
    registerStore('characterStore', useCharacterStore);
    registerStore('characterTokenStore', useCharacterTokenStore);
    registerStore('combatStore', useCombatStore);
    registerStore('conditionStore', useConditionStore);
    registerStore('creatureStore', useCreatureStore);
    registerStore('gameStore', useGameStore);
    registerStore('mapStore', useMapStore);
    registerStore('partyStore', usePartyStore);

    pcToken = makePcToken();
    foeToken = makeCreatureToken(foeRef, 'Ashbound Hound', 50);
    hiddenFoeToken = makeCreatureToken(hiddenFoeRef, 'Veiled Stalker', 50, { hidden: true });

    useAuthStore.setState({ user: { uid: 'observer-1' } });
    useGameStore.setState({
      isGMMode: false,
      multiplayerRoom: { id: ROOM_ID },
      isInMultiplayer: true
    });
    useCharacterTokenStore.setState({ characterTokens: [pcToken] });
    useCreatureStore.setState({
      creatures: [
        { id: foeToken.creatureId, name: 'Ashbound Hound' },
        { id: hiddenFoeToken.creatureId, name: 'Veiled Stalker' }
      ],
      creatureTokens: [foeToken, hiddenFoeToken],
      tokens: [foeToken, hiddenFoeToken]
    });
    resetCombatFeed(ROOM_ID);
  });

  afterEach(() => {
    act(() => {
      resetCombatFeed(null);
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });

  test('plays Arcane Impact Burst once on live settled arc_spark_bolt target, dedupes redelivery, and expires', () => {
    const pcRender = render(<TokenCombatFloats token={pcToken} />);
    const foeRender = render(<TokenCombatFloats token={foeToken} squash={0.5} />);

    const settled = {
      success: true,
      receipt: makeArcSparkReceipt({ commandId: 'cmd-live-once', commitSequence: 10 })
    };
    const before = makeBeforeSnapshot();

    act(() => {
      publishAcceptedResult({ result: settled, before, live: true });
      // Duplicate delivery (ACK + socket broadcast for the same commandId) must play once total.
      publishAcceptedResult({ result: settled, before, live: true });
    });

    const foeCues = foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]');
    expect(foeCues).toHaveLength(1);
    expect(foeCues[0]).toHaveAttribute('data-effect-id', 'arcane-impact-burst');
    expect(foeCues[0]).toHaveAttribute('data-command-id', 'cmd-live-once');

    const img = foeRender.container.querySelector('.token-spell-cue__sprite');
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('/assets/icons/abilities/Force/Energy%20Burst.png');
    expect(foeRender.container.querySelector('.token-spell-cue-layer')).toHaveStyle('transform: scaleY(2)');

    // Source caster receives zero target impact cues.
    expect(pcRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);

    // Effect cleans up cleanly after its burst duration completes.
    act(() => {
      jest.advanceTimersByTime(850);
    });
    expect(foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);
    expect(useCombatFeedStore.getState().effectCues).toEqual({});
  });

  test('refused cast produces zero map effect cues', () => {
    const foeRender = render(<TokenCombatFloats token={foeToken} />);
    const refused = {
      success: false,
      code: 'actor_stunned',
      receipt: makeArcSparkReceipt({ commandId: 'cmd-refused-1', commitSequence: 11 })
    };

    act(() => {
      const applied = applyAcceptedConsequence(refused, undefined, { live: true });
      expect(applied).toBe(false);
      publishAcceptedResult({ result: refused, before: makeBeforeSnapshot(), live: true });
    });

    expect(foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);
    expect(useCombatFeedStore.getState().effectCues).toEqual({});
  });

  test('hidden targets receive zero observer cues across redacted single-target, unrendered FOV, and partial multi-target casts', () => {
    const pcRender = render(<TokenCombatFloats token={pcToken} />);
    const foeRender = render(<TokenCombatFloats token={foeToken} />);

    // 1. Server-projected single-target cast against hidden creature strips target and adjudication.
    const serverRedacted = {
      success: true,
      receipt: makeArcSparkReceipt({
        commandId: 'cmd-hidden-single-redacted',
        commitSequence: 12,
        includeTarget: false,
        includeAdjudication: false
      })
    };

    // 2. Hidden / outside-FOV creature token is not mounted in TokenCombatFloats (rendered=false).
    const unmountedHidden = {
      success: true,
      receipt: makeArcSparkReceipt({
        commandId: 'cmd-hidden-unmounted',
        commitSequence: 13,
        targetRef: hiddenFoeRef
      })
    };

    // 3. Partial multi-target cast: Hound is visible, Veiled Stalker is hidden.
    const partialArea = {
      success: true,
      receipt: makeArcSparkReceipt({
        commandId: 'cmd-partial-area',
        commitSequence: 14,
        definitionId: 'arc_spark_bolt',
        definitionVersionOrHash: `authored-area:v1/${'b'.repeat(64)}`,
        targets: [foeRef, hiddenFoeRef]
      })
    };

    const before = makeBeforeSnapshot({ includeHidden: true });

    act(() => {
      publishAcceptedResult({ result: serverRedacted, before, live: true });
      publishAcceptedResult({ result: unmountedHidden, before, live: true });
      publishAcceptedResult({ result: partialArea, before, live: true });
    });

    expect(pcRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);
    // Only the visible target from the partial multi-target cast plays a cue; hidden target has 0.
    const foeCues = foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]');
    expect(foeCues).toHaveLength(1);
    expect(foeCues[0]).toHaveAttribute('data-command-id', 'cmd-partial-area');
    expect(useCombatFeedStore.getState().effectCues[actorKey(hiddenFoeRef)]).toBeUndefined();

    // Even if hiddenFoeToken is temporarily mounted in a test, viewer.reportable blocks observer cue playback.
    const directFeed = buildFeed({
      result: unmountedHidden,
      before,
      live: true,
      viewer: {
        reportable: (ref) => ref.tokenId !== hiddenFoeRef.tokenId,
        rendered: () => true
      }
    });
    expect(directFeed.effectCues).toBeUndefined();
  });

  test('reloading result history restores narration with zero repeat effect playback', () => {
    const mockSocket = { id: 'sock-reload-1', connected: true };
    useGameStore.setState({
      isGMMode: false,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: mockSocket,
      isInMultiplayer: true
    });
    const foeRender = render(<TokenCombatFloats token={foeToken} />);
    const settledReceipt = makeArcSparkReceipt({
      commandId: 'cmd-reload-history-1',
      commitSequence: 20
    });

    act(() => {
      const snapshotRes = applyRoomSnapshot({
        roomId: ROOM_ID,
        correlated: true,
        gameState: {
          defaultMapId: MAP_ID,
          actorProjection: { version: 1, roomId: ROOM_ID, epoch: 'epoch-b46-1', cut: 1 },
          maps: {
            [MAP_ID]: {
              id: MAP_ID,
              name: 'Arena',
              tokens: { [foeToken.id]: foeToken },
              characterTokens: { [pcToken.id]: pcToken }
            }
          },
          actorConsequences: {
            version: 1,
            admissionEpoch: 'epoch-b46-1',
            commitSequence: 20,
            replayFloor: 0,
            receipts: [settledReceipt]
          }
        }
      });
      expect(snapshotRes.applied).toBe(true);
    });

    const stateAfterReload = useCombatFeedStore.getState();
    expect(stateAfterReload.narration.history.some((item) => item.id === `p13a:${ROOM_ID}:cmd-reload-history-1`)).toBe(true);
    expect(stateAfterReload.effectCues).toEqual({});
    expect(foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);

    // Repeating hydrateAcceptedReceipts is a no-op and produces 0 cues.
    act(() => {
      const addedAgain = hydrateAcceptedReceipts({ roomId: ROOM_ID, receipts: [settledReceipt] });
      expect(addedAgain).toBe(0);
      // Even re-publishing the already-hydrated receipt as live=true must not replay the cue.
      publishAcceptedResult({
        result: { success: true, receipt: settledReceipt },
        before: makeBeforeSnapshot(),
        live: true
      });
    });

    expect(useCombatFeedStore.getState().effectCues).toEqual({});
    expect(foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);
  });

  test('unassigned spells produce zero map effect cues while still narrating', () => {
    const foeRender = render(<TokenCombatFloats token={foeToken} />);
    const unassigned = {
      success: true,
      receipt: makeArcSparkReceipt({
        commandId: 'cmd-unassigned-1',
        commitSequence: 30,
        definitionId: 'unassigned_spell_id',
        spellName: 'Unassigned Cantrip'
      })
    };

    act(() => {
      const feed = publishAcceptedResult({ result: unassigned, before: makeBeforeSnapshot(), live: true });
      expect(feed.narration).toBeTruthy();
      expect(feed.effectCues).toBeUndefined();
    });

    expect(foeRender.container.querySelectorAll('[data-testid="spell-map-effect-cue"]')).toHaveLength(0);
    expect(useCombatFeedStore.getState().effectCues).toEqual({});
  });
});
