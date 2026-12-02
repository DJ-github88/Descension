import { getStore } from './storeRegistry';
import { create } from 'zustand';
import { handleRest } from "../components/spellcrafting-wizard/core/mechanics/cooldownSystem";
import { getManagedResourceId, normalizeManagedClassResource } from '../data/classResourceContracts';
import { buildRestPreview, normalizeRestType } from '../services/restPreview';
import { saveCooldowns, loadCooldowns, clearCooldowns } from '../persistence/combatScopedStorage';

const initialState = {
    creatures: [],
    tokens: [],
    inCombat: false,
    currentTurn: null,
    turnOrder: [],
    selectedCreature: null,
    targetedCreature: null,

    // Global GM/Player mode for controlling access to features
    isGMMode: true, // GM can see all features, Player mode restricts access

    // Scene Viewport Mode ('tactical' | 'location')
    activeSceneMode: 'tactical', // 'tactical' (combat/grid canvas) | 'location' (exploration scene)
    activeLocationMapId: null, // Active map ID in Location Scene Mode
    isFreeRoamAllowed: false, // Whether players are allowed to navigate sub-maps independently

    // Multiplayer state
    isInMultiplayer: false,
    multiplayerRoom: null,
    onLeaveMultiplayer: null, // Function to call when leaving multiplayer
    multiplayerSocket: null, // Socket connection for real-time sync

    // Enhanced background system - support for multiple layers
    backgrounds: [], // [{ id, url, position: {x, y}, scale, opacity, zIndex, name, sticksToGrid }]
    activeBackgroundId: null,

    // Legacy background support (for backwards compatibility)
    backgroundImage: null,
    backgroundImageUrl: '',

    // Unified grid and camera system
    gridSize: 50,
    gridType: 'square', // 'square' or 'hex' - grid type for the map
    gridOffsetX: 0,
    gridOffsetY: 0,
    gridLineColor: '#000000', // Black color for grid lines (matches server default)
    gridLineThickness: 2, // Thicker lines for better visibility
    gridLineOpacity: 0.8, // Separate opacity control for grid lines
    gridBackgroundColor: '#d4c5b9', // Darker beige background color for the grid canvas
    gridMovesWithBackground: false, // Whether grid moves with background or stays on top

    // Camera and zoom (moved from level editor store)
    cameraX: 0,
    cameraY: 0,
    zoomLevel: 1.0, // GM-controlled base zoom level
    minZoom: 0.3, // Further increased to prevent grid combining
    maxZoom: 5.0,

    // Player navigation zoom (separate from GM zoom)
    playerZoom: 1.0,
    minPlayerZoom: 0.1, // Allow extreme zoom out for overview
    maxPlayerZoom: 10.0, // Allow extreme zoom in for detail

    // View mode + camera orbit (per-player local; GM defaults live per-map in mapStore)
    viewMode: '2d', // '2d' | '2.5d' - projection mode for the tactical grid
    viewRotation: 0, // local orbit yaw in degrees (0 = north-up)
    viewTilt: 90, // local orbit pitch in degrees (90 = topdown; 2.5D default ~30)

    // Grid rendering settings
    showGrid: true,
    gridExtent: 10000, // Performance optimization - not used for infinite grid bounds

    // Grid alignment mode for direct grid interaction
    isGridAlignmentMode: false,
    gridAlignmentStep: 0, // 0: not active, 1: first rectangle, 2: second rectangle, 3: apply
    gridAlignmentRectangles: [], // Store drawn rectangles for multi-step alignment

    // Background manipulation mode for resizing and moving backgrounds
    isBackgroundManipulationMode: false,



    // Movement and distance settings
    feetPerTile: 5, // How many feet each grid tile represents

    // Movement visualization settings
    showMovementVisualization: true,
    movementLineColor: '#FFD700', // Gold color for movement lines
    movementLineWidth: 3,
    movementLineDashArray: '8,4', // Dotted line pattern

    // Cursor tracking settings for multiplayer
    showCursorTracking: true, // Whether to show other players' cursors
    cursorUpdateThrottle: 50, // How often to send cursor updates (ms)
    cursorFadeTime: 3000, // How long cursors stay visible when not moving (ms)

    // GM-only settings for player token behavior
    defaultViewFromToken: false, // Whether players default to viewing from their own token (GM setting)

    // Rest overlay state
    restOverlayOpen: false,
    restOverlayType: null, // 'short', 'long', or 'travel'
    restOverlayText: null, // custom text for travel broadcasts
    restOverlayPreview: [], // A19/A34 resource transitions shown in the confirmation

    // Multi-player current user identification
    currentPlayer: null, // Stores current user's player object in multiplayer

    // Transfer camera authority lock (prevents late camera writers from overriding transfer destination)
    transferCameraLockUntil: 0,
    transferCameraSource: null,
    transferCameraTarget: null,

    // Active spell cooldowns: { [slotIndex]: { expiresAt, maxCooldown, cooldownType, spellId } }
    activeCooldowns: {},
};


const useGameStore = create((set, get) => ({
    ...initialState,

    // Initialize store
    initializeStore: () => {
        set({
            creatures: [],
            tokens: []
        });
    },

    resetStore: () => set(initialState),

    // REMOVED: updateTokenPosition - deprecated function removed
    // (addCreature, updateCreature, addAbilityToCreature, useAbility, startCombat, endTurn, endCombat, removeToken)
    // All creature and combat operations now go through creatureStore and combatStore respectively

    // Legacy background image management (for backwards compatibility)
    setBackgroundImage: (imageData) => {
        set({ backgroundImage: imageData });
    },

    setBackgroundImageUrl: (url) => {
        set({ backgroundImageUrl: url });
    },

    // Enhanced background management
    addBackground: (backgroundData) => {
        const state = get();
        const newBackground = {
            id: Date.now().toString(),
            position: { x: 0, y: 0 },
            scale: 1.0,
            opacity: 1.0,
            rotation: 0, // Default rotation
            zIndex: state.backgrounds.length,
            name: `Background ${state.backgrounds.length + 1}`,
            sticksToGrid: false, // Default to static background
            ...backgroundData
        };
        set({
            backgrounds: [...state.backgrounds, newBackground],
            activeBackgroundId: newBackground.id
        });
        return newBackground.id;
    },

    removeBackground: (backgroundId) => {
        const state = get();
        const newBackgrounds = state.backgrounds.filter(bg => bg.id !== backgroundId);
        set({
            backgrounds: newBackgrounds,
            activeBackgroundId: state.activeBackgroundId === backgroundId
                ? (newBackgrounds.length > 0 ? newBackgrounds[0].id : null)
                : state.activeBackgroundId
        });
    },

    updateBackground: (backgroundId, updates) => {
        const state = get();
        set({
            backgrounds: state.backgrounds.map(bg =>
                bg.id === backgroundId ? { ...bg, ...updates } : bg
            )
        });
    },

    setActiveBackground: (backgroundId) => {
        set({ activeBackgroundId: backgroundId });
    },

    reorderBackground: (backgroundId, newZIndex) => {
        const state = get();
        set({
            backgrounds: state.backgrounds.map(bg =>
                bg.id === backgroundId ? { ...bg, zIndex: newZIndex } : bg
            )
        });
    },

    // Grid size management
    setGridSize: (size) => {
        set({ gridSize: size });
    },

    // Grid type management
    setGridType: (type) => {
        if (type === 'square' || type === 'hex') {
            set({ gridType: type });
        }
    },

    // View mode management ('2d' topdown | '2.5d' isometric)
    setViewMode: (mode) => {
        if (mode !== '2d' && mode !== '2.5d') return;
        set((state) => ({
            viewMode: mode,
            // 2D is always topdown; entering 2.5D restores a usable isometric pitch
            viewTilt: mode === '2d' ? 90 : (state.viewTilt >= 90 ? 30 : state.viewTilt)
        }));
    },

    // Camera orbit (player-local; GM default orientation is stored per-map in mapStore)
    setViewRotation: (degrees) => {
        const normalized = ((degrees % 360) + 360) % 360;
        set({ viewRotation: normalized });
    },

    rotateCameraBy: (deltaDegrees) => {
        const state = get();
        const next = (((state.viewRotation + deltaDegrees) % 360) + 360) % 360;
        set({ viewRotation: next });
    },

    snapViewRotation: (stepDegrees = 45) => {
        const state = get();
        const step = stepDegrees > 0 ? stepDegrees : 45;
        const snapped = ((Math.round(state.viewRotation / step) * step) % 360 + 360) % 360;
        set({ viewRotation: snapped });
    },

    resetViewRotation: () => set({ viewRotation: 0 }),

    setViewTilt: (degrees) => {
        const state = get();
        const clamped = Math.max(15, Math.min(90, degrees));
        set({ viewTilt: state.viewMode === '2d' ? 90 : clamped });
    },

    // Grid offset management
    setGridOffset: (offsetX, offsetY) => {
        set({
            gridOffsetX: offsetX,
            gridOffsetY: offsetY
        });
    },

    resetGridOffset: () => {
        set({
            gridOffsetX: 0,
            gridOffsetY: 0
        });
    },

    // Grid line color management
    setGridLineColor: (color) => {
        set({ gridLineColor: color });
    },

    // Grid line thickness management
    setGridLineThickness: (thickness) => {
        set({ gridLineThickness: thickness });
    },

    // Grid line opacity management
    setGridLineOpacity: (opacity) => {
        set({ gridLineOpacity: opacity });
    },

    // Grid background color management
    setGridBackgroundColor: (color) => {
        set({ gridBackgroundColor: color });
    },

    // Grid positioning management
    setGridMovesWithBackground: (movesWithBackground) => {
        set({ gridMovesWithBackground: movesWithBackground });
    },



    // Camera and zoom management
    setCameraPosition: (x, y) => {
        set({ cameraX: x, cameraY: y });
    },

    markTransferCameraAuthoritative: (target = null, durationMs = 1500, source = 'unknown') => {
        const now = Date.now();
        const lockUntil = now + Math.max(0, durationMs || 0);
        set({
            transferCameraLockUntil: lockUntil,
            transferCameraSource: source,
            transferCameraTarget: target && Number.isFinite(target.x) && Number.isFinite(target.y)
                ? { x: target.x, y: target.y }
                : null
        });
    },

    isTransferCameraAuthoritative: () => {
        return Date.now() < (get().transferCameraLockUntil || 0);
    },

    clearTransferCameraAuthoritative: () => {
        set({
            transferCameraLockUntil: 0,
            transferCameraSource: null,
            transferCameraTarget: null
        });
    },

    moveCameraBy: (deltaX, deltaY) => {
        const state = get();
        set({
            cameraX: state.cameraX + deltaX,
            cameraY: state.cameraY + deltaY
        });
    },

    setZoomLevel: (zoom) => {
        const state = get();
        const clampedZoom = Math.max(state.minZoom, Math.min(state.maxZoom, zoom));
        set({ zoomLevel: clampedZoom });
    },

    zoomIn: () => {
        const state = get();
        const newZoom = state.zoomLevel * 1.25;
        const clampedZoom = Math.min(state.maxZoom, newZoom);
        set({ zoomLevel: clampedZoom });
    },

    zoomOut: () => {
        const state = get();
        const newZoom = state.zoomLevel / 1.25;
        const clampedZoom = Math.max(state.minZoom, newZoom);
        set({ zoomLevel: clampedZoom });
    },

    resetZoom: () => {
        set({ zoomLevel: 1.0 });
    },

    resetCamera: () => {
        set({ cameraX: 0, cameraY: 0, zoomLevel: 1.0, playerZoom: 1.0 });
    },

    // Player zoom management (separate from GM zoom)
    setPlayerZoom: (zoom) => {
        const state = get();
        const clampedZoom = Math.max(state.minPlayerZoom, Math.min(state.maxPlayerZoom, zoom));
        set({ playerZoom: clampedZoom });
    },

    playerZoomIn: () => {
        const state = get();
        const newZoom = state.playerZoom * 1.25;
        const clampedZoom = Math.min(state.maxPlayerZoom, newZoom);
        set({ playerZoom: clampedZoom });
    },

    playerZoomOut: () => {
        const state = get();
        const newZoom = state.playerZoom / 1.25;
        const clampedZoom = Math.max(state.minPlayerZoom, newZoom);
        set({ playerZoom: clampedZoom });
    },

    resetPlayerZoom: () => {
        set({ playerZoom: 1.0 });
    },

    // GM-only settings for player token behavior
    setDefaultViewFromToken: (enabled) => {
        set({ defaultViewFromToken: enabled });
    },

    // Get effective zoom (GM zoom * player zoom)
    getEffectiveZoom: () => {
        const state = get();
        return state.zoomLevel * state.playerZoom;
    },

    // Grid display management
    setShowGrid: (show) => {
        set({ showGrid: show });
    },

    setGridExtent: (extent) => {
        set({ gridExtent: extent });
    },

    // Short Rest - Recover some resources based on Spirit
    takeShortRest: () => {
        // Import stores dynamically to avoid circular dependencies
        const usePartyStore = getStore('partyStore');
        const useCharacterStore = getStore('characterStore');

        // Build the read-only preview before settlement mutates the resource.
        let restPreview = [];
        try {
            const previewCharacter = useCharacterStore.getState();
            restPreview = buildRestPreview({
                className: previewCharacter.class,
                classResource: previewCharacter.classResource,
                restType: 'short'
            });
        } catch (e) {
            console.warn('Could not build short rest resource preview:', e);
        }

        // Show rest overlay with the shared-rule preview
        set({ restOverlayOpen: true, restOverlayType: 'short', restOverlayPreview: restPreview });

        // Get party members
        const partyStore = usePartyStore.getState();
        const partyMembers = partyStore.partyMembers || [];

        // Update each party member
        partyMembers.forEach(member => {
            if (member.id === 'current-player') {
                // Update current player from character store
                const charStore = useCharacterStore.getState();
                const stats = charStore.stats || {};
                const spirit = stats.spirit || 10;

                // Calculate Spirit modifier (spirit - 10) / 2, minimum 0
                const spiritModifier = Math.max(0, Math.floor((spirit - 10) / 2));

                // Short rest recovery formula: Base 25% + (Spirit modifier * 5%) for HP and Mana
                // Minimum 25%, maximum 75% recovery
                const recoveryPercent = Math.min(0.75, 0.25 + (spiritModifier * 0.05));

                const health = charStore.health || { current: 0, max: 0 };
                const mana = charStore.mana || { current: 0, max: 0 };
                const actionPoints = charStore.actionPoints || { current: 0, max: 0 };

                // Calculate recovery amounts
                const healthRecovery = Math.floor(health.max * recoveryPercent);
                const manaRecovery = Math.floor(mana.max * recoveryPercent);

                // Apply recovery (don't exceed max)
                const newHealth = Math.min(health.max, health.current + healthRecovery);
                const newMana = Math.min(mana.max, mana.current + manaRecovery);

                // Reset action points to max
                const newActionPoints = actionPoints.max;

                // Batch all resource updates with sync suppressed, then emit a single sync
                useCharacterStore.getState().updateResource('health', newHealth, health.max, undefined, true, true);
                useCharacterStore.getState().updateResource('mana', newMana, mana.max, undefined, true, true);
                useCharacterStore.getState().updateResource('actionPoints', newActionPoints, actionPoints.max, undefined, true, true);
                useCharacterStore.getState().updateTempResource('health', 0, true, true);
                useCharacterStore.getState().updateTempResource('mana', 0, true, true);
                useCharacterStore.getState().updateTempResource('actionPoints', 0, true, true);

                useCharacterStore.getState().syncResourcesWithMultiplayer({
                    health: newHealth - health.current,
                    mana: newMana - mana.current,
                    actionPoints: newActionPoints - actionPoints.current
                });
            } else {
                // Update party member
                const memberChar = member.character || {};
                const stats = memberChar.stats || {};
                const spirit = stats.spirit || 10;

                const spiritModifier = Math.max(0, Math.floor((spirit - 10) / 2));
                const recoveryPercent = Math.min(0.75, 0.25 + (spiritModifier * 0.05));

                const health = memberChar.health || { current: 0, max: 0 };
                const mana = memberChar.mana || { current: 0, max: 0 };
                const actionPoints = memberChar.actionPoints || { current: 0, max: 0 };

                const healthRecovery = Math.floor(health.max * recoveryPercent);
                const manaRecovery = Math.floor(mana.max * recoveryPercent);

                const newHealth = Math.min(health.max, health.current + healthRecovery);
                const newMana = Math.min(mana.max, mana.current + manaRecovery);
                const newActionPoints = actionPoints.max;

                partyStore.updatePartyMember(member.id, {
                    character: {
                        ...memberChar,
                        health: { ...health, current: newHealth },
                        mana: { ...mana, current: newMana },
                        actionPoints: { ...actionPoints, current: newActionPoints },
                        tempHealth: 0,
                        tempMana: 0,
                        tempActionPoints: 0
                    }
                });
            }
        });

        set(state => ({
            creatures: state.creatures.map(creature => {
                const healthRecovery = Math.floor(creature.maxHealth / 4);
                const newHealth = Math.min(creature.health + healthRecovery, creature.maxHealth);
                const manaRecovery = Math.floor(creature.maxMana / 2);
                const newMana = Math.min(creature.mana + manaRecovery, creature.maxMana);
                return {
                    ...creature,
                    health: newHealth,
                    mana: newMana,
                    actionPoints: creature.maxActionPoints
                };
            })
        }));

        // Reset short-rest cooldowns
        try {
            handleRest('short');
        } catch (e) {
            console.warn('Could not reset short rest cooldowns:', e);
        }

        try {
            const current = get().activeCooldowns || {};
            const filtered = {};
            Object.entries(current).forEach(([k, v]) => {
                if (v.cooldownType === 'turn_based') filtered[k] = v;
            });
            try { localStorage.setItem('gameStore-activeCooldowns', JSON.stringify(filtered)); } catch (e) {}
            set({ activeCooldowns: filtered });
        } catch (e) {
            console.warn('Could not reset short rest cooldowns:', e);
        }

        // Clear debuffs on short rest
        try {
            const useConditionStore = getStore('conditionStore');
            useConditionStore.getState().clearAllConditions('debuff');
        } catch (e) {
            console.warn('Could not clear debuffs on short rest:', e);
        }

        try {
            const useCharacterStore = getStore('characterStore');
            const charStore = useCharacterStore.getState();
            const savedResource = charStore.classResource;
            const managedId = getManagedResourceId(savedResource, charStore.class);
            const cr = managedId === 'kineticFluxBodyToll' ? normalizeManagedClassResource(savedResource, charStore.class) : savedResource;
            const shortRestZero = ['bloodHeat', 'mayhemGauge', 'radiantFervor', 'ancestralResonance', 'madnessPoints', 'virulenceCultivation', 'vengeance-points'];
            const shortRestExcluded = new Set([
                'quarryMarksCompanion',
                'arcaneEnergyPoints',
                'authority',
                'devotionGauge',
                'fortunePoints',
                'gambler-hand',
                'gambler-wager',
                'fate-links',
                'dead-muster',
                'lich-anchor',
                'doom-calamities',
                'oracle-forecasts',
                'druid-body',
                'hunter-evidence',
                'hunterFlow',
                'chaos-weaver-tiles',
                'chaos-weaver-mayhem',
                'mayhem-modifiers',
                'elementalSpheres',
                'musicalNotes',
                'witch-doctor-juju',
                'juju',
                'bog_tallow',
                'witch-doctor-tallow',
                'inscriptor-slots',
                'inscription-slots',
                'runic_resonance',
                'inscriptor-resonance',
                'totemist-vessels',
                'totem-vessels',
                'totemic_attunement',
                'totemist-attunement'
            ]);
            const isExcludedShortRestResource = !managedId ||
                shortRestExcluded.has(managedId) ||
                shortRestExcluded.has(cr?.type) ||
                cr?.initialized === false ||
                cr?.state !== undefined;
            if (cr && managedId === 'infernoVeil') {
                // Rest cools the Veil; the shared update retains any Debt Call.
                charStore.updateClassResource('current', 0, true, true);
                charStore.syncResourcesWithMultiplayer({ classResource: 0 });
            } else if (cr && shortRestZero.includes(managedId)) {
                // Combat build-up resources cool to zero; they are not rest-healing currencies.
                charStore.updateClassResource('current', 0, true, true);
                charStore.syncResourcesWithMultiplayer({ classResource: 0 });
            } else if (cr && managedId === 'benediction-malediction') {
                // Short rest vents both omen pools with no Omen Debt.
                charStore.updateClassResource('benediction', 0, true, true);
                charStore.updateClassResource('malediction', 0, true, true);
                charStore.syncResourcesWithMultiplayer({ classResource: 0 });
            } else if (cr && managedId === 'toxinVialsContraptions') {
                // Contraption Parts return one on a short rest; Vial recovery is dice-driven and deferred.
                const parts = Math.min(cr.contraptionPartsMax ?? 5, (cr.contraptionParts ?? 0) + 1);
                charStore.updateClassResource('contraptionParts', parts, true, true);
                charStore.syncResourcesWithMultiplayer({ classResource: 0 });
            } else if (cr && managedId === 'lunarPhases') {
                // The phase is not a rest-healing pool; normalize the shape and keep the current phase.
                charStore.updateClassResource('currentLunarPhase', cr.currentLunarPhase ?? cr.phase ?? cr.current, true, true);
            } else if (cr && ['timeShardsStrain', 'revenant-toll'].includes(managedId)) {
                // Shards persist between combats; the finite anchor is not a rest-healing pool.
            } else if (cr && !isExcludedShortRestResource && typeof cr.current === 'number' && typeof cr.max === 'number' && cr.max > 0) {
                // Pack Marks, captured AEP and occult-contact Authority are not generic rest-recovery currencies.
                const stats = charStore.stats || {};
                const spirit = stats.spirit || 10;
                const spiritModifier = Math.max(0, Math.floor((spirit - 10) / 2));
                const recoveryPercent = Math.min(0.75, 0.25 + (spiritModifier * 0.05));
                const recovered = Math.min(cr.max, cr.current + Math.floor(cr.max * recoveryPercent));
                charStore.updateClassResource('current', recovered, true, true);
                if (managedId === 'kineticFluxBodyToll') {
                    const balances = normalizeManagedClassResource(cr, charStore.class);
                    charStore.updateClassResource('bodyToll', Math.max(0, balances.bodyToll - 3), true, true);
                }
                charStore.syncResourcesWithMultiplayer({ classResource: 0 });
            }
        } catch (e) {
            console.warn('Could not recover class resources on short rest:', e);
        }
    },

    // Long Rest - Fully recover all resources
    takeLongRest: () => {
        // Import stores dynamically to avoid circular dependencies
        const usePartyStore = getStore('partyStore');
        const useCharacterStore = getStore('characterStore');

        // Build the read-only preview before resetClassResource mutates the resource.
        let restPreview = [];
        try {
            const previewCharacter = useCharacterStore.getState();
            restPreview = buildRestPreview({
                className: previewCharacter.class,
                classResource: previewCharacter.classResource,
                restType: 'long'
            });
        } catch (e) {
            console.warn('Could not build long rest resource preview:', e);
        }

        // Show rest overlay with the shared-rule preview
        set({ restOverlayOpen: true, restOverlayType: 'long', restOverlayPreview: restPreview });

        // Get party members
        const partyStore = usePartyStore.getState();
        const partyMembers = partyStore.partyMembers || [];

        // Update each party member
        partyMembers.forEach(member => {
            if (member.id === 'current-player') {
                // Update current player from character store
                const charStore = useCharacterStore.getState();
                const health = charStore.health || { current: 0, max: 0 };
                const mana = charStore.mana || { current: 0, max: 0 };
                const actionPoints = charStore.actionPoints || { current: 0, max: 0 };

                // Batch all resource updates with sync suppressed, then emit a single sync
                useCharacterStore.getState().updateResource('health', health.max, health.max, undefined, true, true);
                useCharacterStore.getState().updateResource('mana', mana.max, mana.max, undefined, true, true);
                useCharacterStore.getState().updateResource('actionPoints', actionPoints.max, actionPoints.max, undefined, true, true);
                useCharacterStore.getState().updateTempResource('health', 0, true, true);
                useCharacterStore.getState().updateTempResource('mana', 0, true, true);
                useCharacterStore.getState().updateTempResource('actionPoints', 0, true, true);

                useCharacterStore.getState().syncResourcesWithMultiplayer({
                    health: health.max - health.current,
                    mana: mana.max - mana.current,
                    actionPoints: actionPoints.max - actionPoints.current
                });
            } else {
                // Update party member
                const memberChar = member.character || {};
                const health = memberChar.health || { current: 0, max: 0 };
                const mana = memberChar.mana || { current: 0, max: 0 };
                const actionPoints = memberChar.actionPoints || { current: 0, max: 0 };

                // Fully restore to max
                partyStore.updatePartyMember(member.id, {
                    character: {
                        ...memberChar,
                        health: { ...health, current: health.max },
                        mana: { ...mana, current: mana.max },
                        actionPoints: { ...actionPoints, current: actionPoints.max },
                        tempHealth: 0,
                        tempMana: 0,
                        tempActionPoints: 0
                    }
                });
            }
        });

        // Also update creatures (for backwards compatibility)
        set(state => ({
            creatures: state.creatures.map(creature => {
                return {
                    ...creature,
                    health: creature.maxHealth,
                    mana: creature.maxMana,
                    actionPoints: creature.maxActionPoints,
                    exhaustion: Math.max(0, (creature.exhaustion || 0) - 1)
                };
            })
        }));

        // Reset all cooldowns on long rest
        try {
            handleRest('long');
        } catch (e) {
            console.warn('Could not reset long rest cooldowns:', e);
        }

        try { localStorage.removeItem('gameStore-activeCooldowns'); } catch (e) {}
        set({ activeCooldowns: {} });

        // Clear all buffs on long rest
        try {
            const useConditionStore = getStore('conditionStore');
            useConditionStore.getState().clearAllConditions('buff');
        } catch (e) {
            console.warn('Could not clear buffs on long rest:', e);
        }

        // Clear all debuffs on long rest
        try {
            const useConditionStore = getStore('conditionStore');
            useConditionStore.getState().clearAllConditions('debuff');
        } catch (e) {
            console.warn('Could not clear debuffs on long rest:', e);
        }

        // Reset class resources on long rest
        try {
            const useCharacterStore = getStore('characterStore');
            useCharacterStore.getState().resetClassResource();
        } catch (e) {
            console.warn('Could not reset class resources on long rest:', e);
        }
    },

    // Rest overlay management
    showRestOverlay: (restType, customText = null) => {
        const normalizedRest = normalizeRestType(restType);
        let restPreview = [];
        if (normalizedRest) {
            try {
                const previewCharacter = getStore('characterStore').getState();
                restPreview = buildRestPreview({
                    className: previewCharacter.class,
                    classResource: previewCharacter.classResource,
                    restType: normalizedRest
                });
            } catch (e) {
                console.warn('Could not build rest resource preview:', e);
            }
        }
        set({
            restOverlayOpen: true,
            restOverlayType: normalizedRest || restType,
            restOverlayText: customText,
            restOverlayPreview: restPreview
        });
    },

    hideRestOverlay: () => {
        set({ restOverlayOpen: false, restOverlayType: null, restOverlayText: null, restOverlayPreview: [] });
    },

    // GM/Player mode toggle
    setGMMode: (isGMMode) => {
        set({ isGMMode });
    },

    toggleGMMode: () => {
        const state = get();
        set({ isGMMode: !state.isGMMode });
    },

    // Grid alignment mode toggle
    setGridAlignmentMode: (isGridAlignmentMode) => {
        set({
            isGridAlignmentMode,
            gridAlignmentStep: isGridAlignmentMode ? 1 : 0,
            gridAlignmentRectangles: isGridAlignmentMode ? [] : []
        });
    },

    // Grid alignment step management
    setGridAlignmentStep: (step) => {
        set({ gridAlignmentStep: step });
    },

    addGridAlignmentRectangle: (rectangle) => {
        const state = get();
        set({
            gridAlignmentRectangles: [...state.gridAlignmentRectangles, rectangle]
        });
    },

    clearGridAlignmentRectangles: () => {
        set({ gridAlignmentRectangles: [] });
    },

    // Background manipulation mode toggle
    setBackgroundManipulationMode: (isBackgroundManipulationMode) => {
        set({ isBackgroundManipulationMode });
    },

    // Bulk setters for map switching
    setBackgrounds: (backgrounds) => {
        set({ backgrounds: backgrounds || [] });
    },

    setCreatures: (creatures) => {
        set({ creatures: creatures || [] });
    },

    setTokens: (tokens) => {
        set({ tokens: tokens || [] });
    },

    // Camera and view state setters
    setCameraAndZoom: (cameraX, cameraY, zoomLevel) => {
        set({
            cameraX: cameraX || 0,
            cameraY: cameraY || 0,
            zoomLevel: zoomLevel || 1.0
        });
    },

    // Grid state setters
    setGridState: (gridSize, gridOffsetX, gridOffsetY, gridLineColor, gridLineThickness) => {
        set({
            gridSize: gridSize || 50,
            gridOffsetX: gridOffsetX || 0,
            gridOffsetY: gridOffsetY || 0,
            gridLineColor: gridLineColor || '#000000',
            gridLineThickness: gridLineThickness || 2
        });
    },

    // Legacy background setters
    setLegacyBackground: (backgroundImage, backgroundImageUrl) => {
        set({
            backgroundImage: backgroundImage || null,
            backgroundImageUrl: backgroundImageUrl || ''
        });
    },



    // Movement and distance settings
    setFeetPerTile: (feet) => {
        const clampedFeet = Math.max(1, Math.min(50, feet)); // Reasonable range
        set({ feetPerTile: clampedFeet });
    },

    // Movement visualization settings
    setShowMovementVisualization: (show) => set({ showMovementVisualization: show }),
    setMovementLineColor: (color) => set({ movementLineColor: color }),
    setMovementLineWidth: (width) => set({ movementLineWidth: width }),

    // Multiplayer management
    setMultiplayerState: (isInMultiplayer, room, onLeaveCallback, socket = null, currentPlayer = null) => {
        set({
            isInMultiplayer,
            multiplayerRoom: room,
            onLeaveMultiplayer: onLeaveCallback,
            multiplayerSocket: socket,
            currentPlayer: currentPlayer || get().currentPlayer // Keep existing if not provided
        });
    },

    leaveMultiplayer: () => {
        const state = get();
        if (state.onLeaveMultiplayer) {
            state.onLeaveMultiplayer();
        }
        set({
            isInMultiplayer: false,
            multiplayerRoom: null,
            onLeaveMultiplayer: null,
            multiplayerSocket: null
        });
    },

    // Scene Mode Management
    setActiveSceneMode: (mode) => set({ activeSceneMode: mode }),
    setActiveLocationMapId: (mapId) => set({ activeLocationMapId: mapId }),
    setIsFreeRoamAllowed: (allowed) => set({ isFreeRoamAllowed: allowed }),
    setSceneModeAndLocation: (mode, mapId, isFreeRoamAllowed = null) => set(state => ({
        activeSceneMode: mode,
        activeLocationMapId: mapId !== undefined ? mapId : state.activeLocationMapId,
        isFreeRoamAllowed: isFreeRoamAllowed !== null ? isFreeRoamAllowed : state.isFreeRoamAllowed
    })),

    // Multiplayer token movement is handled by creatureStore

    setCooldown: (slotIndex, cooldownData) => {
        set(state => {
            const updated = { ...state.activeCooldowns, [slotIndex]: cooldownData };
            saveCooldowns(state.multiplayerRoom?.id, updated);
            return { activeCooldowns: updated };
        });
    },

    clearCooldown: (slotIndex) => {
        set(state => {
            const { [slotIndex]: _, ...rest } = state.activeCooldowns;
            saveCooldowns(state.multiplayerRoom?.id, rest);
            return { activeCooldowns: rest };
        });
    },

    clearAllCooldowns: () => {
        clearCooldowns(get().multiplayerRoom?.id);
        set({ activeCooldowns: {} });
    },

    restoreCooldowns: () => {
        try {
            const parsed = loadCooldowns(get().multiplayerRoom?.id);
            if (parsed) {
                const now = Date.now();
                const valid = {};
                Object.entries(parsed).forEach(([slotIndex, data]) => {
                    if (data.cooldownType === 'turn_based' || (data.expiresAt && data.expiresAt > now)) {
                        valid[slotIndex] = data;
                    }
                });
                set({ activeCooldowns: valid });
                return valid;
            }
        } catch (e) {}
        return {};
    }
}));

const initializeStore = () => {
    useGameStore.getState().initializeStore();
};

initializeStore();

export default useGameStore;
