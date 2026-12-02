import { getStore } from './storeRegistry';
import { create } from "zustand";
import {
    calculateEffectiveMovementSpeed,
    resolveCharacterTokenSpeed,
    resolveCharacterCombatInitiative
} from "../utils/conditionUtils";
import { rollInitiativeWithMode } from "../utils/racialDerivedStats";
import { processTurnBasedCooldowns } from "../components/spellcrafting-wizard/core/mechanics/cooldownSystem";
import { positionKey } from "../services/sharedEffectTiming";
import { DEFAULT_AP_RESTORATION_MODE, PC_BASE_ACTION_POINTS, restoredActionPoints, rerollsInitiativeEachTurn } from "../data/firstTableRules";

function isLocalPlayerCharacterToken(token, combatant) {
    const game = getStore('gameStore')?.getState();
    const authUid = getStore('authStore')?.getState()?.user?.uid;
    const charState = getStore('characterStore')?.getState();
    if (!token) return !!combatant?.isCharacterToken;
    const tokenChar = token.character;
    const sameIdentity = (
        (!tokenChar?.id || !charState?.currentCharacterId || tokenChar.id === charState.currentCharacterId) &&
        (!tokenChar?.subrace || !charState?.subrace || tokenChar.subrace === charState.subrace) &&
        (!tokenChar?.name || !charState?.name || tokenChar.name === charState.name)
    );
    if (!game?.isInMultiplayer) {
        if (token.isPlayerToken === false) return false;
        if (!sameIdentity) return false;
        return Boolean(
            token.isPlayerToken ||
            !token.playerId ||
            ['local_player', 'current-player', 'local-player'].includes(token.playerId) ||
            (charState?.currentCharacterId && tokenChar?.id === charState.currentCharacterId)
        );
    }
    if (authUid && token.ownerUserId) {
        return token.ownerUserId === authUid && sameIdentity;
    }
    const myPlayerId = game?.currentPlayer?.id;
    const mySocketId = game?.multiplayerSocket?.id;
    return sameIdentity && Boolean(
        token.playerId === 'current-player' ||
        (myPlayerId && token.playerId === myPlayerId) ||
        (mySocketId && token.playerId === mySocketId)
    );
}

function resolveCombatMovementTarget(tokenId, combatant, creatures = []) {
    let creature = creatures.find(c => c.id === combatant.creatureId);
    let token = getStore('creatureStore')?.getState()?.tokens?.find(t => t.id === tokenId);

    if (!token && combatant.isCharacterToken) {
        token = getStore('characterTokenStore')?.getState()?.characterTokens?.find(t => t.id === tokenId);
    }

    if (!creature && combatant.isCharacterToken) {
        const charState = getStore('characterStore')?.getState() || {};
        const localDerivedMoveSpeed = token && isLocalPlayerCharacterToken(token, combatant)
            ? charState.derivedStats?.moveSpeed
            : undefined;
        const characterSpeed = token
            ? resolveCharacterTokenSpeed(token, { localDerivedMoveSpeed })
            : (Number.isFinite(combatant.baseSpeed) ? combatant.baseSpeed : (charState.derivedStats?.moveSpeed ?? 30));
        creature = {
            id: combatant.creatureId,
            name: token?.character?.name || token?.name || combatant.name || charState.name || 'Character',
            stats: { speed: characterSpeed }
        };
    }

    return { creature, token };
}

function combatantAgilityScore(combatant) {
    if (Number.isFinite(combatant?.agility)) return combatant.agility;
    if (Number.isFinite(combatant?.agilityMod)) return 10 + (combatant.agilityMod * 2);
    return 10;
}

function compareCombatantsByInitiative(a, b) {
    const initA = Number.isFinite(a?.initiative) ? a.initiative : -Infinity;
    const initB = Number.isFinite(b?.initiative) ? b.initiative : -Infinity;
    if (initB !== initA) return initB - initA;
    return combatantAgilityScore(b) - combatantAgilityScore(a);
}

const useCombatStore = create((set, get) => ({
    // Combat state
    isInCombat: false,
    isSelectionMode: false,
    round: 1,
    turnOrder: [],
    currentTurnIndex: 0,
    selectedTokens: new Set(),
    combatTimeline: [],

    // UI state
    timelinePosition: { x: 348, y: 74 },
    timelineSize: { width: 420, height: 210 },

    // Combat configuration
    combatConfig: {
        showTimers: true,
        apRestorationMode: DEFAULT_AP_RESTORATION_MODE, // 'max' = first-table rule; 'set' and 'initiative' are optional variants
        apRestorationAmount: 3, // Used when mode is 'set'
        healthRegenEnabled: false,
        manaRegenEnabled: false
    },

    // Turn timer state
    turnTimers: new Map(), // tokenId -> { startTime, totalTime, isActive }
    currentTurnStartTime: null,
    effectLifecycle: null,
    retiredPeriodicTicks: null,

    // Movement tracking
    movementThisTurn: new Map(), // tokenId -> { startPosition: {x, y}, totalDistance: number }
    movementPath: [], // Array of {x, y} positions for current drag
    movementUnlocked: new Set(), // Set of tokenIds that have unlocked movement this turn
    turnMovementUsed: new Map(), // tokenId -> total movement used this turn in feet
    turnStartPositions: new Map(), // tokenId -> {x, y} position at start of turn

    // Movement visualization state
    activeMovement: null, // { tokenId, startPosition, currentPosition }
    pendingMovementConfirmation: null, // Movement data awaiting confirmation

    // Temporary movement tracking during drag
    tempMovementDistance: new Map(), // tokenId -> current drag distance in feet

    // Combat actions
    startSelectionMode: () => set({
        isSelectionMode: true,
        selectedTokens: new Set()
    }),

    cancelSelectionMode: () => set({
        isSelectionMode: false,
        selectedTokens: new Set()
    }),

    toggleTokenSelection: (tokenId) => set(state => {
        const newSelected = new Set(state.selectedTokens);
        if (newSelected.has(tokenId)) {
            newSelected.delete(tokenId);
        } else {
            newSelected.add(tokenId);
        }
        return { selectedTokens: newSelected };
    }),

    // Start combat with selected tokens
    startCombat: (tokens, creatures, addCombatNotification, customInitiatives = {}) => {
        const boundary = require('../services/actorConsequenceService');
        const shared = boundary.inSharedRoom();
        const combatants = tokens.map(token => {
            let creature = creatures.find(c => c.id === token.creatureId);
            let isCharacterToken = false;

            // Handle character tokens across single-player, legacy and shared rooms
            const isCharToken = !creature && (token.playerId || token.isPlayerToken || token.character || token.ownerUserId || token.state?.actorContract?.kind === 'character' || token.isCharacterToken);
            if (isCharToken) {
                isCharacterToken = true;
                const useCharacterStore = getStore('characterStore');
                const liveChar = useCharacterStore.getState();
                const isLocalPC = isLocalPlayerCharacterToken(token, { isCharacterToken: true });
                const char = (shared && token.character) ? token.character : (token.character || liveChar);
                const characterSpeed = resolveCharacterTokenSpeed(
                    { ...token, character: char },
                    { localDerivedMoveSpeed: isLocalPC ? liveChar.derivedStats?.moveSpeed : undefined }
                );
                const charStats = char.stats || {};
                const agility = charStats.agility !== undefined ? charStats.agility : 10;
                const { initiativeMod, rollMode: initiativeRollMode } = resolveCharacterCombatInitiative(
                    { ...token, character: char },
                    { localCharacter: isLocalPC ? liveChar : null }
                );
                creature = {
                    id: token.playerId ? `character_${token.playerId}` : (token.ownerUserId ? `character_${token.ownerUserId}` : (token.id ? `character_${token.id}` : 'character_local')),
                    name: char.name || token.name || 'Character',
                    stats: {
                        agility,
                        initiativeMod,
                        initiativeRollMode,
                        speed: characterSpeed
                    },
                    tokenIcon: char.tokenSettings?.customIcon || char.lore?.characterImage || token.tokenIcon || 'inv_misc_questionmark',
                    tokenBorder: char.tokenSettings?.borderColor || token.tokenBorder || '#506e30'
                };
            }

            if (!creature) return null;

            // Roll initiative or use supplied initiative through existing procedure
            const agility = Number.isFinite(creature.stats?.agility)
                ? creature.stats.agility
                : (Number.isFinite(token.stats?.agility) ? token.stats.agility : 10);
            const initiativeMod = creature.stats?.initiativeMod !== undefined ? creature.stats.initiativeMod : Math.floor((agility - 10) / 2);
            const initiativeRollMode = creature.stats?.initiativeRollMode || 'normal';
            const hasCustomInitiative = Boolean(
                customInitiatives &&
                customInitiatives[token.id] !== undefined &&
                customInitiatives[token.id] !== null &&
                customInitiatives[token.id] !== '' &&
                Number.isFinite(Number(customInitiatives[token.id]))
            );
            let initiative, d20Roll, d20Rolls;
            if (hasCustomInitiative) {
                initiative = Number(customInitiatives[token.id]);
                d20Roll = initiative - initiativeMod;
            } else {
                const rolled = rollInitiativeWithMode(initiativeMod, initiativeRollMode);
                d20Roll = rolled.d20Roll;
                d20Rolls = rolled.d20Rolls;
                initiative = rolled.initiative;
            }

            // Log initiative roll to chat
            if (addCombatNotification) {
                const rollDetail = d20Rolls && d20Rolls.length > 1
                    ? `${d20Roll} (${initiativeRollMode === 'disadvantage' ? 'disadv' : 'adv'} [${d20Rolls.join(', ')}])`
                    : `${d20Roll}`;
                addCombatNotification({
                    type: 'initiative_roll',
                    content: `${creature.name} rolled ${rollDetail} + ${initiativeMod} for initiative (total: ${initiative})`,
                    creature: creature.name,
                    roll: d20Roll,
                    rolls: d20Rolls,
                    rollMode: initiativeRollMode,
                    modifier: initiativeMod,
                    total: initiative,
                    timestamp: new Date().toISOString()
                });
            }

            // CRITICAL FIX: Set max AP from stats, calculate current AP from initiative
            let currentActionPoints = 0;
            let maxActionPoints = 0;

            if (isCharacterToken) {
                // For character tokens, use their actual AP from character store
                const useCharacterStore = getStore('characterStore');
                const char = shared ? token.character || {} : useCharacterStore.getState();
                maxActionPoints = char.actionPoints?.max || char.derivedStats?.maxActionPoints || PC_BASE_ACTION_POINTS;
                // Each combatant's first turn starts with the table's restoration rule (default: full AP)
                currentActionPoints = restoredActionPoints(get().combatConfig, maxActionPoints, initiative);
            } else {
                // For creature tokens, get max AP from creature stats
                maxActionPoints = creature.stats?.maxActionPoints || 6;
                currentActionPoints = restoredActionPoints(get().combatConfig, maxActionPoints, initiative);
            }

            return {
                ...(shared ? { actorRef: boundary.refOf(token), pendingResourceResult: { ap: { current: currentActionPoints, temp: token.character?.tempActionPoints || token.state?.tempActionPoints || 0 } },
                    resourceConsequenceStatus: 'awaiting_authorization' } : {}),
                tokenId: token.id,
                creatureId: creature.id,
                name: creature.name,
                initiative,
                d20Roll,
                ...(d20Rolls ? { d20Rolls } : {}),
                ...(initiativeRollMode && initiativeRollMode !== 'normal' ? { initiativeRollMode } : {}),
                ...(hasCustomInitiative ? { customInitiative: true } : {}),
                agility,
                agilityMod: Math.floor((agility - 10) / 2),
                initiativeMod,
                ...(isCharacterToken && Number.isFinite(creature.stats?.speed) ? { baseSpeed: creature.stats.speed } : {}),
                tokenIcon: creature.tokenIcon,
                tokenBorder: creature.tokenBorder,
                currentActionPoints: shared ? (isCharacterToken ? (token.character?.actionPoints?.current !== undefined ? token.character.actionPoints.current : currentActionPoints) : (token.state?.currentActionPoints !== undefined ? token.state.currentActionPoints : currentActionPoints)) : currentActionPoints,
                maxActionPoints,
                isCharacterToken
            };
        }).filter(Boolean);

        // Sort by initiative (highest first), breaking ties by highest absolute Agility score
        const sortedCombatants = combatants.sort(compareCombatantsByInitiative);

        // Generate timeline with round separators
        const timeline = generateCombatTimeline(sortedCombatants, 5); // 5 rounds ahead

        // Initialize turn timers for all combatants
        const turnTimers = new Map();
        sortedCombatants.forEach(combatant => {
            turnTimers.set(combatant.tokenId, {
                totalTime: 0,
                isActive: false,
                startTime: null
            });
        });

        // Start timer for first combatant
        const firstCombatant = sortedCombatants[0];
        if (firstCombatant) {
            turnTimers.set(firstCombatant.tokenId, {
                totalTime: 0,
                isActive: true,
                startTime: Date.now()
            });
        }

        set({
            isInCombat: true,
            isSelectionMode: false,
            round: 1,
            turnOrder: sortedCombatants,
            currentTurnIndex: 0,
            selectedTokens: new Set(),
            combatTimeline: timeline,
            turnTimers,
            currentTurnStartTime: Date.now(),
            turnMovementUsed: new Map(), // Reset movement tracking for new combat
            activeMovement: null,
            pendingMovementConfirmation: null
        });

        // CRITICAL FIX: Sync initial AP to character store AND party store for ALL character tokens
        sortedCombatants.forEach(combatant => {
            if (shared) return;
            if (combatant.isCharacterToken) {
                try {
                    // Sync to character store (for local player)
                    const useCharacterStore = getStore('characterStore');
                    useCharacterStore.getState().updateResource(
                        'actionPoints',
                        combatant.currentActionPoints,
                        combatant.maxActionPoints
                    );

                    // Sync to party store (for Party HUD display)
                    const usePartyStore = getStore('partyStore');
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...usePartyStore.getState().partyMembers.find(m => m.id === 'current-player')?.character,
                            actionPoints: {
                                current: combatant.currentActionPoints,
                                max: combatant.maxActionPoints
                            }
                        }
                    });

                } catch (error) {
                    console.error('âŒ Failed to sync initial character AP:', error);
                }
            }
        });

        // MULTIPLAYER SYNC: Broadcast combat start to other players
        try {
            const useGameStore = getStore('gameStore');
            const gameState = useGameStore.getState();

            if (gameState.isInMultiplayer && gameState.multiplayerSocket?.connected) {
                gameState.multiplayerSocket.emit('combat_started', {
                    roomId: gameState.multiplayerRoom?.id,
                    turnOrder: sortedCombatants,
                    round: 1,
                    currentTurnIndex: 0,
                    timestamp: Date.now()
                });
                console.log('âš”ï¸  Emitted combat_started to server');
            }
        } catch (error) {
            console.warn('Failed to emit combat_started:', error);
        }
    },

    // Record turn start position for a token
    recordTurnStartPosition: (tokenId, position) => {
        const state = get();
        const newTurnStartPositions = new Map(state.turnStartPositions);
        newTurnStartPositions.set(tokenId, position);
        set({ turnStartPositions: newTurnStartPositions });
        // Turn start position recorded
    },

    // Get turn start position for a token
    getTurnStartPosition: (tokenId) => {
        const state = get();
        return state.turnStartPositions.get(tokenId);
    },

    // Update initiative for a combatant (for delayed joins or corrections)
    updateInitiative: (tokenId, newInitiative) => set(state => {
        const updatedTurnOrder = state.turnOrder.map(combatant => {
            if (combatant.tokenId === tokenId) {
                return { ...combatant, initiative: newInitiative };
            }
            return combatant;
        });

        // Re-sort by initiative (breaking ties by highest absolute Agility score)
        const sortedTurnOrder = updatedTurnOrder.sort(compareCombatantsByInitiative);

        // Preserve the active combatant's turn index even when another combatant shifts order
        let newCurrentTurnIndex = state.currentTurnIndex;
        const currentCombatant = state.turnOrder[state.currentTurnIndex];
        if (currentCombatant) {
            const relocatedIndex = sortedTurnOrder.findIndex(c => c.tokenId === currentCombatant.tokenId);
            if (relocatedIndex >= 0) {
                newCurrentTurnIndex = relocatedIndex;
            }
        }

        return {
            turnOrder: sortedTurnOrder,
            currentTurnIndex: newCurrentTurnIndex
        };
    }),

    // Set turn order (for synchronization)
    setTurnOrder: (newTurnOrder) => set({
        turnOrder: newTurnOrder
    }),

    // End current turn and move to next
    nextTurn: () => set(state => {
        const boundary = require('../services/actorConsequenceService');
        const conditions = require('../services/sharedConditionService');
        if (boundary.inSharedRoom() && (state.effectLifecycle || conditions.useSharedConditionStore.getState().combat?.effectLifecycle)) {
            Promise.resolve().then(() => conditions.submitTurnBoundary('advance')).catch(error => {
                getStore('gameStore').setState({ actorConsequenceStatus: { success: false, error: error.message } });
            });
            return state; // Authenticated server transition only: no local turn, AP, regen, cooldown or tick.
        }
        const currentTime = Date.now();
        const currentCombatant = state.turnOrder[state.currentTurnIndex];
        const nextIndex = (state.currentTurnIndex + 1) % state.turnOrder.length;
        const newRound = nextIndex === 0 ? state.round + 1 : state.round;
        const config = state.combatConfig;

        const newTurnMovementUsed = new Map(state.turnMovementUsed);
        const newMovementUnlocked = new Set(state.movementUnlocked);
        const newTurnStartPositions = new Map(state.turnStartPositions);

        if (currentCombatant) {
            newTurnMovementUsed.delete(currentCombatant.tokenId);
            newMovementUnlocked.delete(currentCombatant.tokenId);
            newTurnStartPositions.delete(currentCombatant.tokenId);
        }

        const updatedTimers = new Map(state.turnTimers);
        if (currentCombatant && state.currentTurnStartTime) {
            const currentTimer = updatedTimers.get(currentCombatant.tokenId) || { totalTime: 0, isActive: false, startTime: null };
            const turnDuration = currentTime - state.currentTurnStartTime;
            updatedTimers.set(currentCombatant.tokenId, {
                totalTime: currentTimer.totalTime + turnDuration,
                isActive: false,
                startTime: null
            });
        }

        const nextCombatant = state.turnOrder[nextIndex];
        if (nextCombatant) {
            updatedTimers.set(nextCombatant.tokenId, {
                ...updatedTimers.get(nextCombatant.tokenId),
                isActive: true,
                startTime: currentTime
            });
        }

        const updatedTurnOrder = state.turnOrder.map((combatant, index) => {
            if (index === nextIndex) {
                // Initiative is rolled once per fight; only the optional initiative-AP variant rerolls it.
                const reroll = rerollsInitiativeEachTurn(config);
                const initiativeMod = combatant.initiativeMod || combatant.agilityMod || 0;
                let d20Roll = combatant.d20Roll;
                let d20Rolls = combatant.d20Rolls;
                let newInitiative = combatant.initiative;
                if (reroll) {
                    const rolled = rollInitiativeWithMode(initiativeMod, combatant.initiativeRollMode || 'normal');
                    d20Roll = rolled.d20Roll;
                    d20Rolls = rolled.d20Rolls;
                    newInitiative = rolled.initiative;
                }
                const maxActionPoints = combatant.maxActionPoints;
                const currentActionPoints = restoredActionPoints(config, maxActionPoints, newInitiative);

                return {
                    ...combatant,
                    initiative: newInitiative,
                    d20Roll: d20Roll,
                    ...(d20Rolls ? { d20Rolls } : {}),
                    currentActionPoints,
                    maxActionPoints
                };
            }
            return combatant;
        });

        const newState = {
            currentTurnIndex: nextIndex,
            round: newRound,
            turnOrder: updatedTurnOrder,
            turnTimers: updatedTimers,
            currentTurnStartTime: currentTime,
            turnMovementUsed: newTurnMovementUsed,
            movementUnlocked: newMovementUnlocked,
            turnStartPositions: newTurnStartPositions,
            pendingMovementConfirmation: null,
            activeMovement: null,
            tempMovementDistance: new Map(state.tempMovementDistance)
        };

        const failedMutations = [];

        setTimeout(() => {
            const nextCombatantData = updatedTurnOrder[nextIndex];
            const boundary = require('../services/actorConsequenceService');
            if (boundary.inSharedRoom()) {
                // Cooperative advancement is separate from resource authorization.
                // Keep this domain's chosen AP result, but do not publish it as HP/AP.
                const token = boundary.findActor(nextCombatantData?.actorRef || nextCombatantData?.tokenId);
                const ref = boundary.refOf(token);
                const finalAP = nextCombatantData?.currentActionPoints;
                getStore('gameStore').getState().multiplayerSocket?.emit('combat_turn_changed', {
                    roomId: getStore('gameStore').getState().multiplayerRoom?.id,
                    currentTurnIndex: nextIndex, round: newRound, turnOrder: updatedTurnOrder, timestamp: Date.now()
                });
                if (!ref) {
                    set(current => ({ turnOrder: current.turnOrder.map((combatant, index) => index === nextIndex
                        ? { ...combatant, currentActionPoints: state.turnOrder[nextIndex]?.currentActionPoints, resourceConsequenceStatus: 'binding_required' } : combatant) }));
                    return;
                }
                const isPC = ref.kind === 'character';
                const values = isPC ? token.character : token.state;
                const finalResources = { ap: { current: finalAP, temp: values.tempActionPoints || 0 } };
                let manualRegen = false;
                if (isPC) {
                    // A remote PC's regen facts are its projection, never the open sheet.
                    for (const [enabled, pool, field, temp] of [[config.healthRegenEnabled, 'hp', 'health', 'tempHealth'], [config.manaRegenEnabled, 'mana', 'mana', 'tempMana']]) {
                        if (!enabled) continue;
                        const regen = token.character?.derivedStats?.[field === 'health' ? 'healthRegen' : 'manaRegen'];
                        if (!Number.isFinite(regen)) { manualRegen = true; continue; }
                        finalResources[pool] = { current: Math.min(values[field].max, values[field].current + Math.round(regen)), temp: values[temp] || 0 };
                    }
                } else {
                    const creature = getStore('creatureStore').getState().creatures.find(value => value.id === token.creatureId);
                    if (config.healthRegenEnabled && creature) finalResources.hp = { current: Math.min(values.maxHp, values.currentHp + Math.floor((creature.stats?.constitution || 10) / 2)), temp: values.tempHealth || 0 };
                    if (config.manaRegenEnabled && creature) finalResources.mana = { current: Math.min(values.maxMana, values.currentMana + Math.floor(((creature.stats?.intelligence || 10) + (creature.stats?.spirit || 10)) / 4)), temp: values.tempMana || 0 };
                }
                set(current => ({ turnOrder: current.turnOrder.map((combatant, index) => index === nextIndex
                    ? { ...combatant, actorRef: ref, currentActionPoints: isPC ? values.actionPoints.current : values.currentActionPoints,
                        pendingResourceResult: finalResources, resourceConsequenceStatus: 'awaiting_authorization', manualRegen } : combatant) }));
                boundary.submitActorEntries([{ ref, expectedRevision: token.state.actorContract.revision, finalResources }]);
                return; // Shared peers never run local overtime/decrement/repair paths.
            }

            try {
                if (currentCombatant) {
                    const { processOverTimeEffectsForTarget } = require('../services/effectProcessingService');
                    processOverTimeEffectsForTarget(currentCombatant.tokenId, 'turn_end');
                }
            } catch (error) {
                failedMutations.push({ mutation: 'turn-end-overtime-effects', target: currentCombatant?.tokenId, error });
                console.warn('[nextTurn] turn-end over-time effects failed:', error);
            }

            try {
                if (currentCombatant) {
                    const useConditionStore = getStore('conditionStore');
                    const conditionState = useConditionStore.getState();
                    conditionState.decrementRoundBasedConditions('buff', currentCombatant.tokenId);
                    conditionState.decrementRoundBasedConditions('debuff', currentCombatant.tokenId);
                }
            } catch (error) {
                failedMutations.push({ mutation: 'decrement-round-conditions', target: currentCombatant?.tokenId, error });
                console.warn('[nextTurn] decrement round-based conditions failed:', error);
            }

            try {
                if (currentCombatant) {
                    processTurnBasedCooldowns();
                }
            } catch (error) {
                failedMutations.push({ mutation: 'turn-based-cooldowns', error });
                console.warn('[nextTurn] turn-based cooldowns failed:', error);
            }

            try {
                if (nextCombatantData?.isCharacterToken) {
                    const useCharacterStore = getStore('characterStore');
                    useCharacterStore.getState().updateResource(
                        'actionPoints',
                        nextCombatantData.currentActionPoints,
                        nextCombatantData.maxActionPoints
                    );
                }
            } catch (error) {
                failedMutations.push({ mutation: 'ap-sync-to-characterStore', target: nextCombatantData?.tokenId, error });
                console.warn('[nextTurn] AP sync to characterStore failed:', error);
            }

            try {
                if (nextCombatantData?.isCharacterToken) {
                    const usePartyStore = getStore('partyStore');
                    const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                    if (currentMember) {
                        usePartyStore.getState().updatePartyMember('current-player', {
                            character: {
                                ...currentMember.character,
                                actionPoints: {
                                    current: nextCombatantData.currentActionPoints,
                                    max: nextCombatantData.maxActionPoints
                                }
                            }
                        });
                    }
                }
            } catch (error) {
                failedMutations.push({ mutation: 'ap-sync-to-partyStore', target: nextCombatantData?.tokenId, error });
                console.warn('[nextTurn] AP sync to partyStore failed:', error);
            }

            try {
                if (nextCombatant && (config.healthRegenEnabled || config.manaRegenEnabled)) {
                    const useCreatureStore = getStore('creatureStore');
                    const creatures = useCreatureStore.getState().creatures;
                    const creature = creatures.find(c => c.id === nextCombatant.creatureId);

                    if (nextCombatant.isCharacterToken) {
                        const useCharacterStore = getStore('characterStore');
                        const charState = useCharacterStore.getState();
                        const totalStats = charState.getTotalStatsWithEffects?.() || {};

                        if (config.healthRegenEnabled && totalStats.healthRegen) {
                            const healthRegen = Math.round(totalStats.healthRegen || 0);
                            if (healthRegen > 0) {
                                charState.updateResource('health', healthRegen, null, false);
                            }
                        }

                        if (config.manaRegenEnabled && totalStats.manaRegen) {
                            const manaRegen = Math.round(totalStats.manaRegen || 0);
                            if (manaRegen > 0) {
                                charState.updateResource('mana', manaRegen, null, false);
                            }
                        }
                    } else if (creature) {
                        const tokens = useCreatureStore.getState().tokens;
                        const token = tokens.find(t => t.id === nextCombatant.tokenId);

                        if (token) {
                            if (config.healthRegenEnabled) {
                                const constitution = creature.stats?.constitution || 10;
                                const healthRegen = Math.floor(constitution / 2);
                                if (healthRegen > 0) {
                                    const currentHp = token.state?.currentHp || 0;
                                    const maxHp = creature.stats?.maxHp || 100;
                                    const newHp = Math.min(maxHp, currentHp + healthRegen);
                                    useCreatureStore.getState().updateTokenState(nextCombatant.tokenId, { currentHp: newHp });
                                    get().updateCombatantHP(nextCombatant.tokenId, newHp);
                                }
                            }

                            if (config.manaRegenEnabled) {
                                const intelligence = creature.stats?.intelligence || 10;
                                const spirit = creature.stats?.spirit || 10;
                                const manaRegen = Math.floor((intelligence + spirit) / 4);
                                if (manaRegen > 0) {
                                    const currentMana = token.state?.currentMana || 0;
                                    const maxMana = creature.stats?.maxMana || 0;
                                    const newMana = Math.min(maxMana, currentMana + manaRegen);
                                    useCreatureStore.getState().updateTokenState(nextCombatant.tokenId, { currentMana: newMana });
                                    get().updateCombatantMana(nextCombatant.tokenId, newMana);
                                }
                            }
                        }
                    }
                }
            } catch (error) {
                failedMutations.push({ mutation: 'health-mana-regen', target: nextCombatant?.tokenId, error });
                console.warn('[nextTurn] health/mana regen failed:', error);
            }

            try {
                if (nextCombatant) {
                    const { processOverTimeEffectsForTarget } = require('../services/effectProcessingService');
                    processOverTimeEffectsForTarget(nextCombatant.tokenId, 'turn');
                }
            } catch (error) {
                failedMutations.push({ mutation: 'turn-start-overtime-effects', target: nextCombatant?.tokenId, error });
                console.warn('[nextTurn] turn-start over-time effects failed:', error);
            }

            try {
                if (newRound > state.round) {
                    const { processOverTimeEffectsForTarget } = require('../services/effectProcessingService');
                    state.turnOrder.forEach(combatant => {
                        processOverTimeEffectsForTarget(combatant.tokenId, 'round');
                    });
                }
            } catch (error) {
                failedMutations.push({ mutation: 'round-start-overtime-effects', error });
                console.warn('[nextTurn] round-start over-time effects failed:', error);
            }

            try {
                const useGameStore = getStore('gameStore');
                const gameState = useGameStore.getState();
                if (gameState.isInMultiplayer && gameState.multiplayerSocket?.connected) {
                    gameState.multiplayerSocket.emit('combat_turn_changed', {
                        roomId: gameState.multiplayerRoom?.id,
                        currentTurnIndex: nextIndex,
                        round: newRound,
                        turnOrder: updatedTurnOrder,
                        timestamp: Date.now()
                    });
                }
            } catch (error) {
                failedMutations.push({ mutation: 'multiplayer-sync', error });
                console.warn('[nextTurn] multiplayer sync failed:', error);
            }

            if (failedMutations.length > 0) {
                console.warn('[nextTurn] consistency check - partial failures:', failedMutations.map(f => f.mutation));

                if (nextCombatantData?.isCharacterToken) {
                    const apMutations = failedMutations.filter(f =>
                        f.mutation === 'ap-sync-to-characterStore' || f.mutation === 'ap-sync-to-partyStore'
                    );
                    if (apMutations.length === 1) {
                        const failedStore = apMutations[0].mutation === 'ap-sync-to-characterStore' ? 'partyStore' : 'characterStore';
                        try {
                            if (failedStore === 'characterStore') {
                                getStore('characterStore').getState().updateResource(
                                    'actionPoints', nextCombatantData.currentActionPoints, nextCombatantData.maxActionPoints
                                );
                            } else {
                                const usePartyStore = getStore('partyStore');
                                const member = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                                if (member) {
                                    usePartyStore.getState().updatePartyMember('current-player', {
                                        character: {
                                            ...member.character,
                                            actionPoints: { current: nextCombatantData.currentActionPoints, max: nextCombatantData.maxActionPoints }
                                        }
                                    });
                                }
                            }
                            console.warn('[nextTurn] consistency check - repaired AP sync to', failedStore, 'from combat store source-of-truth');
                        } catch (repairError) {
                            console.error('[nextTurn] consistency check - AP repair also failed:', repairError);
                        }
                    }
                }
            }
        }, 0);

        return newState;
    }),

    // End combat
    endCombat: () => {
        set({
            isInCombat: false,
            isSelectionMode: false,
            round: 1,
            turnOrder: [],
            currentTurnIndex: 0,
            selectedTokens: new Set(),
            combatTimeline: [],
            turnTimers: new Map(),
            currentTurnStartTime: null,
            effectLifecycle: null,
            retiredPeriodicTicks: null,
            turnMovementUsed: new Map(),
            movementUnlocked: new Set(),
            turnStartPositions: new Map(),
            activeMovement: null,
            pendingMovementConfirmation: null
        });

        // MULTIPLAYER SYNC: Broadcast combat end to other players
        try {
            const useGameStore = getStore('gameStore');
            const gameState = useGameStore.getState();

            if (gameState.isInMultiplayer && gameState.multiplayerSocket?.connected) {
                gameState.multiplayerSocket.emit('combat_ended', {
                    roomId: gameState.multiplayerRoom?.id,
                    timestamp: Date.now()
                });
                console.log('🏳️ Emitted combat_ended to server');
            }
        } catch (error) {
            console.warn('Failed to emit combat_ended:', error);
        }
    },

    // Reorder turn order (for drag and drop)
    reorderTurnOrder: (newTurnOrder) => set(state => {
        // Adjust currentTurnIndex to maintain the same current combatant
        const currentCombatant = state.turnOrder[state.currentTurnIndex];
        const newCurrentIndex = newTurnOrder.findIndex(c => c.tokenId === currentCombatant?.tokenId);
        const currentTurnIndex = newCurrentIndex >= 0 ? newCurrentIndex : 0;
        // A drag reorder is a view change, not an authenticated roster change: the clock,
        // its sequence and its schedules are untouched. Re-key the local copy to the order
        // being displayed so pending and next ticks keep projecting instead of reading as
        // an unavailable/retired clock until the next authoritative combat sync.
        const effectLifecycle = state.effectLifecycle && state.effectLifecycle.version === 1
            ? { ...state.effectLifecycle, positionKey: positionKey({ isActive: state.isInCombat, currentTurnIndex, round: state.round, turnOrder: newTurnOrder }) }
            : state.effectLifecycle;

        return { turnOrder: newTurnOrder, currentTurnIndex, effectLifecycle };
    }),

    // Force reset combat state (for debugging/emergency)
    forceResetCombat: () => {
        // Force resetting combat state
        set({
            isInCombat: false,
            effectLifecycle: null,
            retiredPeriodicTicks: null,
            isSelectionMode: false,
            round: 1,
            turnOrder: [],
            currentTurnIndex: 0,
            selectedTokens: new Set(),
            combatTimeline: [],
            turnTimers: new Map(),
            currentTurnStartTime: null,
            turnMovementUsed: new Map(),
            movementThisTurn: new Map(),
            movementUnlocked: new Set(),
            activeMovement: null,
            pendingMovementConfirmation: null
        });

        // MULTIPLAYER SYNC: Emit GM action for reset combat
        try {
            const useGameStore = getStore('gameStore');
            const gameState = useGameStore.getState();
            if (gameState.isInMultiplayer && gameState.multiplayerSocket?.connected) {
                gameState.multiplayerSocket.emit('gm_action', {
                    type: 'reset_combat',
                    action: 'reset_combat',
                    timestamp: Date.now()
                });
            }
        } catch (error) {
            console.warn('Failed to emit reset_combat gm_action:', error);
        }
    },

    // Debug function to log current state
    debugCombatState: () => {
      get();
    },

    // Clear localStorage for combat store
    clearCombatStorage: () => {
        localStorage.removeItem('combat-store');
    },

    // Update timeline position
    updateTimelinePosition: (position) => set({ timelinePosition: position }),

    updateCombatConfig: (config) => set(state => ({
        combatConfig: { ...state.combatConfig, ...config }
    })),

    // Update timeline size
    updateTimelineSize: (size) => set({ timelineSize: size }),

    // Reset timeline position to default
    resetTimelinePosition: () => set({ timelinePosition: { x: 348, y: 74 } }),

    // Movement tracking functions
    startMovementTracking: (tokenId, startPosition) => {
        const state = get();
        const newMovementThisTurn = new Map(state.movementThisTurn);
        newMovementThisTurn.set(tokenId, {
            startPosition,
            totalDistance: 0
        });
        set({
            movementThisTurn: newMovementThisTurn,
            movementPath: [startPosition],
            tempMovementDistance: new Map(state.tempMovementDistance).set(tokenId, 0)
        });
    },

    updateMovementPath: (position) => {
        const state = get();
        set({ movementPath: [...state.movementPath, position] });
    },

    // Update temporary movement distance during drag
    updateTempMovementDistance: (tokenId, distance) => {
        const state = get();
        // Ensure tempMovementDistance is a Map
        const currentTempMovement = state.tempMovementDistance instanceof Map
            ? state.tempMovementDistance
            : new Map();
        const newTempMovement = new Map(currentTempMovement);
        newTempMovement.set(tokenId, distance);
        set({ tempMovementDistance: newTempMovement });
    },

    calculateMovementDistance: (path, feetPerTile = 5) => {
        if (path.length < 2) return 0;

        let totalDistance = 0;
        for (let i = 1; i < path.length; i++) {
            const prev = path[i - 1];
            const curr = path[i];
            const dx = curr.x - prev.x;
            const dy = curr.y - prev.y;
            const tileDistance = Math.sqrt(dx * dx + dy * dy);
            totalDistance += tileDistance * feetPerTile;
        }
        return totalDistance;
    },

    finishMovementTracking: (tokenId, endPosition) => {
        const state = get();
        const movementData = state.movementThisTurn.get(tokenId);
        if (!movementData) return 0;

        const finalPath = [...state.movementPath, endPosition];
        const totalDistance = get().calculateMovementDistance(finalPath);

        const newMovementThisTurn = new Map(state.movementThisTurn);
        newMovementThisTurn.set(tokenId, {
            ...movementData,
            totalDistance
        });

        set({
            movementThisTurn: newMovementThisTurn,
            movementPath: []
        });

        return totalDistance;
    },

    clearMovementTracking: (tokenId) => {
        const state = get();
        const newMovementThisTurn = new Map(state.movementThisTurn);
        newMovementThisTurn.delete(tokenId);
        set({
            movementThisTurn: newMovementThisTurn,
            movementPath: []
        });
    },

    // Movement visualization functions
    startMovementVisualization: (tokenId, startPosition) => {
        set({
            activeMovement: {
                tokenId,
                startPosition,
                currentPosition: startPosition
            }
        });
    },

    updateMovementVisualization: (currentPosition) => {
        const state = get();
        if (state.activeMovement) {
            set({
                activeMovement: {
                    ...state.activeMovement,
                    currentPosition
                }
            });
        }
    },

    clearMovementVisualization: () => {
        // Clearing movement visualization
        set({
            activeMovement: null
            // DO NOT clear pendingMovementConfirmation here - it should only be cleared by the dialog
        });
    },

    // Movement validation and AP calculation
    validateMovement: (tokenId, dragStartPosition, endPosition, creatures, feetPerTile = 5) => {
        const state = get();
        const combatant = state.turnOrder.find(c => c.tokenId === tokenId);

        if (!combatant) {
            return { isValid: false, reason: 'Token not in combat' };
        }

        // Find creature data and token - handle both creature and character tokens
        const { creature, token } = resolveCombatMovementTarget(tokenId, combatant, creatures);

        if (!creature) {
            return { isValid: false, reason: 'Creature data not found' };
        }

        // Record turn start position if this is the first movement of the turn
        const turnStartPosition = state.turnStartPositions.get(tokenId);
        if (!turnStartPosition) {
            get().recordTurnStartPosition(tokenId, dragStartPosition);
        }

        // Get grid system for proper tile calculations
        const gridSystem = window.gridSystem || {
            worldToGrid: (x, y) => ({ x: Math.round(x / 50), y: Math.round(y / 50) }),
            getGridState: () => ({ gridSize: 50 })
        };

        // Calculate movement distance for THIS SPECIFIC MOVE using D&D/Pathfinder tile-based movement
        const dragStartGrid = gridSystem.worldToGrid(dragStartPosition.x, dragStartPosition.y);
        const endGrid = gridSystem.worldToGrid(endPosition.x, endPosition.y);

        const tileDx = endGrid.x - dragStartGrid.x;  // Don't use Math.abs here - we need the sign
        const tileDy = endGrid.y - dragStartGrid.y;  // Don't use Math.abs here - we need the sign
        const absTileDx = Math.abs(tileDx);
        const absTileDy = Math.abs(tileDy);

        // Calculate movement cost for this move using D&D/Pathfinder rules:
        // - Horizontal/Vertical: 5 feet per tile
        // - Diagonal: 8 feet per tile (alternating 5ft/10ft, but we'll use 8ft average)
        let currentMoveFeet;

        if (absTileDx === 0 || absTileDy === 0) {
            // Pure horizontal or vertical movement
            const tiles = Math.max(absTileDx, absTileDy);
            currentMoveFeet = tiles * 5; // 5 feet per tile
        } else {
            // Mixed movement with diagonals
            const diagonalTiles = Math.min(absTileDx, absTileDy);
            const straightTiles = Math.abs(absTileDx - absTileDy);
            currentMoveFeet = (diagonalTiles * 8) + (straightTiles * 5); // 8ft diagonal, 5ft straight
        }

        // Calculate ADDITIVE movement tracking
        const movementUsedThisTurn = state.turnMovementUsed.get(tokenId) || 0;
        const totalMovementAfterThis = movementUsedThisTurn + currentMoveFeet; // ADD current move to existing movement

        // Get token conditions for speed calculation
        const conditions = token?.state?.conditions || [];

        // Get base creature speed and apply condition modifiers
        const baseSpeed = creature.stats?.speed ?? 30;
        const creatureSpeed = calculateEffectiveMovementSpeed(baseSpeed, conditions);
        const currentAP = combatant.currentActionPoints || 0;

        if (creatureSpeed <= 0) {
            return { isValid: false, needsConfirmation: false, additionalAPNeeded: 0,
                creatureSpeed: 0, currentAP, reason: 'Effective movement speed is zero' };
        }

        // Movement AP calculation logic
        let additionalAPNeeded = 0;
        let needsConfirmation = false;
        const hasUnlockedMovement = state.movementUnlocked.has(tokenId);

        // CRITICAL: Determine if confirmation is needed
        // The key issue is that we need to FORCE confirmation for first movement

        if (!hasUnlockedMovement || movementUsedThisTurn === 0) {
            // FIRST MOVEMENT OF THE TURN - ALWAYS requires confirmation and at least 1 AP
            additionalAPNeeded = Math.max(1, Math.ceil(currentMoveFeet / creatureSpeed));
            needsConfirmation = true;
            return {
                isValid: currentAP >= additionalAPNeeded,
                currentMoveFeet: Math.round(currentMoveFeet),
                currentMovementFeet: Math.round(currentMoveFeet),
                movementUsedThisTurn,
                totalMovementAfterThis: Math.round(totalMovementAfterThis),
                creatureSpeed,
                currentAP,
                additionalAPNeeded,
                needsConfirmation,
                reason: !hasUnlockedMovement ? 'Movement not unlocked' : 'No movement used this turn'
            };
        } else {
            // Movement is already unlocked - get the current total unlocked movement
            const totalUnlockedMovement = get().getTotalUnlockedMovement(tokenId, creatures);

            if (totalMovementAfterThis > totalUnlockedMovement) {
                // Need additional AP for movement beyond unlocked amount
                const excessMovement = totalMovementAfterThis - totalUnlockedMovement;
                const additionalSegments = Math.ceil(excessMovement / creatureSpeed);
                additionalAPNeeded = additionalSegments;
                needsConfirmation = true; // Always confirm when spending additional AP
            } else {
                // Within unlocked movement - no additional AP needed, no confirmation required
                additionalAPNeeded = 0;
                needsConfirmation = false;
            }
        }

        // Check if this movement exceeds what we can do with current AP
        const isValid = currentAP >= additionalAPNeeded;

        // Calculate movement segments for return data
        const movementSegmentsUsed = Math.ceil(movementUsedThisTurn / creatureSpeed);
        const movementSegmentsAfterThis = Math.ceil(totalMovementAfterThis / creatureSpeed);

        const result = {
            isValid,
            currentMovementFeet: currentMoveFeet, // Distance of this specific move
            totalMovementAfterThis,
            movementUsedThisTurn,
            remainingMovement: Math.max(0, (movementSegmentsUsed * creatureSpeed) - movementUsedThisTurn),
            creatureSpeed,
            currentAP,
            additionalAPNeeded,
            movementSegmentsNeeded: movementSegmentsAfterThis,
            movementSegmentsAlreadyPaid: movementSegmentsUsed,
            needsConfirmation,
            reason: !isValid ? 'Insufficient Action Points' : null
        };

        return result;
    },

    // Set pending movement confirmation
    setPendingMovementConfirmation: (movementData) => {
        set({ pendingMovementConfirmation: movementData });
    },

    // Clear pending movement confirmation
    clearPendingMovementConfirmation: () => {
        // Don't clear tempMovementDistance here - let the component handle it
        set({
            pendingMovementConfirmation: null,
            activeMovement: null
        });
    },

    // A retained dialog is a quote, not permission to move after speed/AP changes.
    reviewMovementConfirmation: (creatures) => {
        const pending = get().pendingMovementConfirmation;
        if (!pending) return { ready: false };
        const current = get().validateMovement(pending.tokenId, pending.startPosition, pending.finalPosition, creatures, pending.feetPerTile);
        if (!current?.isValid) {
            get().clearPendingMovementConfirmation();
            return { ready: false };
        }
        if (current.additionalAPNeeded !== pending.requiredAP || current.creatureSpeed !== pending.baseMovement || current.totalMovementAfterThis !== pending.totalDistance || current.currentAP !== pending.currentAP) {
            get().setPendingMovementConfirmation({ ...pending, requiredAP: current.additionalAPNeeded,
                baseMovement: current.creatureSpeed, totalDistance: current.totalMovementAfterThis,
                currentAP: current.currentAP, distance: current.currentMovementFeet,
                currentMovementDistance: current.currentMovementFeet, movementUsedThisTurn: current.movementUsedThisTurn });
            return { ready: false, repriced: true };
        }
        return { ready: true };
    },

    // Confirm movement and spend AP
    confirmMovement: (tokenId, apCost, totalMovementDistance) => {
        const state = get();

        // NaN guards: an undefined apCost/distance must never poison state
        // (NaN AP in turnOrder, NaN in turnMovementUsed breaks all later moves)
        const safeAPCost = Number.isFinite(apCost) ? apCost : 0;
        const safeTotalDistance = Number.isFinite(totalMovementDistance) ? totalMovementDistance : 0;

        // Spend the required AP
        get().spendActionPoints(tokenId, safeAPCost);

        // Set the total movement used this turn to the provided total
        const newTurnMovementUsed = new Map(state.turnMovementUsed);
        newTurnMovementUsed.set(tokenId, safeTotalDistance);

        // Mark movement as unlocked for this token
        const newMovementUnlocked = new Set(state.movementUnlocked);
        newMovementUnlocked.add(tokenId);

        // Clear movement states and temporary tracking for this token
        const currentTempMovement = state.tempMovementDistance instanceof Map
            ? state.tempMovementDistance
            : new Map();
        const newTempMovement = new Map(currentTempMovement);
        newTempMovement.set(tokenId, 0);

        set({
            activeMovement: null,
            pendingMovementConfirmation: null,
            turnMovementUsed: newTurnMovementUsed,
            movementUnlocked: newMovementUnlocked,
            tempMovementDistance: newTempMovement
        });

        return true;
    },

    // Add movement without confirmation (for base movement)
    addMovementUsed: (tokenId, movementDistance) => {
        const state = get();
        const currentUsed = state.turnMovementUsed.get(tokenId) || 0;
        const newTurnMovementUsed = new Map(state.turnMovementUsed);
        newTurnMovementUsed.set(tokenId, currentUsed + movementDistance);

        set({ turnMovementUsed: newTurnMovementUsed });
    },

    // Get remaining movement for a token
    getRemainingMovement: (tokenId, creatures) => {
        const state = get();
        const combatant = state.turnOrder.find(c => c.tokenId === tokenId);
        if (!combatant) return 0;

        const { creature, token } = resolveCombatMovementTarget(tokenId, combatant, creatures);
        if (!creature) return 0;

        const creatureSpeed = calculateEffectiveMovementSpeed(creature.stats?.speed ?? 30, token?.state?.conditions || []);
        if (creatureSpeed <= 0) return 0;
        const currentAP = combatant.currentActionPoints || 0;
        const movementUsed = state.turnMovementUsed.get(tokenId) || 0;
        const hasUnlockedMovement = state.movementUnlocked.has(tokenId);

        if (!hasUnlockedMovement) {
            // No movement unlocked yet - can move up to speed with 1 AP
            return currentAP > 0 ? creatureSpeed : 0;
        } else {
            // Movement is unlocked - get total unlocked movement from the dedicated function
            const totalUnlockedMovement = get().getTotalUnlockedMovement(tokenId, creatures);
            const remainingUnlocked = Math.max(0, totalUnlockedMovement - movementUsed);

            // Plus additional movement from remaining AP (if any)
            const additionalMovement = Math.max(0, currentAP) * creatureSpeed; // Each remaining AP unlocks another segment

            return remainingUnlocked + additionalMovement;
        }
    },

    // Get total unlocked movement for a token
    getTotalUnlockedMovement: (tokenId, creatures) => {
        const state = get();
        const combatant = state.turnOrder.find(c => c.tokenId === tokenId);
        if (!combatant) return 0;

        const { creature, token } = resolveCombatMovementTarget(tokenId, combatant, creatures);
        if (!creature) return 0;

        const conditions = token?.state?.conditions || [];

        // Get base creature speed and apply condition modifiers
        const baseSpeed = creature.stats?.speed ?? 30;
        const creatureSpeed = calculateEffectiveMovementSpeed(baseSpeed, conditions);
        const movementUsed = state.turnMovementUsed.get(tokenId) || 0;
        const hasUnlockedMovement = state.movementUnlocked.has(tokenId);

        if (!hasUnlockedMovement) {
            return 0; // No movement unlocked yet
        } else {
            // Calculate total unlocked movement based on AP spent
            if (creatureSpeed <= 0) return 0;
            const movementSegmentsAlreadyPaid = Math.ceil(movementUsed / creatureSpeed);
            return movementSegmentsAlreadyPaid * creatureSpeed; // Each AP spent unlocks one movement segment
        }
    },

    // Get movement information for tooltips
    getMovementInfo: (tokenId, creatures) => {
        const state = get();
        const combatant = state.turnOrder.find(c => c.tokenId === tokenId);
        if (!combatant) return null;

        const { creature, token } = resolveCombatMovementTarget(tokenId, combatant, creatures);
        if (!creature) return null;

        const conditions = token?.state?.conditions || [];

        // Get base creature speed and apply condition modifiers
        const baseSpeed = creature.stats?.speed ?? 30;
        const creatureSpeed = calculateEffectiveMovementSpeed(baseSpeed, conditions);
        const currentAP = combatant.currentActionPoints || 0;
        const movementUsed = state.turnMovementUsed.get(tokenId) || 0;

        // Safety check for tempMovementDistance
        let tempMovement = 0;
        if (state.tempMovementDistance && typeof state.tempMovementDistance.get === 'function') {
            tempMovement = state.tempMovementDistance.get(tokenId) || 0;
        }

        const totalMovementUsed = movementUsed + tempMovement; // Include temporary movement
        const hasUnlockedMovement = state.movementUnlocked.has(tokenId);

        return {
            creatureSpeed,
            currentAP,
            movementUsed: totalMovementUsed, // Show total including temp movement
            hasUnlockedMovement,
            remainingMovement: get().getRemainingMovement(tokenId, creatures),
            unlockedMovement: hasUnlockedMovement ? get().getTotalUnlockedMovement(tokenId, creatures) : 0,
            canMove: currentAP > 0 || hasUnlockedMovement
        };
    },

    resetAllMovementTracking: () => {
        set({
            movementThisTurn: new Map(),
            movementPath: [],
            turnMovementUsed: new Map(),
            movementUnlocked: new Set(),
            turnStartPositions: new Map(),
            tempMovementDistance: new Map()
        });
    },


    // Initialize store with proper Map/Set types
    initializeStore: () => {
        const state = get();

        // Performance Optimization: Check if initialization is already complete
        const isAlreadyInitialized =
            (state.turnMovementUsed instanceof Map) &&
            (state.movementThisTurn instanceof Map) &&
            (state.tempMovementDistance instanceof Map) &&
            (state.turnStartPositions instanceof Map) &&
            (state.movementUnlocked instanceof Set) &&
            (state.selectedTokens instanceof Set) &&
            (state.turnTimers instanceof Map) &&
            !(state.timelineSize && (state.timelineSize.height === 120 || state.timelineSize.width > 650));

        if (isAlreadyInitialized) return;

        const updates = {};

        // Ensure all Maps and Sets are properly initialized
        if (!(state.turnMovementUsed instanceof Map)) {
            updates.turnMovementUsed = new Map();
        }
        if (!(state.movementThisTurn instanceof Map)) {
            updates.movementThisTurn = new Map();
        }
        if (!(state.tempMovementDistance instanceof Map)) {
            updates.tempMovementDistance = new Map();
        }
        if (!(state.turnStartPositions instanceof Map)) {
            updates.turnStartPositions = new Map();
        }
        if (!(state.movementUnlocked instanceof Set)) {
            updates.movementUnlocked = new Set();
        }
        if (!(state.selectedTokens instanceof Set)) {
            updates.selectedTokens = new Set();
        }
        if (!(state.turnTimers instanceof Map)) {
            updates.turnTimers = new Map();
        }

        // Migrate old timeline size to new dimensions
        if (state.timelineSize && (state.timelineSize.height === 120 || state.timelineSize.width > 650)) {
            updates.timelineSize = { width: 450, height: 180 };
        }

        if (Object.keys(updates).length > 0) {
            set(updates);
        }
    },

    // Debug function to reset movement state
    resetMovementState: () => {
        set({
            turnMovementUsed: new Map(),
            movementUnlocked: new Set(),
            turnStartPositions: new Map(),
            activeMovement: null,
            pendingMovementConfirmation: null,
            tempMovementDistance: new Map()
        });
    },

    // Get current combatant
    getCurrentCombatant: () => {
        const state = get();
        return state.turnOrder[state.currentTurnIndex] || null;
    },

    // Check if it's a specific token's turn
    isTokensTurn: (tokenId) => {
        const state = get();
        // If not in combat, no token has a turn
        if (!state.isInCombat) return false;
        const currentCombatant = state.turnOrder[state.currentTurnIndex];
        return currentCombatant?.tokenId === tokenId;
    },

    // Spend action points
    spendActionPoints: (tokenId, amount) => {

        // Find the combatant to determine if it's a character or creature token
        const combatant = get().turnOrder.find(c => c.tokenId === tokenId);
        if (!combatant) {
            console.warn('âš ï¸ Cannot spend AP: combatant not found for tokenId:', tokenId);
            return;
        }

        // NaN guard: currentActionPoints may be missing (multiplayer-restored
        // combatants) and amount may be undefined — Math.max(0, NaN) is NaN.
        const currentAP = Number.isFinite(combatant.currentActionPoints)
            ? combatant.currentActionPoints
            : 0;
        const cost = Number.isFinite(amount) ? amount : 0;

        // CRITICAL FIX: Calculate newAP BEFORE updating the store
        const newAP = Math.max(0, currentAP - cost);

        // Update combat store turnOrder
        set(state => {
            const updatedTurnOrder = state.turnOrder.map(combatant => {
                if (combatant.tokenId === tokenId) {
                    return {
                        ...combatant,
                        currentActionPoints: newAP
                    };
                }
                return combatant;
            });

            return { turnOrder: updatedTurnOrder };
        });

        // CRITICAL FIX: Synchronize AP to other stores for consistent display
        if (combatant.isCharacterToken) {
            // Update character store AND party store for character tokens
            try {
                const useCharacterStore = getStore('characterStore');
                const beforeAP = useCharacterStore.getState().actionPoints;

                // Sync to character store
                useCharacterStore.getState().updateResource('actionPoints', newAP, beforeAP.max);

                // Sync to party store
                const usePartyStore = getStore('partyStore');
                const currentMember = usePartyStore.getState().partyMembers.find(m => m.id === 'current-player');
                if (currentMember) {
                    usePartyStore.getState().updatePartyMember('current-player', {
                        character: {
                            ...currentMember.character,
                            actionPoints: {
                                current: newAP,
                                max: beforeAP.max
                            }
                        }
                    });
                }

            } catch (error) {
                console.error('âŒ Failed to sync AP to character/party store:', error);
            }
        } else {
            // Update creature token state for creature tokens
            try {
                const useCreatureStore = getStore('creatureStore');
                useCreatureStore.getState().updateTokenState(tokenId, {
                    currentActionPoints: newAP
                });
            } catch (error) {
                console.error('âŒ Failed to sync AP to creature token state:', error);
            }
        }
    },

    // Get timer info for a token
    getTimerInfo: (tokenId) => {
        const state = get();
        const timer = state.turnTimers.get(tokenId);
        if (!timer) return { totalTime: 0, currentTime: 0, isActive: false };

        let currentTime = 0;
        if (timer.isActive && timer.startTime) {
            currentTime = Date.now() - timer.startTime;
        }

        return {
            totalTime: timer.totalTime,
            currentTime,
            isActive: timer.isActive
        };
    },

    // CRITICAL FIX: Synchronize HP updates to combat timeline
    // This ensures the timeline shows current HP values
    updateCombatantHP: (tokenId, newHP) => {
        set(state => {
            const updatedTurnOrder = state.turnOrder.map(combatant => {
                if (combatant.tokenId === tokenId) {
                    return {
                        ...combatant,
                        currentHP: newHP
                    };
                }
                return combatant;
            });
            return { turnOrder: updatedTurnOrder };
        });
    },

    // CRITICAL FIX: Synchronize Mana updates to combat timeline
    // This ensures the timeline shows current Mana values
    updateCombatantMana: (tokenId, newMana) => {
        set(state => {
            const updatedTurnOrder = state.turnOrder.map(combatant => {
                if (combatant.tokenId === tokenId) {
                    return {
                        ...combatant,
                        currentMana: newMana
                    };
                }
                return combatant;
            });
            return { turnOrder: updatedTurnOrder };
        });
    },

    // CRITICAL FIX: Synchronize AP updates to combat timeline
    updateCombatantAP: (tokenId, newAP) => {
        set(state => {
            const updatedTurnOrder = state.turnOrder.map(combatant => {
                if (combatant.tokenId === tokenId) {
                    return {
                        ...combatant,
                        currentActionPoints: newAP
                    };
                }
                return combatant;
            });
            return { turnOrder: updatedTurnOrder };
        });
    }
}));

// Helper function to generate combat timeline
function generateCombatTimeline(combatants, rounds = 3) {
    const timeline = [];

    for (let round = 1; round <= rounds; round++) {
        // Add round separator
        timeline.push({
            type: 'round_separator',
            round,
            id: `round-${round}`
        });

        // Add combatants for this round
        combatants.forEach((combatant, index) => {
            timeline.push({
                type: 'combatant',
                ...combatant,
                round,
                turnId: `round-${round}-turn-${index}`,
                isCurrentTurn: round === 1 && index === 0
            });
        });
    }

    return timeline;
}

// Initialize the store to ensure proper Map/Set types
useCombatStore.getState().initializeStore();

// Expose store for debugging
if (typeof window !== 'undefined') {
    window.combatStore = useCombatStore;

    // Debug functions
    window.debugCombat = {
        resetMovement: () => {
            useCombatStore.getState().resetMovementState();
        },
        checkState: () => {
            useCombatStore.getState();
            // Combat state checked
        },
        forceUnlockMovement: (tokenId) => {
            const state = useCombatStore.getState();
            const newMovementUnlocked = new Set(state.movementUnlocked);
            newMovementUnlocked.add(tokenId);
            useCombatStore.setState({ movementUnlocked: newMovementUnlocked });
        },
        forceLockMovement: (tokenId) => {
            const state = useCombatStore.getState();
            const newMovementUnlocked = new Set(state.movementUnlocked);
            newMovementUnlocked.delete(tokenId);
            useCombatStore.setState({ movementUnlocked: newMovementUnlocked });
        },
        clearMovementData: (tokenId) => {
            const state = useCombatStore.getState();
            const newTurnMovementUsed = new Map(state.turnMovementUsed);
            const newMovementUnlocked = new Set(state.movementUnlocked);
            const newTurnStartPositions = new Map(state.turnStartPositions);

            newTurnMovementUsed.delete(tokenId);
            newMovementUnlocked.delete(tokenId);
            newTurnStartPositions.delete(tokenId);

            useCombatStore.setState({
                turnMovementUsed: newTurnMovementUsed,
                movementUnlocked: newMovementUnlocked,
                turnStartPositions: newTurnStartPositions
            });
        },
        initializeStore: () => {
            useCombatStore.getState().initializeStore();
        },
        testMovementConfirmation: (tokenId) => {
            useCombatStore.getState();
            // Test movement confirmation
        },
        forceShowMovementDialog: (tokenId) => {
            const testData = {
                tokenId,
                baseMovement: 30,
                totalDistance: 25,
                currentMovementDistance: 25,
                movementUsedThisTurn: 0,
                feetPerTile: 5,
                currentAP: 2,
                requiredAP: 1,
                creatureName: 'Test Creature',
                finalPosition: { x: 100, y: 100 },
                startPosition: { x: 50, y: 50 }
            };
            useCombatStore.setState({
                pendingMovementConfirmation: testData
            });
        },
        simulateFirstMovement: (tokenId) => {
            const state = useCombatStore.getState();

            // Clear movement state to simulate fresh turn
            const newTurnMovementUsed = new Map(state.turnMovementUsed);
            const newMovementUnlocked = new Set(state.movementUnlocked);
            newTurnMovementUsed.delete(tokenId);
            newMovementUnlocked.delete(tokenId);

            useCombatStore.setState({
                turnMovementUsed: newTurnMovementUsed,
                movementUnlocked: newMovementUnlocked
            });
        },
        testMovementValidation: (tokenId, startPos, endPos) => {
            const state = useCombatStore.getState();
            const creatures = window.creatureStore?.getState()?.creatures || [];

            const result = state.validateMovement(
                tokenId,
                startPos || { x: 100, y: 100 },
                endPos || { x: 150, y: 150 },
                creatures,
                5
            );

            return result;
        },
        debugMovementSystem: () => {
            useCombatStore.getState();
            // Debug movement system
        }
    };
}

export default useCombatStore;
