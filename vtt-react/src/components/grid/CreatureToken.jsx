import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { TokenCombatFloats } from '../combat/FloatingCombatText';
import { createPortal } from 'react-dom';
import './CreatureToken.css';
import useCreatureStore, { getCreatureSizeMapping } from '../../store/creatureStore';
import useGameStore from '../../store/gameStore';
import useTargetingStore, { TARGET_TYPES } from '../../store/targetingStore';
import useCombatStore from '../../store/combatStore';
import useConditionStore from '../../store/conditionStore';
import useChatStore from '../../store/chatStore';
import useLevelEditorStore from '../../store/levelEditorStore';
import { getTileElevation, getElevationLevelAtWorld, screenToWorldElevated } from '../../utils/ElevationUtils';
import { isWorldAreaPartiallyOccluded } from '../../utils/WallOcclusion';
import useCharacterStore from '../../store/characterStore';
import usePartyStore from '../../store/partyStore';
import useSettingsStore from '../../store/settingsStore';
// Removed useEnhancedMultiplayer import - hook was removed
import { getGridSystem } from '../../utils/InfiniteGridSystem';
import MovementConfirmationDialog from '../combat/MovementConfirmationDialog';
import useCreatureAbilityQuickUse from './CreatureAbilityQuickUse';
import Button from '../common/Button';
import ResourceOverflowModal from '../common/ResourceOverflowModal';
import RecruitCompanionDialog from './RecruitCompanionDialog';
import optimisticUpdatesService from '../../services/optimisticUpdatesService';
import '../../styles/creature-token.css';
import '../../styles/unified-context-menu.css';
import MythrillWindow from '../windows/MythrillWindow';
import CreatureWindow from '../windows/CreatureWindow';
import EnhancedCreatureInspectView from '../creature-wizard/components/common/EnhancedCreatureInspectView';
import ConditionsWindow from '../conditions/ConditionsWindow';
import { refOf as conditionActorRef } from '../../services/actorConsequenceService';
import { openCreatureAbility } from '../../services/spellConsequenceService';
import BuffDebuffCreatorModal from '../modals/BuffDebuffCreatorModal';
import '../../styles/creature-token.css';
import ShopWindow from '../shop/ShopWindow';
import useLongPressContextMenu from '../../hooks/useLongPressContextMenu';
import { getCreatureTokenIconUrl } from '../../utils/assetManager';
import { calculateEffectiveMovementSpeed } from '../../utils/conditionUtils';
import { isPointInPolygon, getPolygonBBox } from '../../utils/VisibilityCalculations';
import { isTokenControlledByMe, getTokenOwnerIds } from '../../utils/tokenOwnership';
import CreatureTooltip from '../tooltips/CreatureTooltip';
import CreatureAbilityFanOut from './CreatureAbilityFanOut';
import { uploadAsset } from '../../services/firebase/uploadService';
import useAuthStore from '../../store/authStore';

// Helper function to calculate ability modifier (D&D style)

// Helper function to format modifier for display

// Helper function to get quality color

// Helper function to log movement to combat chat
const logMovementToCombat = (tokenId, creatures, distance, startPos, endPos) => {
  const { addCombatNotification } = useChatStore.getState();
  const { tokens } = useCreatureStore.getState();

  const token = tokens.find(t => t.id === tokenId);
  const creature = token ? creatures.find(c => c.id === token.creatureId) : null;

  if (creature && addCombatNotification) {
    addCombatNotification({
      type: 'movement',
      creature: creature.name,
      distance: Math.round(distance),
      from: startPos,
      to: endPos,
      content: `${creature.name} moved ${Math.round(distance)} feet`,
      timestamp: new Date().toISOString()
    });
  }
};

// Static constants for condition mapping
const SUPPORTED_CONDITIONS = new Set([
  'burning', 'poisoned', 'cursed', 'diseased', 'hexed', 'frightened',
  'stunned', 'paralyzed', 'blinded', 'invisible', 'restrained',
  'grappled', 'petrified', 'hastened', 'hasted', 'slowed',
  'bleeding', 'blessed', 'defending', 'silenced', 'dispelled',
  'charmed', 'confused', 'exhausted'
]);

const CONDITION_ALIASES = {
  burning: 'burning', burn: 'burning', fire: 'burning',
  poisoned: 'poisoned', poison: 'poisoned',
  cursed: 'cursed', curse: 'cursed',
  diseased: 'diseased', disease: 'diseased',
  hexed: 'hexed', hex: 'hexed',
  hastened: 'hastened', hasted: 'hastened', haste: 'hastened', quickened: 'hastened', accelerated: 'hastened',
  slowed: 'slowed', slow: 'slowed',
  bleeding: 'bleeding', bleed: 'bleeding',
  blessed: 'blessed', bless: 'blessed',
  defending: 'defending', defend: 'defending',
  silenced: 'silenced', silence: 'silenced',
  dispelled: 'dispelled', dispel: 'dispelled',
  charmed: 'charmed', charm: 'charmed',
  confused: 'confused', confuse: 'confused',
  exhausted: 'exhausted'
};

const normalizeConditionName = (value) =>
  (value || '')
    .toString()
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const mapConditionName = (raw) => {
  const norm = normalizeConditionName(raw);
  if (CONDITION_ALIASES[norm]) return CONDITION_ALIASES[norm];
  return SUPPORTED_CONDITIONS.has(norm) ? norm : null;
};

const CreatureToken = ({ tokenId, position, onRemove }) => {
  const [showContextMenu, setShowContextMenu] = useState(false);
  const [contextMenuPosition, setContextMenuPosition] = useState({ x: 0, y: 0 });
  const [hoveredMenuItem, setHoveredMenuItem] = useState(null);
  const contextMenuRef = useRef(null);
  const [showTooltip, setShowTooltip] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });

  // GM ability fan-out state (hover-triggered, mirrors equipment slot action fans)
  const [showAbilityFan, setShowAbilityFan] = useState(false);
  const abilityFanTimeoutRef = useRef(null);
  const abilityFanCloseTimeoutRef = useRef(null);
  // True while the pointer is over the ability fan (bubbles or the portaled
  // spell card). The creature tooltip is suppressed while it is set.
  const abilityFanHoverRef = useRef(false);

  // Cancel any pending fan-open timer
  const clearAbilityFanOpenTimer = () => {
    if (abilityFanTimeoutRef.current) {
      clearTimeout(abilityFanTimeoutRef.current);
      abilityFanTimeoutRef.current = null;
    }
  };

  // Close the fan after a grace period, so the pointer can cross the gap
  // between the token edge and the fan bubbles without dismissing it
  const scheduleAbilityFanClose = (delay = 600) => {
    if (abilityFanCloseTimeoutRef.current) {
      clearTimeout(abilityFanCloseTimeoutRef.current);
    }
    abilityFanCloseTimeoutRef.current = setTimeout(() => {
      abilityFanCloseTimeoutRef.current = null;
      setShowAbilityFan(false);
    }, delay);
  };

  // Cancel a pending grace-period close (pointer re-entered token or a bubble)
  const cancelAbilityFanClose = () => {
    if (abilityFanCloseTimeoutRef.current) {
      clearTimeout(abilityFanCloseTimeoutRef.current);
      abilityFanCloseTimeoutRef.current = null;
    }
  };

  // Reset fan-hover tracking whenever the fan closes (quick-use dialog opens,
  // token drag starts, …) so the creature tooltip is not muted on next hover.
  useEffect(() => {
    if (!showAbilityFan) {
      abilityFanHoverRef.current = false;
    }
  }, [showAbilityFan]);

  // Custom amount modal state
  const [showCustomAmountModal, setShowCustomAmountModal] = useState(false);
  const [customAmountType, setCustomAmountType] = useState('');
  const [showOverhealModal, setShowOverhealModal] = useState(false);
  const [overhealData, setOverhealData] = useState(null); // { resourceType, adjustment, overhealAmount, currentValue, maxValue }
  const [isDragging, setIsDragging] = useState(false);
  const [isMouseDown, setIsMouseDown] = useState(false);
  const [showGiveControlModal, setShowGiveControlModal] = useState(false);
  const [showRecruitDialog, setShowRecruitDialog] = useState(false);
  const [isWindowReady, setIsWindowReady] = useState(false);
  const [pendingControlOffer, setPendingControlOffer] = useState(null); // { tokenId, tokenName, offeredBy }
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [dragStartPosition, setDragStartPosition] = useState(null);
  const [mouseDownPosition, setMouseDownPosition] = useState(null);
  const [localPosition, setLocalPosition] = useState(position); // Local position for smooth dragging


  // Refs to track current state in event handlers
  const isDraggingRef = useRef(false);
  const isMouseDownRef = useRef(false);
  const isHoveringRef = useRef(false);
  // Remove local state - use global store state instead

  const tokenRef = useRef(null);
  const lastPointerTypeRef = useRef('mouse');
  const longPressHandlers = useLongPressContextMenu();
  const lastPositionUpdateRef = useRef(0);

  const token = useCreatureStore(state => state.tokens?.find(t => t.id === tokenId));
  const creatures = useCreatureStore(state => state.creatures);
  const updateTokenState = useCreatureStore(state => state.updateTokenState);
  const removeToken = useCreatureStore(state => state.removeToken);
  const duplicateToken = useCreatureStore(state => state.duplicateToken);
  const updateTokenPosition = useCreatureStore(state => state.updateTokenPosition);

  const isInMultiplayer = useGameStore(state => state.isInMultiplayer);
  const multiplayerSocket = useGameStore(state => state.multiplayerSocket);
  const isGMMode = useGameStore(state => state.isGMMode);
  const partyMembers = usePartyStore(state => state.partyMembers);
  const playerTooltipMode = useSettingsStore(state => state.playerTooltipMode || 'vague');

  const currentTarget = useTargetingStore(state => state.currentTarget);
  const setTarget = useTargetingStore(state => state.setTarget);
  const clearTarget = useTargetingStore(state => state.clearTarget);

  const addCombatNotification = useChatStore(state => state.addCombatNotification);

  // Selector-based combat store subscriptions
  const isSelectionMode = useCombatStore(state => state.isSelectionMode);
  const selectedTokens = useCombatStore(state => state.selectedTokens);
  const toggleTokenSelection = useCombatStore(state => state.toggleTokenSelection);
  const isInCombat = useCombatStore(state => state.isInCombat);
  const isTokensTurn = useCombatStore(state => state.isTokensTurn(tokenId));
  const activeMovement = useCombatStore(state => state.activeMovement);
  const pendingMovementConfirmation = useCombatStore(state => state.pendingMovementConfirmation);
  const startMovementVisualization = useCombatStore(state => state.startMovementVisualization);
  const updateMovementVisualization = useCombatStore(state => state.updateMovementVisualization);
  const clearMovementVisualization = useCombatStore(state => state.clearMovementVisualization);
  const validateMovement = useCombatStore(state => state.validateMovement);
  const setPendingMovementConfirmation = useCombatStore(state => state.setPendingMovementConfirmation);
  const clearPendingMovementConfirmation = useCombatStore(state => state.clearPendingMovementConfirmation);
  const confirmMovement = useCombatStore(state => state.confirmMovement);
  const addMovementUsed = useCombatStore(state => state.addMovementUsed);
  const getRemainingMovement = useCombatStore(state => state.getRemainingMovement);
  const updateTempMovementDistance = useCombatStore(state => state.updateTempMovementDistance);
  const recordTurnStartPosition = useCombatStore(state => state.recordTurnStartPosition);
  const getTurnStartPosition = useCombatStore(state => state.getTurnStartPosition);
  const initializeStore = useCombatStore(state => state.initializeStore);

  // Removed enhanced multiplayer hook - was causing conflicts

  // Ensure store is properly initialized
  React.useEffect(() => {
    initializeStore();
  }, [initializeStore]);

  // Update local position when prop position changes (but not during dragging or shortly after)
  useEffect(() => {
    // CRITICAL FIX: NEVER update position from props while dragging or mouse is down
    if (isDragging || isMouseDown) {
      return;
    }

    // Compare incoming prop position with current local position
    const dx = position.x - localPosition.x;
    const dy = position.y - localPosition.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // If the change is negligible (rounding differences), don't trigger anything
    if (distance < 0.1) return;

    const timeSinceLastUpdate = Date.now() - lastPositionUpdateRef.current;

    // After dragging ends, wait for grace period before accepting external position updates
    // This prevents server echoes and stale updates from causing snapback.
    // We accept updates if:
    // 1. Enough time has passed since our last local move (1000ms) - safest for lag
    // 2. OR it's a massive distance change (> 2 tiles) suggesting a manual teleport/map shift
    const isMassiveMove = distance > 100; // Assuming ~50px per tile, 2 tiles is 100px

    if (timeSinceLastUpdate > 1000 || isMassiveMove) {
      if (timeSinceLastUpdate <= 1000 && isMassiveMove) {
        console.log(`📍 Force syncing localPosition (Massive move: ${Math.round(distance)}px)`);
      }
      setLocalPosition(position);
    } else {
      // Log but skip - this is likely a stale update from before our drop
      // console.log(`🚫 Ignoring snapback - within grace period (${Math.round(distance)}px change ignored)`);
    }
  }, [position, isDragging, isMouseDown]);
  const gridSystem = getGridSystem();

  // Expose grid system to window for combat store access
  React.useEffect(() => {
    window.gridSystem = gridSystem;
  }, [gridSystem]);

  // Store previous token state for comparison
  const prevTokenStateRef = useRef(null);

  // Throttle multiplayer updates during drag
  const lastMoveUpdateRef = useRef(null);

  // Get creature data using selector
  const rawCreature = useCreatureStore(state => {
    const t = state.tokens?.find(tk => tk.id === tokenId);
    // CRITICAL FIX: Fallback to token as creature data if not found in library
    // Tokens contain a spread of creature data, so they are a valid fallback
    return t ? state.creatures?.find(c => c.id === t.creatureId) || t : null;
  });

  // UX-CUSTOM-CREATURE-SYNC-01: Build non-mutating fallback stats when a custom/synced token has no local Bestiary template.
  const creature = useMemo(() => {
    if (!rawCreature) return null;
    if (rawCreature.stats) return rawCreature;
    const tokenStats = token?.stats && typeof token.stats === 'object' && !Array.isArray(token.stats)
      ? token.stats
      : null;
    const fallbackStats = tokenStats
      ? {
          maxHp: tokenStats.maxHp ?? token?.state?.maxHp ?? token?.state?.currentHp ?? 1,
          maxMana: tokenStats.maxMana ?? token?.state?.maxMana ?? 0,
          maxActionPoints: tokenStats.maxActionPoints ?? tokenStats.maxAP ?? token?.state?.maxAP ?? 2,
          speed: tokenStats.speed ?? 30,
          ...tokenStats
        }
      : {
          maxHp: token?.state?.maxHp ?? token?.state?.currentHp ?? 1,
          maxMana: token?.state?.maxMana ?? 0,
          maxActionPoints: token?.state?.maxAP ?? 2,
          speed: 30
        };
    return {
      ...rawCreature,
      name: rawCreature.name || rawCreature.customName || token?.state?.customName || token?.name || 'Creature',
      stats: fallbackStats
    };
  }, [rawCreature, token]);

  // Comprehensive shopkeeper check supporting isShopkeeper flag, creature type, and tags
  const isShopkeeper = Boolean(
    creature?.isShopkeeper ||
    creature?.type === 'shopkeeper' ||
    creature?.tags?.includes('shopkeeper') ||
    creature?.tags?.includes('merchant')
  );

  // Active condition effects mapped to visual overlays (MUST be above any early returns)
  const activeBuffs = useConditionStore(state => state.activeBuffs);
  const activeDebuffs = useConditionStore(state => state.activeDebuffs);

  // Abilities available for the GM hover fan-out (token copy preferred, includes P14-A4 authored ability)
  const creatureAbilities = useMemo(() => {
    if (!creature) return [];
    const base = (Array.isArray(token?.abilities) ? token.abilities : Array.isArray(creature.abilities) ? creature.abilities : [])
      .filter(a => a && (a.name || a.title));
    const rawAuthored = token?.authoredAbility?.record ?? token?.authoredAbility ?? creature?.authoredAbility?.record ?? creature?.authoredAbility;
    const authored = rawAuthored && (rawAuthored.name || rawAuthored.title || rawAuthored.authoredDraft?.name)
      ? {
          ...(rawAuthored.authoredDraft || {}),
          ...rawAuthored,
          id: rawAuthored.authoredDefinitionId || rawAuthored.id || `authored-${rawAuthored.name || 'ability'}`,
          name: rawAuthored.name || rawAuthored.authoredDraft?.name || rawAuthored.title,
          __isAuthoredAbility: true
        }
      : null;
    if (!authored || base.some(a => (a.id && authored.id && a.id === authored.id) || (a.name && a.name === authored.name))) {
      return base;
    }
    return [...base, authored];
  }, [creature, token?.abilities, token?.authoredAbility]);

  const conditionEffects = useMemo(() => {
    const pushCondition = (key, label) => {
      if (!key) return;
      collect.push({ key, label: label || key.toUpperCase() });
    };

    const collect = [];

    // Only from token state (authoritative) - conditions only, not buffs/debuffs
    (token?.state?.conditions || []).forEach(c => {
      const key = mapConditionName(c.id || c.name) || normalizeConditionName(c.id || c.name);
      const label = c.name || c.id || key;
      pushCondition(key, label);
    });

    // Dedup by key, keep first label
    const seen = new Set();
    const unique = [];
    for (const item of collect) {
      if (item.key && !seen.has(item.key)) {
        seen.add(item.key);
        unique.push(item);
      }
    }

    return unique;
  }, [token?.state?.conditions, tokenId]);

  // Helper function to update token position with enhanced multiplayer sync
  const updateTokenPositionWithSync = (tokenId, position, sendToServer = true) => {
    // 1. Always update locally immediately (true optimistic UI)
    // This prevents the "jump back" issue where the token reverts to old position until server responds
    updateTokenPosition(tokenId, position);

    // 2. Handle Multiplayer Sync
    if (sendToServer && isInMultiplayer && multiplayerSocket && token) {
      // Apply optimistic update tracking
      optimisticUpdatesService.optimisticTokenMove(tokenId, position, (actionId) => {
        // Standardized tracking for echo prevention
        if (!window.recentTokenMovements) window.recentTokenMovements = new Map();
        window.recentTokenMovements.set(`token_${tokenId}`, {
          position: { x: position.x, y: position.y },
          timestamp: Date.now(),
          isLocal: true
        });

        // Send to server with actionId for tracking
        const gameStore = useGameStore.getState();
        const roomId = gameStore.multiplayerRoom?.id;
        const currentMapId = token.mapId || 'default';

        multiplayerSocket.emit('token_moved', {
          tokenId: token.id,
          position: position,
          roomId: roomId,
          mapId: currentMapId,
          actionId: actionId
        });
      });
    }
  };

  // Initialize previous state reference when token is first found
  useEffect(() => {
    if (token && !prevTokenStateRef.current) {
      prevTokenStateRef.current = { ...token.state };
    }
  }, [token]);

  // Listen for incoming control-offer events dispatched by MultiplayerApp
  useEffect(() => {
    const handleControlOffer = (e) => {
      const offer = e.detail;
      if (!offer) return;
      // Only respond if this event targets this specific token (or any token when offerId not specified)
      if (!offer.tokenId || offer.tokenId === tokenId) {
        setPendingControlOffer(offer);
      }
    };
    window.addEventListener('creature-control-offer', handleControlOffer);
    return () => window.removeEventListener('creature-control-offer', handleControlOffer);
  }, [tokenId]);

  // Force re-render when token state changes for real-time updates
  const [forceUpdate, setForceUpdate] = useState(0);

  // PERFORMANCE FIX: Only subscribe to what's needed for rendering decisions
  // Camera position is handled via imperative updates in useEffect subscription - DON'T subscribe here!
  const zoomLevel = useGameStore(state => state.zoomLevel);
  const playerZoom = useGameStore(state => state.playerZoom);
  const feetPerTile = useGameStore(state => state.feetPerTile);
  const showMovementVisualization = useGameStore(state => state.showMovementVisualization);
  const effectiveZoom = zoomLevel * playerZoom;

  // Check if this token is being viewed from and get visibility data
  const viewingFromToken = useLevelEditorStore(state => state.viewingFromToken);
  const visibleArea = useLevelEditorStore(state => state.visibleArea);
  const dynamicFogEnabled = useLevelEditorStore(state => state.dynamicFogEnabled);
  const fovAngle = useLevelEditorStore(state => state.fovAngle);
  const getTokenFacingDirection = useLevelEditorStore(state => state.getTokenFacingDirection);
  const setTokenFacingDirection = useLevelEditorStore(state => state.setTokenFacingDirection);
  const visibilityPolygon = useLevelEditorStore(state => state.visibilityPolygon);
  const additionalVisibilityPolygons = useLevelEditorStore(state => state.additionalVisibilityPolygons) || [];
  const controlledVisibleTiles = useLevelEditorStore(state => state.controlledVisibleTiles);
  const getExploredArea = useLevelEditorStore(state => state.getExploredArea);
  const elevationData = useLevelEditorStore(state => state.elevationData);
  const rampData = useLevelEditorStore(state => state.rampData);
  const wallDataForOcclusion = useLevelEditorStore(state => state.wallData);
  const viewModeForOcclusion = useGameStore(state => state.viewMode);
  const viewRotationForOcclusion = useGameStore(state => state.viewRotation);
  const viewTiltForOcclusion = useGameStore(state => state.viewTilt);
  const fogOfWarEnabled = useLevelEditorStore(state => state.fogOfWarEnabled);
  // Fog content: used to hide tokens for players with no viewing token when the map is fogged
  const fogOfWarPaths = useLevelEditorStore(state => state.fogOfWarPaths);
  const fogOfWarData = useLevelEditorStore(state => state.fogOfWarData);
  const [isHovering, setIsHovering] = useState(false);
  const gridOffsetX = useGameStore(state => state.gridOffsetX);
  const gridOffsetY = useGameStore(state => state.gridOffsetY);
  const gridSize = useGameStore(state => state.gridSize);
  const isViewingFrom = viewingFromToken && (viewingFromToken.id === token.id);

  // Convert visibleArea array back to Set for efficient lookup (if it's an array)
  const visibleAreaSet = React.useMemo(() => {
    if (!visibleArea) return null;
    const combined = new Set(visibleArea instanceof Set ? visibleArea : visibleArea);
    if (controlledVisibleTiles) controlledVisibleTiles.forEach(t => combined.add(t));
    return combined;
  }, [visibleArea, controlledVisibleTiles]);

  // Track viewing token movement to invalidate visibility cache
  const viewingTokenMovementRef = React.useRef({ count: 0, lastPos: null });
  React.useEffect(() => {
    if (viewingFromToken?.position) {
      const currentPos = viewingFromToken.position;
      const lastPos = viewingTokenMovementRef.current.lastPos;
      if (!lastPos ||
        Math.abs(currentPos.x - lastPos.x) > 10 ||
        Math.abs(currentPos.y - lastPos.y) > 10) {
        viewingTokenMovementRef.current.count += 1;
        viewingTokenMovementRef.current.lastPos = currentPos;
      }
    }
  }, [viewingFromToken?.position]);

  // Determine ownership for visibility safety fallback
  const isOwnToken = isTokenControlledByMe(token);

  // Check if this token is visible based on FOV (only if viewing from a token)
  // Returns: true = fully visible, false = hidden
  // Note: Afterimages handle showing tokens at their remembered positions in explored areas
  // Tokens should only be visible if they're currently in the visible area
  // PERFORMANCE FIX: Cache visibility result and only recalculate when token actually moves
  const lastVisibilityCheckRef = useRef({ cacheKey: null, result: true });
  const tokenVisibilityState = React.useMemo(() => {
    // 1. PRIMARY SAFETY CHECKS (Always visible to owner/viewer)
    // If this is the viewing token, always visible
    if (isViewingFrom) return true;

    // Safety fallback - Players should ALWAYS be able to see tokens they own.
    if (isOwnToken && !isGMMode) return true;

    // 2. FOV VISIBILITY CALCULATIONS
    // If viewing from a token AND dynamic fog is enabled, check FOV visibility.
    // CRITICAL FIX: GM view-from-token is a live preview of the player experience,
    // so it must apply the same fog/FOV hiding. Only plain GM mode (no viewing
    // token) sees every token.
    if (viewingFromToken && dynamicFogEnabled) {
      // Check if token position is in visible area
      if (!position || position.x === undefined || position.y === undefined) {
        return false; // No position - hide token
      }

      // Use visibilityPolygon from scope (extracted via hook for reactivity)
      
      // FIXED: Include a stable identifier for the vision area content to detect changes even if size is same
      const visionAreaKey = visibleArea && visibleArea.length > 0
        ? `${visibleArea[0]}_${visibleArea[visibleArea.length - 1]}_${visibleArea.length}`
        : 'none';

      // FIXED: Restore missing variables for cache key
      const movementCount = viewingTokenMovementRef.current.count || 0;
      const viewingPosKey = viewingFromToken?.position
        ? `${Math.floor(viewingFromToken.position.x)},${Math.floor(viewingFromToken.position.y)}`
        : 'none';

      const cacheKey = `${Math.floor(position.x)},${Math.floor(position.y)}_${viewingFromToken?.id || 'none'}_${movementCount}_${visibilityPolygon ? 'polygon' : 'tile'}_${visionAreaKey}_${viewingPosKey}`;
      if (lastVisibilityCheckRef.current.cacheKey === cacheKey) {
        return lastVisibilityCheckRef.current.result;
      }

      let visible = false;

      // Calculate token's grid position for tile-based visibility check
      // FIXED: Use grid system for accurate coordinate conversion (matches other components)
      const gridSystem = getGridSystem();
      const tokenGridCoords = gridSystem.worldToGrid(position.x, position.y);
      const tokenTileKey = `${tokenGridCoords.x},${tokenGridCoords.y}`;

      // PRIMARY CHECK: Use visibleAreaSet for consistency with fog and afterimage systems
      // This ensures tokens are visible IFF their tile is in the visible area
      // FIXED: Clear cache when visibleAreaSet changes to force immediate update
      if (visibleAreaSet && visibleAreaSet.size > 0) {
        visible = visibleAreaSet.has(tokenTileKey);

        // WALL-OCCLUSION FIX: When visibilityPolygon is available (computed from wall data),
        // use it as the definitive arbiter BEFORE expanding to adjacent tiles.
        // This prevents a token behind a wall from being considered visible just because
        // one of its adjacent tiles (on the player's side) is in the visibleArea set.
        if (visibilityPolygon && visibilityPolygon.length >= 3) {
          // PERFORMANCE: Bbox pre-filter to skip expensive polygon check for far-away tokens
          const bbox = getPolygonBBox(visibilityPolygon);
          const inPrimaryBbox = bbox && position.x >= bbox.minX && position.x <= bbox.maxX && position.y >= bbox.minY && position.y <= bbox.maxY;

          if (inPrimaryBbox) {
            let isInVisionPolygon = isPointInPolygon(
              position.x,
              position.y,
              visibilityPolygon
            );

            if (!isInVisionPolygon && additionalVisibilityPolygons.length > 0) {
              for (const poly of additionalVisibilityPolygons) {
                if (poly && poly.length >= 3) {
                  const sb = getPolygonBBox(poly);
                  if (sb && position.x >= sb.minX && position.x <= sb.maxX && position.y >= sb.minY && position.y <= sb.maxY) {
                    if (isPointInPolygon(position.x, position.y, poly)) {
                      isInVisionPolygon = true;
                      break;
                    }
                  }
                }
              }
            }

            lastVisibilityCheckRef.current = { cacheKey: cacheKey, result: isInVisionPolygon };
            return isInVisionPolygon;
          }

          // Outside primary bbox: check secondary polygons
          let inSecondary = false;
          if (additionalVisibilityPolygons.length > 0) {
            for (const poly of additionalVisibilityPolygons) {
              if (poly && poly.length >= 3) {
                const sb = getPolygonBBox(poly);
                if (sb && position.x >= sb.minX && position.x <= sb.maxX && position.y >= sb.minY && position.y <= sb.maxY) {
                  if (isPointInPolygon(position.x, position.y, poly)) {
                    inSecondary = true;
                    break;
                  }
                }
              }
            }
          }
          if (!inSecondary) {
            lastVisibilityCheckRef.current = { cacheKey: cacheKey, result: false };
            return false;
          }
          lastVisibilityCheckRef.current = { cacheKey: cacheKey, result: true };
          return true;
        }

        // No polygon available: fall back to adjacent-tile expansion
        // (only used when wall data is absent / uncalculated)
        if (!visible) {
          // Check adjacent tiles (4-directional only to reduce false positives)
          const adjacentTiles = [
            `${tokenGridCoords.x - 1},${tokenGridCoords.y}`,
            `${tokenGridCoords.x + 1},${tokenGridCoords.y}`,
            `${tokenGridCoords.x},${tokenGridCoords.y - 1}`,
            `${tokenGridCoords.x},${tokenGridCoords.y + 1}`
          ];

          for (const adjacentTile of adjacentTiles) {
            if (visibleAreaSet.has(adjacentTile)) {
              visible = true;
              break;
            }
          }
        }
      }

      // FIXED: NO distance-based fallback when dynamicFogEnabled is true
      // When viewing from a token with dynamic fog enabled, tokens should be hidden
      // until visibility is properly calculated by TokenVisibilityCalculator
      // This prevents tokens from appearing through fog before visibility data is ready
      if (!visible && viewingFromToken && viewingFromToken.position && dynamicFogEnabled) {
        // Hide tokens until visibility is calculated - don't use distance fallback
        // TokenVisibilityCalculator will update visibleAreaSet, which will then show visible tokens
        visible = false;
      }

      // Cache the result
      lastVisibilityCheckRef.current = { cacheKey: cacheKey, result: visible };

      // Only show token if it's currently visible
      // Afterimages will show tokens at their remembered positions in explored areas
      return visible;
    }

    // FIX: If not viewing from a token and not in GM mode, check if fog covers the map.
    // If fog content exists, hide tokens until the player places a token (which sets viewingFromToken).
    if (!viewingFromToken && !isGMMode) {
      const hasFogContent = (fogOfWarPaths && fogOfWarPaths.length > 0) || (fogOfWarData && Object.keys(fogOfWarData).length > 0);
      if (hasFogContent) {
        return false; // Map is fogged: hide until player places a token
      }
      return true; // No fog: show normally
    }

    // Default: visible (GM mode or no fog system active)
    return true;
  }, [viewingFromToken, dynamicFogEnabled, isViewingFrom, position, gridSize, gridOffsetX, gridOffsetY, isGMMode, visibleAreaSet, isOwnToken, visibilityPolygon, additionalVisibilityPolygons, fogOfWarPaths, fogOfWarData]);

  // Legacy compatibility - check if token should be visible at all
  const isTokenVisible = React.useMemo(() => {
    return tokenVisibilityState === true;
  }, [tokenVisibilityState]);

  // Tokens are never greyed out - they're either fully visible or hidden
  // Afterimages show tokens at their remembered positions
  const isGreyedOut = false;

  // Handle mouse move and up for dragging with pure immediate feedback
  useEffect(() => {
    let lastNetworkUpdate = 0;
    let lastCombatUpdate = 0;
    let dragTimeoutId = null;

    const handleMouseMove = (e) => {
      try {
        if (isMouseDownRef.current && !isDraggingRef.current) {
          setIsDragging(true);
          isDraggingRef.current = true;
          window._isDraggingToken = true;

          if (!window.multiplayerDragState) {
            window.multiplayerDragState = new Map();
          }
          window.multiplayerDragState.set(`token_${tokenId}`, true);

          if (showMovementVisualization && typeof startMovementVisualization === 'function') {
            startMovementVisualization(tokenId, { x: position.x, y: position.y });
          }
        }

        if (!isDraggingRef.current) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const screenX = e.clientX - dragOffset.x;
        const screenY = e.clientY - dragOffset.y;

        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        const worldPos = screenToWorldElevated({
          screenX,
          screenY,
          gridSystem,
          elevationData
        }) || gridSystem.screenToWorld(screenX, screenY, viewportWidth, viewportHeight);

        // Use RAF for visual position updates instead of setState every frame
        if (screenPositionRef.current) {
          const newScreenPos = gridSystem.worldToScreen(worldPos.x, worldPos.y, viewportWidth, viewportHeight);
          const roundedX = Math.round(newScreenPos.x);
          const roundedY = Math.round(newScreenPos.y);

          if (screenPositionRef.current.x !== roundedX || screenPositionRef.current.y !== roundedY) {
            screenPositionRef.current = { x: roundedX, y: roundedY };
            if (tokenRef.current) {
              tokenRef.current.style.transform = `translate3d(${roundedX}px, ${roundedY}px, 0) translate(-50%, -50%)`;
            }
          }
        }
        currentPosRef.current = worldPos;

        const now = Date.now();

        // Throttle store updates to 50ms (~20fps) to prevent re-rendering all tokens
        if (now - lastNetworkUpdate > 50) {
          const gridCoords = gridSystem.worldToGrid(worldPos.x, worldPos.y);
          const snappedPos = gridSystem.gridToWorld(gridCoords.x, gridCoords.y);

          setLocalPosition(worldPos);

          if (typeof updateTokenPosition === 'function') {
            updateTokenPosition(token.id, {
              ...snappedPos,
              isSyncEvent: false
            });
          }

          if (!window.recentTokenMovements) window.recentTokenMovements = new Map();
          window.recentTokenMovements.set(`token_${tokenId}`, {
            position: { x: snappedPos.x, y: snappedPos.y },
            timestamp: now,
            isLocal: true
          });

          lastNetworkUpdate = now;
        }

        if (dragStartPosition && now - lastCombatUpdate > 100) {
          const gridCoords = gridSystem.worldToGrid(worldPos.x, worldPos.y);
          const snappedPos = gridSystem.gridToWorld(gridCoords.x, gridCoords.y);

          if (showMovementVisualization && typeof updateMovementVisualization === 'function') {
            updateMovementVisualization({ x: snappedPos.x, y: snappedPos.y });
          }

          if (typeof updateTempMovementDistance === 'function') {
            const distance = gridSystem.calculateDistance(dragStartPosition, snappedPos);
            updateTempMovementDistance(tokenId, distance);
          }
          lastCombatUpdate = now;
        }
      } catch (error) {
        console.error('Error in handleMouseMove:', error);
      }
    };

    const handleMouseUp = (e) => {
      try {
        if (!isMouseDownRef.current) return;

        // Cleanup global flags
        setIsMouseDown(false);
        isMouseDownRef.current = false;
        window.tokenInteractionActive = false;
        window.tokenInteractionTimestamp = null;

        if (window.multiplayerDragState) {
          window.multiplayerDragState.delete(`token_${tokenId}`);
        }

        if (!isDraggingRef.current) {
          setMouseDownPosition(null);
          setDragStartPosition(null);
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        setIsDragging(false);
        isDraggingRef.current = false;
        window._isDraggingToken = false;

        // Remove document listeners
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.removeEventListener('pointermove', handlePointerMove);
        document.removeEventListener('pointerup', handlePointerUp);
        document.removeEventListener('pointercancel', handlePointerUp);

        // CRITICAL FIX: Use the last tracked position instead of recalculating from mouse event
        // When dragging fast, e.clientX/clientY can be stale or represent an intermediate position
        // Use localPosition which contains the actual last rendered position from handleMouseMove
        const finalWorldPos = { ...localPosition };

        // Snap to grid for final placement
        const gridCoords = gridSystem.worldToGrid(finalWorldPos.x, finalWorldPos.y);
        const snappedFinalPos = gridSystem.gridToWorld(gridCoords.x, gridCoords.y);

        setLocalPosition(snappedFinalPos);
        lastPositionUpdateRef.current = Date.now();

        // Handle movement validation
        if (isInCombat && dragStartPosition && typeof validateMovement === 'function') {
          // Walls/elevation block combat movement too: reuse the pathfinder so
          // in-combat drops can't cut through walls (previously geometry-only).
          const combatEditorState = useLevelEditorStore.getState();
          const combatWallData = combatEditorState.wallData;
          const combatElevationData = combatEditorState.elevationData;
          const combatRampData = combatEditorState.rampData;
          const combatHasWalls = combatWallData && Object.keys(combatWallData).length > 0;
          const combatHasElevation = combatElevationData && Object.keys(combatElevationData).length > 0;
          const creatureSizeMapping = getCreatureSizeMapping(creature?.size);
          const creatureTokenSize = Math.max(creatureSizeMapping?.width || 1, creatureSizeMapping?.height || 1);
          const creatureFootprint = { width: creatureSizeMapping?.width || 1, height: creatureSizeMapping?.height || 1 };

          if (combatHasWalls || combatHasElevation || creatureTokenSize > 1) {
            try {
              const combatPath = gridSystem.findPath(dragStartPosition, finalWorldPos, combatWallData, {}, {
                elevationData: combatElevationData,
                rampData: combatRampData,
                tokenSize: creatureTokenSize,
                footprint: creatureFootprint
              });
              if (combatPath?.blocked) {
                setLocalPosition(dragStartPosition);
                updateTokenPosition(tokenId, dragStartPosition);
                if (typeof clearMovementVisualization === 'function') clearMovementVisualization();
                if (typeof updateTempMovementDistance === 'function') updateTempMovementDistance(tokenId, 0);
                setMouseDownPosition(null);
                setDragStartPosition(null);
                setShowTooltip(false);
                return;
              }
            } catch (combatPathErr) {
              console.warn('Combat wall path check failed, allowing drop:', combatPathErr);
            }
          }

          const currentFeetPerTile = gridSystem.getGridState().feetPerTile || 5;
          const validation = validateMovement(tokenId, dragStartPosition, finalWorldPos, [creature], currentFeetPerTile);

          if (validation && validation.needsConfirmation) {
            if (typeof setPendingMovementConfirmation === 'function') {
              const combatant = useCombatStore.getState().turnOrder.find(c => c.tokenId === tokenId);
              const conditions = token?.state?.conditions || [];
              const baseSpeed = creature.stats?.speed || 30;
              const effectiveSpeed = calculateEffectiveMovementSpeed(baseSpeed, conditions);

              setPendingMovementConfirmation({
                tokenId,
                creatureName: creature?.name || 'Creature',
                startPosition: dragStartPosition,
                finalPosition: finalWorldPos,
                distance: validation.currentMovementFeet,
                requiredAP: validation.additionalAPNeeded,
                totalDistance: validation.totalMovementAfterThis,
                baseMovement: effectiveSpeed,
                currentAP: combatant?.currentActionPoints || 0,
                movementUsedThisTurn: validation.movementUsedThisTurn,
                feetPerTile: currentFeetPerTile,
                currentMovementDistance: validation.currentMovementFeet
              });
            }
          } else if (validation?.isValid) {
            updateTokenPositionWithSync(tokenId, snappedFinalPos);
            if (typeof confirmMovement === 'function') {
              confirmMovement(tokenId, validation.additionalAPNeeded, validation.totalMovementAfterThis);
            }
            if (typeof logMovementToCombat === 'function') {
              logMovementToCombat(tokenId, creatures, validation.currentMovementFeet, dragStartPosition, snappedFinalPos);
            }
          } else {
            setLocalPosition(dragStartPosition);
            updateTokenPositionWithSync(tokenId, dragStartPosition);
          }
        } else {
          // WALL-BLOCKING FIX: validate the drop position against walls and multi-tile occupancy.
          // If no wall-respecting path exists from the drag start to the drop
          // position, revert to the drag start instead of teleporting through walls.
          const editorState = useLevelEditorStore.getState();
          const wallData = editorState.wallData;
          const elevationData = editorState.elevationData;
          const rampData = editorState.rampData;
          const hasWalls = wallData && Object.keys(wallData).length > 0;
          const hasElevation = elevationData && Object.keys(elevationData).length > 0;
          const creatureSizeMapping = getCreatureSizeMapping(creature?.size);
          const creatureTokenSize = Math.max(creatureSizeMapping?.width || 1, creatureSizeMapping?.height || 1);
          const creatureFootprint = { width: creatureSizeMapping?.width || 1, height: creatureSizeMapping?.height || 1 };

          let dropAllowed = true;
          if ((hasWalls || hasElevation || creatureTokenSize > 1) && dragStartPosition) {
            try {
              const pathResult = gridSystem.findPath(dragStartPosition, snappedFinalPos, wallData, {}, {
                elevationData,
                rampData,
                tokenSize: creatureTokenSize,
                footprint: creatureFootprint
              });
              dropAllowed = !pathResult?.blocked;
            } catch (pathErr) {
              console.warn('Wall path check failed, allowing drop:', pathErr);
            }
          }

          if (dropAllowed) {
            updateTokenPositionWithSync(tokenId, snappedFinalPos);
          } else {
            // Destination is unreachable (fully walled off) — revert
            setLocalPosition(dragStartPosition);
            updateTokenPositionWithSync(tokenId, dragStartPosition);
          }
        }

        if (typeof clearMovementVisualization === 'function') clearMovementVisualization();
        if (typeof updateTempMovementDistance === 'function') updateTempMovementDistance(tokenId, 0);

      } catch (error) {
        console.error('Error in handleMouseUp:', error);
        // Emergency cleanup
        setIsDragging(false);
        setIsMouseDown(false);
        isDraggingRef.current = false;
        isMouseDownRef.current = false;
        window._isDraggingToken = false;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.removeEventListener('pointermove', handlePointerMove);
        document.removeEventListener('pointerup', handlePointerUp);
        document.removeEventListener('pointercancel', handlePointerUp);
        if (window.multiplayerDragState) window.multiplayerDragState.delete(`token_${tokenId}`);
        window.tokenInteractionActive = false;
        window.tokenInteractionTimestamp = null;
        if (typeof clearMovementVisualization === 'function') clearMovementVisualization();
        if (typeof updateTempMovementDistance === 'function') updateTempMovementDistance(tokenId, 0);
      }
    };

    const handlePointerMove = (e) => {
      if (e.pointerType === 'touch') handleMouseMove(e);
    };

    const handlePointerUp = (e) => {
      if (e.pointerType === 'touch') handleMouseUp(e);
    };

    if (isDragging || isMouseDown) {
      document.addEventListener('mousemove', handleMouseMove, { passive: false });
      document.addEventListener('mouseup', handleMouseUp, { passive: false });
      document.addEventListener('pointermove', handlePointerMove, { passive: false });
      document.addEventListener('pointerup', handlePointerUp, { passive: false });
      document.addEventListener('pointercancel', handlePointerUp, { passive: false });

      dragTimeoutId = setTimeout(() => {
        setIsDragging(false);
        window._isDraggingToken = false;
        setIsMouseDown(false);
        if (window.multiplayerDragState) window.multiplayerDragState.delete(`token_${tokenId}`);
        window.tokenInteractionActive = false;
        window.tokenInteractionTimestamp = null;
        if (typeof clearMovementVisualization === 'function') clearMovementVisualization();
        if (typeof updateTempMovementDistance === 'function') updateTempMovementDistance(tokenId, 0);
      }, 30000);
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerUp);
      if (dragTimeoutId) clearTimeout(dragTimeoutId);
    };
  }, [isDragging, isMouseDown, dragOffset, tokenId, isInMultiplayer, multiplayerSocket, gridSystem, isInCombat, creatures, creature, token, localPosition, showMovementVisualization, startMovementVisualization, updateMovementVisualization, clearMovementVisualization, validateMovement, confirmMovement, setPendingMovementConfirmation, clearPendingMovementConfirmation, updateTempMovementDistance, updateTokenPositionWithSync]);
  // Subscribe to token state changes for real-time health/mana/AP updates
  useEffect(() => {
    const unsubscribe = useCreatureStore.subscribe(
      (state) => state.tokens,
      (tokens) => {
        const updatedToken = tokens.find(t => t.id === tokenId);
        if (updatedToken) {
          const prevState = prevTokenStateRef.current;

          if (prevState) {
            // Check if health, mana, or AP changed
            const healthChanged = (updatedToken.state?.currentHp || 0) !== (prevState.currentHp || 0);
            const manaChanged = updatedToken.state.currentMana !== prevState.currentMana;
            const apChanged = updatedToken.state.currentActionPoints !== prevState.currentActionPoints;

            if (healthChanged || manaChanged || apChanged) {
              // Token state changed - update handled
              setForceUpdate(prev => prev + 1);
            }
          }

          // Update the previous state reference
          prevTokenStateRef.current = { ...updatedToken.state };
        }
      }
    );

    return unsubscribe;
  }, [tokenId]);

  // Convert world coordinates to screen coordinates for proper positioning
  // PERFORMANCE FIX: Read camera from store when calculating, don't subscribe
  // This prevents token re-render on every camera movement during drag
  const canControlCreature = isGMMode || isTokenControlledByMe(token);

  const currentPos = isDragging ? localPosition : position;

  // Lift tokens to their tile's elevation in 2.5D (world z = level * gridSize).
  // On ramp/stairs tiles the level is interpolated along the slope so the token
  // stands on the surface instead of floating at the tile's flat level.
  const getElevationWorldZ = useCallback((worldX, worldY) => {
    if (!gridSystem || (!elevationData && !rampData)) return 0;
    let level;
    if (rampData && Object.keys(rampData).length > 0) {
      level = getElevationLevelAtWorld({ elevationData, rampData, gridSystem, worldX, worldY });
    } else {
      const tile = gridSystem.worldToGrid(worldX, worldY);
      level = getTileElevation(elevationData, tile.x, tile.y);
    }
    if (!level) return 0;
    const { gridSize: gs } = gridSystem.getGridState();
    return level * (gs || 50);
  }, [elevationData, rampData, gridSystem]);

  // "Behind the wall" indicator for 2.5D projected views
  const isBehindWall = useMemo(() => {
    if (!position || !gridSystem) return false;
    try {
      return isWorldAreaPartiallyOccluded({
        worldX: position.x,
        worldY: position.y,
        radiusWorld: (gridSize || 50) * 0.45,
        wallData: wallDataForOcclusion,
        elevationData,
        gridSystem
      });
    } catch (err) {
      return false;
    }
  }, [position, gridSystem, wallDataForOcclusion, elevationData, viewModeForOcclusion, viewRotationForOcclusion, viewTiltForOcclusion, zoomLevel, playerZoom]);

  // 2.5D ground conformance: squash the token vertically by the projection tilt
  // (clamped so low-angle views stay readable), plus a contact shadow.
  const groundSquash = useMemo(() => {
    try {
      const transform = gridSystem.getProjectionTransform(window.innerWidth, window.innerHeight);
      return Math.max(0.5, Math.min(1, transform.sinTilt));
    } catch (err) {
      return 1;
    }
  }, [gridSystem, viewModeForOcclusion, viewRotationForOcclusion, viewTiltForOcclusion, zoomLevel, playerZoom]);
  const groundSquashRef = useRef(groundSquash);
  groundSquashRef.current = groundSquash;
  const isProjectedGround = groundSquash < 0.995;

  // PERFORMANCE FIX: Calculate initial position without depending on camera state
  // Camera changes are handled by imperative subscription, not React re-renders
  const initialScreenPosition = useMemo(() => {
    if (!currentPos) return { x: 0, y: 0 };
    const screenPos = gridSystem.worldToScreen3D(
      currentPos.x,
      currentPos.y,
      getElevationWorldZ(currentPos.x, currentPos.y),
      window.innerWidth,
      window.innerHeight
    );
    // Round to integers to prevent sub-pixel jitter/flickering
    return {
      x: Math.round(screenPos.x),
      y: Math.round(screenPos.y)
    };
  }, [currentPos, gridSystem, zoomLevel, playerZoom, getElevationWorldZ]);

  const screenPositionRef = useRef(initialScreenPosition);
  const currentPosRef = useRef(currentPos);
  const cameraUpdateRafRef = useRef(null);
  const pendingCameraUpdateRef = useRef(false);

  const updateScreenPosition = useCallback((worldPosition) => {
    if (!worldPosition) return;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const newPosition = gridSystem.worldToScreen3D(
      worldPosition.x,
      worldPosition.y,
      getElevationWorldZ(worldPosition.x, worldPosition.y),
      viewportWidth,
      viewportHeight
    );

    // Round to integers to prevent sub-pixel jitter/flickering
    const roundedX = Math.round(newPosition.x);
    const roundedY = Math.round(newPosition.y);

    screenPositionRef.current = { x: roundedX, y: roundedY };

    const element = tokenRef.current;
    if (element) {
      // Use transform3d for GPU-accelerated positioning
      element.style.transform = `translate3d(${roundedX}px, ${roundedY}px, 0) translate(-50%, -50%) scaleY(${groundSquashRef.current})`;
    }
  }, [gridSystem, getElevationWorldZ]);

  useEffect(() => {
    currentPosRef.current = currentPos;
    updateScreenPosition(currentPos);
  }, [currentPos, updateScreenPosition]);

  // CRITICAL FIX: Batch position updates during camera drag to match camera RAF timing
  // This prevents tokens from "hovering" during grid drag
  useEffect(() => {
    const handleCameraChange = () => {
      // Check if camera is being dragged
      const isDraggingCamera = window._isDraggingCamera || false;

      if (isDraggingCamera) {
        // During camera drag, batch updates via RAF to match camera update timing
        // This prevents tokens from updating with intermediate camera values
        pendingCameraUpdateRef.current = true;

        if (cameraUpdateRafRef.current === null) {
          cameraUpdateRafRef.current = requestAnimationFrame(() => {
            if (pendingCameraUpdateRef.current) {
              updateScreenPosition(currentPosRef.current);
              pendingCameraUpdateRef.current = false;
            }
            cameraUpdateRafRef.current = null;
          });
        }
      } else {
        // When not dragging, update immediately for responsiveness
        updateScreenPosition(currentPosRef.current);
      }
    };

    const unsubscribe = useGameStore.subscribe((state, prevState) => {
      if (
        state.cameraX !== prevState.cameraX ||
        state.cameraY !== prevState.cameraY ||
        state.zoomLevel !== prevState.zoomLevel ||
        state.playerZoom !== prevState.playerZoom ||
        state.viewMode !== prevState.viewMode ||
        state.viewRotation !== prevState.viewRotation ||
        state.viewTilt !== prevState.viewTilt
      ) {
        handleCameraChange();
      }
    });

    return () => {
      unsubscribe();
      // Clean up RAF on unmount
      if (cameraUpdateRafRef.current !== null) {
        cancelAnimationFrame(cameraUpdateRafRef.current);
        cameraUpdateRafRef.current = null;
      }
    };
  }, [updateScreenPosition]);

  // Handle window resize to update screen positions
  useEffect(() => {
    const handleResize = () => {
      updateScreenPosition(currentPosRef.current);
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [updateScreenPosition]);

  const screenPosition = screenPositionRef.current;

  // Calculate token size based on creature size and zoom
  const tokenSize = useMemo(() => {
    // Safety check for gridSize and effectiveZoom
    const safeGridSize = typeof gridSize === 'number' ? gridSize : 50;
    const safeZoom = typeof effectiveZoom === 'number' ? effectiveZoom : 1;

    if (!creature) return safeGridSize * 0.8 * safeZoom;

    const sizeMapping = getCreatureSizeMapping(creature.size);
    const baseSize = safeGridSize * 0.8; // 80% of tile size for some padding

    // Ensure sizeMapping contains all necessary properties with safe defaults
    const width = typeof sizeMapping?.width === 'number' ? sizeMapping.width : 1;
    const height = typeof sizeMapping?.height === 'number' ? sizeMapping.height : 1;
    const scale = typeof sizeMapping?.scale === 'number' ? sizeMapping.scale : 1;

    // For creatures larger than 1x1, we use the width to determine the base size
    // but still apply the scale factor for visual consistency
    const scaledSize = baseSize * scale * Math.max(width, height);

    return scaledSize * safeZoom;
  }, [gridSize, effectiveZoom, creature]);

  // Calculate health percentage for the health bar with real-time updates
  const healthPercentage = useMemo(() => {
    if (!token || !creature) return 0;
    // Force recalculation when forceUpdate changes
        return ((token.state?.currentHp || 0) / (creature.stats?.maxHp || 1)) * 100;
  }, [token?.state?.currentHp, creature?.stats?.maxHp, forceUpdate]);
  // Handle context menu
  const handleContextMenu = (e) => {
    // Prevent the default browser context menu
    e.preventDefault();
    e.stopPropagation();

    const x = e.clientX;
    const y = e.clientY;

    setContextMenuPosition({ x, y });
    setShowContextMenu(true);

  };

  // State for conditions window
  const [showConditionsWindow, setShowConditionsWindow] = useState(false);

  // State for buff/debuff creator modal
  const [showBuffDebuffCreator, setShowBuffDebuffCreator] = useState(false);
  const [buffDebuffInitialType, setBuffDebuffInitialType] = useState(null);

  // Handle opening conditions window
  const handleOpenConditions = () => {
    setShowConditionsWindow(true);
    setShowContextMenu(false);
  };

  // Handle opening buff/debuff creator
  const handleOpenBuffDebuffCreator = (type = null) => {
    setBuffDebuffInitialType(type);
    setShowBuffDebuffCreator(true);
    setShowContextMenu(false);
  };

  // State for shop window
  const [showShopWindow, setShowShopWindow] = useState(false);

  // Handle opening shop window
  const handleOpenShop = () => {
    setShowShopWindow(true);
    setShowContextMenu(false);
  };

  // Tooltip hover delay ref
  const tooltipTimeoutRef = useRef(null);

  const showTooltipNow = useCallback(() => {
    if (!tokenRef.current) return;
    // Clear any existing timeout
    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current);
    }

    const rect = tokenRef.current.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // Calculate tooltip position closer to the token
    let x = rect.right + 8;
    let y = rect.top - 5;

    // Adjust if tooltip would go off-screen horizontally
    if (x + 280 > viewportWidth) {
      x = rect.left - 288;
    }

    // Adjust if tooltip would go off-screen vertically
    if (y + 150 > viewportHeight) {
      y = viewportHeight - 160;
    }

    if (y < 10) {
      y = 10;
    }

    setTooltipPosition({ x, y });
    setShowTooltip(true);
  }, []);

  // Handle mouse enter (show tooltip with delay)
  const handleMouseEnter = (e) => {
    if (!tokenRef.current) return;

    setIsHovering(true);
    isHoveringRef.current = true;

    // Clear any existing timeout
    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current);
    }

    // GM ability fan-out: fan the creature's abilities above the token after a short delay.
    // Also cancels any pending grace-period close when re-entering (bubbles are
    // children of the token, so entering a bubble re-fires this handler).
    cancelAbilityFanClose();
    clearAbilityFanOpenTimer();
    if (isGMMode && !isSelectionMode && !isDragging && !isMouseDown && creatureAbilities.length > 0) {
      abilityFanTimeoutRef.current = setTimeout(() => {
        abilityFanTimeoutRef.current = null;
        setShowAbilityFan(true);
      }, 350);
    }

    const rect = tokenRef.current.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // Calculate tooltip position closer to the token with realistic viewport bounds
    const estWidth = 280;
    const estHeight = 440;
    const margin = 12;

    let x = rect.right + 10;
    if (x + estWidth > viewportWidth - margin) {
      x = Math.max(margin, rect.left - estWidth - 10);
    }

    let y = rect.top;
    if (y + estHeight > viewportHeight - margin) {
      y = Math.max(margin, viewportHeight - margin - estHeight);
    }
    if (y < margin) {
      y = margin;
    }

    setTooltipPosition({ x, y });

    // Removed excessive logging for performance

    // Show tooltip after 1.5 second delay — unless the pointer is on the
    // ability fan, which must not summon the creature tooltip
    if (!abilityFanHoverRef.current) {
      tooltipTimeoutRef.current = setTimeout(() => {
        // Removed excessive logging for performance
        if (!abilityFanHoverRef.current) setShowTooltip(true);
      }, 1500);
    }
  };

  // Handle mouse leave (hide tooltip)
  const handleMouseLeave = () => {
    setIsHovering(false);
    isHoveringRef.current = false;
    // Clear timeout and hide tooltip
    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current);
    }
    setShowTooltip(false);
    // Ability fan-out: don't close instantly — the bubbles sit beyond the token
    // edge, so give the pointer a grace period to reach them. Re-entering the
    // token or any bubble cancels the close (see handleMouseEnter).
    clearAbilityFanOpenTimer();
    if (showAbilityFan) {
      scheduleAbilityFanClose(600);
    }
  };

  // Ability fan hover: while the pointer is over a bubble or the portaled spell
  // card, keep the creature tooltip hidden and the fan alive (the card lives
  // outside the token subtree, so it cannot re-fire the enter/leave handlers).
  const handleAbilityFanHoverChange = (isOverFan) => {
    abilityFanHoverRef.current = isOverFan;
    if (isOverFan) {
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current);
        tooltipTimeoutRef.current = null;
      }
      setShowTooltip(false);
      cancelAbilityFanClose();
      return;
    }
    if (isHoveringRef.current) {
      // Pointer came back to the token body: re-arm the tooltip delay
      if (tooltipTimeoutRef.current) clearTimeout(tooltipTimeoutRef.current);
      tooltipTimeoutRef.current = setTimeout(() => {
        if (!abilityFanHoverRef.current) setShowTooltip(true);
      }, 1500);
    } else {
      // Pointer left the fan entirely: let the fan close after the grace period
      scheduleAbilityFanClose(600);
    }
  };

  // Handle wheel/scroll to rotate token facing direction
  const handleWheel = React.useCallback((e) => {
    // Only rotate if:
    // 1. We're hovering over the token
    // 2. We're not dragging
    // 3. We're in 100-degree FOV mode
    // 4. We're viewing from this token

    // Early check - if we're in the right conditions, stop event propagation immediately
    // to prevent Grid's global wheel handler from interfering
    if (isHovering && !isDraggingRef.current && !isMouseDownRef.current && fovAngle === 100 && isViewingFrom) {
      // Stop propagation and prevent default BEFORE the Grid's handler gets it
      e.preventDefault();
      e.stopPropagation();

      // Get token ID for this creature token (per-token so duplicate copies stay isolated)
      const tokenIdToUse = token ? token.id : tokenId;

      // Get current facing direction (default to 0 if not set)
      const currentFacing = getTokenFacingDirection(tokenIdToUse) || 0;

      // Rotate based on scroll delta - much more responsive rotation speed
      // Convert deltaY to radians with smooth, fluid rotation
      // Higher rotation speed (0.002) provides more responsive rotation per pixel scrolled
      const rotationSpeed = 0.002; // Smooth and fluid rotation
      const deltaAngle = -e.deltaY * rotationSpeed;
      const newFacing = currentFacing + deltaAngle;

      // Normalize angle to -PI to PI range efficiently
      let normalizedFacing = newFacing;
      if (normalizedFacing > Math.PI) normalizedFacing -= 2 * Math.PI;
      if (normalizedFacing < -Math.PI) normalizedFacing += 2 * Math.PI;

      // Update facing direction in store immediately for smooth, fluid rotation
      setTokenFacingDirection(tokenIdToUse, normalizedFacing);
    }
  }, [isHovering, token, tokenId, fovAngle, isViewingFrom, getTokenFacingDirection, setTokenFacingDirection]);

  // Quick-use owns target/adjudication/receipt handling; token stays presentation.
  const quickUse = useCreatureAbilityQuickUse({ tokenId, creature, token });
  const handleQuickUseAbility = useCallback((ability, rollText, raw) => {
    if (!creature || !token || !ability) return;
    // Hide the fan so the confirmation dialog is unobstructed; the grace
    // close timer is cleared to avoid flicker when the dialog closes.
    clearAbilityFanOpenTimer();
    cancelAbilityFanClose();
    setShowAbilityFan(false);
    if (raw?.__isAuthoredAbility || ability?.__isAuthoredAbility || (raw?.authoredDefinitionId && raw?.authoredDraft)) {
      const targetRef = conditionActorRef(token);
      if (targetRef) {
        openCreatureAbility(targetRef).catch(() => {});
      }
      return;
    }
    quickUse.open(ability, rollText, raw);
  }, [creature, token, quickUse]);

  // Add wheel event listener with passive: false to allow preventDefault
  // Use capture phase to ensure it fires before Grid's document-level handler
  React.useEffect(() => {
    const tokenElement = tokenRef.current;
    if (!tokenElement) return;

    // Use capture phase to intercept the event before it bubbles to document
    tokenElement.addEventListener('wheel', handleWheel, { passive: false, capture: true });

    return () => {
      tokenElement.removeEventListener('wheel', handleWheel, { capture: true });
    };
  }, [handleWheel]);

  // Handle click outside to close context menu and cleanup tooltip timeout
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target)) {
        setShowContextMenu(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      // Cleanup tooltip timeout on unmount
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current);
      }
      // Cleanup ability fan-out timeout on unmount
      if (abilityFanTimeoutRef.current) {
        clearTimeout(abilityFanTimeoutRef.current);
      }
      if (abilityFanCloseTimeoutRef.current) {
        clearTimeout(abilityFanCloseTimeoutRef.current);
      }
    };
  }, []);

  // Handle token removal
  const handleRemoveToken = () => {
    if (onRemove) {
      onRemove(tokenId);
    } else {
      removeToken(tokenId);
    }
    setShowContextMenu(false);
  };

  // Handle opening give control modal
  const handleOpenGiveControl = () => {
    setIsWindowReady(false);
    setShowGiveControlModal(true);
    setShowContextMenu(false);
    // Short delay to allow MythrillWindow to center before showing
    setTimeout(() => setIsWindowReady(true), 150);
  };

  // Handle opening the distinct GM recruitment dialog (canonical ownership transfer).
  const handleOpenRecruit = () => {
    setShowRecruitDialog(true);
    setShowContextMenu(false);
  };

  // Handle granting control to a player
  const handleGrantControl = (player) => {
    if (!token || !player) {
      console.warn('⚠️ [Control] Missing token or player data:', { token: !!token, player: !!player });
      return;
    }

    const playerName = player.characterName || player.name || 'Unknown Player';
    const playerId = player.id || player.userId;
    const playerSocketId = player.socketId;
    const playerUserId = player.userId;
    const creatureName = token.state?.customName || creature.name;

    if (isInMultiplayer && multiplayerSocket?.connected) {
      // Project 4: ownership/control changes are server authority. The client
      // requests the grant with its map scope and waits for acknowledgement;
      // it never optimistically reassigns ownership.
      const roomState = useGameStore.getState().multiplayerRoom?.gameState;
      multiplayerSocket.emit('token_control_granted', {
        roomId: useGameStore.getState().multiplayerRoom?.id,
        mapId: token?.mapId || (roomState && roomState.defaultMapId) || 'default',
        tokenId,
        tokenName: creatureName,
        targetPlayerId: playerId,
        targetPlayerSocketId: playerSocketId,
        targetPlayerUserId: playerUserId,
        targetPlayerName: playerName,
        grantedByName: useGameStore.getState().currentPlayer?.name || 'GM'
      }, (response) => {
        if (response && response.success === false) {
          console.warn('[Control] Delegation was not accepted by the server:', response.error || response.code);
        }
      });
    } else {
      console.warn('⚠️ [Control] Cannot emit token_control_granted – socket not connected:', {
        isInMultiplayer, connected: multiplayerSocket?.connected
      });
    }

    if (addCombatNotification) {
      addCombatNotification({
        type: 'system',
        content: `� - �️ ${creatureName} command bestowed to ${playerName}`,
        timestamp: new Date().toISOString()
      });
    }

    setShowGiveControlModal(false);
  };

  // Handle view creature details (Inspect)
  const [showDetailsWindow, setShowDetailsWindow] = useState(false);
  const [activeTab, setActiveTab] = useState('stats');

  const handleViewDetails = () => {
    // Close the context menu first
    setShowContextMenu(false);

    // Immediately set the flag to show the details window
    setShowDetailsWindow(true);
    setActiveTab('stats');
  };

  const handleCloseDetailsWindow = () => {
    setShowDetailsWindow(false);
  };

  
  // Handle duplicate token
  const handleDuplicateToken = () => {
    duplicateToken(tokenId);
    setShowContextMenu(false);
  };

  // Handle edit creature
  const [showCreatureEditor, setShowCreatureEditor] = useState(false);

  const handleEditCreature = () => {
    setShowCreatureEditor(true);
    setShowContextMenu(false);
  };

  // Handle rename token
  const [showRenameInput, setShowRenameInput] = useState(false);
  const [newName, setNewName] = useState('');
  const renameInputRef = useRef(null);

  // Handle change icon
  const [showIconEditor, setShowIconEditor] = useState(false);
  const [newIconUrl, setNewIconUrl] = useState('');
  const [iconPosition, setIconPosition] = useState({ x: 50, y: 50 }); // Center position as percentage
  const [iconScale, setIconScale] = useState(100); // Scale as percentage
  const fileInputRef = useRef(null);

  const handleRenameToken = () => {
    const currentName = token.state.customName || creature.name;
    setNewName(currentName);
    setShowRenameInput(true);
    setShowContextMenu(false);

    // Focus the input after it renders
    setTimeout(() => {
      if (renameInputRef.current) {
        renameInputRef.current.focus();
        renameInputRef.current.select();
      }
    }, 10);
  };

  const handleConfirmRename = () => {
    if (newName.trim()) {
      updateTokenState(tokenId, {
        customName: newName.trim()
      });
    }
    setShowRenameInput(false);
    setNewName('');
  };

  const handleCancelRename = () => {
    setShowRenameInput(false);
    setNewName('');
  };

  // Handle change icon
  const handleChangeIcon = () => {
    const currentIcon = token.state.customIcon || creature.tokenIcon;
    setNewIconUrl(currentIcon);
    setIconPosition(token.state.iconPosition || { x: 50, y: 50 });
    setIconScale(token.state.iconScale || 100);
    setShowIconEditor(true);
    setShowContextMenu(false);
  };

  const handleConfirmIconChange = () => {
    updateTokenState(tokenId, {
      customIcon: newIconUrl,
      iconPosition: iconPosition,
      iconScale: iconScale
    });
    setShowIconEditor(false);
    setNewIconUrl('');
    setIconPosition({ x: 50, y: 50 });
    setIconScale(100);
  };

  const handleCancelIconChange = () => {
    setShowIconEditor(false);
    setNewIconUrl('');
    setIconPosition({ x: 50, y: 50 });
    setIconScale(100);
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files[0];
    if (file) {
      try {
        const user = useAuthStore.getState().user;
        const currentUserId = user?.uid || (user?.isGuest ? 'guest' : null);
        const result = await uploadAsset(currentUserId, file, 'tokens', { profile: 'TOKEN' });
        if (result.success && result.url) {
          setNewIconUrl(result.url);
        }
      } catch (err) {
        console.error('Failed to process token upload:', err);
      }
    }
  };

  const triggerFileUpload = () => {
    fileInputRef.current?.click();
  };

  const handleCloseCreatureEditor = () => {
    setShowCreatureEditor(false);
  };

  // Handle targeting
  const handleTargetCreature = () => {
    if (!creature) return;

    // Create minimal target data - use tokenId to target specific token instance
    // The Target HUD will fetch current stats from the store in real-time
    const displayName = token.state.customName || creature.name;
    const targetData = {
      id: tokenId, // Use tokenId to target specific token, not creature type
      creatureId: token.creatureId || creature.id,
      name: displayName,
      type: creature.type,
      size: creature.size,
      level: creature.level || 1,
      faction: creature.faction || 'neutral',
      race: creature.race,
      alignment: creature.alignment,
      description: creature.description,
      role: creature.role,
      isShopkeeper: isShopkeeper,
      creature: creature,
      // Store base stats for max values, but not current values
      stats: {
        maxHp: creature.stats.maxHp,
        maxMana: creature.stats.maxMana || 0,
        maxActionPoints: creature.stats.maxActionPoints || 2,
        speed: creature.stats.speed || 30,
        armor: 0
      }
    };

    // Check if this creature token is already targeted
    if (currentTarget?.id === tokenId) {
      clearTarget();
    } else {
      setTarget(targetData, TARGET_TYPES.CREATURE);
    }

    setShowContextMenu(false);
  };

  // Check if this specific token is currently targeted (not just the creature type)
  const isTargeted = currentTarget?.id === tokenId;

  // Check if this token is selected for combat
  const isSelectedForCombat = selectedTokens.has(tokenId);

  // Check if it's this token's turn in combat
  const isMyTurn = isInCombat && isTokensTurn;

  // Record turn start position when it becomes this token's turn
  useEffect(() => {
    if (isMyTurn && position) {
      const currentTurnStartPosition = getTurnStartPosition(tokenId);
      if (!currentTurnStartPosition) {
        recordTurnStartPosition(tokenId, position);
      }
    }
  }, [isMyTurn, tokenId, position, recordTurnStartPosition, getTurnStartPosition]);

  // Movement confirmation handlers
  const handleConfirmMovement = () => {
    if (pendingMovementConfirmation) {
      const review = useCombatStore.getState().reviewMovementConfirmation([creature]);
      if (!review.ready) {
        if (!review.repriced) setLocalPosition(pendingMovementConfirmation.startPosition);
        return;
      }
      const {
        tokenId: pendingTokenId,
        finalPosition,
        requiredAP,
        totalDistance
      } = pendingMovementConfirmation;


      // No position write precedes the current-state review and successful AP/tracking update.
      if (confirmMovement(pendingTokenId, requiredAP, totalDistance)) {
        updateTokenPositionWithSync(pendingTokenId, finalPosition);
      }
    }
  };

  const handleCancelMovement = () => {
    if (pendingMovementConfirmation) {
      const { tokenId: pendingTokenId, startPosition } = pendingMovementConfirmation;


      // Revert token to start position (store + local visual state)
      updateTokenPositionWithSync(pendingTokenId, startPosition);
      setLocalPosition(startPosition);

      // Clear temporary movement distance
      updateTempMovementDistance(pendingTokenId, 0);

      // Clear all movement states
      clearMovementVisualization();
      clearPendingMovementConfirmation();
    }
  };

  /**
   * Centralized resource update handler for creature tokens
   * Handles prioritized depletion and temporary resource calculation
   */
  const handleResourceUpdate = (resourceType, newValue, adjustment, addAsTemp = false) => {
    if (!token || !creature) return;

    const resources = {
      health: { current: 'currentHp', max: 'maxHp', temp: 'tempHealth' },
      mana: { current: 'currentMana', max: 'maxMana', temp: 'tempMana' },
      actionPoints: { current: 'currentActionPoints', max: 'maxActionPoints', temp: 'tempActionPoints' }
    };

    const type = resources[resourceType];
    if (!type) {
      console.error('Invalid resource type:', resourceType);
      return;
    }

    const currentBase = token.state[type.current] || 0;
    const currentTemp = token.state[type.temp] || 0;
    const max = creature.stats[type.max] || 100;

    let finalValue = newValue;
    let finalTemp = currentTemp;

    if (adjustment > 0) {
      // Healing or restoring
      if (addAsTemp) {
        // Add overheal as temporary HP/Mana/AP
        const overheal = Math.max(0, (currentBase + adjustment) - max);
        finalTemp = currentTemp + overheal;
        finalValue = max;
      } else {
        // Regular heal, capped at max
        finalValue = Math.min(max, currentBase + adjustment);
      }
    } else if (adjustment < 0) {
      // Damage or spending (negative adjustment)
      const absAdjustment = Math.abs(adjustment);
      if (currentTemp >= absAdjustment) {
        // Temp pool covers full amount
        finalTemp = currentTemp - absAdjustment;
        finalValue = currentBase;
      } else {
        // Temp pool depleted, remainder from base
        const remainder = absAdjustment - currentTemp;
        finalTemp = 0;
        finalValue = Math.max(0, currentBase - remainder);
      }
    }

    // Update token state
    const update = {
      [type.current]: finalValue,
      [type.temp]: finalTemp
    };

    updateTokenState(tokenId, update);

    // Sync to combat timeline if in combat
    if (isInCombat) {
      const combatStore = useCombatStore.getState();
      if (resourceType === 'health') combatStore.updateCombatantHP(tokenId, finalValue);
      if (resourceType === 'mana') combatStore.updateCombatantMana(tokenId, finalValue);
      if (resourceType === 'actionPoints') combatStore.updateCombatantAP(tokenId, finalValue);
    }
  };

  // Handle damage token
  const handleDamageToken = (amount) => {
    if (!token) return;

    const currentBase = token.state?.currentHp || 0;
    const currentTemp = token.state?.tempHealth || 0;
    const newHp = Math.max(0, (currentBase + currentTemp) - amount);

    handleResourceUpdate('health', newHp, -amount);
    setShowContextMenu(false);
  };

  // Handle heal token
  const handleHealToken = (amount) => {
    if (!token || !creature) return;

    const currentHp = token.state?.currentHp || 0;
    const maxHp = creature.stats.maxHp;
    const currentTemp = token.state?.tempHp || token.state?.tempHealth || 0;

    if (currentHp + amount > maxHp) {
      setOverhealData({
        resourceType: 'health',
        adjustment: amount,
        overhealAmount: (currentHp + amount) - maxHp,
        currentValue: currentHp,
        maxValue: maxHp,
        currentTemp: Number(currentTemp) || 0
      });
      setShowOverhealModal(true);
      setShowContextMenu(false);
      return;
    }

    const newHp = Math.min(maxHp, currentHp + amount);
    handleResourceUpdate('health', newHp, amount);
    setShowContextMenu(false);
  };

  // Handle custom amount damage/heal
  const handleCustomAmount = (type) => {
    setCustomAmountType(type);
    setShowCustomAmountModal(true);
    setShowContextMenu(false);
  };

  // Handle custom amount submission
  const handleCustomAmountSubmit = (amount) => {
    const numAmount = parseInt(amount);
    if (isNaN(numAmount) || numAmount <= 0) return;

    switch (customAmountType) {
      case 'damage':
        handleDamageToken(numAmount);
        break;
      case 'heal':
        handleHealToken(numAmount);
        break;
      case 'mana-damage':
        handleManaDamage(numAmount);
        break;
      case 'mana-heal':
        handleManaHeal(numAmount);
        break;
    }

    setShowCustomAmountModal(false);
    setCustomAmountType('');
  };

  // Handle full heal
  const handleFullHeal = () => {
    if (!token || !creature) return;
    const maxHp = creature.stats.maxHp;
    const healAmount = maxHp - (token.state?.currentHp || 0);
    if (healAmount > 0) {
      handleHealToken(healAmount);
    }
    setShowContextMenu(false);
  };

  // Handle kill (set health to 0)
  const handleKill = () => {
    if (!token || !creature) return;
    const damageAmount = (token.state?.currentHp || 0) + (token.state?.tempHealth || 0);
    if (damageAmount > 0) {
      handleDamageToken(damageAmount);
    }
    setShowContextMenu(false);
  };

  // Handle Action Point spend
  const handleAPSpend = (amount) => {
    if (!token || !creature) return;
    const currentAP = token.state.currentActionPoints || 0;
    const tempAP = token.state.tempActionPoints || 0;
    const newAP = Math.max(0, (currentAP + tempAP) - amount);

    handleResourceUpdate('actionPoints', newAP, -amount);

    // Sync to combat timeline if in combat
    if (isInCombat) {
      const { updateCombatantAP } = useCombatStore.getState();
      updateCombatantAP(tokenId, newAP);
    }
  };

  // Handle Action Point restore
  const handleAPRestore = (amount) => {
    if (!token || !creature) return;
    const currentAP = token.state.currentActionPoints || 0;
    const maxAP = creature.stats.maxActionPoints || 3;
    const currentTemp = token.state?.tempActionPoints || 0;

    if (currentAP + amount > maxAP) {
      setOverhealData({
        resourceType: 'actionPoints',
        adjustment: amount,
        overhealAmount: (currentAP + amount) - maxAP,
        currentValue: currentAP,
        maxValue: maxAP,
        currentTemp: Number(currentTemp) || 0
      });
      setShowOverhealModal(true);
      setShowContextMenu(false);
      return;
    }

    const newAP = Math.min(maxAP, currentAP + amount);
    handleResourceUpdate('actionPoints', newAP, amount);

    // Sync to combat timeline if in combat
    if (isInCombat) {
      const { updateCombatantAP } = useCombatStore.getState();
      updateCombatantAP(tokenId, newAP);
    }
  };

  // Handle full AP restore
  const handleFullAPRestore = () => {
    if (!token || !creature) return;
    const maxAP = creature.stats.maxActionPoints || 3;
    handleAPRestore(maxAP);
    setShowContextMenu(false);
  };

  // Handle drain all AP
  const handleDrainAllAP = () => {
    if (!token || !creature) return;
    const currentAP = token.state.currentActionPoints || 0;
    if (currentAP > 0) {
      handleAPSpend(currentAP);
    }
    setShowContextMenu(false);
  };

  // Handle mana damage
  const handleManaDamage = (amount) => {
    if (!token || !creature) return;
    const currentMana = token.state.currentMana || 0;
    const tempMana = token.state.tempMana || 0;
    const newMana = Math.max(0, (currentMana + tempMana) - amount);

    handleResourceUpdate('mana', newMana, -amount);
  };

  // Handle mana heal
  const handleManaHeal = (amount) => {
    if (!token || !creature) return;
    const currentMana = token.state.currentMana || 0;
    const maxMana = creature.stats.maxMana || 0;
    const currentTemp = token.state?.tempMana || 0;

    if (currentMana + amount > maxMana) {
      setOverhealData({
        resourceType: 'mana',
        adjustment: amount,
        overhealAmount: (currentMana + amount) - maxMana,
        currentValue: currentMana,
        maxValue: maxMana,
        currentTemp: Number(currentTemp) || 0
      });
      setShowOverhealModal(true);
      setShowContextMenu(false);
      return;
    }

    const newMana = Math.min(maxMana, currentMana + amount);
    handleResourceUpdate('mana', newMana, amount);
  };

  // Handle full mana restore
  const handleFullManaRestore = () => {
    if (!token || !creature) return;
    const maxMana = creature.stats.maxMana || 0;
    const currentMana = token.state.currentMana || 0;
    const restoreAmount = maxMana - currentMana;

    if (restoreAmount > 0) {
      handleManaHeal(restoreAmount);
    }
    setShowContextMenu(false);
  };

  // Handle drain all mana (set mana to 0)
  const handleDrainAllMana = () => {
    if (!token || !creature) return;
    const currentMana = token.state.currentMana || 0;

    if (currentMana > 0) {
      handleManaDamage(currentMana);
    }
    setShowContextMenu(false);
  };

  const [clampedMenuPos, setClampedMenuPos] = useState(null);
  const [flipSubmenuLeft, setFlipSubmenuLeft] = useState(false);
  const submenuRef = useRef(null);

  useLayoutEffect(() => {
    if (!showContextMenu) {
      setClampedMenuPos(null);
      setFlipSubmenuLeft(false);
      return;
    }
    const el = contextMenuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = rect.width || 180;
    const height = rect.height || 240;
    const left = Math.max(8, Math.min(contextMenuPosition.x, Math.max(8, vw - width - 8)));
    const top = Math.max(8, Math.min(contextMenuPosition.y, Math.max(8, vh - height - 8)));
    const shouldFlip = (left + width + 160 > vw - 8) && (left - 160 >= 8);
    setClampedMenuPos({ left, top });
    setFlipSubmenuLeft(shouldFlip);
  }, [showContextMenu, contextMenuPosition]);

  useLayoutEffect(() => {
    const sub = submenuRef.current;
    if (!sub) return;
    sub.style.top = '0px';
    if (!showContextMenu || hoveredMenuItem === null) return;
    const rect = sub.getBoundingClientRect();
    const maxBottom = window.innerHeight - 8;
    if (rect.bottom > maxBottom) {
      const maxShiftUp = Math.max(0, rect.top - 8);
      const shiftUp = Math.min(rect.bottom - maxBottom, maxShiftUp);
      sub.style.top = `${-shiftUp}px`;
    }
  }, [showContextMenu, hoveredMenuItem, clampedMenuPos]);

  // Handle click outside and Escape to close context menu
  useEffect(() => {
    if (!showContextMenu) return undefined;

    const handleClickOutside = (event) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(event.target)) {
        setShowContextMenu(false);
        setHoveredMenuItem(null);
      }
    };

    const handleEscapeKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        setShowContextMenu(false);
        setHoveredMenuItem(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside, true);
    document.addEventListener('contextmenu', handleClickOutside, true);
    document.addEventListener('keydown', handleEscapeKey, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside, true);
      document.removeEventListener('contextmenu', handleClickOutside, true);
      document.removeEventListener('keydown', handleEscapeKey, true);
    };
  }, [showContextMenu]);

  // If token not found, don't render anything
  if (!token) {
    console.error('Token not found with ID:', tokenId);
    return null;
  }

  // If creature not found, render a placeholder token
  if (!creature) {
    console.error('Creature not found with ID:', token.creatureId);
    return (
      <div
        ref={tokenRef}
        className="creature-token placeholder"
        style={{
          // CRITICAL: Use transform3d for GPU-accelerated positioning
          left: 0,
          top: 0,
          backgroundColor: 'red',
          width: `${tokenSize}px`,
          height: `${tokenSize}px`,
          borderRadius: '50%',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          color: 'white',
          fontWeight: 'bold',
          position: 'absolute',
          transform: `translate3d(${screenPosition.x}px, ${screenPosition.y}px, 0) translate(-50%, -50%)`,
          zIndex: 10,
          cursor: 'pointer',
          boxShadow: '0 0 10px rgba(0, 0, 0, 0.5)',
          fontSize: `${tokenSize * 0.3}px` // Scale font with token size
        }}
      >
        ?
      </div>
    );
  }



  // Determine health bar color based on percentage
  
  // Handle mouse down for dragging or combat selection
  const handleMouseDown = (e) => {
    if (e.button !== 0) return; // Only left mouse button
    if (showContextMenu) return; // Don't start dragging if context menu is open
    if (isInMultiplayer && !isGMMode && require('../../services/sharedConditionProfile').holdsStunned(token)) {
      e.stopPropagation(); setShowTooltip(false); return;
    }

    // CRITICAL FIX: Set global flag to prevent grid click handling in production builds
    window.tokenInteractionActive = true;
    window.tokenInteractionTimestamp = Date.now();

    // CRITICAL FIX: Ensure event is properly stopped to prevent grid click handling
    e.stopPropagation();
    e.preventDefault(); // Prevent text selection during drag

    // Removed excessive logging for performance

    // CRITICAL FIX: Players (non-GM) cannot move creature tokens - only GM can move them
    // Players can only move their own character tokens
    if (!isGMMode) {
      const isControlledByMe = isTokenControlledByMe(token);
      const isPlayerToken = !!token.playerId || !!token.isPlayerToken;

      if (isControlledByMe) {
        // Player has been granted control of this creature - allow dragging
      } else if (isPlayerToken) {
        // For character tokens in multiplayer, check ownership
        if (isInMultiplayer && token) {
          const { currentPlayer } = useGameStore.getState();
          const tokenPlayerId = token.playerId;

          if (tokenPlayerId && tokenPlayerId !== currentPlayer?.id && tokenPlayerId !== 'current-player') {
            setShowTooltip(false);
            window.tokenInteractionActive = false;
            window.tokenInteractionTimestamp = null;
            return;
          }

          if (token.creatureId) {
            const { currentCharacterId } = useCharacterStore.getState();
            if (token.creatureId !== currentCharacterId && tokenPlayerId && tokenPlayerId !== currentPlayer?.id) {
              setShowTooltip(false);
              window.tokenInteractionActive = false;
              window.tokenInteractionTimestamp = null;
              return;
            }
          }
        }
      } else {
        // Creature token not controlled by this player - block dragging
        // Exception: players can drag their own summoned tokens
        const isOwnedSummon = creature?._summonMeta?.sourceType === 'summon' && isOwnToken;
        if (!isOwnedSummon) {
          setShowTooltip(false);
          window.tokenInteractionActive = false;
          window.tokenInteractionTimestamp = null;
          return;
        }
      }
    }

    // If in selection mode, toggle selection instead of dragging
    if (isSelectionMode) {
      toggleTokenSelection(tokenId);
      setShowTooltip(false);
      window.tokenInteractionActive = false;
      window.tokenInteractionTimestamp = null;
      return;
    }

    // If in combat and not this token's turn, prevent movement
    if (isInCombat && !isMyTurn) {
      setShowTooltip(false);
      window.tokenInteractionActive = false;
      window.tokenInteractionTimestamp = null;
      return;
    }

    // Set mouse down state and store initial mouse position
    setIsMouseDown(true);
    isMouseDownRef.current = true;
    setMouseDownPosition({ x: e.clientX, y: e.clientY });
    setShowTooltip(false);

    // Hide the ability fan-out while interacting with the token body
    // (bubble clicks stop propagation, so they never reach this handler)
    clearAbilityFanOpenTimer();
    cancelAbilityFanClose();
    setShowAbilityFan(false);

    // Calculate the offset from the cursor to the token's current screen position
    // This is the key to making the token follow the cursor correctly
    // Note: screenPosition is the center of the token (due to transform: translate(-50%, -50%))
    const calculatedOffset = {
      x: e.clientX - screenPosition.x,
      y: e.clientY - screenPosition.y
    };

    // Removed excessive logging for performance

    setDragOffset(calculatedOffset);

    // Store the starting position for potential movement
    setDragStartPosition({ x: position.x, y: position.y });

    // Removed excessive logging for performance
  };

  // Handle click events on the token (separate from mousedown for dragging)
  const handleTokenClick = (e) => {
    // CRITICAL FIX: Set global flag to prevent grid click handling (production build safety)
    window.tokenInteractionActive = true;
    window.tokenInteractionTimestamp = Date.now();

    // CRITICAL FIX: Prevent click events from bubbling to grid
    e.stopPropagation();
    e.preventDefault();

    // Removed excessive logging for performance

    // Mobile: tap to toggle tooltip (hover doesn't exist)
    if (!isDragging && lastPointerTypeRef.current === 'touch') {
      setShowTooltip(prev => {
        const next = !prev;
        if (next) {
          showTooltipNow();
        }
        return next;
      });
    }

    // Clear the flag after a short delay to allow normal grid interactions
    setTimeout(() => {
      window.tokenInteractionActive = false;
      window.tokenInteractionTimestamp = null;
    }, 100);
  };
  // Check if token should be hidden from players
  const isHiddenFromPlayers = token?.state?.hiddenFromPlayers;
  if (!token || !creature || !creature.stats) {
    return null;
  }

  const shouldHideToken = isHiddenFromPlayers && !isGMMode;

  // Don't render the token if it should be hidden
  if (shouldHideToken) {
    return null;
  }

  // Don't render if not visible based on FOV (unless in GM mode or not viewing from a token)
  if (!isTokenVisible) {
    return null;
  }

  const isSummonedToken = !!(creature?._summonMeta?.sourceType === 'summon');

  // GM-only hover fan-out of the creature's abilities
  const canShowAbilityFan = isGMMode
    && showAbilityFan
    && !isDragging
    && !isSelectionMode
    && !showContextMenu
    && creatureAbilities.length > 0;

  return (
    <>
      <div
        ref={tokenRef}
        className={`creature-token ${isDragging ? 'dragging' : ''} ${isTargeted ? 'targeted' : ''} ${isSelectedForCombat ? 'selected-for-combat' : ''} ${isMyTurn ? 'my-turn' : ''} ${isHiddenFromPlayers && isGMMode ? 'gm-hidden' : ''} ${isViewingFrom ? 'viewing-from' : ''} ${isSummonedToken ? 'summoned-token' : ''}`}
        style={{
          // CRITICAL: Use transform3d for GPU-accelerated positioning to prevent flickering during drag
          left: 0,
          top: 0,
          width: `${tokenSize}px`,
          height: `${tokenSize}px`,
          transform: `translate3d(${screenPosition.x}px, ${screenPosition.y}px, 0) translate(-50%, -50%) scaleY(${groundSquash})`,
          cursor: isSelectionMode ? 'pointer' : (isInCombat && !isMyTurn && !canControlCreature) ? 'not-allowed' : isDragging ? 'grabbing' : 'grab',
          zIndex: isDragging ? 1000 : (canShowAbilityFan ? 900 : 150), // Higher z-index to be above ObjectSystem canvas (20) and grid tiles (10); raised while ability fan is open
          position: 'absolute',
          pointerEvents: showRenameInput ? 'none' : 'auto', // Disable pointer events when renaming
          touchAction: 'none',
          willChange: 'transform',
          borderRadius: '50%',
          borderWidth: isSummonedToken ? '3px' : '3px',
          borderStyle: isSummonedToken ? 'dashed' : 'solid',
          borderColor: isSummonedToken
            ? (isOwnToken ? '#a78bfa' : '#7c3aed')
            : isShopkeeper ? '#FFD700' : isViewingFrom ? '#4a6a8a' : (isMyTurn ? '#FFD700' : isSelectedForCombat ? '#506e30' : isTargeted ? '#9a5e15' : creature.tokenBorder),
          overflow: 'visible',
          opacity: isBehindWall ? 0.55 : (isGreyedOut ? 0.4 : 1), // not-in-full-view or explored-but-hidden
          filter: isBehindWall
            ? 'saturate(0.65) brightness(0.9)'
            : (isGreyedOut ? 'grayscale(0.8) brightness(0.6)' : 'none'), // grey for explored areas
          boxShadow: isSummonedToken
            ? (isOwnToken
              ? '0 0 12px rgba(167,139,250,0.6), 0 0 6px rgba(167,139,250,0.4), 0 2px 8px rgba(0,0,0,0.3)'
              : '0 0 8px rgba(124,58,237,0.4), 0 2px 8px rgba(0,0,0,0.3)')
            : isShopkeeper
            ? '0 0 20px rgba(255, 215, 0, 0.8), 0 0 10px rgba(255, 215, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.3)'
            : isViewingFrom
              ? '0 0 25px rgba(0, 191, 255, 1), 0 0 15px rgba(0, 191, 255, 0.8), 0 2px 8px rgba(0, 0, 0, 0.3)'
              : isMyTurn
                ? '0 0 20px rgba(255, 215, 0, 0.8), 0 2px 8px rgba(0, 0, 0, 0.3)'
                : isSelectedForCombat
                  ? '0 0 15px rgba(0, 255, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.3)'
                  : isTargeted
                    ? '0 0 15px rgba(255, 152, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.3)'
                    : '0 2px 8px rgba(0, 0, 0, 0.3)'
        }}
        onContextMenu={handleContextMenu}
        onMouseEnter={showRenameInput ? undefined : handleMouseEnter}
        onMouseLeave={showRenameInput ? undefined : handleMouseLeave}
        onMouseDown={showRenameInput ? undefined : handleMouseDown}
        onPointerDown={showRenameInput ? undefined : (e) => {
          lastPointerTypeRef.current = e.pointerType || 'mouse';
          longPressHandlers.onPointerDown(e);
          if (e.pointerType === 'touch') {
            handleMouseDown(e);
          }
        }}
        onPointerMove={showRenameInput ? undefined : longPressHandlers.onPointerMove}
        onPointerUp={showRenameInput ? undefined : longPressHandlers.onPointerUp}
        onPointerCancel={showRenameInput ? undefined : longPressHandlers.onPointerCancel}
        onClick={showRenameInput ? undefined : handleTokenClick}
        onDoubleClick={showRenameInput ? undefined : (e) => {
          if (isShopkeeper) {
            e.preventDefault();
            e.stopPropagation();
            handleOpenShop();
          }
        }}
      >
        {isBehindWall && <span className="token-occlusion-ring" aria-hidden="true" />}
        {/* P13A: accepted HP changes float above this token only while it is rendered for this viewer. */}
        <TokenCombatFloats token={token} squash={groundSquash} />
        {/* Condition rings with text - staggered outward for multiple conditions */}
        {conditionEffects.map((effect, index) => {
          const pathId = `${tokenId}-${effect.key}-ring-path`;
          const label = (effect.label || effect.key || '').toString().toUpperCase();
          const separator = ' \u2022 ';

          // Calculate ring radius - each subsequent ring is pushed outward
          // Base radius starts at 52 (in a 140x140 viewBox), increment by 14 per ring
          const baseRadius = 52;
          const radiusIncrement = 14;
          const radius = baseRadius + (index * radiusIncrement);
          const startY = 70 - radius; // Center is at 70,70

          // Calculate circumference and how many times to repeat text
          // Circumference = 2 * PI * radius
          const circumference = 2 * Math.PI * radius;
          // Estimate text width per repetition (label + separator)
          // Each char is roughly 6px with letter-spacing at font-size 10px
          const labelWithSep = label + separator;
          const estCharWidth = 6;
          const estTextWidth = labelWithSep.length * estCharWidth;
          // Calculate exact fit - use floor to avoid overlap, minimum 3 repetitions
          const repeatCount = Math.max(3, Math.floor(circumference / estTextWidth));
          const wrappedText = Array(repeatCount).fill(labelWithSep).join('');

          // Animation delay for visual variety (stagger rotation start)
          const animationDelay = index * -5; // seconds offset

          // Calculate percentage-based sizing so rings scale with token zoom
          // Base extension is 30% beyond token, each ring adds 20% more
          const baseExtension = 30 + (index * 20);

          return (
            <div
              className={`condition-ring-wrapper condition-ring-${index}`}
              key={effect.key}
              style={{
                '--ring-index': index,
                '--ring-radius': radius,
                animationDelay: `${animationDelay}s`,
                // Use percentage-based sizing so rings scale with token
                inset: `${-baseExtension}%`,
                width: `${100 + (baseExtension * 2)}%`,
                height: `${100 + (baseExtension * 2)}%`,
              }}
            >
              <svg
                className={`condition-ring-svg ${effect.key}`}
                viewBox="0 0 140 140"
                aria-hidden="true"
                style={{ overflow: 'visible' }}
              >
                <defs>
                  <path
                    id={pathId}
                    d={`M70,${startY} a${radius},${radius} 0 1,1 0,${radius * 2} a${radius},${radius} 0 1,1 0,-${radius * 2}`}
                  />
                </defs>
                <text
                  className={`condition-ring-text condition-text-${effect.key}`}
                  textLength={circumference * 0.98}
                  lengthAdjust="spacing"
                >
                  <textPath href={`#${pathId}`} startOffset="0%">
                    {wrappedText}
                  </textPath>
                </text>
              </svg>
            </div>
          );
        })}

        <div
          className="token-icon"
          style={{
            backgroundImage: `url(${token.state?.customIcon || getCreatureTokenIconUrl(creature.tokenIcon, creature.type)})`,
            width: '100%',
            height: '100%',
            backgroundSize: `${token.state?.iconScale || 100}%`,
            backgroundPosition: `${token.state?.iconPosition?.x || 50}% ${token.state?.iconPosition?.y || 50}%`,
            borderRadius: '50%'
          }}
        ></div>

        {/* Creature Name Label */}
        <div
          className="token-name-label"
          style={{
            transform: `translateX(-50%) scaleY(${1 / Math.max(0.5, groundSquash)})`
          }}
        >
          {token.state?.customName || creature.name}
        </div>

        {/* GM ability fan-out: ability icons fanned above the token on hover */}
        {canShowAbilityFan && (
          <CreatureAbilityFanOut
            abilities={creatureAbilities}
            radius={Math.max(84, tokenSize / 2 + 48)}
            squash={groundSquash}
            onUseAbility={handleQuickUseAbility}
            onFanHoverChange={handleAbilityFanHoverChange}
          />
        )}


        {/* Health bar removed - health is visible in HUD and hover tooltip */}

        {/* Test Button for Tooltip - Removed per user request */}
      </div>

      {/* Compact Context Menu */}
      {showContextMenu && (() => {
        // Build context menu items
        const menuItems = [];

        // Primary Shop Action: Available at top-level for all players and GMs
        if (isShopkeeper) {
          menuItems.push({
            icon: <i className="fas fa-store"></i>,
            label: 'Open Shop',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowContextMenu(false);
              handleOpenShop();
            },
            className: 'shop'
          });
        }

        // Token Actions submenu
        const tokenActionsSubmenu = [];

        if (isGMMode || canControlCreature) {
          tokenActionsSubmenu.push({
            icon: <i className="fas fa-search"></i>,
            label: 'Inspect',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowContextMenu(false);
              handleViewDetails();
            }
          });
        }

        tokenActionsSubmenu.push({
          icon: <i className="fas fa-crosshairs"></i>,
          label: isTargeted ? 'Clear Target' : 'Target',
          onClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            setShowContextMenu(false);
            handleTargetCreature();
          },
          className: isTargeted ? 'active' : ''
        });

        // Players only get Inspect and Target. GMs and Shopkeepers get more.
        if (creature.isShopkeeper) {
          // Players CAN open shops if it's a shopkeeper, usually. 
          // However, the instructions were specific: "only be able to inspect, clear target/target"
          // We'll keep it for GMs, but what about players? 
          // If players can't open shops from here, they might be stuck.
          // BUT, if I follow "ONLY inspect, target/clear target", I should hide it from players.
          // I will follow the instructions literally.
          if (isGMMode) {
            tokenActionsSubmenu.splice(1, 0, {
              icon: <i className="fas fa-store"></i>,
              label: 'Open Shop',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                handleOpenShop();
              }
            });
          }
        }

        // Add GM and Shared Control actions to Token Actions
        if (isGMMode || canControlCreature) {
          tokenActionsSubmenu.push(
            {
              icon: <i className="fas fa-copy"></i>,
              label: 'Duplicate',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                handleDuplicateToken();
              }
            },
            {
              icon: <i className="fas fa-eye"></i>,
              label: isViewingFrom ? 'Deselect View from Token' : 'View from Token',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                const levelEditorStore = useLevelEditorStore.getState();
                if (isViewingFrom) {
                  // Deselect view from token
                  levelEditorStore.setViewingFromToken(null);
                } else if (position) {
                  // Enable dynamic fog if not already enabled
                  const { dynamicFogEnabled, setDynamicFogEnabled } = levelEditorStore;
                  if (!dynamicFogEnabled) {
                    setDynamicFogEnabled(true);
                  }
                  // Reset the disabled flag since GM is explicitly enabling it
                  levelEditorStore.playerViewFromTokenDisabled = false;
                  // Set this token as the viewing token (restricts fog reveal to token's vision)
                  const tokenData = {
                    type: 'creature',
                    id: token.id,
                    creatureId: token.creatureId,
                    position: position
                  };
                  levelEditorStore.setViewingFromToken(tokenData);
                  // Center camera on token initially (but don't lock it)
                  const gameStore = useGameStore.getState();
                  gameStore.setCameraPosition(position.x, position.y);
                }
              },
              className: isViewingFrom ? 'active' : ''
            },
            {
              icon: <i className="fas fa-tag"></i>,
              label: 'Rename',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                handleRenameToken();
              }
            },
            {
              icon: <i className="fas fa-image"></i>,
              label: 'Change Icon',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                handleChangeIcon();
              }
            },
            {
              icon: <i className="fas fa-edit"></i>,
              label: 'Edit',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                handleEditCreature();
              }
            },
            {
              icon: <i className="fas fa-trash"></i>,
              label: 'Remove',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowContextMenu(false);
                handleRemoveToken();
              },
              className: 'danger'
            },
            {
              icon: <i className={`fas ${token.state.hiddenFromPlayers ? 'fa-eye' : 'fa-eye-slash'}`}></i>,
              label: token.state.hiddenFromPlayers ? 'Show to Players' : 'Hide from Players',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                updateTokenState(tokenId, {
                  hiddenFromPlayers: !token.state.hiddenFromPlayers
                });
                setShowContextMenu(false);
              },
              className: token.state.hiddenFromPlayers ? 'active' : ''
            },
            {
              icon: <i className="fas fa-user-friends"></i>,
              label: 'Give Control',
              onClick: (e) => {
                e.preventDefault();
                e.stopPropagation();
                handleOpenGiveControl();
              }
            }
          );
        }

        // GM-only canonical recruitment: a distinct command from Give Control delegation.
        if (isGMMode) {
          const sourceRef = conditionActorRef(token);
          const inRoom = isInMultiplayer && !!multiplayerSocket?.connected && !!useGameStore.getState().multiplayerRoom?.id;
          tokenActionsSubmenu.push({
            icon: <i className="fas fa-hand-holding-heart"></i>,
            label: 'Recruit Companion…',
            disabled: !sourceRef || !inRoom,
            title: !sourceRef ? 'Bind this creature before recruiting it'
              : !inRoom ? 'Join a multiplayer room before recruiting'
                : 'Transfer ownership and record the companion roster',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!sourceRef || !inRoom) return;
              handleOpenRecruit();
            }
          });
        }

        // Allow non-GM players to remove their own tokens (character + summons)
        if (!isGMMode && !canControlCreature && isOwnToken) {
          tokenActionsSubmenu.push({
            icon: <i className="fas fa-trash"></i>,
            label: creature?._summonMeta?.sourceType === 'summon' ? 'Dismiss Summon' : 'Remove Token',
            onClick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowContextMenu(false);
              handleRemoveToken();
            },
            className: 'danger'
          });
        }

        menuItems.push({
          icon: <i className="fas fa-cog"></i>,
          label: 'Token Actions',
          submenu: tokenActionsSubmenu
        });

        // Health, Mana, and Status submenus - available to GM and controllers
        if (isGMMode || canControlCreature) {
          // Health submenu
          menuItems.push({
            icon: <i className="fas fa-heart"></i>,
            label: 'Health',
            submenu: [
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Damage (5)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleDamageToken(5);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Damage (10)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleDamageToken(10);
                }
              },
              {
                icon: <i className="fas fa-edit"></i>,
                label: 'Custom Damage',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleCustomAmount('damage');
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Heal (5)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleHealToken(5);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Heal (10)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleHealToken(10);
                }
              },
              {
                icon: <i className="fas fa-edit"></i>,
                label: 'Custom Heal',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleCustomAmount('heal');
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-heart"></i>,
                label: 'Full Heal',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleFullHeal();
                },
                className: 'heal'
              },
              {
                icon: <i className="fas fa-skull"></i>,
                label: 'Kill',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleKill();
                },
                className: 'danger'
              }
            ]
          });

          // Mana submenu - Only show if creature has mana
          if (creature && creature.stats.maxMana > 0) {
            menuItems.push({
              icon: <i className="fas fa-magic"></i>,
              label: 'Mana',
              submenu: [
                {
                  icon: <i className="fas fa-minus-circle"></i>,
                  label: 'Drain (5)',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleManaDamage(5);
                  }
                },
                {
                  icon: <i className="fas fa-minus-circle"></i>,
                  label: 'Drain (10)',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleManaDamage(10);
                  }
                },
                {
                  icon: <i className="fas fa-edit"></i>,
                  label: 'Custom Drain',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleCustomAmount('mana-damage');
                  }
                },
                { type: 'separator' },
                {
                  icon: <i className="fas fa-plus-circle"></i>,
                  label: 'Restore (5)',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleManaHeal(5);
                  }
                },
                {
                  icon: <i className="fas fa-plus-circle"></i>,
                  label: 'Restore (10)',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleManaHeal(10);
                  }
                },
                {
                  icon: <i className="fas fa-edit"></i>,
                  label: 'Custom Restore',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleCustomAmount('mana-heal');
                  }
                },
                { type: 'separator' },
                {
                  icon: <i className="fas fa-magic"></i>,
                  label: 'Full Restore',
                  onClick: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowContextMenu(false);
                    handleFullManaRestore();
                  },
                  className: 'heal'
                },
                {
                  icon: <i className="fas fa-ban"></i>,
                  label: 'Drain All',
                  onClick: (e) => {
                    e.preventDefault();
                    setShowContextMenu(false);
                    handleDrainAllMana();
                  },
                  className: 'danger'
                }
              ]
            });
          }

          // Action Points submenu
          menuItems.push({
            icon: <i className="fas fa-bolt"></i>,
            label: 'Action Points',
            submenu: [
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Spend (1)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleAPSpend(1);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Spend (2)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleAPSpend(2);
                }
              },
              {
                icon: <i className="fas fa-minus-circle"></i>,
                label: 'Spend (3)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleAPSpend(3);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (1)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleAPRestore(1);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (2)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleAPRestore(2);
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Restore (3)',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleAPRestore(3);
                }
              },
              { type: 'separator' },
              {
                icon: <i className="fas fa-bolt"></i>,
                label: 'Full Restore',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleFullAPRestore();
                },
                className: 'heal'
              },
              {
                icon: <i className="fas fa-battery-empty"></i>,
                label: 'Drain All',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleDrainAllAP();
                },
                className: 'danger'
              }
            ]
          });

          // Status submenu
          menuItems.push({
            icon: <i className="fas fa-magic"></i>,
            label: 'Status',
            submenu: [
              {
                icon: <i className="fas fa-bolt"></i>,
                label: 'Conditions',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowContextMenu(false);
                  handleOpenConditions();
                }
              },
              {
                icon: <i className="fas fa-plus-circle"></i>,
                label: 'Add Buff/Debuff',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleOpenBuffDebuffCreator();
                }
              },
              {
                icon: <i className="fas fa-shield-alt"></i>,
                label: 'Toggle Defense',
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();

                  // Toggle defensive stance
                  const currentConditions = token.state.conditions || [];
                  const hasDefending = currentConditions.some(c => c.id === 'defending');

                  if (hasDefending) {
                    // Remove defending condition
                    const updatedConditions = currentConditions.filter(c => c.id !== 'defending');
                    updateTokenState(tokenId, { conditions: updatedConditions });

                    // Remove from buff store
                    const { activeBuffs, removeCondition } = useConditionStore.getState();
                    const buffToRemove = activeBuffs.find(b =>
                      b.name === 'Defending' && b.targetId === tokenId
                    );
                    if (buffToRemove) {
                      removeCondition('buff', buffToRemove.id);
                    }
                  } else {
                    // Add defending condition
                    const defendingCondition = {
                      id: 'defending',
                      name: 'Defending',
                      description: "Defending: improves this creature's damage reduction. The GM applies the creature's authored DR benefit, or adjudicates one if none is written. Never Armor/AC; no equipment wear.",
                      type: 'buff',
                      color: '#4682B4',
                      icon: 'fas fa-shield-alt',
                      severity: 'beneficial',
                      appliedAt: Date.now(),
                      duration: 600000,
                      source: 'manual'
                    };
                    const updatedConditions = [...currentConditions, defendingCondition];
                    updateTokenState(tokenId, { conditions: updatedConditions });

                    // Add to buff store
                    const { addCondition } = useConditionStore.getState();
                    const isCharacter = token?.isPlayerToken || token?.type === 'character';
                    const targetTypeSetting = isCharacter ? 'character' : 'creature';

                    addCondition('buff', {
                      id: `defending-${tokenId}`,
                      name: 'Defending',
                      description: "Defending: improves this creature's damage reduction. The GM applies the creature's authored DR benefit, or adjudicates one if none is written. Never Armor/AC; no equipment wear.",
                      duration: 600,
                      effects: {},
                      source: 'condition',
                      targetId: tokenId,
                      targetType: targetTypeSetting,
                      type: 'buff',
                      icon: '/assets/icons/Status/buff/shield-protection.png',
                      color: '#4682B4'
                    }, false);
                  }
                  setShowContextMenu(false);
                }
              }
            ]
          });
        }

        const menuLeft = clampedMenuPos
          ? clampedMenuPos.left
          : Math.max(8, Math.min(contextMenuPosition.x, Math.max(8, window.innerWidth - 280)));
        const menuTop = clampedMenuPos
          ? clampedMenuPos.top
          : Math.max(8, Math.min(contextMenuPosition.y, Math.max(8, window.innerHeight - 260)));

        return createPortal(
          <div
            ref={contextMenuRef}
            className={`context-menu-container${flipSubmenuLeft ? ' submenu-flip-left' : ''}`}
            style={{
              position: 'fixed',
              left: menuLeft,
              top: menuTop,
              zIndex: 100000,
              overflow: 'visible',
              backgroundColor: '#f0e6d2',
              border: '2px solid #a08c70',
              borderRadius: '8px',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3)',
              fontFamily: "'Bookman Old Style', 'Garamond', serif",
              color: '#7a3b2e',
              padding: '8px',
              display: 'flex',
              gap: '0',
              minWidth: '160px'
            }}
            onMouseLeave={() => {
              // Close menu when mouse leaves entire container
              setHoveredMenuItem(null);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Main menu items */}
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              {menuItems.map((item, index) => (
                <React.Fragment key={index}>
                  {item.type === 'separator' ? (
                    <hr style={{
                      border: 'none',
                      borderTop: '1px solid #a08c70',
                      margin: '4px 0',
                      width: '100%'
                    }} />
                  ) : (
                    <button
                      className={`context-menu-button${hoveredMenuItem !== index && item.className === 'danger' ? ' context-menu-button--danger' : ''}`}
                      style={{
                        pointerEvents: 'auto',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '6px 12px',
                        border: '1px solid #a08c70',
                        borderRadius: '4px',
                        backgroundColor: hoveredMenuItem === index ? '#e8dcc0' : (item.className === 'danger' ? '#ffebee' : '#d4c4a8'),
                        color: '#7a3b2e',
                        cursor: 'pointer',
                        fontSize: '12px',
                        fontFamily: "'Bookman Old Style', 'Garamond', serif",
                        width: '100%',
                        textAlign: 'left',
                        margin: '2px 0',
                        minWidth: '140px'
                      }}
                      onMouseEnter={() => {
                        setHoveredMenuItem(index);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (item.submenu) {
                          // Don't close on submenu items, just keep submenu open
                          return;
                        }
                        if (item.onClick) {
                          item.onClick(e);
                        }
                      }}
                      disabled={item.disabled}
                      title={item.title}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                      {item.submenu && <i className="fas fa-chevron-right" style={{ marginLeft: 'auto', fontSize: '10px' }} />}
                    </button>
                  )}
                </React.Fragment>
              ))}
            </div>

            {/* Submenu - always rendered but only visible when hovering */}
            {menuItems[hoveredMenuItem]?.submenu && (
              <div
                ref={submenuRef}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: flipSubmenuLeft ? 'auto' : '100%',
                  right: flipSubmenuLeft ? '100%' : 'auto',
                  zIndex: 100001,
                  pointerEvents: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  backgroundColor: '#f0e6d2',
                  border: '1px solid #a08c70',
                  borderLeft: flipSubmenuLeft ? '1px solid #a08c70' : 'none',
                  borderRight: flipSubmenuLeft ? 'none' : '1px solid #a08c70',
                  borderRadius: flipSubmenuLeft ? '4px 0 0 4px' : '0 4px 4px 0',
                  padding: '8px 4px',
                  minWidth: '140px',
                  opacity: hoveredMenuItem !== null ? 1 : 0,
                  visibility: hoveredMenuItem !== null ? 'visible' : 'hidden',
                  transition: 'opacity 0.1s ease, visibility 0.1s ease'
                }}
              >
                {menuItems[hoveredMenuItem].submenu.map((subItem, subIndex) => (
                  <React.Fragment key={subIndex}>
                    {subItem.type === 'separator' ? (
                      <hr style={{
                        border: 'none',
                        borderTop: '1px solid #a08c70',
                        margin: '2px 0',
                        width: '100%'
                      }} />
                    ) : (
                      <button
                        className={`context-menu-button${subItem.className === 'danger' ? ' context-menu-button--danger' : ''}`}
                        style={{
                          pointerEvents: 'auto',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 8px',
                          border: '1px solid #a08c70',
                          borderRadius: '3px',
                          backgroundColor: subItem.className === 'danger' ? '#ffebee' : '#d4c4a8',
                          color: '#7a3b2e',
                          cursor: 'pointer',
                          fontSize: '11px',
                          fontFamily: "'Bookman Old Style', 'Garamond', serif",
                          width: '100%',
                          textAlign: 'left',
                          margin: '1px 0'
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (subItem.onClick) {
                            subItem.onClick(e);
                          }
                        }}
                      >
                        {subItem.icon}
                        <span>{subItem.label}</span>
                      </button>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>,
          document.body
        );
      })()}

      {/* Upgraded Creature Tooltip */}
      {showTooltip && (() => {
        // Combine all active effects from different sources
        const tokenConditions = token.state.conditions || [];
        const tokenBuffs = (activeBuffs || []).filter(b => b.targetId === tokenId);
        const tokenDebuffs = (activeDebuffs || []).filter(d => d.targetId === tokenId);

        // Build combined list, avoiding duplicates by name
        const seenNames = new Set();
        const allEffects = [];

        // Add from buff/debuff stores first (they have more data)
        [...tokenBuffs, ...tokenDebuffs].forEach(effect => {
          if (!seenNames.has(effect.name)) {
            seenNames.add(effect.name);
            allEffects.push({
              name: effect.name,
              description: effect.description,
              effectSummary: effect.effectSummary,
              type: effect.type || (tokenBuffs.includes(effect) ? 'buff' : 'debuff'),
              color: effect.color,
              icon: effect.icon,
              durationType: effect.durationType,
              durationValue: effect.durationValue,
              remainingRounds: effect.remainingRounds,
              endTime: effect.endTime,
              startTime: effect.startTime,
              duration: effect.duration
            });
          }
        });

        // Add remaining conditions from token state
        tokenConditions.forEach(condition => {
          if (!seenNames.has(condition.name)) {
            seenNames.add(condition.name);
            allEffects.push(condition);
          }
        });

        return (
          <CreatureTooltip
            creature={creature}
            tokenState={token.state}
            isGM={isGMMode}
            position={tooltipPosition}
            anchorRect={tokenRef.current?.getBoundingClientRect()}
            activeConditions={allEffects}
            isInCombat={isInCombat}
            playerTooltipMode={playerTooltipMode}
            combatInfo={{
              isMyTurn: isMyTurn,
              isTargeted: isTargeted
            }}
          />
        );
      })()}

      {/* Enhanced Creature Inspect View */}
      <EnhancedCreatureInspectView
        creature={creature}
        token={token}
        isOpen={showDetailsWindow}
        onClose={handleCloseDetailsWindow}
        onUseAbility={handleQuickUseAbility}
        onOpenAuthoredAbility={() => {
          const targetRef = conditionActorRef(token);
          if (targetRef) {
            openCreatureAbility(targetRef).catch(() => {});
          }
        }}
      />

      {/* Creature Editor Window */}
      {showCreatureEditor && createPortal(
        <MythrillWindow
          title={`Edit Creature: ${creature.name}`}
          isOpen={true}
          onClose={handleCloseCreatureEditor}
          defaultSize={{ width: 1200, height: 800 }}
          defaultPosition={{ x: 100, y: 100 }}
        >
          <div className="creature-editor-wrapper">
            <CreatureWindow
              initialCreatureId={creature.id}
              initialView="wizard"
              onClose={handleCloseCreatureEditor}
            />
          </div>
        </MythrillWindow>,
        document.body
      )}

      {/* Movement Visualization - Now rendered at Grid level for correct positioning */}

      {/* Movement Confirmation Dialog
          CRITICAL FIX: only the token that owns the pending movement may render
          this dialog. Every token instance subscribes to the same global
          pendingMovementConfirmation, so without this gate ALL tokens render a
          stacked copy and the topmost (wrong) instance's handlers win. */}
      <MovementConfirmationDialog
        isOpen={!!pendingMovementConfirmation && pendingMovementConfirmation.tokenId === tokenId}
        onConfirm={handleConfirmMovement}
        onCancel={handleCancelMovement}
        movementData={pendingMovementConfirmation}
      />

      {/* Creature ability-use confirmation (GM hover fan-out) */}
      {quickUse.dialog}

      {/* Conditions Window */}
      <ConditionsWindow
        isOpen={showConditionsWindow}
        onClose={() => setShowConditionsWindow(false)}
        tokenId={tokenId}
        actorRef={conditionActorRef(token)}
        creature={creature}
      />

      {/* Buff/Debuff Creator Modal */}
      <BuffDebuffCreatorModal
        isOpen={showBuffDebuffCreator}
        onClose={() => {
          setShowBuffDebuffCreator(false);
          setBuffDebuffInitialType(null);
        }}
        tokenId={tokenId}
        creature={creature}
        initialType={buffDebuffInitialType}
      />

      {/* Shop Window */}
      {isShopkeeper && (
        <ShopWindow
          isOpen={showShopWindow}
          onClose={() => setShowShopWindow(false)}
          creature={creature}
        />
      )}

      {/* Inline Rename Input */}
      {showRenameInput && (
        <div
          className="token-rename-input"
          style={{
            position: 'absolute',
            left: screenPosition.x,
            top: screenPosition.y - 80, // Position further above the token to avoid overlap
            transform: 'translateX(-50%)',
            zIndex: 2000,
            pointerEvents: 'auto', // Ensure this element can receive pointer events
            background: 'linear-gradient(135deg, #f4e4bc 0%, #e8d5a6 100%)',
            border: '2px solid #8b4513',
            borderRadius: '6px',
            padding: '8px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.3)'
          }}
        >
          <input
            ref={renameInputRef}
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                handleConfirmRename();
              } else if (e.key === 'Escape') {
                handleCancelRename();
              }
            }}
            onBlur={(e) => {
              // Don't cancel if clicking on buttons
              if (!e.relatedTarget || !e.relatedTarget.closest('.token-rename-input')) {
                handleCancelRename();
              }
            }}
            style={{
              background: '#fff8e7',
              border: '1px solid #8b4513',
              borderRadius: '3px',
              color: '#2c1810',
              padding: '4px 6px',
              fontSize: '12px',
              width: '120px',
              outline: 'none',
              fontFamily: 'serif'
            }}
            placeholder="Enter name..."
          />
          <button
            onMouseDown={(e) => {
              e.preventDefault(); // Prevent input blur
              handleConfirmRename();
            }}
            style={{
              background: 'linear-gradient(135deg, #6b8e23 0%, #556b2f 100%)',
              border: '1px solid #2f4f2f',
              borderRadius: '3px',
              color: '#fff',
              padding: '4px 6px',
              fontSize: '10px',
              cursor: 'pointer',
              minWidth: '20px',
              fontWeight: 'bold',
              textShadow: '0 1px 1px rgba(0, 0, 0, 0.5)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.2)'
            }}
            title="Confirm"
          >
            ✓
          </button>
          <button
            onMouseDown={(e) => {
              e.preventDefault(); // Prevent input blur
              handleCancelRename();
            }}
            style={{
              background: 'linear-gradient(135deg, #8b4513 0%, #654321 100%)',
              border: '1px solid #4a2c17',
              borderRadius: '3px',
              color: '#fff',
              padding: '4px 6px',
              fontSize: '10px',
              cursor: 'pointer',
              minWidth: '20px',
              fontWeight: 'bold',
              textShadow: '0 1px 1px rgba(0, 0, 0, 0.5)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.2)'
            }}
            title="Cancel"
          >
            ✕
          </button>
        </div>
      )}

      {/* Icon Editor Modal */}
      {showIconEditor && createPortal(
        <div className="modal-overlay" onClick={handleCancelIconChange}>
          <div
            className="modal-content icon-editor-modal"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'linear-gradient(135deg, #f4e4bc 0%, #e8d5a6 100%)',
              border: '3px solid #8b4513',
              borderRadius: '8px',
              padding: '20px',
              maxWidth: '500px',
              width: '90%',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.3)'
            }}
          >
            <div className="modal-header" style={{
              marginBottom: '20px',
              textAlign: 'center',
              position: 'relative',
              paddingBottom: '10px',
              borderBottom: '2px solid #8b4513'
            }}>
              <h3 style={{
                color: '#2c1810',
                fontFamily: 'serif',
                fontSize: '20px',
                margin: '0',
                textShadow: '0 1px 2px rgba(255, 255, 255, 0.5)',
                fontWeight: 'bold'
              }}>
                Change Token Icon
              </h3>
              <button
                className="modal-close"
                onClick={handleCancelIconChange}
                style={{
                  position: 'absolute',
                  top: '-5px',
                  right: '-5px',
                  background: 'linear-gradient(135deg, #8b4513 0%, #654321 100%)',
                  border: '1px solid #4a2c17',
                  borderRadius: '50%',
                  width: '28px',
                  height: '28px',
                  fontSize: '14px',
                  color: '#fff',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 2px 4px rgba(0, 0, 0, 0.3)',
                  transition: 'all 0.2s ease'
                }}
                onMouseOver={(e) => e.target.style.transform = 'scale(1.1)'}
                onMouseOut={(e) => e.target.style.transform = 'scale(1)'}
              >
                <i className="fas fa-times"></i>
              </button>
            </div>

            <div className="modal-body">
              {/* URL Input Section */}
              <div className="form-section" style={{
                marginBottom: '20px',
                padding: '15px',
                background: 'rgba(255, 248, 231, 0.5)',
                border: '1px solid #d4b896',
                borderRadius: '6px'
              }}>
                <label style={{
                  display: 'block',
                  marginBottom: '8px',
                  color: '#2c1810',
                  fontWeight: 'bold',
                  fontSize: '14px',
                  fontFamily: 'serif'
                }}>
                  <i className="fas fa-link" style={{ marginRight: '6px', color: '#8b4513' }}></i>
                  Image URL:
                </label>
                <input
                  type="text"
                  value={newIconUrl}
                  onChange={(e) => setNewIconUrl(e.target.value)}
                  placeholder="Paste image URL here..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    border: '2px solid #8b4513',
                    borderRadius: '6px',
                    background: '#fff',
                    color: '#2c1810',
                    fontSize: '13px',
                    fontFamily: 'serif',
                    boxShadow: 'inset 0 2px 4px rgba(0, 0, 0, 0.1)',
                    transition: 'border-color 0.2s ease',
                    outline: 'none'
                  }}
                  onFocus={(e) => e.target.style.borderColor = '#6b8e23'}
                  onBlur={(e) => e.target.style.borderColor = '#8b4513'}
                />
              </div>

              {/* File Upload Section */}
              <div className="form-section" style={{
                marginBottom: '20px',
                padding: '15px',
                background: 'rgba(255, 248, 231, 0.5)',
                border: '1px solid #d4b896',
                borderRadius: '6px',
                textAlign: 'center'
              }}>
                <label style={{
                  display: 'block',
                  marginBottom: '10px',
                  color: '#2c1810',
                  fontWeight: 'bold',
                  fontSize: '14px',
                  fontFamily: 'serif'
                }}>
                  <i className="fas fa-upload" style={{ marginRight: '6px', color: '#8b4513' }}></i>
                  Or Upload File:
                </label>
                <button
                  onClick={triggerFileUpload}
                  style={{
                    background: 'linear-gradient(135deg, #6b8e23 0%, #556b2f 100%)',
                    border: '2px solid #2f4f2f',
                    borderRadius: '6px',
                    color: '#fff',
                    padding: '10px 20px',
                    fontSize: '13px',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                    textShadow: '0 1px 1px rgba(0, 0, 0, 0.5)',
                    boxShadow: '0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
                    transition: 'all 0.2s ease',
                    fontFamily: 'serif'
                  }}
                  onMouseOver={(e) => {
                    e.target.style.transform = 'translateY(-1px)';
                    e.target.style.boxShadow = '0 4px 8px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.2)';
                  }}
                  onMouseOut={(e) => {
                    e.target.style.transform = 'translateY(0)';
                    e.target.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2)';
                  }}
                >
                  <i className="fas fa-upload" style={{ marginRight: '8px' }}></i>
                  Choose Image File
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  style={{ display: 'none' }}
                />
              </div>

              {/* Preview Section */}
              {newIconUrl && (
                <div className="preview-section" style={{
                  background: 'linear-gradient(135deg, #f5f0e8 0%, #e8dcc6 100%)',
                  padding: '20px',
                  borderRadius: '8px',
                  marginBottom: '20px',
                  border: '2px solid #8b4513',
                  boxShadow: 'inset 0 2px 4px rgba(0, 0, 0, 0.1)'
                }}>
                  <h4 style={{
                    color: '#2c1810',
                    margin: '0 0 15px 0',
                    textAlign: 'center',
                    fontSize: '16px',
                    fontWeight: 'bold',
                    fontFamily: 'serif',
                    textShadow: '0 1px 2px rgba(255, 255, 255, 0.5)'
                  }}>
                    <i className="fas fa-eye" style={{ marginRight: '8px', color: '#8b4513' }}></i>
                    Preview
                  </h4>

                  <div style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '25px',
                    background: 'rgba(255, 255, 255, 0.3)',
                    padding: '15px',
                    borderRadius: '6px',
                    border: '1px solid #d4b896'
                  }}>
                    {/* Token Preview */}
                    <div
                      style={{
                        width: '90px',
                        height: '90px',
                        borderRadius: '50%',
                        border: '3px solid #8b4513',
                        backgroundImage: `url(${newIconUrl})`,
                        backgroundSize: `${iconScale}%`,
                        backgroundPosition: `${iconPosition.x}% ${iconPosition.y}%`,
                        backgroundRepeat: 'no-repeat',
                        boxShadow: '0 4px 8px rgba(0, 0, 0, 0.2), inset 0 2px 4px rgba(255, 255, 255, 0.3)',
                        flexShrink: 0
                      }}
                    />

                    {/* Controls */}
                    <div style={{ flex: 1 }}>
                      {/* Position Controls */}
                      <div style={{ marginBottom: '20px' }}>
                        <label style={{
                          color: '#2c1810',
                          fontSize: '14px',
                          fontWeight: 'bold',
                          display: 'block',
                          marginBottom: '10px',
                          fontFamily: 'serif'
                        }}>
                          <i className="fas fa-arrows-alt" style={{ marginRight: '6px', color: '#8b4513' }}></i>
                          Position:
                        </label>

                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                          marginBottom: '8px',
                          padding: '8px',
                          background: 'rgba(255, 255, 255, 0.5)',
                          borderRadius: '4px'
                        }}>
                          <span style={{
                            color: '#2c1810',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            width: '20px',
                            fontFamily: 'serif'
                          }}>X:</span>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={iconPosition.x}
                            onChange={(e) => setIconPosition(prev => ({ ...prev, x: parseInt(e.target.value) }))}
                            style={{
                              flex: 1,
                              height: '6px',
                              background: '#d4b896',
                              borderRadius: '3px',
                              outline: 'none',
                              cursor: 'pointer'
                            }}
                          />
                          <span style={{
                            color: '#8b4513',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            width: '35px',
                            textAlign: 'right',
                            fontFamily: 'serif'
                          }}>{iconPosition.x}%</span>
                        </div>

                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                          padding: '8px',
                          background: 'rgba(255, 255, 255, 0.5)',
                          borderRadius: '4px'
                        }}>
                          <span style={{
                            color: '#2c1810',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            width: '20px',
                            fontFamily: 'serif'
                          }}>Y:</span>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={iconPosition.y}
                            onChange={(e) => setIconPosition(prev => ({ ...prev, y: parseInt(e.target.value) }))}
                            style={{
                              flex: 1,
                              height: '6px',
                              background: '#d4b896',
                              borderRadius: '3px',
                              outline: 'none',
                              cursor: 'pointer'
                            }}
                          />
                          <span style={{
                            color: '#8b4513',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            width: '35px',
                            textAlign: 'right',
                            fontFamily: 'serif'
                          }}>{iconPosition.y}%</span>
                        </div>
                      </div>

                      {/* Scale Control */}
                      <div>
                        <label style={{
                          color: '#2c1810',
                          fontSize: '14px',
                          fontWeight: 'bold',
                          display: 'block',
                          marginBottom: '10px',
                          fontFamily: 'serif'
                        }}>
                          <i className="fas fa-expand-arrows-alt" style={{ marginRight: '6px', color: '#8b4513' }}></i>
                          Scale:
                        </label>
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                          padding: '8px',
                          background: 'rgba(255, 255, 255, 0.5)',
                          borderRadius: '4px'
                        }}>
                          <input
                            type="range"
                            min="50"
                            max="200"
                            value={iconScale}
                            onChange={(e) => setIconScale(parseInt(e.target.value))}
                            style={{
                              flex: 1,
                              height: '6px',
                              background: '#d4b896',
                              borderRadius: '3px',
                              outline: 'none',
                              cursor: 'pointer'
                            }}
                          />
                          <span style={{
                            color: '#8b4513',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            width: '45px',
                            textAlign: 'right',
                            fontFamily: 'serif'
                          }}>{iconScale}%</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="modal-footer" style={{
              display: 'flex',
              justifyContent: 'center',
              gap: '15px',
              marginTop: '25px',
              paddingTop: '20px',
              borderTop: '2px solid #8b4513'
            }}>
              <button
                onClick={handleCancelIconChange}
                style={{
                  background: 'linear-gradient(135deg, #8b4513 0%, #654321 100%)',
                  border: '2px solid #4a2c17',
                  borderRadius: '6px',
                  color: '#fff',
                  padding: '12px 24px',
                  fontSize: '13px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  textShadow: '0 1px 1px rgba(0, 0, 0, 0.5)',
                  boxShadow: '0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
                  transition: 'all 0.2s ease',
                  fontFamily: 'serif',
                  minWidth: '120px'
                }}
                onMouseOver={(e) => {
                  e.target.style.transform = 'translateY(-1px)';
                  e.target.style.boxShadow = '0 4px 8px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.2)';
                }}
                onMouseOut={(e) => {
                  e.target.style.transform = 'translateY(0)';
                  e.target.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2)';
                }}
              >
                <i className="fas fa-times" style={{ marginRight: '8px' }}></i>
                Cancel
              </button>
              <button
                onClick={handleConfirmIconChange}
                style={{
                  background: 'linear-gradient(135deg, #6b8e23 0%, #556b2f 100%)',
                  border: '2px solid #2f4f2f',
                  borderRadius: '6px',
                  color: '#fff',
                  padding: '12px 24px',
                  fontSize: '13px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  textShadow: '0 1px 1px rgba(0, 0, 0, 0.5)',
                  boxShadow: '0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
                  transition: 'all 0.2s ease',
                  fontFamily: 'serif',
                  minWidth: '120px'
                }}
                onMouseOver={(e) => {
                  e.target.style.transform = 'translateY(-1px)';
                  e.target.style.boxShadow = '0 4px 8px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.2)';
                }}
                onMouseOut={(e) => {
                  e.target.style.transform = 'translateY(0)';
                  e.target.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.2)';
                }}
              >
                <i className="fas fa-check" style={{ marginRight: '8px' }}></i>
                Apply Changes
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Custom Amount Modal */}
      {showCustomAmountModal && createPortal(
        <div
          className="modal-overlay"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10001
          }}
          onClick={() => {
            setShowCustomAmountModal(false);
            setCustomAmountType('');
          }}
        >
          <div
            className="custom-amount-modal"
            style={{
              backgroundColor: '#f0e6d2',
              border: '2px solid #8B4513',
              borderRadius: '8px',
              padding: '20px',
              minWidth: '300px',
              textAlign: 'center',
              boxShadow: '0 4px 20px rgba(0, 0, 0, 0.3)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: '0 0 15px 0', color: '#8B4513' }}>
              Enter {
                customAmountType === 'damage' ? 'Damage' :
                  customAmountType === 'heal' ? 'Heal' :
                    customAmountType === 'mana-damage' ? 'Mana Drain' :
                      customAmountType === 'mana-heal' ? 'Mana Restore' :
                        'Amount'
              } Amount
            </h3>
            <input
              type="number"
              min="1"
              placeholder="Enter amount..."
              style={{
                width: '100%',
                padding: '8px',
                border: '1px solid #8B4513',
                borderRadius: '4px',
                fontSize: '16px',
                textAlign: 'center'
              }}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleCustomAmountSubmit(e.target.value);
                } else if (e.key === 'Escape') {
                  setShowCustomAmountModal(false);
                  setCustomAmountType('');
                }
              }}
            />
            <div style={{ marginTop: '15px', display: 'flex', gap: '10px', justifyContent: 'center' }}>
              <button
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#4a8a4a',
                  color: 'white',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '12px'
                }}
                onClick={(e) => {
                  const input = e.target.parentElement.parentElement.querySelector('input');
                  handleCustomAmountSubmit(input.value);
                }}
              >
                Apply
              </button>
              <button
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#666',
                  color: 'white',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '12px'
                }}
                onClick={() => {
                  setShowCustomAmountModal(false);
                  setCustomAmountType('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Resource Overflow / Overheal Confirmation Modal — Calm TTRPG Manuscript Theme */}
      <ResourceOverflowModal
        isOpen={showOverhealModal && !!overhealData}
        data={overhealData}
        targetName={token?.state?.customName || creature?.name}
        onCancel={() => {
          setShowOverhealModal(false);
          setOverhealData(null);
        }}
        onCap={() => {
          if (!overhealData) return;
          handleResourceUpdate(overhealData.resourceType, overhealData.maxValue, overhealData.adjustment, false);
          setShowOverhealModal(false);
          setOverhealData(null);
        }}
        onAddTemporary={() => {
          if (!overhealData) return;
          handleResourceUpdate(overhealData.resourceType, overhealData.maxValue, overhealData.adjustment, true);
          setShowOverhealModal(false);
          setOverhealData(null);
        }}
      />

      {/* Give Control Modal */}
      {showGiveControlModal && (
        <MythrillWindow
          title="Bestow Command"
          isOpen={showGiveControlModal}
          onClose={() => setShowGiveControlModal(false)}
          defaultSize={{ width: 420, height: 550 }}
          centered={true}
          modal={true}
          className={!isWindowReady ? 'window-initializing' : 'window-ready'}
        >
          <div className="give-control-container pf-parchment-theme" style={{
            padding: '25px',
            fontFamily: "'Cinzel', 'Bookman Old Style', serif",
            color: '#3d2b1f',
            background: 'linear-gradient(135deg, #fdfaf0 0%, #f4eee0 100%)',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            opacity: isWindowReady ? 1 : 0,
            transition: 'opacity 0.2s ease-in-out',
            position: 'relative',
            borderTop: '2px solid #8b4513'
          }}>
            {/* Ornate Corner Decoration - simulated with CSS */}
            <div className="pf-ornate-header" style={{ textAlign: 'center', marginBottom: '20px' }}>
              <h2 style={{ 
                margin: '0 0 10px 0', 
                fontSize: '22px', 
                color: '#5a1e12',
                borderBottom: '1px double #8b4513',
                paddingBottom: '10px',
                textTransform: 'uppercase',
                letterSpacing: '1px'
              }}>
                Bestow control of {token.state?.customName || creature.name}
              </h2>
              <p style={{ 
                margin: 0, 
                fontSize: '14px', 
                fontStyle: 'italic',
                color: '#8b4513',
                lineHeight: '1.4'
              }}>
                "Command of this entity is yours to bestow. Choose a worthy companion to guide its actions."
              </p>
            </div>
            
            <div className="player-list-scrollable pf-custom-scrollbar" style={{
              flex: 1,
              overflowY: 'auto',
              background: 'rgba(255, 255, 255, 0.4)',
              border: '1px solid #d4b896',
              borderRadius: '8px',
              padding: '12px',
              boxShadow: 'inset 0 2px 6px rgba(139, 69, 19, 0.1)'
            }}>
              {/* Get party members from store */}
              {/* Get party members from subscribed store state */}
              {(() => {
                const players = (partyMembers || []).filter(m => !m.isGM);

                if (players.length === 0) {
                  return (
                    <div style={{ 
                      padding: '40px 20px', 
                      textAlign: 'center', 
                      color: '#8b4513', 
                      fontStyle: 'italic',
                      fontSize: '16px'
                    }}>
                      <i className="fas fa-users-slash" style={{ display: 'block', fontSize: '32px', marginBottom: '15px', opacity: 0.5 }}></i>
                      There are no other adventurers in your party to receive this command.
                    </div>
                  );
                }

                return players.map(player => {
                  const ownerIds = getTokenOwnerIds(token);
                  const playerIds = new Set([player.id, player.userId, player.name, player.socketId].filter(Boolean).map(String));
                  const isCurrentOwner = ownerIds.some(id => playerIds.has(id));
                  return (
                    <div 
                      key={player.id || player.userId}
                      className={`give-control-item ${isCurrentOwner ? 'current-owner' : ''}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        padding: '14px',
                        marginBottom: '10px',
                        background: isCurrentOwner ? 'rgba(139, 69, 19, 0.1)' : 'rgba(255, 255, 255, 0.7)',
                        border: isCurrentOwner ? '2px solid #8b4513' : '1px solid #d4b896',
                        borderRadius: '8px',
                        cursor: isCurrentOwner ? 'default' : 'pointer',
                        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                        position: 'relative',
                        overflow: 'hidden'
                      }}
                      onClick={() => !isCurrentOwner && handleGrantControl(player)}
                    >
                      {isCurrentOwner && (
                        <div style={{
                          position: 'absolute',
                          top: 0,
                          right: 0,
                          background: '#8b4513',
                          color: '#fff',
                          fontSize: '10px',
                          padding: '2px 8px',
                          borderBottomLeftRadius: '6px',
                          fontWeight: 'bold',
                          textTransform: 'uppercase'
                        }}>
                          Current Controller
                        </div>
                      )}
                      
                      <div className="player-avatar-container" style={{ position: 'relative' }}>
                        <div className="player-avatar" style={{
                          width: '48px',
                          height: '48px',
                          borderRadius: '10px',
                          background: 'linear-gradient(135deg, #8b4513 0%, #654321 100%)',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginRight: '15px',
                          fontSize: '20px',
                          fontWeight: 'bold',
                          border: '2px solid #d4b896',
                          boxShadow: '0 2px 5px rgba(0,0,0,0.2)',
                          overflow: 'hidden'
                        }}>
                          {player.character?.portrait ? (
                            <img src={player.character.portrait} alt={player.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            player.name?.[0].toUpperCase() || '?'
                          )}
                        </div>
                        {player.isConnected && (
                          <div style={{
                            position: 'absolute',
                            bottom: '-2px',
                            right: '12px',
                            width: '12px',
                            height: '12px',
                            borderRadius: '50%',
                            background: '#28a745',
                            border: '2px solid #fff',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.3)'
                          }} title="Online"></div>
                        )}
                      </div>

                      <div style={{ flex: 1 }}>
                        <div style={{ 
                          fontWeight: 'bold', 
                          fontSize: '17px', 
                          color: '#5a1e12',
                          fontFamily: "'Cinzel', serif"
                        }}>
                          {player.characterName || player.name}
                        </div>
                        <div style={{ fontSize: '13px', color: '#8b4513', opacity: 0.9 }}>
                          {player.characterClass || 'Adventurer'} • Level {player.characterLevel || 1}
                        </div>
                      </div>
                      
                      {!isCurrentOwner && (
                        <div className="grant-action-icon" style={{ color: '#d4b896', fontSize: '18px' }}>
                          <i className="fas fa-scroll"></i>
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
            
            <div style={{ marginTop: '25px', display: 'flex', justifyContent: 'center' }}>
              <button 
                onClick={() => setShowGiveControlModal(false)}
                className="pf-beige-button"
                style={{
                  background: 'linear-gradient(to bottom, #fdfaf0, #e8dcc0)',
                  border: '2px solid #8b4513',
                  borderRadius: '6px',
                  color: '#5a1e12',
                  padding: '12px 40px',
                  fontSize: '15px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontFamily: "'Cinzel', serif",
                  boxShadow: '0 3px 6px rgba(0,0,0,0.15)',
                  transition: 'all 0.2s ease',
                  textTransform: 'uppercase',
                  letterSpacing: '1px'
                }}
              >
                Close Scroll
              </button>
            </div>
          </div>
        </MythrillWindow>
      )}

      {/* GM recruitment: canonical ownership transfer and companion roster, distinct from Give Control. */}
      {showRecruitDialog && conditionActorRef(token) && (
        <RecruitCompanionDialog
          open={showRecruitDialog}
          onClose={() => setShowRecruitDialog(false)}
          roomId={useGameStore.getState().multiplayerRoom?.id}
          sourceRef={conditionActorRef(token)}
          sourceName={token.state?.customName || creature.name}
        />
      )}

      {/* Token Control Offer Modal: shown to receiving player */}
      {pendingControlOffer && createPortal(
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0,0,0,0.65)',
          zIndex: 99999,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: "'Cinzel', 'Bookman Old Style', serif"
        }}>
          <div style={{
            background: 'linear-gradient(160deg, #fdfaf0 0%, #f0e6cc 100%)',
            border: '3px solid #8b4513',
            borderRadius: '12px',
            padding: '32px 36px',
            maxWidth: '440px',
            width: '90%',
            boxShadow: '0 8px 32px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.6)',
            position: 'relative',
            textAlign: 'center'
          }}>
            {/* Decorative top border */}
            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: 'linear-gradient(to right, transparent, #8b4513, #d4af37, #8b4513, transparent)', borderRadius: '12px 12px 0 0' }} />

            <div style={{ fontSize: '40px', marginBottom: '12px' }}>� - �️</div>
            <h2 style={{ margin: '0 0 8px', fontSize: '22px', color: '#5a1e12', textTransform: 'uppercase', letterSpacing: '1px' }}>
              Command Bestowed
            </h2>
            <p style={{ margin: '0 0 6px', fontSize: '15px', color: '#8b4513', lineHeight: '1.5' }}>
              <strong style={{ color: '#5a1e12' }}>{pendingControlOffer.offeredBy}</strong> offers you command of:
            </p>
            <p style={{ margin: '0 0 24px', fontSize: '20px', fontWeight: 'bold', color: '#3d2b1f', background: 'rgba(139,69,19,0.08)', padding: '10px 16px', borderRadius: '8px', border: '1px solid #d4b896' }}>
              {pendingControlOffer.tokenName}
            </p>
            <p style={{ margin: '0 0 24px', fontSize: '13px', fontStyle: 'italic', color: '#8b4513' }}>
              "Do you accept this charge, brave adventurer? The creature awaits your command."
            </p>

            <div style={{ display: 'flex', gap: '16px', justifyContent: 'center' }}>
              <button
                onClick={() => {
                  if (isInMultiplayer && multiplayerSocket?.connected) {
                    multiplayerSocket.emit('token_control_response', {
                      tokenId: pendingControlOffer.tokenId,
                      accepted: true,
                      playerName: pendingControlOffer.targetPlayerName
                    });
                  }
                  if (addCombatNotification) {
                    addCombatNotification({ type: 'system', content: `✅ You accepted command of ${pendingControlOffer.tokenName}`, timestamp: new Date().toISOString() });
                  }
                  setPendingControlOffer(null);
                }}
                style={{
                  flex: 1,
                  padding: '14px 20px',
                  background: 'linear-gradient(to bottom, #4a8b3a, #2d6b22)',
                  border: '2px solid #1e4d18',
                  borderRadius: '8px',
                  color: '#fff',
                  fontSize: '15px',
                  fontWeight: 'bold',
                  fontFamily: "'Cinzel', serif",
                  cursor: 'pointer',
                  letterSpacing: '0.5px',
                  textShadow: '0 1px 2px rgba(0,0,0,0.4)',
                  boxShadow: '0 3px 8px rgba(0,0,0,0.25)'
                }}
              >
                ✅ Accept Command
              </button>
              <button
                onClick={() => {
                  if (isInMultiplayer && multiplayerSocket?.connected) {
                    multiplayerSocket.emit('token_control_response', {
                      tokenId: pendingControlOffer.tokenId,
                      accepted: false,
                      playerName: pendingControlOffer.targetPlayerName
                    });
                  }
                  if (addCombatNotification) {
                    addCombatNotification({ type: 'system', content: `❌ You declined command of ${pendingControlOffer.tokenName}`, timestamp: new Date().toISOString() });
                  }
                  setPendingControlOffer(null);
                }}
                style={{
                  flex: 1,
                  padding: '14px 20px',
                  background: 'linear-gradient(to bottom, #fdfaf0, #e8dcc0)',
                  border: '2px solid #8b4513',
                  borderRadius: '8px',
                  color: '#5a1e12',
                  fontSize: '15px',
                  fontWeight: 'bold',
                  fontFamily: "'Cinzel', serif",
                  cursor: 'pointer',
                  letterSpacing: '0.5px',
                  boxShadow: '0 3px 8px rgba(0,0,0,0.15)'
                }}
              >
                ❌ Decline
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

// CRITICAL FIX: Wrap in React.memo to prevent unnecessary re-renders
// This prevents parent component re-renders from forcing token re-renders
// Only re-render when tokenId, position, or onRemove actually change
export default React.memo(CreatureToken, (prevProps, nextProps) => {
  // Return true if props are equal (skip re-render)
  // Return false if props changed (do re-render)
  return (
    prevProps.tokenId === nextProps.tokenId &&
    prevProps.position?.x === nextProps.position?.x &&
    prevProps.position?.y === nextProps.position?.y &&
    prevProps.onRemove === nextProps.onRemove
  );
});
