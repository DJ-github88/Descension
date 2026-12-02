import useGameStore from '../gameStore';
import { getCurrentUserId } from '../characterHelpers';
import { projectEquipmentForSync } from '../../services/itemAbilityEligibility';

const buildCharacterUpdatePayload = (state, gameStore) => {
    const userId = getCurrentUserId(); // Get Firebase UID once

    if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
        // CRITICAL: Use socket.id as the playerId so receiving clients can identify which party member to update
        const socketId = gameStore.multiplayerSocket.id;
        const serverPlayerId = gameStore.currentPlayer?.id; // Server-assigned UUID
        const characterId = state.currentCharacterId || state.id || userId || 'player-character';
        const roomId = gameStore.multiplayerRoom?.id;

            if (!roomId) {
                console.warn('âš ï¸ syncWithMultiplayer: No roomId available. Sync aborted.', {
                    socketId: socketId,
                    userId: userId,
                    gameIsInMultiplayer: gameStore.isInMultiplayer,
                    hasSocket: !!gameStore.multiplayerSocket
                });
                return;
            }

            console.log('ðŸ“¤ Syncing character with multiplayer:', {
                characterId: characterId,
                name: state.name,
                class: state.class,
                race: state.race,
                subrace: state.subrace,
                userId: userId,
                roomId: roomId,
                socketConnected: gameStore.multiplayerSocket.connected,
                socketId: gameStore.multiplayerSocket.id
            });

            const payload = {
                roomId: roomId,
                characterId,
                character: {
                    id: state.currentCharacterId || null,
                    playerId: socketId, // CRITICAL: Socket.io ID for socket-based lookups
                    serverPlayerId: serverPlayerId, // CRITICAL: Server UUID for UUID-based lookups
                    userId: userId, // CRITICAL: Firebase UID - MOST RELIABLE IDENTIFIER
                    name: state.name,
                    baseName: state.baseName,
                    race: state.race,
                    subrace: state.subrace,
                    raceDisplayName: state.raceDisplayName,
                    class: state.class,
                    level: state.level,
                    experience: state.experience,
                    alignment: state.alignment,
                    stats: {
                        ...(state.stats || {}),
                        initiativeMod: Math.round(state.derivedStats?.initiative ?? Math.floor((((state.stats?.agility) ?? 10) - 10) / 2))
                    },
                    statsModel: state.statsModel || null,
                    health: state.health,
                    mana: state.mana,
                    actionPoints: state.actionPoints,
                    tempHealth: state.tempHealth || 0,
                    tempMana: state.tempMana || 0,
                    tempActionPoints: state.tempActionPoints || 0,
                    durability: Math.round(state.derivedStats?.durability ?? state.durability ?? 0),
                    damageReduction: Math.round(state.derivedStats?.damageReduction ?? state.damageReduction ?? 0),
                    movementSpeed: Math.round(state.derivedStats?.moveSpeed ?? state.racialSpeed ?? 30),
                    classResource: state.classResource,
                    equipment: projectEquipmentForSync(state.equipment),
                    resistances: state.resistances,
                    spellPower: state.spellPower,
                    lore: state.lore,
                    tokenSettings: state.tokenSettings,
                    skillRanks: state.skillRanks,
                    skillProgress: state.skillProgress,
                    class_spells: state.class_spells,
                    ancestry: state.ancestry || null,
                    path: state.path,
                    pathDisplayName: state.pathDisplayName,
                    pathPassives: state.pathPassives || [],
                    selectedAbility: state.selectedAbility,
                    background: state.background,
                    backgroundDisplayName: state.backgroundDisplayName,
                    talents: state.talents,
                    primarySpecialization: state.primarySpecialization,
                    // Sheet fields needed to inspect a party member accurately
                    // (otherwise the inspect window falls back to defaults/zeros).
                    exhaustionLevel: state.exhaustionLevel || 0,
                    immunities: state.immunities || [],
                    levelUpHistory: state.levelUpHistory || {},
                    activeEffects: state.activeEffects || [],
                    encumbranceState: state.inventory?.encumbranceState || 'normal'
                },
                senderSocketId: socketId,
                userId: userId, // Also at top level for convenience
                syncSource: 'characterStore'
            };
            // Room common pools are actor-owned. This existing envelope keeps
            // build/presentation editing; it is never an alternate resource write.
            for (const key of ['health', 'mana', 'actionPoints']) {
                if (state[key]) payload.character[key] = { max: state[key].max };
            }
            for (const key of ['tempHealth', 'tempMana', 'tempActionPoints']) delete payload.character[key];
            return payload;
        }
    return null;
};

export const createMultiplayerSlice = (set, get) => ({
    // Helper to sync character with multiplayer
    syncWithMultiplayer: () => {
        const gameStore = useGameStore.getState();
        const payload = buildCharacterUpdatePayload(get(), gameStore);
        if (!payload) return;
        gameStore.multiplayerSocket.emit('character_updated', payload);
    },

    syncWithMultiplayerAsync: () => new Promise((resolve) => {
        const gameStore = useGameStore.getState();
        const payload = buildCharacterUpdatePayload(get(), gameStore);
        if (!payload) {
            resolve({ success: false, code: 'not_connected' });
            return;
        }
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            resolve({ success: false, code: 'ack_timeout', timedOut: true });
        }, 1500);
        try {
            gameStore.multiplayerSocket.emit('character_updated', payload, (ack) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(ack || { success: true });
            });
        } catch (error) {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve({ success: false, code: 'emit_failed', error: error?.message });
            }
        }
    }),

    // Helper to sync resources with multiplayer
    // FIXED: Now emits 'character_resource_updated' with absolute values instead of deltas
    // This matches the format that MultiplayerApp.jsx handler expects
    syncResourcesWithMultiplayer: (deltas) => {
        const state = get();
        const gameStore = useGameStore.getState();
        const stableUserId = getCurrentUserId();

        if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
            const socketId = gameStore.multiplayerSocket.id;
            const serverPlayerId = gameStore.currentPlayer?.id;
            const roomId = gameStore.multiplayerRoom?.id;

            if (!roomId) {
                console.warn('syncResourcesWithMultiplayer: No roomId available');
                return;
            }

            // Emit each resource change as a separate event with absolute values
            // This matches the format PartyHUD uses, which MultiplayerApp.jsx handles correctly
            if (deltas && Object.keys(deltas).length > 0) {
                Object.entries(deltas).forEach(([resourceType, delta]) => {
                    const resourceData = state[resourceType] || { current: 0, max: 0 };

                    const eventData = {
                        roomId: roomId,
                        playerId: serverPlayerId || socketId,
                        userId: stableUserId, // CRITICAL: Use stable Firebase UID for reliable identification
                        socketId: socketId,
                        playerName: state.name,
                        resource: resourceType,
                        current: resourceData.current,
                        max: resourceData.max,
                        temp: state[`temp${resourceType.charAt(0).toUpperCase() + resourceType.slice(1)}`] || 0,
                        adjustment: delta,
                        senderSocketId: socketId,
                        characterId: state.currentCharacterId || state.id,
                        timestamp: Date.now()
                    };

                    // CRITICAL: For classResource, send the full object to preserve stacks, charges, etc.
                    if (resourceType === 'classResource') {
                        eventData.classResource = state.classResource;
                        console.log('ðŸ“¤ characterStore.syncResourcesWithMultiplayer - classResource:', {
                            resourceType,
                            classResource: state.classResource,
                            eventData: {
                                ...eventData,
                                classResource: 'included above'
                            }
                        });
                    }

                    gameStore.multiplayerSocket.emit('character_resource_updated', eventData);
                });
            }
        }
    },
});
