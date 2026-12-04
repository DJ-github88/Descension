import usePartyStore from '../../store/partyStore';
import usePresenceStore from '../../store/presenceStore';
import useAuthStore from '../../store/authStore';
import useCharacterStore from '../../store/characterStore';
import useGameStore from '../../store/gameStore';
import useSettingsStore from '../../store/settingsStore';
import useLevelEditorStore from '../../store/levelEditorStore';
import useTravelStore from '../../store/travelStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useChatStore, { setCombatSyncSocket } from '../../store/chatStore';
import useDialogueStore from '../../store/dialogueStore';
import { getBackgroundData } from '../../data/backgroundData';
import { getCustomBackgroundData, getEnhancedPathData } from '../../data/legacyDisciplineData';
import gameStateManager from '../../services/gameStateManager';
import { applyRoomSnapshot } from '../../services/silentRoomHydration';
import { captureActorDelivery } from '../../services/actorProjectionOrder';
import {
  createSocketLifetimeGuard,
  principalKeyOfAuthState
} from '../../persistence/handoff/socketPrincipalRetirement';
import { getBootstrapGateState } from '../../persistence/bootstrapPrivacyGate';
import { safeLocalStorageGet, safeLocalStorageRemove } from '../../utils/storageUtils';
import { buildCharacterResourceSnapshot } from '../../utils/characterResourceSnapshot';
import { projectEquipmentForSync, projectItemAuthoredAbility } from '../../services/itemAbilityEligibility';
import { getCharacterCandidate } from '../../persistence/characterSaveOutcome';
import { normalizeCustody } from '../../services/blockingCustody';
import { normalizeEquipment } from '../../utils/equipmentUtils';
import { calculateEquipmentBonuses } from '../../utils/characterUtils';
let currentJoin = 0;

const WEAR_RANK = Object.freeze({
  broken: 100,
  d4: 6,
  d6: 5,
  d8: 4,
  d10: 3,
  d12: 2,
  d20: 1
});

function itemWearRank(item) {
  if (!item || typeof item !== 'object') return 0;
  if (item.broken === true || item.durability === 0) return WEAR_RANK.broken;
  const raw = typeof item.durability === 'string' ? item.durability.trim().toLowerCase() : '';
  return WEAR_RANK[raw] || 0;
}

export function findPrimaryRoomToken(room, userId, characterId) {
  if (!room?.gameState || !characterId) return null;
  const collections = [];
  for (const map of Object.values(room.gameState.maps || {})) {
    if (map?.characterTokens && typeof map.characterTokens === 'object') {
      collections.push(Object.values(map.characterTokens));
    }
  }
  if (room.gameState.characterTokens && typeof room.gameState.characterTokens === 'object') {
    collections.push(Object.values(room.gameState.characterTokens));
  }
  for (const tokens of collections) {
    for (const token of tokens) {
      if (!token || typeof token !== 'object') continue;
      const contract = token.state?.actorContract;
      if (contract && contract.primary === false) continue;
      const tokenCid = contract?.characterId || token.character?.id || token.characterId;
      if (tokenCid !== characterId) continue;
      const tokenOwner = contract?.ownerUid || token.ownerUserId || null;
      if (userId && tokenOwner && tokenOwner !== userId) continue;
      if (contract?.primary === true) return token;
    }
  }
  for (const tokens of collections) {
    for (const token of tokens) {
      if (!token || typeof token !== 'object') continue;
      if (token.state?.actorContract) continue;
      const tokenCid = token.character?.id || token.characterId;
      const tokenOwner = token.ownerUserId || null;
      if (tokenCid === characterId && (!userId || !tokenOwner || tokenOwner === userId)) {
        return token;
      }
    }
  }
  return null;
}

export function hasRoomEquipmentCustody(custody, roomId, characterId) {
  if (!roomId) return false;
  const normalized = normalizeCustody(custody);
  return normalized.entries.some(entry =>
    entry?.ref?.roomId === roomId && (!characterId || entry?.ref?.characterId === characterId)
  );
}

/**
 * Reconciles reconnect character state so a stale canonical cloud snapshot never
 * overwrites committed room equipment wear/breakage or a local runtime draft /
 * roomEquipmentCustody lineage.
 */
export function resolveReconnectCharacterState({
  room,
  userId,
  canonicalCharacter,
  liveCharacter,
  runtimeDraftEntry
}) {
  const characterId = canonicalCharacter?.id || liveCharacter?.id || liveCharacter?.currentCharacterId || null;
  const roomToken = findPrimaryRoomToken(room, userId, characterId);
  const serverEquipment = roomToken?.character?.equipment && typeof roomToken.character.equipment === 'object'
    ? roomToken.character.equipment
    : null;

  const runtimePayload = runtimeDraftEntry?.payload || null;
  const runtimeApplies = Boolean(
    runtimePayload &&
    (
      (runtimeDraftEntry.status && !['saved', 'idle'].includes(runtimeDraftEntry.status)) ||
      hasRoomEquipmentCustody(runtimePayload.roomEquipmentCustody, room?.id, characterId)
    )
  );
  const liveHasCustody = Boolean(
    liveCharacter &&
    hasRoomEquipmentCustody(liveCharacter.roomEquipmentCustody, room?.id, characterId)
  );
  const canonicalHasCustody = hasRoomEquipmentCustody(canonicalCharacter?.roomEquipmentCustody, room?.id, characterId);

  let baseCharacter = canonicalCharacter;
  if (runtimeApplies) {
    baseCharacter = {
      ...(canonicalCharacter || {}),
      ...(runtimePayload.equipment !== undefined ? { equipment: runtimePayload.equipment } : {}),
      ...(runtimePayload.inventory !== undefined ? { inventory: runtimePayload.inventory } : {}),
      ...(runtimePayload.roomEquipmentCustody !== undefined ? { roomEquipmentCustody: runtimePayload.roomEquipmentCustody } : {})
    };
  } else if (liveHasCustody) {
    baseCharacter = {
      ...(canonicalCharacter || {}),
      ...(liveCharacter.equipment !== undefined ? { equipment: liveCharacter.equipment } : {}),
      ...(liveCharacter.inventory !== undefined ? { inventory: liveCharacter.inventory } : {}),
      roomEquipmentCustody: liveCharacter.roomEquipmentCustody
    };
  }

  const localCustody = baseCharacter?.roomEquipmentCustody ?? null;
  const hasLocalCustody = hasRoomEquipmentCustody(localCustody, room?.id, characterId) || canonicalHasCustody;
  const localEquipment = baseCharacter?.equipment ? { ...baseCharacter.equipment } : {};

  if (!serverEquipment) {
    return {
      character: baseCharacter,
      wireEquipment: baseCharacter?.equipment,
      sheetEquipment: baseCharacter?.equipment,
      roomEquipmentCustody: localCustody,
      hasUnreconciledServerWear: false,
      adoptedFromServer: false,
      runtimeApplies,
      liveHasCustody
    };
  }

  const wireEquipment = { ...localEquipment };
  let hasUnreconciledServerWear = false;
  let adoptedFromServer = false;
  const slots = new Set([...Object.keys(serverEquipment), ...Object.keys(localEquipment)]);

  for (const slot of slots) {
    const srv = serverEquipment[slot];
    const loc = localEquipment[slot];
    if (!hasLocalCustody) {
      if (srv !== undefined) {
        let adopted = srv;
        if (srv && loc && srv.id === loc.id && loc.authoredAbility?.record && srv.authoredAbility && !srv.authoredAbility.record) {
          const locProj = projectItemAuthoredAbility(loc.authoredAbility);
          if (locProj && locProj.definitionId === srv.authoredAbility.definitionId && locProj.contentHash === srv.authoredAbility.contentHash) {
            adopted = { ...srv, authoredAbility: loc.authoredAbility };
          }
        }
        wireEquipment[slot] = adopted;
        adoptedFromServer = true;
      }
      continue;
    }
    if (srv && loc && srv.id === loc.id && itemWearRank(srv) > itemWearRank(loc)) {
      const broken = srv.broken === true || srv.durability === 0 || String(srv.durability || '').toLowerCase() === 'broken';
      wireEquipment[slot] = {
        ...loc,
        durability: broken ? 'broken' : srv.durability,
        broken
      };
      hasUnreconciledServerWear = true;
    }
  }

  const sheetEquipment = hasLocalCustody ? localEquipment : wireEquipment;
  return {
    character: {
      ...(baseCharacter || {}),
      equipment: wireEquipment,
      ...(localCustody !== undefined ? { roomEquipmentCustody: localCustody } : {})
    },
    wireEquipment,
    sheetEquipment,
    roomEquipmentCustody: localCustody,
    hasUnreconciledServerWear,
    adoptedFromServer,
    runtimeApplies,
    liveHasCustody
  };
}

/** Build a complete party-member character snapshot preserving ancestry, speed, stats, resistances, and equipment. */
export function buildPartyCharacterData(primaryChar, fallbackChar = null, overrides = {}) {
  const src = primaryChar || {};
  const fb = fallbackChar || {};
  const pick = (key, fallbackValue) => (
    src[key] !== undefined && src[key] !== null ? src[key] : (fb[key] !== undefined && fb[key] !== null ? fb[key] : fallbackValue)
  );
  const classResource = src.classResource?.max ? src.classResource : (fb.classResource?.max ? fb.classResource : undefined);
  const resolvedSpeed = overrides.movementSpeed !== undefined
    ? overrides.movementSpeed
    : (Number.isFinite(src.movementSpeed ?? fb.movementSpeed)
      ? Math.round(src.movementSpeed ?? fb.movementSpeed)
      : undefined);

  return {
    ...(pick('id', null) ? { id: pick('id', null) } : {}),
    class: src.class || fb.class || 'Unknown',
    level: src.level || fb.level || 1,
    health: overrides.health || (src.health?.max ? src.health : (fb.health?.max ? fb.health : (src.health || fb.health || { current: 45, max: 50 }))),
    mana: overrides.mana || (src.mana?.max ? src.mana : (fb.mana?.max ? fb.mana : (src.mana || fb.mana || { current: 45, max: 50 }))),
    actionPoints: overrides.actionPoints || (src.actionPoints?.max ? src.actionPoints : (fb.actionPoints?.max ? fb.actionPoints : (src.actionPoints || fb.actionPoints || { current: 1, max: 3 }))),
    race: src.race || fb.race || 'Unknown',
    subrace: pick('subrace', ''),
    ancestry: src.ancestry !== undefined ? src.ancestry : (fb.ancestry !== undefined ? fb.ancestry : null),
    raceDisplayName: src.raceDisplayName || fb.raceDisplayName || 'Unknown',
    background: pick('background', ''),
    backgroundDisplayName: overrides.backgroundDisplayName !== undefined ? overrides.backgroundDisplayName : pick('backgroundDisplayName', ''),
    path: pick('path', ''),
    pathDisplayName: overrides.pathDisplayName !== undefined ? overrides.pathDisplayName : pick('pathDisplayName', ''),
    ...(pick('stats', null) ? { stats: pick('stats', null) } : {}),
    ...(pick('equipment', null) ? { equipment: pick('equipment', null) } : {}),
    ...(pick('racialTraits', null) ? { racialTraits: pick('racialTraits', null) } : {}),
    ...(pick('skillRanks', null) ? { skillRanks: pick('skillRanks', null) } : {}),
    ...(pick('resistances', null) ? { resistances: pick('resistances', null) } : {}),
    ...(pick('immunities', null) ? { immunities: pick('immunities', null) } : {}),
    ...(pick('durability', null) !== null ? { durability: pick('durability', 0) } : {}),
    ...(pick('damageReduction', null) !== null ? { damageReduction: pick('damageReduction', 0) } : {}),
    exhaustionLevel: src.exhaustionLevel ?? fb.exhaustionLevel ?? 0,
    ...(resolvedSpeed !== undefined ? { movementSpeed: resolvedSpeed } : {}),
    tokenSettings: src.tokenSettings || fb.tokenSettings || {},
    lore: src.lore || fb.lore || {},
    ...(classResource ? { classResource } : {})
  };
}

// The GM's grid scale (feet per square) as the server resolves it. Same bounds as the GM slider, settingsStore.setFeetPerTile
// and the server's sync_gameplay_settings guard (1..20 ft); the server measures 5 ft per square until a scale is configured.
export const DEFAULT_FEET_PER_TILE = 5;
const validFeetPerTile = feet => typeof feet === 'number' && Number.isFinite(feet) && feet >= 1 && feet <= 20;

// Applied on every room join so area previews measure exactly as the server resolves them:
// - the room has a configured scale: every member (GM included) adopts it;
// - no scale yet, GM: the GM's own Settings value becomes the room's scale (sent to the server, which stores and broadcasts it);
// - no scale yet, player: the server default, so a value left over from another room cannot linger.
// The newest scale broadcast this client has seen (gameplay_settings_updated), so a room snapshot captured before it
// (room_joined delivered while still joining) cannot roll the scale back.
let latestScaleBroadcast = null;
const adoptScale = feet => {
  useGameStore.getState().setFeetPerTile(feet);
  useSettingsStore.getState().setFeetPerTile(feet);
  return feet;
};

// Applied by the gameplay_settings_updated listener. Ignores this socket's own echo (the GM's slider may already have
// moved on) and any broadcast not newer than one already seen for the same room. Returns true when the scale was adopted.
export function adoptBroadcastFeetPerTile(data, ownSocketId = null) {
  const feet = data?.feetPerTile;
  if (!validFeetPerTile(feet)) return false;
  if (data.sourceSocketId && ownSocketId && data.sourceSocketId === ownSocketId) return false;
  const revision = Number.isInteger(data.feetPerTileRevision) ? data.feetPerTileRevision : null;
  if (revision !== null && data.roomId) {
    if (latestScaleBroadcast?.roomId === data.roomId && latestScaleBroadcast.revision >= revision) return false;
    latestScaleBroadcast = { roomId: data.roomId, revision, feet };
  }
  adoptScale(feet);
  return true;
}
export function resetScaleBroadcastsForTests() { latestScaleBroadcast = null; }
// Called synchronously when room_joined arrives (fresh join or reconnect): the snapshot's revision becomes the baseline,
// replacing any revision remembered from earlier, so a server-side revision that went down (restored checkpoint) cannot
// pin this client to an old scale.
export function noteRoomScaleSnapshot(room) {
  if (!room?.id) return;
  const revision = Number.isInteger(room.gameState?.feetPerTileRevision) ? room.gameState.feetPerTileRevision : 0;
  const feet = room.gameState?.feetPerTile;
  latestScaleBroadcast = { roomId: room.id, revision, feet: validFeetPerTile(feet) ? feet : null };
}

export function applyRoomFeetPerTile(room, { isGameMaster = false, socket = null } = {}) {
  const configured = room?.gameState?.feetPerTile;
  // A scale broadcast seen while this join was completing is newer than the snapshot, whether or not the snapshot had a
  // scale yet (a scale-less snapshot counts as revision 0).
  const snapshotRevision = Number.isInteger(room?.gameState?.feetPerTileRevision) ? room.gameState.feetPerTileRevision : 0;
  const newer = !!room?.id && latestScaleBroadcast?.roomId === room.id && latestScaleBroadcast.revision > snapshotRevision && validFeetPerTile(latestScaleBroadcast.feet);
  if (newer) return adoptScale(latestScaleBroadcast.feet);
  if (validFeetPerTile(configured)) {
    if (room.id && snapshotRevision > 0) latestScaleBroadcast = { roomId: room.id, revision: snapshotRevision, feet: configured };
    return adoptScale(configured);
  }
  if (isGameMaster) {
    const own = useSettingsStore.getState().feetPerTile;
    const feet = validFeetPerTile(own) ? own : DEFAULT_FEET_PER_TILE;
    useGameStore.getState().setFeetPerTile(feet);
    if (socket && typeof socket.emit === 'function' && room?.id) {
      socket.emit('sync_gameplay_settings', { feetPerTile: feet, roomId: room.id });
    }
    return feet;
  }
  useGameStore.getState().setFeetPerTile(DEFAULT_FEET_PER_TILE);
  return DEFAULT_FEET_PER_TILE;
}

export async function handleJoinRoom(room, socketConnection, isGameMaster, playerObject, password, levelEditorState, gridSettings, skipSetJoiningFalse, ctx) {
  const {
    socket,
    setConnectionStatus, setIsJoiningRoom,
    setError, setActualPlayerCount, setConnectedPlayers, setIsGM,
    setPlayerCurrentMapId,
    setCurrentPlayer, setCurrentRoom, setSocket,

    currentPlayerRef,

    addNotificationRef,

    roomPasswordRef,
    startJoiningRoom, getActiveCharacter, clearAllMultiplayerStores,

    clearCreatureTokens, clearCharacterTokens,
    addCreature, addToken, addPartyMember,
    addUser, addNotification,


    loadActiveCharacter, startCharacterSession, setRoomName,
    updateCharacterInfo,



  } = ctx;

    // Wave A (P5/S4, corrected R8/B5): the entire admission flow is fenced by
    // one captured operation identity (socket instance + principal + account
    // generation). Every await/import/timer continuation revalidates before
    // mutating runtime state, so an admission that entered before the handoff
    // cannot install A's presence/snapshot/room/socket under B.
    const joinGuard = createSocketLifetimeGuard({
      socket: socketConnection,
      principalKey: principalKeyOfAuthState(useAuthStore.getState()),
      accountGeneration: getBootstrapGateState().accountGeneration,
      getAuthState: () => useAuthStore.getState(),
      getAccountGeneration: () => getBootstrapGateState()
    });
    const join = ++currentJoin;
    const admissionCurrent = () => joinGuard.isValid() && join === currentJoin;
    const actorContext = { ...captureActorDelivery(socketConnection), roomId: room.id };
    if (!admissionCurrent()) return;

    // Declare currentUserId at the top scope of handleJoinRoom to avoid ReferenceErrors in subsequent blocks
    let currentUserId = null;

    // Clear the enteringMultiplayer flag - we're now in the room
    sessionStorage.removeItem('enteringMultiplayer');

    // Project 3: in active multiplayer the server owns shared room state; the
    // browser manager must not load or autosave the whole-room document.
    gameStateManager.setMultiplayerActive(true);

    // Clear all stores before joining a new room to ensure a clean slate.
    // For permanent room resume, preserve map entities until authoritative payload hydration completes.
    clearAllMultiplayerStores({ preserveMapEntities: true });

    // CRITICAL: Ensure party members are cleared BEFORE we start adding new room members
    // This prevents social party members from leaking into the room HUD
    usePartyStore.getState().replacePartyMembers([]);
    usePresenceStore.setState({
      currentParty: null,
      isInParty: false,
      partyMembers: []
    });

    startJoiningRoom();
    setConnectionStatus('connecting');

    // Show joining notification
    addNotificationRef.current('social', {
      sender: { name: 'System', class: 'system', level: 0 },
      content: `Joining room: ${room.name}...`,
      type: 'system',
      timestamp: new Date().toISOString()
    });

    // Track whether initial level editor state was applied from explicit parameter
    let initialLevelEditorApplied = !!(levelEditorState || gridSettings);

    // ===== APPLY INITIAL LEVEL EDITOR STATE FOR NON-GM PLAYERS =====
    // This ensures players joining a room see terrain, hex grid, walls, etc.
    if (!isGameMaster && (levelEditorState || gridSettings)) {
      window._isReceivingMapUpdate = true;
      try {
        // Apply level editor state
        if (levelEditorState) {
          useLevelEditorStore.getState().loadCompleteLevelEditorState(levelEditorState);

          // CRITICAL: Load grid items for initial sync
          if (levelEditorState.gridItems) {
            import('../../store/gridItemStore').then(({ default: useGridItemStore }) => {
              if (!admissionCurrent()) return;
              const gridItemStore = useGridItemStore.getState();
              Object.values(levelEditorState.gridItems).forEach(gridItem => {
                console.log('Ã°Å¸"Â¦ Loading grid item from initial sync:', {
                  id: gridItem.id,
                  name: gridItem.name,
                  position: gridItem.position,
                  gridPosition: gridItem.gridPosition
                });
                gridItemStore.loadGridItem(gridItem);
              });
              console.log('Ã¢Å“"¦ Loaded grid items from initial sync:', Object.keys(levelEditorState.gridItems).length);
            }).catch(error => {
              console.error('Failed to load grid items:', error);
            });
          }

          // Actor collections are admitted once at the ordered hydration boundary.

          console.log('Ã¢Å“"¦ Initial level editor state applied');
        }

        // Apply grid settings
        if (gridSettings) {
          const gameStore = useGameStore.getState();

          if (gridSettings.gridType !== undefined) {
            gameStore.setGridType(gridSettings.gridType);
            console.log('Ã°Å¸"Â· Initial grid type set to:', gridSettings.gridType);
          }
          if (gridSettings.gridSize !== undefined) {
            gameStore.setGridSize(gridSettings.gridSize);
          }
          if (gridSettings.gridOffsetX !== undefined && gridSettings.gridOffsetY !== undefined) {
            gameStore.setGridOffset(gridSettings.gridOffsetX, gridSettings.gridOffsetY);
          }
          if (gridSettings.gridLineColor !== undefined) {
            gameStore.setGridLineColor(gridSettings.gridLineColor);
          }
          if (gridSettings.gridLineThickness !== undefined) {
            gameStore.setGridLineThickness(gridSettings.gridLineThickness);
          }
          if (gridSettings.gridLineOpacity !== undefined) {
            gameStore.setGridLineOpacity(gridSettings.gridLineOpacity);
          }
          if (gridSettings.gridBackgroundColor !== undefined) {
            gameStore.setGridBackgroundColor(gridSettings.gridBackgroundColor);
          }
          if (gridSettings.viewMode !== undefined) {
            gameStore.setViewMode(gridSettings.viewMode);
          }
          if (gridSettings.cameraRotation !== undefined) {
            gameStore.setViewRotation(gridSettings.cameraRotation);
          }
          if (gridSettings.cameraTilt !== undefined) {
            gameStore.setViewTilt(gridSettings.cameraTilt);
          }

          console.log('Ã¢Å“"¦ Initial grid settings applied');
        }
      } catch (error) {
        console.error('Ã¢ÂÅ’ Failed to apply initial level editor state:', error);
      } finally {
        window._isReceivingMapUpdate = false;
      }
    }

    // The GM's grid scale (feet per square) is server-authoritative (room.gameState.feetPerTile, set by sync_gameplay_settings).
    applyRoomFeetPerTile(room, { isGameMaster, socket: socketConnection });

    let currentPlayerData;
    let reconnectSyncSuppression = false;

    try {
      // Move setCurrentRoom to the end to keep the loading screen active during initialization
      // setCurrentRoom(room);
      setSocket(socketConnection);
      setIsGM(isGameMaster);
      roomPasswordRef.current = password || '';

      // Sync socket to presenceStore in handleJoinRoom
      try {
        import('../../store/presenceStore').then(({ default: usePresenceStore }) => {
          if (!admissionCurrent()) return;
          usePresenceStore.getState().setSocket(socketConnection);
        });
      } catch (e) {
        console.warn('Could not sync socket to presenceStore in handleJoinRoom:', e);
      }

      // Disable editor mode for test rooms (test rooms are not world builder mode)
      const isTestRoom = safeLocalStorageGet('isTestRoom') === 'true';
      if (isTestRoom) {
        safeLocalStorageRemove('isWorldBuilderMode');
        import('../../store/levelEditorStore').then(({ default: useLevelEditorStore }) => {
          if (!admissionCurrent()) return;
          const levelEditorStore = useLevelEditorStore.getState();
          if (levelEditorStore.isEditorMode) {
            levelEditorStore.setEditorMode(false);
          }
        });
      }

      // Set current player info - use explicit playerObject from server if available
      const activeCharacter = getActiveCharacter();

      // CRITICAL: Get userId from authStore for reliable player identification
      try {
        const { user } = useAuthStore.getState();
        currentUserId = user?.uid;
      } catch (e) {
        console.warn('Could not get userId from authStore:', e);
      }

      console.log('Ã°Å¸" " handleJoinRoom - Setting up current player:', {
        playerObject,
        playerObjectId: playerObject?.id,
        playerObjectName: playerObject?.name,
        activeCharacterName: activeCharacter?.name,
        isGameMaster,
        currentUserId
      });

      if (playerObject) {
        currentPlayerData = {
          ...playerObject,
          userId: currentUserId, // CRITICAL: Add Firebase UID for reliable identification
          name: activeCharacter?.name || playerObject.character?.name || playerObject.name,
          isGM: isGameMaster
        };
      } else if (isGameMaster) {
        // Fallback for GM if playerObject is somehow missing
        currentPlayerData = {
          ...room.gm,
          userId: currentUserId, // CRITICAL: Add Firebase UID
          name: activeCharacter?.name || room.gm?.character?.name || room.gm?.name || 'Game Master',
          isGM: true
        };
      } else {
        // Fallback for regular player - less reliable
        let playersList = [];
        if (Array.isArray(room.players)) {
          playersList = room.players;
        } else if (room.players instanceof Map) {
          playersList = Array.from(room.players.values());
        } else if (room.players && typeof room.players === 'object') {
          playersList = Object.values(room.players);
        }

        const lastPlayer = playersList.length > 0 ? playersList[playersList.length - 1] : { name: 'Player' };
        currentPlayerData = {
          ...lastPlayer,
          userId: currentUserId, // CRITICAL: Add Firebase UID
          name: activeCharacter?.name || lastPlayer.character?.name || lastPlayer.name,
          isGM: false
        };
      }

      setCurrentPlayer(currentPlayerData);
      window.currentPlayerId = currentPlayerData?.id;

      // CRITICAL: Set player ID in levelEditorStore for per-player memory system
      // This ensures each player has individual exploration memories
      try {
        const levelEditorStore = useLevelEditorStore.getState();
        const playerIdForMemories = currentUserId || socketConnection?.id || currentPlayerData?.id || 'local-player';
        if (playerIdForMemories && levelEditorStore.currentPlayerId !== playerIdForMemories) {
          levelEditorStore.setCurrentPlayerId(playerIdForMemories);
          console.log('Ã°Å¸" " Set current player ID for per-player memories:', playerIdForMemories);
        }
      } catch (e) {
        console.warn('Could not set player ID for per-player memories:', e);
      }

      // CRITICAL: Clear auto-join flags upon successful entry
      localStorage.removeItem('selectedRoomId');
      sessionStorage.removeItem('selectedRoomPassword');
      localStorage.removeItem('isTestRoom');


      // Set initial player count - use room.playerCount when available (already includes GM)
      // Fallback: calculate manually + 1 for GM
      let initialCount = 0;
      if (Array.isArray(room.players)) {
        initialCount = room.players.length;
      } else if (room.players instanceof Map) {
        initialCount = room.players.size;
      } else if (room.players && typeof room.players === 'object') {
        initialCount = Object.keys(room.players).length;
      }
      setActualPlayerCount(room.playerCount || (initialCount + 1));

      // Add player to Firebase room members for persistence (if authenticated)
      try {
        // Check if auth store is available (might not be in all environments)
        if (typeof useAuthStore !== 'undefined') {
          const { user } = useAuthStore.getState();
          if (user && room.persistentRoomId) {
            // For guest users, save joined room to localStorage instead of Firebase
            if (user.isGuest) {
              const guestRoomData = {
                id: room.persistentRoomId,
                name: room.name,
                description: room.description || '',
                password: room.password || '',
                createdAt: new Date().toISOString(),
                lastActivity: new Date().toISOString(),
                userRole: 'player',
                isMultiplayer: true
              };
              localStorage.setItem('mythrill-guest-joined-room', JSON.stringify(guestRoomData));
              localStorage.setItem('roomDataChanged', 'true');
              localStorage.setItem('lastJoinedRoom', room.persistentRoomId);
            } else {
              // Project 4: durable membership is recorded by the server
              // admission gate; the browser performs no direct Firestore
              // members write.
              localStorage.setItem('roomDataChanged', 'true');
              localStorage.setItem('lastJoinedRoom', room.persistentRoomId);
            }
          }
        }
      } catch (error) {
        console.warn('Failed to add player to permanent room:', error);
        // Don't fail the room join if Firebase persistence fails
      }
    } catch (error) {
      console.error('Error in handleJoinRoom initialization:', error);
      setIsJoiningRoom(false);
      setConnectionStatus('error');
      setError(`Failed to initialize room connection: ${error.message || 'Unknown error'}`);
      return; // Exit early if there's an error
    }

    // Load active character data when joining multiplayer room
    try {
      let activeCharacter = getActiveCharacter();

      // Update currentPlayerData with character name if we have it
      if (activeCharacter && currentPlayerData) {
        currentPlayerData = {
          ...currentPlayerData,
          name: activeCharacter.name || currentPlayerData.name
        };
        setCurrentPlayer(currentPlayerData);
        window.currentPlayerId = currentPlayerData?.id;

      }

      // If no active character is loaded, try to load from storage
      if (!activeCharacter) {
        activeCharacter = await loadActiveCharacter();
      }

      // Wave A (P5/S4, corrected R8/B5): the load may span a handoff; a
      // retired admission stops here without touching B's runtime.
      if (!admissionCurrent()) return;

      // If still no active character, show a warning but ALLOW joining
      // Players can now join without an active character and set one up later
      const { user } = useAuthStore.getState();
      const isGuest = user?.isGuest || false;

      if (!activeCharacter && !isGuest && !isGameMaster) {
        // Show a warning but don't block joining
        const { characters } = useCharacterStore.getState();
        if (characters && characters.length > 0) {
          console.warn('Ã¢Å¡Â Ã¯Â¸Â No active character selected. Player can select one later.');
          addNotification('social', {
            sender: { name: 'System', class: 'system', level: 0 },
            content: `You joined without an active character. Go to Account > Characters to select one for the full experience.`,
            type: 'system',
            timestamp: new Date().toISOString()
          });
        } else {
          console.warn('Ã¢Å¡Â Ã¯Â¸Â No characters available. Player can create one later.');
          addNotification('social', {
            sender: { name: 'System', class: 'system', level: 0 },
            content: `You joined without a character. Go to Account > Characters to create one.`,
            type: 'system',
            timestamp: new Date().toISOString()
          });
        }
        // Continue joining - don't return/block
      }

      // Start character session for tracking changes during multiplayer
      try {
        if (activeCharacter && !isGuest) {
          await startCharacterSession(activeCharacter.id, room.id);
        }
      } catch (sessionError) {
        // Continue with multiplayer even if session tracking fails
      }

      // Wave A (P5/S4, corrected R8/B5): the session await above may span a
      // handoff; a retired admission must stop here, before setRoomName or any
      // subsequent state mutation.
      if (!admissionCurrent()) return;

      // Set room name for multiplayer context (this will format the display name)
      setRoomName(room.name);

      // CRITICAL FIX: Ensure character is fully loaded before syncing inventory
      // Try to refresh from Firebase first to get the latest data including inventory
      let characterToUse = activeCharacter;
      let preRefreshLiveCharacter = null;
      let runtimeDraftEntry = null;
      if (activeCharacter?.id) {
        const preLive = useCharacterStore.getState();
        if (preLive?.currentCharacterId === activeCharacter.id) {
          preRefreshLiveCharacter = {
            id: preLive.currentCharacterId,
            equipment: preLive.equipment,
            inventory: preLive.inventory,
            roomEquipmentCustody: preLive.roomEquipmentCustody
          };
        }
        try {
          runtimeDraftEntry = getCharacterCandidate(activeCharacter.id, 'runtime');
        } catch (_) {
          runtimeDraftEntry = null;
        }
      }

      if (activeCharacter) {
        try {
          // Try to refresh character from Firebase to get latest inventory
          const { loadCharacters } = useCharacterStore.getState();
          await loadCharacters(); // Refresh characters from Firebase

          // Get updated character from store after refresh
          const { characters } = useCharacterStore.getState();
          const refreshedCharacter = characters.find(c => c.id === activeCharacter.id);

          if (refreshedCharacter && refreshedCharacter.inventory) {
            characterToUse = refreshedCharacter;
          } else {
            // Fallback to store character
            const { loadCharacter } = useCharacterStore.getState();
            const storeCharacter = loadCharacter(activeCharacter.id);
            if (storeCharacter && storeCharacter.inventory) {
              characterToUse = storeCharacter;
            } else {
              console.warn('Ã¢Å¡Â Ã¯Â¸Â Character does not have inventory saved. This may be a new character or inventory was not saved during creation.');
              characterToUse = activeCharacter;
            }
          }
        } catch (error) {
          console.warn('Ã¢Å¡Â Ã¯Â¸Â Could not refresh character from Firebase, using store:', error);
          // Fallback to store character
          const { loadCharacter } = useCharacterStore.getState();
          const storeCharacter = loadCharacter(activeCharacter.id);
          if (storeCharacter && storeCharacter.inventory) {
            characterToUse = storeCharacter;
          }
        }
      }

      let reconnectEquipmentState = null;
      if (characterToUse) {
        reconnectEquipmentState = resolveReconnectCharacterState({
          room,
          userId: currentUserId,
          canonicalCharacter: characterToUse,
          liveCharacter: preRefreshLiveCharacter,
          runtimeDraftEntry
        });
        characterToUse = reconnectEquipmentState.character;
        reconnectSyncSuppression = reconnectEquipmentState.hasUnreconciledServerWear;
      }

      // Sync character inventory with inventory store
      // Sync character inventory with inventory store
      if (characterToUse) {
        try {
          import('../../store/inventoryStore').then(({ default: useInventoryStore }) => {
            if (!admissionCurrent()) return;
            const inventoryStore = useInventoryStore.getState();

            // Load character's inventory into the inventory store
            // Ensure inventory exists, default to empty if not present
            const characterInventory = characterToUse.inventory || {
              items: [],
              currency: { platinum: 0, gold: 0, silver: 0, copper: 0 },
              encumbranceState: 'normal'
            };

            // Clear current inventory
            inventoryStore.clearInventory();

            // Load character's items
            if (characterInventory.items && Array.isArray(characterInventory.items)) {
              characterInventory.items.forEach(item => {
                try {
                  inventoryStore.addItem(item);
                } catch (itemError) {
                  console.warn('Failed to add item to inventory:', itemError, item);
                }
              });
            } else {
              console.warn('Ã¢Å¡Â Ã¯Â¸Â Character inventory items is not an array:', characterInventory.items);
            }

            // Load character's currency
            if (characterInventory.currency) {
              inventoryStore.updateCurrency(characterInventory.currency);
            }
          });
        } catch (inventoryError) {
          console.warn('Failed to sync character inventory:', inventoryError);
        }
      }

      // Send character data to server for synchronization
      const syncedCharacter = characterToUse || activeCharacter;
      if (socketConnection && socketConnection.connected && syncedCharacter) {
        // Get userId from auth store for Firebase persistence
        let userId = null;
        try {
          const authStore = require('../../store/authStore').default;
          const authState = authStore.getState();
          userId = authState.user?.uid || null;
        } catch (error) {
          console.warn('Could not get userId from auth store:', error);
        }

        const liveCharState = useCharacterStore.getState();
        const isLiveMatch = Boolean(syncedCharacter.id && liveCharState?.currentCharacterId === syncedCharacter.id);
        if (isLiveMatch && reconnectEquipmentState && (
          reconnectEquipmentState.adoptedFromServer ||
          reconnectEquipmentState.runtimeApplies ||
          reconnectEquipmentState.liveHasCustody
        )) {
          const nextSheetEquipment = normalizeEquipment(reconnectEquipmentState.sheetEquipment);
          const nextPatch = {
            equipment: nextSheetEquipment,
            ...(liveCharState.equipmentBonuses !== undefined ? { equipmentBonuses: calculateEquipmentBonuses(nextSheetEquipment) } : {})
          };
          if (reconnectEquipmentState.roomEquipmentCustody !== undefined) {
            nextPatch.roomEquipmentCustody = reconnectEquipmentState.roomEquipmentCustody;
          }
          useCharacterStore.setState(nextPatch);
        }
        if (
          isLiveMatch &&
          syncedCharacter.talents &&
          typeof syncedCharacter.talents === 'object' &&
          Object.keys(syncedCharacter.talents).length > 0 &&
          Object.keys(liveCharState.talents || {}).length === 0
        ) {
          useCharacterStore.setState({
            talents: syncedCharacter.talents,
            primarySpecialization: syncedCharacter.primarySpecialization || liveCharState.primarySpecialization || ''
          });
        }
        const liveAfterHydrate = useCharacterStore.getState();
        const syncedTalents = (isLiveMatch && Object.keys(liveAfterHydrate.talents || {}).length > 0)
          ? liveAfterHydrate.talents
          : (syncedCharacter.talents || (isLiveMatch ? liveAfterHydrate.talents : {}) || {});
        const syncedPrimarySpec = (isLiveMatch && liveAfterHydrate.primarySpecialization)
          ? liveAfterHydrate.primarySpecialization
          : (syncedCharacter.primarySpecialization || (isLiveMatch ? liveAfterHydrate.primarySpecialization : '') || '');
        const syncedAncestry = Object.prototype.hasOwnProperty.call(syncedCharacter, 'ancestry')
          ? syncedCharacter.ancestry
          : (isLiveMatch && Object.prototype.hasOwnProperty.call(liveAfterHydrate, 'ancestry') ? liveAfterHydrate.ancestry : null);

        const activeSnapshot = buildCharacterResourceSnapshot({
          ...syncedCharacter,
          talents: syncedTalents,
          primarySpecialization: syncedPrimarySpec,
          ancestry: syncedAncestry
        });
        const resolvedSpeed = Math.round(activeSnapshot.derivedStats?.moveSpeed ?? syncedCharacter.movementSpeed ?? 30);
        const resolvedInitMod = Math.round(activeSnapshot.derivedStats?.initiative ?? syncedCharacter.stats?.initiativeMod ?? Math.floor((((syncedCharacter.stats?.agility) ?? 10) - 10) / 2));

        socketConnection.emit('character_updated', {
          roomId: room.id,
          characterId: syncedCharacter.id,
          userId: userId, // CRITICAL FIX: Include userId for Firebase character document saving
          character: {
            id: syncedCharacter.id,
            name: syncedCharacter.name,
            class: syncedCharacter.class,
            race: syncedCharacter.race,
            subrace: syncedCharacter.subrace,
            ancestry: syncedAncestry ?? null,
            movementSpeed: resolvedSpeed,
            durability: Math.round(activeSnapshot.derivedStats?.durability ?? syncedCharacter.durability ?? 0),
            damageReduction: Math.round(activeSnapshot.derivedStats?.damageReduction ?? syncedCharacter.damageReduction ?? 0),
            resistances: activeSnapshot.derivedStats?.racialResistances || syncedCharacter.resistances || {},
            immunities: syncedCharacter.immunities || activeSnapshot.derivedStats?.immunities || [],
            raceDisplayName: syncedCharacter.raceDisplayName || '',
            background: syncedCharacter.background || '',
            backgroundDisplayName: syncedCharacter.backgroundDisplayName || '',
            path: syncedCharacter.path || '',
            pathDisplayName: syncedCharacter.pathDisplayName || '',
            level: syncedCharacter.level,
            stats: {
              ...(syncedCharacter.stats || {}),
              initiativeMod: resolvedInitMod
            },
            ...(Number.isFinite(Number(syncedCharacter.health?.max)) ? { health: { max: Number(syncedCharacter.health.max) } } : {}),
            ...(Number.isFinite(Number(syncedCharacter.mana?.max)) ? { mana: { max: Number(syncedCharacter.mana.max) } } : {}),
            ...(Number.isFinite(Number(syncedCharacter.actionPoints?.max)) ? { actionPoints: { max: Number(syncedCharacter.actionPoints.max) } } : {}),
            equipment: projectEquipmentForSync(syncedCharacter.equipment),
            inventory: syncedCharacter.inventory || { items: [], currency: { platinum: 0, gold: 0, silver: 0, copper: 0 } },
            experience: syncedCharacter.experience,
            exhaustionLevel: syncedCharacter.exhaustionLevel,
            // Only include classResource if it has a valid max value
            ...(syncedCharacter.classResource?.max ? { classResource: syncedCharacter.classResource } : {}),
            tokenSettings: syncedCharacter.tokenSettings, // Include token settings
            talents: syncedTalents,
            primarySpecialization: syncedPrimarySpec,
            lore: syncedCharacter.lore, // Include lore (which contains characterImage)
            playerId: currentPlayerData?.id || 'current-player'

          }
        });
      }
    } catch (error) {
      console.error('Error loading active character for multiplayer:', error);
      // Fall back to updating character name to match player name
      if (currentPlayerData?.name) {
        updateCharacterInfo('name', currentPlayerData.name);
      }
    }

    // The character refresh/session awaits above may have spanned a handoff.
    if (!admissionCurrent()) return;

    try {
      // Simple: Room creator = GM, others = players
      useGameStore.getState().setGMMode(isGameMaster);

      if (!isGameMaster && socketConnection) {
        console.log('Ã°Å¸—ÂºÃ¯Â¸Â [Travel] Initializing player travel listener');
        useTravelStore.getState().initPlayerTravelListener(socketConnection);
      }

      // ==========================================
      // CRITICAL FIX: MAP ISOLATION & INITIAL LOAD
      // ==========================================

      // 0. Populate Creature Library from Global Legacy Tokens
      // The server doesn't maintain a separate creature library, but it tracks specific tokens globally.
      // We must extract creature data from these tokens to ensure the local library is populated.
      // This safeguards against cases where map-specific token payloads miss embedded creature data.
      if (room.gameState && room.gameState.tokens) {
        let creatureCount = 0;
        Object.values(room.gameState.tokens).forEach(tokenData => {
          if (tokenData.creature) {
            // Add creature to store (store handles deduplication)
            addCreature(tokenData.creature);
            creatureCount++;
          }
        });
        console.log(`Ã°Å¸"Å¡ Populated creature library with ${creatureCount} creatures from legacy tokens`);
      }

      // 2. Determine correct start map for this player
      // Priority: Player's assigned map -> GM's current map (if following) -> Default
      let startMapId = 'default';

      if (currentPlayerData?.currentMapId) {
        startMapId = currentPlayerData.currentMapId;
      } else if (room.gameState.playerMapAssignments && currentPlayerData?.id && room.gameState.playerMapAssignments[currentPlayerData.id]) {
        startMapId = room.gameState.playerMapAssignments[currentPlayerData.id];
      } else if (room.gameState.defaultMapId) {
        startMapId = room.gameState.defaultMapId;
      } else {
        const availableMapIds = Object.keys(room.gameState.maps || {});
        if (availableMapIds.length > 0) {
          startMapId = availableMapIds[0];
        }
      }

      // Ensure start map exists; fallback to default then first available map.
      if (!room.gameState.maps?.[startMapId]) {
        const fallbackDefault = room.gameState.defaultMapId || 'default';
        const availableMapIds = Object.keys(room.gameState.maps || {});
        startMapId = room.gameState.maps?.[fallbackDefault]
          ? fallbackDefault
          : (availableMapIds[0] || 'default');
      }

      // Map selection is published only after ordered hydration succeeds.

      console.log('Ã°Å¸"Â Initializing player on map:', startMapId);

      // ===== SINGLE SILENT HYDRATION BOUNDARY (Project 3) =====
      // Replace the map cache, active-map projections (terrain, walls,
      // objects, drawings, fog, lights, DnD, verticality), entity collections
      // and combat directly from the accepted server snapshot. Replacement
      // semantics only: no gameplay calls, RNG, resource changes or outbound
      // echo.
      if (!admissionCurrent()) return;
      useGameStore.getState().setMultiplayerState(true, room, null, socketConnection, currentPlayerData);
      const hydration = applyRoomSnapshot({
        roomId: room.id, context: { ...actorContext, room: useGameStore.getState().multiplayerRoom }, correlated: true,
        gameState: room.gameState,
        activeMapId: startMapId,
        scope: 'room'
      });
      if (!hydration.applied) { setCurrentRoom(room); return; }
      setPlayerCurrentMapId(startMapId);

      // Presentation-only: focus own character token when present.
      try {
        const ownCharTokens = room.gameState.maps?.[startMapId]?.characterTokens;
        if (ownCharTokens && currentPlayerData?.id) {
          const ownToken = Object.values(ownCharTokens).find(
            (token) => token && token.playerId === currentPlayerData.id
          );
          if (ownToken) {
            const levelEditorStore = useLevelEditorStore.getState();
            if (levelEditorStore.dynamicFogEnabled && !levelEditorStore.viewingFromToken) {
              levelEditorStore.setViewingFromToken({
                id: ownToken.id,
                type: 'character',
                characterId: ownToken.playerId,
                position: ownToken.position
              });
            }
          }
        }
      } catch (e) {
        console.warn('Could not set viewingFromToken for player:', e);
      }

      // Create/update party with multiplayer players
      // Include GM and all regular players
      const allPlayers = [room.gm];

      // Handle different room.players formats (Map, Array, or Object)
      if (room.players) {
        if (room.players instanceof Map) {
          allPlayers.push(...Array.from(room.players.values()));
        } else if (Array.isArray(room.players)) {
          allPlayers.push(...room.players);
        } else if (typeof room.players === 'object') {
          allPlayers.push(...Object.values(room.players));
        }
      }

      // Remove duplicates based on player ID and exclude current player from connected list
      const uniquePlayers = allPlayers.filter((player, index, self) =>
        index === self.findIndex(p => p.id === player.id) && player.id !== currentPlayerData?.id
      );

      setConnectedPlayers(uniquePlayers);

      // Set initial player count (GM + regular players)
      // Note: room.players is an Array from server (Array.from()), so use .length not .size
      // If I am the creator/GM, I might not be in the players list yet, or I count as +1
      // If I am a player joining, I am already accounted for in the server's update or will be +1.
      // Better to rely on "GM + players.length" logic safely.
      // Set initial player count - server already includes GM in the count
      // Use room.playerCount directly when available (most reliable)
      // Fallback: count unique players + 1 (ourselves)
      const fallbackCount = (uniquePlayers ? uniquePlayers.length : 0) + 1;
      setActualPlayerCount(room.playerCount || fallbackCount);

      // Integrate multiplayer players into party system
      // Get active character data for current player
      const activeCharacter = getActiveCharacter();
      // CRITICAL FIX: Use character name if available, otherwise use display name from join data (currentPlayerData)
      // This ensures players joining without characters (GUESTS) get the name they entered in the lobby
      // Priority: Active Character Name -> Join Data Name -> Fallback
      const currentPlayerCharacterName = activeCharacter?.name || currentPlayerData?.name || 'Unknown Player';

      // Get character store state for display names (more reliable than stored character)
      const characterStore = useCharacterStore.getState();

      // Resolve background display name
      let backgroundDisplayName = characterStore.backgroundDisplayName || activeCharacter?.backgroundDisplayName || '';
      if (!backgroundDisplayName && (characterStore.background || activeCharacter?.background)) {
        const bgId = characterStore.background || activeCharacter?.background;
        const bgData = getBackgroundData(bgId);
        if (bgData) {
          backgroundDisplayName = bgData.name;
        } else {
          const customBgData = getCustomBackgroundData(bgId?.toLowerCase());
          if (customBgData) {
            backgroundDisplayName = customBgData.name;
          }
        }
      }

      // Resolve path display name
      let pathDisplayName = characterStore.pathDisplayName || activeCharacter?.pathDisplayName || '';
      if (!pathDisplayName && (characterStore.path || activeCharacter?.path)) {
        const pathId = characterStore.path || activeCharacter?.path;
        const pathData = getEnhancedPathData(pathId);
        if (pathData) {
          pathDisplayName = pathData.name;
        }
      }

      // CRITICAL: Determine the display name, using account name as fallback for "Character Name"
      let displayName = currentPlayerCharacterName;
      if (displayName === 'Character Name' || displayName === 'Character Name (Room Name)') {
        // Use account name from authStore as fallback
        try {
          const { user } = useAuthStore.getState();
          displayName = user?.displayName || user?.email?.split('@')[0] || currentPlayerData?.name || 'Player';
        } catch (e) {
          displayName = currentPlayerData?.name || 'Player';
        }
      }

      // Create party with room name, GM status, and leader data
      // FIXED: Correct argument order - (partyName, isGM, leaderData)
      // CRITICAL FIX: Clear existing social party members when entering a room to prevent duplicate HUDs
      // Social party and room party are separate systems - we must reset when transitioning
      const partyStoreState = usePartyStore.getState();
      const existingPartyMembers = partyStoreState.partyMembers || [];
      const hasExistingMembers = existingPartyMembers.length > 0;

      // Always clear social party members when entering a room to prevent duplicate HUDs
      if (hasExistingMembers) {
        console.log('Ã°Å¸Â§Â¹ Clearing existing party members before room entry to prevent duplicates', {
          existingCount: existingPartyMembers.length,
          existingNames: existingPartyMembers.map(m => m.name)
        });
        usePartyStore.getState().replacePartyMembers([]);
      }

      // CRITICAL: Get character resources with proper fallbacks

      // Set party basics in store directly instead of createParty() which is async/unreliable in this flow
      usePartyStore.setState({
        currentParty: { id: room.id, name: room.name },
        isInParty: true,
        partyChatMessages: [],
        pendingPartyInvites: [],
        sentPartyInvites: []
      });

      // CRITICAL FIX: Ensure initial leader is set for the party using the real player ID
      // Set synchronously (not via async import) to ensure leaderId is available when HUD renders
      const leaderId = isGameMaster ? (currentPlayerData?.id || 'current-player') : (room.gm?.id || 'room-gm');
      if (leaderId) {
        usePartyStore.getState().setLeader(leaderId, true);
        console.log('Ã°Å¸"˜"˜ Party leader set:', leaderId, 'isGM:', isGameMaster);
      }

      // Use real player ID so other players can identify this member uniquely
      const currentPlayerId = currentPlayerData?.id || 'current-player';

      // CRITICAL: Get character data with explicit fallbacks for each resource
      // This ensures HUD bars always have valid values even without an active character
      const charHealth = activeCharacter?.health?.max ? activeCharacter.health :
        (characterStore.health?.max ? characterStore.health : { current: 45, max: 50 });
      const charMana = activeCharacter?.mana?.max ? activeCharacter.mana :
        (characterStore.mana?.max ? characterStore.mana : { current: 45, max: 50 });
      const charActionPoints = activeCharacter?.actionPoints?.max ? activeCharacter.actionPoints :
        (characterStore.actionPoints?.max ? characterStore.actionPoints : { current: 1, max: 3 });

      const selfSnapshotSpeed = activeCharacter ? buildCharacterResourceSnapshot(activeCharacter).derivedStats?.moveSpeed : undefined;
      const currentPlayerMember = {
        id: currentPlayerId,
        socketId: socketConnection?.id || currentPlayerId, // CRITICAL: Store socket.id for character_updated lookups
        userId: currentUserId, // CRITICAL: Firebase UID for reliable identification
        name: displayName, // Use displayName with account name fallback
        isGM: isGameMaster, // Include GM status for current player
        isConnected: true, // CRITICAL: Required for PartyHUD displayMembers filter
        character: buildPartyCharacterData(activeCharacter, characterStore, {
          health: charHealth,
          mana: charMana,
          actionPoints: charActionPoints,
          backgroundDisplayName,
          pathDisplayName,
          movementSpeed: Math.round(characterStore.derivedStats?.moveSpeed ?? selfSnapshotSpeed ?? activeCharacter?.movementSpeed ?? characterStore.racialSpeed ?? 30)
        })
      };

      // Ensure resources never default to 0/0 for display if stores are empty
      if (!currentPlayerMember.character.health?.max) currentPlayerMember.character.health = { current: 45, max: 50 };
      if (!currentPlayerMember.character.mana?.max) currentPlayerMember.character.mana = { current: 45, max: 50 };
      if (!currentPlayerMember.character.actionPoints?.max) currentPlayerMember.character.actionPoints = { current: 1, max: 3 };

      // CRITICAL FIX: Ensure current player member has correct isGM status
      currentPlayerMember.isGM = isGameMaster;

      console.log('Ã°Å¸Å½Â® Current player member data:', {
        id: currentPlayerMember.id,
        socketId: currentPlayerMember.socketId,
        userId: currentPlayerMember.userId,
        name: currentPlayerMember.name,
        isGM: currentPlayerMember.isGM,
        health: currentPlayerMember.character.health,
        mana: currentPlayerMember.character.mana,
        actionPoints: currentPlayerMember.character.actionPoints
      });

      // Add current player as first party member
      usePartyStore.getState().addPartyMember(currentPlayerMember);




      // Broadcast current player's party member data to other players
      if (socketConnection) {
        socketConnection.emit('party_member_added', {
          member: currentPlayerMember
        });
      }

      // Add current player to chat system
      addUser({
        id: currentPlayerData?.id,
        name: currentPlayerCharacterName,
        class: activeCharacter?.class || 'Unknown',
        level: activeCharacter?.level || 1,
        status: 'online'
      });

      // 3. Add GM to party if GM is not the current player
      const gmId = room.gm?.id;
      const gmUserId = room.gmId || room.gm?.userId; // CRITICAL: Use room.gmId from server
      const isGmSelf = (gmId && (gmId === currentPlayerData?.id || gmId === currentPlayerData?.userId)) ||
        (gmUserId && (gmUserId === currentPlayerData?.id || gmUserId === currentPlayerData?.userId));

      if (room.gm && !isGmSelf) {
        let gmCharacterName = room.gm.character?.name || room.gm.name;

        // CRITICAL: Use account name as fallback for "Character Name"
        if (gmCharacterName === 'Character Name' || gmCharacterName === 'Character Name (Room Name)') {
          // Try to get GM's account name from room data
          gmCharacterName = room.gmAccountName || room.gm.name || 'Game Master';
        }

        console.log('Ã°Å¸"˜Â¤ Adding GM to party:', {
          gmId: room.gm.id,
          gmName: gmCharacterName,
          gmUserId: gmUserId,
          gmSocketId: room.gm?.socketId
        });

        // Ensure GM has valid resource data with proper fallbacks
        const gmHealth = room.gm.character?.health?.max ? room.gm.character.health : { current: 45, max: 50 };
        const gmMana = room.gm.character?.mana?.max ? room.gm.character.mana : { current: 45, max: 50 };
        const gmActionPoints = room.gm.character?.actionPoints?.max ? room.gm.character.actionPoints : { current: 1, max: 3 };

        const gmCharacter = buildPartyCharacterData(room.gm.character, null, {
          health: gmHealth,
          mana: gmMana,
          actionPoints: gmActionPoints
        });

        addPartyMember({
          id: room.gm.id,
          socketId: room.gm.socketId || room.gm.id, // CRITICAL: Store socket.id for character_updated lookups
          userId: gmUserId, // CRITICAL: Propagate Firebase UID
          name: gmCharacterName,
          isGM: true,
          isConnected: true, // CRITICAL: Required for PartyHUD displayMembers filter
          character: gmCharacter
        });

        addUser({
          id: room.gm.id,
          name: gmCharacterName,
          class: room.gm.character?.class || 'Unknown',
          level: room.gm.character?.level || 1,
          status: 'online'
        });

        // Set GM as party leader
        usePartyStore.getState().setLeader(room.gm.id, room.gm.id === currentPlayerData?.id);
      }

      // CRITICAL FIX: Add other players to party using the uniquePlayers list
      // Filter out the GM if they were already added above to prevent duplicate HUDs
      const playersToAdd = uniquePlayers.filter(player => player.id !== room.gm?.id);

      if (playersToAdd.length > 0) {
        playersToAdd.forEach(player => {
          // uniquePlayers already filters out current player and duplicates
          let playerCharacterName = player.character?.name || player.name;

          // CRITICAL: Use account name as fallback for "Character Name"
          if (playerCharacterName === 'Character Name' || playerCharacterName === 'Character Name (Room Name)') {
            playerCharacterName = player.accountName || player.name || 'Player';
          }

          const playerCharacter = buildPartyCharacterData(player.character);

          const playerMember = {
            id: player.id,
            socketId: player.socketId || player.id, // CRITICAL: Store socket.id for character_updated lookups
            userId: player.userId, // CRITICAL: Firebase UID for reliable identification
            name: playerCharacterName,
            isGM: player.isGM || false,
            isConnected: true, // CRITICAL: Required for PartyHUD displayMembers filter
            character: playerCharacter
          };

          addPartyMember(playerMember);

          addUser({
            id: player.id,
            name: playerCharacterName,
            class: player.character?.class || 'Unknown',
            level: player.character?.level || 1,
            status: 'online'
          });
        });
      }

      // Simple: Room creator is GM, others are players (no leadership transfer needed)

      // Set multiplayer state in game store with socket
      useGameStore.getState().setMultiplayerState(true, room, null, socketConnection, currentPlayerData);

      if (!isGameMaster) {
        console.log('Ã°Å¸—ÂºÃ¯Â¸Â [Travel] Requesting travel sync from GM, roomId:', room?.id);
        socketConnection.emit('request_travel_sync', { roomId: room?.id });
      }

      // Set up chat integration for multiplayer
      const sendChatMessage = (message) => {
        if (socketConnection && socketConnection.connected) {
          // Get current player data for the message
          const activeCharacter = getActiveCharacter();
          const currentPlayerCharacterName = activeCharacter?.name || currentPlayerData?.name || 'Unknown Player';
          const currentPlayerId = currentPlayerData?.id || currentPlayerRef.current?.id || socketConnection?.id;

          socketConnection.emit('chat_message', {
            message: message,
            content: message,
            type: 'party', // Explicitly set as party chat
            playerId: currentPlayerId,
            senderId: currentPlayerId,
            playerName: currentPlayerCharacterName,
            senderName: currentPlayerCharacterName
          });
        } else {
          console.error('No socket connection for chat or socket disconnected');
          // Show error to user
          addNotification('social', {
            sender: { name: 'System', class: 'system', level: 0 },
            content: 'Cannot send message: disconnected from server',
            type: 'system',
            timestamp: new Date().toISOString()
          });
        }
      };
      useChatStore.getState().setMultiplayerIntegration(socketConnection, sendChatMessage);

      // Set up dialogue system for multiplayer
      useDialogueStore.getState().setMultiplayerSocket(socketConnection, true, currentPlayerData?.id);

      // Initialize game state manager for permanent room state
      if (room.persistentRoomId || room.id) {
        const roomId = room.persistentRoomId || room.id;
        const isPermanentRoom = !!room.persistentRoomId;

        console.log('Ã°Å¸Å½Â® Initializing game state manager for room:', roomId, {
          isPermanentRoom,
          isGM: isGameMaster,
          hasSavedState: isPermanentRoom
        });

        if (isPermanentRoom) {
          gameStateManager.initialize(roomId, isGameMaster).then(() => {
            if (!admissionCurrent()) return;
            console.log('✅ Game state manager initialized successfully');
          }).catch((error) => {
            console.error('❌ Failed to initialize game state manager:', error);
          });
        } else {
          console.log('Ã°Å¸Å½Â® Skipping Firebase game state load for non-permanent room');
        }
      }

      // Apply tier-based feature restrictions
      try {
        const useAuthStore = (await import('../../store/authStore')).default;
        const userId = useAuthStore.getState().user?.uid;
        await useLevelEditorStore.getState().applyTierFeatureFlags(userId);
      } catch (e) {
        console.warn('Could not apply tier feature flags:', e);
      }
      if (!admissionCurrent()) return;

      // Sync weather state from room game state for players
      try {
        if (room.gameState?.weather && !isGameMaster) {
          const weather = room.gameState.weather;
          if (weather.enabled && weather.type && weather.type !== 'none') {
            useLevelEditorStore.getState().loadCompleteLevelEditorState({
              atmosphericEffects: true,
              weatherEffects: { type: weather.type, intensity: weather.intensity, enabled: weather.enabled }
            });
          }
        }
      } catch (e) {
        console.warn('Could not sync weather state:', e);
      }

      // Set current room after all initialization is complete
      if (!admissionCurrent()) return;
      setCurrentRoom(room);
      setCombatSyncSocket(socketConnection || socket, room.id);

      // Show successful join notification
      if (!skipSetJoiningFalse) {
        setIsJoiningRoom(false);
      }
      setConnectionStatus('connected');

      // Welcome notification
      addNotificationRef.current('social', {
        sender: { name: 'System', class: 'system', level: 0 },
        content: `Ã°Å¸Å½"° Welcome to ${room.name}! You have joined as ${isGameMaster ? 'Game Master' : 'Player'}. The adventure awaits!`,
        type: 'system',
        timestamp: new Date().toISOString()
      });

      // CRITICAL: Trigger initial character sync so everyone sees us correctly
      import('../../store/characterStore').then(({ default: useCharacterStore }) => {
        if (!admissionCurrent()) return;
        if (!reconnectSyncSuppression) {
          useCharacterStore.getState().syncWithMultiplayer();
          console.log('🚀 Triggered initial character sync upon room entry');
        }
      });

      // Additional helpful notification for new players
      if (!isGameMaster) {
        setTimeout(() => {
          if (!admissionCurrent()) return;
          addNotificationRef.current('social', {
            sender: { name: 'System', class: 'system', level: 0 },
            content: '💡 Tip: Use the chat to communicate with your party. Press Enter to send messages.',
            type: 'system',
            timestamp: new Date().toISOString()
          });
        }, 2000);
      }
    } catch (error) {
      console.error('Error in handleJoinRoom:', error);
      if (!skipSetJoiningFalse) {
        setIsJoiningRoom(false);
      }
      setConnectionStatus('error');

      // Show user-friendly error message
      const errorMessage = error.message?.includes('character')
        ? error.message
        : 'Failed to join room. Please try again.';

      setError(errorMessage);

      addNotificationRef.current('social', {
        sender: { name: 'System', class: 'system', level: 0 },
        content: `Failed to join room: ${errorMessage}`,
        type: 'system',
        timestamp: new Date().toISOString()
      });
    }
}

