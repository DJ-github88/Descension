import { getStore } from './storeRegistry';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { v4 as uuidv4 } from 'uuid';
import { createScopedStorageConfig } from '../persistence/scopedStoreStorage';

// CRITICAL FIX: Track recent token movements to prevent server echo-induced position resets
// This prevents tokens from jumping back to old positions when server broadcasts
// Map: playerId -> { tokenId, position, timestamp }
// Unified: using window.recentTokenMovements to share tracking across stores
if (!window.recentTokenMovements) {
 window.recentTokenMovements = new Map();
}

// Echo Prevention Window - standardized across all stores
const ECHO_PREVENTION_WINDOW_MS = 200;

const PROTECTED_RESOURCE_KEYS = new Set([
 'health', 'mana', 'actionPoints', 'tempHealth', 'tempMana', 'tempActionPoints'
]);
const SECONDARY_COSMETIC_KEYS = new Set([
 'id', 'name', 'race', 'raceDisplayName', 'class', 'lore', 'tokenSettings'
]);
const serializeRacialTraits = (traits) => {
 if (!Array.isArray(traits)) return [];
 return traits
  .map(trait => {
   if (typeof trait === 'string' || typeof trait === 'number' || typeof trait === 'boolean') return trait;
   if (trait && typeof trait === 'object') {
    if (typeof trait.id === 'string' && trait.id.length > 0) return trait.id;
    if (typeof trait.name === 'string' && trait.name.length > 0) return trait.name;
   }
   return null;
  })
  .filter(value => value !== null && value !== undefined && value !== '');
};
const pickCharacterKeys = (obj, predicate) => Object.fromEntries(
 Object.entries(obj).filter(([key]) => predicate(key))
);
const handleCharacterTokenUpdateAck = (useGameStore, result) => {
 if (!result || result.success !== false) return;
 useGameStore.setState({
  actorConsequenceStatus: {
   success: false,
   code: result.code || 'character_token_update_refused',
   error: result.error || result.message || 'Character token update refused'
  }
 });
 import('../services/actorConsequenceService').then(({ refreshActorSnapshot }) => {
  if (typeof refreshActorSnapshot === 'function') refreshActorSnapshot().catch(() => {});
 }).catch(() => {});
};

// Use character token store
const useCharacterTokenStore = create(
 persist(
  (set, get) => ({
   // Character tokens on the grid
   characterTokens: [],

   // Window state
   windowSize: { width: 900, height: 650 },

   // Helper to ensure position objects always have x and y
   normalizePosition: (pos, fallback = { x: 0, y: 0 }) => {
    if (!pos) return { x: fallback.x ?? 0, y: fallback.y ?? 0 };

    // Handle array format [x, y]
    if (Array.isArray(pos)) {
     return { x: pos[0] ?? fallback.x ?? 0, y: pos[1] ?? fallback.y ?? 0 };
    }

    // Handle object format - look for x/y in various common places
    const x = pos.x ?? pos.left ?? (pos.position ? pos.position.x : undefined);
    const y = pos.y ?? pos.top ?? (pos.position ? pos.position.y : undefined);

    // If we have both, return them. Otherwise, try to derive from gridPosition if available.
    if (x !== undefined && y !== undefined) {
     return { x, y, gridPosition: pos.gridPosition || fallback.gridPosition };
    }

    // Fallback to existing coordinates if available, otherwise 0
    return {
     x: x ?? fallback.x ?? 0,
     y: y ?? fallback.y ?? 0,
     gridPosition: pos.gridPosition || fallback.gridPosition
    };
   },

   // Add a character token to the grid
   addCharacterToken: (position, playerId = null, targetMapId = null, sendToServer = true, characterSnapshot = null) => {
     const game = getStore('gameStore')?.getState();
     const localOwner = !playerId || ['local_player', 'current-player', 'local-player', game?.currentPlayer?.id, game?.multiplayerSocket?.id].includes(playerId);
     if (game?.isInMultiplayer && localOwner) {
      const sheet = getStore('characterStore')?.getState();
      if (sheet?.currentCharacterId && (!characterSnapshot?.id || characterSnapshot.id === sheet.currentCharacterId)) {
       const sheetInitMod = Math.round(sheet.derivedStats?.initiative ?? sheet.stats?.initiativeMod ?? Math.floor(((sheet.stats?.agility ?? 10) - 10) / 2));
       characterSnapshot = {
        ...characterSnapshot,
        id: sheet.currentCharacterId,
        name: sheet.name,
        race: sheet.race,
        subrace: sheet.subrace,
        ancestry: sheet.ancestry || null,
        class: sheet.class,
        level: sheet.level,
        durability: sheet.durability || 0,
        damageReduction: sheet.damageReduction || 0,
        movementSpeed: Math.round(sheet.derivedStats?.moveSpeed ?? sheet.racialSpeed ?? sheet.movementSpeed ?? 30),
        resistances: sheet.resistances || {},
        immunities: sheet.immunities || [],
        traitConditions: sheet.traitConditions || {},
        stats: { ...(sheet.stats || {}), initiativeMod: sheetInitMod },
        skillRanks: sheet.skillRanks,
        racialTraits: serializeRacialTraits(sheet.racialTraits),
        health: sheet.health,
        mana: sheet.mana,
        actionPoints: sheet.actionPoints,
        tempHealth: sheet.tempHealth,
        tempMana: sheet.tempMana,
        tempActionPoints: sheet.tempActionPoints,
        tokenSettings: sheet.tokenSettings
       };
      }
     }
    // Robust position extraction
    const finalPosition = get().normalizePosition(position);

    let tokenId = null;
    let isNewToken = false;

    // CRITICAL: Get current mapId IMMEDIATELY if not provided - ensures proper map isolation
    // CRITICAL FIX: Check map switching lock to prevent race conditions during map transitions
    let resolvedMapId;
    if (targetMapId) {
     resolvedMapId = targetMapId;
    } else {
     try {
      const mapStore = getStore('mapStore');
      const mapStoreState = mapStore.getState();
      // CRITICAL FIX: If map is switching, delay token placement to prevent cross-map contamination
      if (mapStoreState && window._isMapSwitching) {
       console.warn('ðŸ”’ [characterTokenStore] Map switch in progress, delaying token placement');
       // Return null to indicate placement should be retried after switch completes
       return {
        characterTokens: get().characterTokens,
        _mapSwitchDelay: true,
        _retryAfterMap: targetMapId
       };
      }
      resolvedMapId = mapStoreState.currentMapId || 'default';
     } catch (error) {
      console.warn('Could not get current map ID for token placement:', error);
      resolvedMapId = 'default';
     }
    }

    // 1. Update state (calculate if new or existing)
    set(state => {
     // Check if a character token already exists for this player
     const existingToken = state.characterTokens.find(t =>
      playerId ? t.playerId === playerId : t.isPlayerToken
     );

     if (existingToken) {
      tokenId = existingToken.id;
      return {
       characterTokens: state.characterTokens.map(token =>
        token.id === existingToken.id ? {
         ...token,
         position,
         mapId: token.mapId || resolvedMapId,
          ...(characterSnapshot ? { character: token.state?.actorContract
            ? { ...token.character, ...Object.fromEntries(Object.entries(characterSnapshot)
              .filter(([key]) => (!token.state.actorContract.primary ? SECONDARY_COSMETIC_KEYS.has(key) : !PROTECTED_RESOURCE_KEYS.has(key)))) }
            : characterSnapshot,
           name: characterSnapshot.name || token.name } : {})
        } : token
       )
      };
     }

     // Create a new character token with mapId for proper isolation
     // CRITICAL: Initialize token state for consistency with creature tokens
     const newToken = {
      id: uuidv4(),
      isPlayerToken: !playerId,
      playerId: playerId,
      name: characterSnapshot?.name || null,
      character: characterSnapshot || null,
      position: finalPosition,
      mapId: resolvedMapId,
      createdAt: Date.now(),
      state: {
       // Token-level state for conditions and unified resource access
       // Actual resources are stored in character store, but we maintain
       // this state structure for consistency with creature tokens
       conditions: [],
       lastModified: new Date().toISOString()
      }
     };
     tokenId = newToken.id;
     isNewToken = true;
     return { characterTokens: [...state.characterTokens, newToken] };
    });

    // 2. Run side effects (after state update)
    if (!tokenId) return;

    // Standardized tracking to prevent server echo-induced position resets
    if (!window.recentTokenMovements) {
     window.recentTokenMovements = new Map();
    }
    const now = Date.now();
    window.recentTokenMovements.set(`token_${tokenId}`, {
     tokenKey: tokenId,
     position: { x: position.x, y: position.y },
     timestamp: now,
     isLocal: true
    });

    // Also track by playerId for cases where server uses playerId instead of tokenId
    if (playerId) {
     window.recentTokenMovements.set(`token_${playerId}`, {
      tokenKey: playerId,
      position: { x: position.x, y: position.y },
      timestamp: now,
      isLocal: true
     });
    }

    // ðŸŽ¯ CONDITIONALLY SWITCH TO PLAYER VIEW WHEN CHARACTER TOKEN IS PLACED
    Promise.all([
     import('../store/gameStore'),
     import('../store/levelEditorStore'),
     import('../store/partyStore')
    ]).then(([{ default: useGameStore }, { default: useLevelEditorStore }, { default: usePartyStore }]) => {
     const gameStore = useGameStore.getState();
     const levelEditorStore = useLevelEditorStore.getState();
     const partyStore = usePartyStore.getState();

     // CRITICAL FIX: Use isPartyLeader() function instead of direct comparison
     // This properly handles all leader identification methods (Firebase UID, socket ID, etc.)
     const isLeader = partyStore.isPartyLeader();

     if (!isLeader) {
      console.log('ðŸ‘¤ Player placed token, switching to player mode');
      gameStore.setGMMode(false);
     } else {
      console.log('ðŸ‘‘ Leader placed token, maintaining GM mode');
     }

     // Only auto-enable view from token if GM has configured it
     if (gameStore.defaultViewFromToken) {
      levelEditorStore.playerViewFromTokenDisabled = false;
      levelEditorStore.setViewingFromToken({
       id: tokenId,
       type: 'character',
       characterId: playerId || 'local_player',
       position: finalPosition
      });
     } else if (levelEditorStore.dynamicFogEnabled && !gameStore.isGMMode) {
      // CRITICAL FIX: Enable viewingFromToken for players when shifting fog is enabled
      // This ensures the afterimage/memory system works for players
      console.log('ðŸ‘ï¸ [Afterimage] Auto-enabling viewingFromToken for player (shifting fog enabled)');
      levelEditorStore.setViewingFromToken({
       id: tokenId,
       type: 'character',
       characterId: playerId || 'local_player',
       position: finalPosition
      });
     } else if (isNewToken) {
      levelEditorStore.setViewingFromToken(null);
     }
    }).catch(error => {
     console.error('Failed to setup player view:', error);
    });

    // Send to multiplayer server if enabled and sendToServer is true
    if (sendToServer) {
     import('./gameStore').then(({ default: useGameStore }) => {
      const gameStore = useGameStore.getState();
      if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
       // Get the token we just created to include its mapId + character snapshot
       const token = get().characterTokens.find(t => t.id === tokenId);
       const mapId = token?.mapId || 'default';

       gameStore.multiplayerSocket.emit('character_token_created', {
        roomId: gameStore.multiplayerRoom?.id,
        playerId: playerId || 'local_player',
        tokenId: tokenId,
        token: {
         id: tokenId,
         playerId: localOwner ? gameStore.currentPlayer?.id : playerId,
         position: finalPosition,
         mapId: mapId,
         createdAt: Date.now(),
         name: token?.name || null,
         character: token?.character || null
        },
        position: finalPosition,
        mapId: mapId,
        targetMapId: mapId
       });
       console.log('ðŸ“¤ Character token placement synced to server:', tokenId, 'on map:', token?.mapId);
      }
     }).catch(error => {
      console.error('Failed to import gameStore for character token sync:', error);
     });
    }
   },

   // Update character token position (by player ID for multiplayer sync)
   updateCharacterTokenPosition: (playerIdOrTokenId, position) => set(state => {
    // Find existing token for comparison
    const existingToken = state.characterTokens.find(token =>
     token.id === playerIdOrTokenId || token.playerId === playerIdOrTokenId
    );

    if (!existingToken) return state;

    // CRITICAL: Normalize target position to ensure x/y exist
    const targetPos = get().normalizePosition(position, existingToken.position);
    const isSyncEvent = !!position?.isSyncEvent;
    const now = Date.now();
    const recentMoveKey = `token_${playerIdOrTokenId}`;

    if (!window.recentTokenMovements) window.recentTokenMovements = new Map();
    const recentTokenMovements = window.recentTokenMovements;
    const recentMove = recentTokenMovements.get(recentMoveKey);

    // If local movement, track it as authoritative
    if (!isSyncEvent) {
     recentTokenMovements.set(recentMoveKey, {
      tokenKey: playerIdOrTokenId,
      position: targetPos,
      timestamp: now,
      isLocal: true
     });
    }

    // If we recently moved this token locally, ignore any server updates
    if (isSyncEvent && recentMove && recentMove.isLocal && (now - recentMove.timestamp) < ECHO_PREVENTION_WINDOW_MS) {
     const isSamePosition =
      Math.round(recentMove.position.x) === Math.round(targetPos.x) &&
      Math.round(recentMove.position.y) === Math.round(targetPos.y);

     if (isSamePosition) return state;
     return state;
    }

    const updatedTokens = state.characterTokens.map(token =>
     token.id === playerIdOrTokenId || token.playerId === playerIdOrTokenId
      ? { ...token, position: targetPos }
      : token
    );

    return { characterTokens: updatedTokens };
   }),

    // Update character token state (for conditions, etc.)
    updateCharacterTokenState: (tokenId, stateUpdates, sendToServer = true) => set(state => {
     if (sendToServer && require('../services/actorConsequenceService').routeTokenState(tokenId, stateUpdates)) return state;
     const updatedTokens = state.characterTokens.map(token =>
      token.id === tokenId
       ? {
        ...token,
        state: {
         ...token.state,
         ...stateUpdates,
         lastModified: new Date().toISOString()
        }
       }
       : token
     );

     // Send state updates to server if requested
     if (sendToServer) {
      // Import game store dynamically to avoid circular dependencies
      import('./gameStore').then(({ default: useGameStore }) => {
       const gameStore = useGameStore.getState();
       if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
        gameStore.multiplayerSocket.emit('character_token_updated', {
         roomId: gameStore.multiplayerRoom?.id,
         tokenId,
         stateUpdates
        }, (result) => handleCharacterTokenUpdateAck(useGameStore, result));
       }
      }).catch(error => {
       console.error('Failed to import gameStore for character token state update:', error);
      });
     }

     return { characterTokens: updatedTokens };
    }),

    // Refresh the character snapshot on tokens that belong to the local player.
    // Fires automatically when the player edits their portrait/name/token look in
    // the character sheet, so placed tokens (and room saves) stay current without
    // re-placing the token. Broadcasts the refresh in multiplayer.
    refreshLocalPlayerSnapshot: () => {
     Promise.all([
      import('./characterStore'),
      import('./gameStore')
     ]).then(([{ default: useCharacterStore }, { default: useGameStore }]) => {
      const s = useCharacterStore.getState();
      const socketId = useGameStore.getState().multiplayerSocket?.id;
      const ownNames = new Set([s.name, s.baseName].filter(Boolean));
      const freshInitMod = Math.round(s.derivedStats?.initiative ?? s.stats?.initiativeMod ?? Math.floor(((s.stats?.agility ?? 10) - 10) / 2));
      const fresh = {
       id: s.currentCharacterId,
       stats: { ...(s.stats || {}), initiativeMod: freshInitMod },
       skillRanks: s.skillRanks,
       name: s.name,
       race: s.race,
       subrace: s.subrace,
       ancestry: s.ancestry || null,
       raceDisplayName: s.raceDisplayName,
       class: s.class,
       level: s.level,
       health: s.health,
       mana: s.mana,
       actionPoints: s.actionPoints,
       tempHealth: s.tempHealth,
       tempMana: s.tempMana,
       tempActionPoints: s.tempActionPoints,
       durability: s.durability || 0,
       damageReduction: s.damageReduction || 0,
       movementSpeed: Math.round(s.derivedStats?.moveSpeed ?? s.racialSpeed ?? s.movementSpeed ?? 30),
       resistances: s.resistances || {},
       immunities: s.immunities || [],
       traitConditions: s.traitConditions || {},
       racialTraits: serializeRacialTraits(s.racialTraits),
       lore: s.lore,
       tokenSettings: s.tokenSettings
      };

       const isOwnToken = (t) => useGameStore.getState().isInMultiplayer
        ? t.ownerUserId === getStore('authStore').getState().user?.uid && t.character?.id === s.currentCharacterId
        :
       t.isPlayerToken ||
       t.playerId === 'local_player' ||
       t.playerId === 'current-player' ||
       (socketId && t.playerId === socketId) ||
       (t.playerId && ownNames.has(t.playerId));

      const emitEntries = [];
      set(state => ({
       characterTokens: state.characterTokens.map(t => {
        if (!isOwnToken(t)) return t;
        const contract = t.state?.actorContract;
        const isSecondaryBound = !!(contract && !contract.primary);
        const presentation = isSecondaryBound
         ? pickCharacterKeys(fresh, key => SECONDARY_COSMETIC_KEYS.has(key))
         : contract
          ? pickCharacterKeys(fresh, key => !PROTECTED_RESOURCE_KEYS.has(key))
          : fresh;
        const characterPayload = isSecondaryBound
         ? pickCharacterKeys(fresh, key => SECONDARY_COSMETIC_KEYS.has(key))
         : {
           ...pickCharacterKeys(fresh, key => !PROTECTED_RESOURCE_KEYS.has(key)),
           ...(fresh.health?.max !== undefined ? { health: { max: fresh.health.max } } : {}),
           ...(fresh.mana?.max !== undefined ? { mana: { max: fresh.mana.max } } : {}),
           ...(fresh.actionPoints?.max !== undefined ? { actionPoints: { max: fresh.actionPoints.max } } : {})
          };
        emitEntries.push({ tokenId: t.id, characterPayload });
        return { ...t, character: { ...t.character, ...presentation }, name: fresh.name || t.name };
       })
      }));

      if (emitEntries.length > 0) {
       const gameStore = useGameStore.getState();
       if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
        const mapStore = getStore('mapStore');
        const currentMapId = mapStore?.getState?.()?.currentMapId || 'default';
        emitEntries.forEach(({ tokenId, characterPayload }) => {
         gameStore.multiplayerSocket.emit('character_token_updated', {
          roomId: gameStore.multiplayerRoom?.id,
          mapId: currentMapId,
          tokenId,
          character: characterPayload,
          name: fresh.name
         }, (result) => handleCharacterTokenUpdateAck(useGameStore, result));
        });
       }
      }
     }).catch(() => {});
    },

    // Apply a snapshot refresh received from the multiplayer server (another
    // player updated their portrait/name and the owning client broadcast it).
    updateCharacterTokenSnapshot: (tokenId, character, name) => set(state => ({
     characterTokens: state.characterTokens.map(t =>
      t.id === tokenId || t.playerId === tokenId
       ? { ...t, character: character || t.character, name: name || t.name }
       : t
     )
    })),

   // Remove a character token
   removeCharacterToken: (tokenId, sendToServer = true) => set(state => {
    // Sync with Multiplayer server if enabled
    if (sendToServer) {
     import('./gameStore').then(({ default: useGameStore }) => {
      const gameStore = useGameStore.getState();
      if (gameStore.isInMultiplayer && gameStore.multiplayerSocket?.connected) {
       console.log('ðŸ“¤ Emitting character_token_removed:', { tokenId });
       gameStore.multiplayerSocket.emit('character_token_removed', { tokenId });
      }
     }).catch(error => {
      console.error('Failed to import gameStore for character token removal:', error);
     });
    }

    return {
     characterTokens: state.characterTokens.filter(token => token.id !== tokenId)
    };
   }),

   // Clear all character tokens
   clearCharacterTokens: () => set({ characterTokens: [] }),

   setCharacterTokens: (tokens) => set({ characterTokens: tokens }),

   // Get character token by ID
   getCharacterToken: (tokenId) => {
    const state = get();
    return state.characterTokens.find(token => token.id === tokenId);
   },

   // Get the current player's character token
   getPlayerToken: () => {
    const state = get();
    // Standard check for local player token
    // In multiplayer, a token might have isPlayerToken=false but be assigned to the local player's ID
    return state.characterTokens.find(token =>
     token.isPlayerToken ||
     token.playerId === 'local_player' ||
     (token.playerId && window.currentPlayerId && token.playerId === window.currentPlayerId)
    );
   },

   // Get unified token resources (combines token state with character store)
   getTokenResources: (tokenId) => {
    const state = get();
    const token = state.characterTokens.find(t => t.id === tokenId);
    if (!token) return null;

    // For character tokens, resources are in the character store
    // but we return a consistent structure for unified access
    return {
     token,
     // The actual resources are fetched from characterStore externally
     // This helper is for token identification only
    };
   },


    // Add character token from server (for multiplayer sync)
    addCharacterTokenFromServer: (tokenId, position, playerId, mapId = null, character = null, name = null) => set(state => {
     // Find character token to update
     const existingToken = state.characterTokens.find(token => token.id === tokenId);

     // CRITICAL: Normalize position to ensure x/y exist
     const targetPos = get().normalizePosition(position, existingToken?.position);

     // Standardized tracking key
     const recentMoveKey = `token_${tokenId}`;
     const now = Date.now();

     if (!window.recentTokenMovements) {
      window.recentTokenMovements = new Map();
     }
     const recentTokenMovements = window.recentTokenMovements;
     const recentMove = recentTokenMovements.get(recentMoveKey);

     if (recentMove && recentMove.isLocal && (now - recentMove.timestamp) < 500) {
      console.log(`ðŸš« Ignoring stale character token position update for ${tokenId} (${now - recentMove.timestamp}ms old - local is authoritative)`);
      return state;
     }

     // Track this movement to prevent future echoes
     recentTokenMovements.set(recentMoveKey, {
      tokenKey: tokenId,
      position: targetPos,
      timestamp: now
     });

     // Update existing token or create new one with mapId for proper isolation
     const updatedTokens = existingToken
      ? state.characterTokens.map(token =>
       token.id === tokenId
        ? {
         ...token,
         position: targetPos,
         mapId: mapId || token.mapId,
         character: character || token.character,
         name: name || token.name
        }
        : token
      )
      : [
       ...state.characterTokens,
       {
        id: tokenId,
        isPlayerToken: false, // FIXED: Server tokens are NOT local player's token
        playerId: playerId,
        position: targetPos,
        mapId: mapId || 'default', // CRITICAL: Include mapId for proper isolation
        createdAt: Date.now(),
        name: name || null,
        character: character || null,
        // CRITICAL: Initialize state for consistency with creature tokens
        state: {
         conditions: [],
         lastModified: new Date().toISOString()
        }
       }
      ];

     return { characterTokens: updatedTokens };
    }),

   // CRITICAL: Load character token quietly (no sync) - used for map switches
   loadCharacterToken: (tokenData) => {
    if (!tokenData) return;
    set(state => {
     const tokenId = tokenData.id || `char_token_${Date.now()}`;
     const existingTokenIndex = state.characterTokens.findIndex(t => t.id === tokenId);

     if (existingTokenIndex !== -1) return state;

     const newToken = {
      ...tokenData,
      id: tokenId,
      position: tokenData.position || { x: 0, y: 0 },
      // CRITICAL: Ensure state exists for consistency with creature tokens
      state: tokenData.state || {
       conditions: [],
       lastModified: new Date().toISOString()
      }
     };

     return { characterTokens: [...state.characterTokens, newToken] };
    });
   },

   // Clean up expired conditions from all character tokens
    cleanupExpiredConditions: () => set(state => {
     // Shared records, including round zero, change only by accepted consequence.
     if (getStore('gameStore')?.getState().isInMultiplayer) return state;
    // CRITICAL FIX: Guard against undefined state
    if (!state || !state.characterTokens) {
     console.warn('âš ï¸ characterTokenStore state is undefined in cleanupExpiredConditions');
     return state || { characterTokens: [] };
    }

    const currentTime = Date.now();
    let hasChanges = false;

    const updatedTokens = state.characterTokens.map(token => {
     if (!token.state?.conditions || token.state.conditions.length === 0) {
      return token;
     }

     const validConditions = token.state.conditions.filter(condition => {
      // If no duration info, keep as permanent condition
      if (!condition.duration && !condition.durationType) {
       return true;
      }

      // Round-based conditions are handled by combat store when turns end
      if (condition.durationType === 'rounds') {
       // Check if remainingRounds exists and is > 0
       const remainingRounds = condition.remainingRounds ?? condition.durationValue;
       return remainingRounds > 0;
      }

      // Time-based conditions: check if appliedAt + duration has passed
      if (condition.appliedAt && condition.duration) {
       const endTime = condition.appliedAt + condition.duration;
       return endTime > currentTime;
      }

      // If we can't determine expiration, keep it
      return true;
     });

     // Check if any condition changed
     if (validConditions.length !== token.state.conditions.length) {
      hasChanges = true;
      return {
       ...token,
       state: {
        ...token.state,
        conditions: validConditions
       }
      };
     }

     return token;
    });

    if (hasChanges) {
     return { characterTokens: updatedTokens };
    }

    return state;
   }),

   setWindowSize: (size) => {
    set({ windowSize: size });
   }
  }),
  createScopedStorageConfig('core.characterTokens', 'character-token-store')
 )
);

// Note: Initialization is now handled by initCharacterTokenStore.js to avoid duplicates
// This prevents race conditions and multiple initialization calls

// Keep placed character tokens in sync with the owning player's character sheet.
// When the local player edits their portrait/name/token look, the snapshot
// attached to their grid token(s) is refreshed (and broadcast in multiplayer)
// so token art stays current without re-placing the token.
if (typeof window !== 'undefined') {
  import('./characterStore').then(({ default: useCharacterStore }) => {
    const selectSyncFields = (s) => [
      s.name,
      s.baseName,
      s.race,
      s.subrace || '',
      JSON.stringify(s.ancestry || null),
      JSON.stringify(s.traitConditions || {}),
      s.raceDisplayName,
      s.class,
      s.level,
      s.durability || 0,
      s.damageReduction || 0,
      Math.round(s.derivedStats?.initiative ?? 0),
      Math.round(s.derivedStats?.moveSpeed ?? s.racialSpeed ?? s.movementSpeed ?? 30),
      JSON.stringify(s.resistances || {}),
      s.lore?.characterImage || '',
      s.lore?.characterIcon || '',
      s.tokenSettings?.customIcon || '',
      s.tokenSettings?.borderColor || '',
      s.tokenSettings?.backgroundColor || ''
    ].join('|');
    useCharacterStore.subscribe(selectSyncFields, () => {
      useCharacterTokenStore.getState().refreshLocalPlayerSnapshot();
    });
  }).catch((err) => {
    console.warn('[characterTokenStore] Character sheet -> token sync subscription failed:', err);
  });
}

// Expose store for debugging
if (typeof window !== 'undefined') {
 window.characterTokenStore = useCharacterTokenStore;
}

export default useCharacterTokenStore;

