import ClassMenuSpells from '../../../../components/hud/ClassMenuSpells';
import React, { useState, useRef, useEffect, useId } from 'react';
import ReactDOM from 'react-dom';
import useChatStore from '../../../../store/chatStore';
import useGameStore from '../../../../store/gameStore';
import useCharacterStore from '../../../../store/characterStore';
import useCommittedRoomResource from '../../../../components/hud/useCommittedRoomResource';
import useAdmittedClassSpells from '../../../../components/hud/useAdmittedClassSpells';
import { routeSpellCast } from '../../../../services/spellConsequenceService';
import '../styles/PlaguebringerResourceBar.css';
import { useResourceBarTooltip } from '../../../../components/hud/useResourceBarTooltip';
import '../../../../styles/unified-context-menu.css';
import ClassTip from '../../../../components/hud/ClassTip';
import { INK, MUTED, PAGE, PAPER, PANEL, RULE, ETCH, BRICK, BRASS, GOOD, mix, inked, washed } from '../../../../components/hud/calmBarPalette';

const SyncPlaguebringerSpellsOnOpen = ({ syncIfStale, enabled }) => {
    useEffect(() => {
        if (enabled) {
            syncIfStale();
        }
    }, [enabled, syncIfStale]);
    return null;
};

const readVirulenceValue = (resource) => {
    if (!resource || typeof resource !== 'object') return 0;
    const raw = resource.virulence !== undefined ? resource.virulence : resource.current;
    const val = raw && typeof raw === 'object' ? raw.current : raw;
    const num = Number(val);
    return Number.isFinite(num) ? Math.max(0, Math.min(100, Math.trunc(num))) : 0;
};

const readAfflictionsValue = (resource) => {
    if (!resource || typeof resource !== 'object') return 0;
    const raw = resource.afflictions ?? resource.activeAfflictions ?? 0;
    const num = Number(raw);
    return Number.isFinite(num) ? Math.max(0, Math.min(10, Math.trunc(num))) : 0;
};

/**
 * Calm 3-Wildcard-Slot SVG strip rendered ONLY inside the portalled Tooltip & Popover.
 * Never rendered inside the non-portal vat bar container (`container.querySelector('text')` stays null).
 */
const PlaguebringerWildcardSlotsSvg = ({ isHidden = false }) => {
    const oliveAccent = '#5e7a2e';
    const oliveInk = inked(oliveAccent, 0.36);
    const brassInk = inked(BRASS, 0.32);
    const label = isHidden
        ? 'Wildcard Slots Concealed — Awaiting PB-Q1..PB-Q4 & N6-CARDS'
        : '3 Wildcard Slots (Retained Aces / Jokers) — Awaiting PB-Q1..PB-Q4 & N6-CARDS';

    return (
        <div className="pb-wildcard-strip" data-pb-wildcard-strip="true" style={{ marginTop: 6 }}>
            <svg
                data-pb-wildcard-slots-svg="true"
                viewBox="0 0 260 44"
                preserveAspectRatio="xMidYMid meet"
                xmlns="http://www.w3.org/2000/svg"
                role="img"
                aria-label={label}
                style={{ display: 'block', width: '100%', height: 'auto' }}
            >
                <title>{label}</title>
                <desc>Three rectangular card sockets representing retained Aces and Jokers. Manual tabletop tracking only; Awaiting PB-Q1..PB-Q4 and N6-CARDS.</desc>
                <rect x="1" y="1" width="258" height="42" rx="3" fill={PAGE} stroke={RULE} strokeWidth="1" />
                {[0, 1, 2].map((idx) => {
                    const x = 10 + idx * 24;
                    return (
                        <g key={idx} data-pb-wildcard-socket={idx + 1}>
                            <rect
                                x={x}
                                y="7"
                                width="19"
                                height="30"
                                rx="2"
                                fill={PAPER}
                                stroke={isHidden ? RULE : brassInk}
                                strokeWidth="1"
                                strokeDasharray="2.5 1.5"
                            />
                            <polygon
                                points={`${x + 9.5},16 ${x + 13.5},22 ${x + 9.5},28 ${x + 5.5},22`}
                                fill={PANEL}
                                stroke={isHidden ? ETCH : oliveInk}
                                strokeWidth="0.8"
                            />
                        </g>
                    );
                })}
                <line x1="86" y1="7" x2="86" y2="37" stroke={RULE} strokeWidth="0.9" />
                <text x="94" y="18" fontSize="8.2" fontWeight="700" fontFamily="serif" fill={INK}>
                    {isHidden ? 'Wildcard Slots · Concealed' : '3 Wildcard Slots (Aces / Jokers)'}
                </text>
                <text x="94" y="30" fontSize="7" fontWeight="600" fill={MUTED}>
                    Awaiting PB-Q1..PB-Q4 &amp; N6-CARDS
                </text>
            </svg>
        </div>
    );
};

const PlaguebringerResourceBar = ({
    classResource = {},
    size = 'normal',
    config = {},
    context = 'hud',
    isOwner = true,
    ownerUid = undefined,
    characterId = undefined,
    tokenId = undefined,
    instanceId = undefined,
    showcase = false,
    onClassResourceUpdate = null
}) => {
    const room = useCommittedRoomResource({
        className: 'Plaguebringer',
        resourceTypes: ['virulenceCultivation', 'virulence-bar', 'plaguebringer-afflictions'],
        isOwner,
        ownerUid,
        characterId,
        tokenId,
        instanceId,
        showcase
    });

    const inMultiplayerRoom = Boolean(room.isInMultiplayer && !showcase);
    const isHidden = Boolean(inMultiplayerRoom && room.isHidden);

    const { syncIfStale, ownerActorCheck, spells } = useAdmittedClassSpells({
        classId: 'plaguebringer',
        isOwner,
        room,
        blockedReason: isHidden ? 'Hidden actor — casting withheld.' : null
    });

    const sourceResource = isHidden
        ? {}
        : (inMultiplayerRoom && room.committedResource ? room.committedResource : classResource);

    const propVirulence = isHidden ? 0 : readVirulenceValue(sourceResource);
    const propAfflictions = isHidden ? 0 : readAfflictionsValue(sourceResource);
    const propSpec = isHidden ? null : (sourceResource?.specialization ?? sourceResource?.spec);

    const [localVirulence, setLocalVirulence] = useState(propVirulence);
    const [localAfflictions, setLocalAfflictions] = useState(propAfflictions);

    const kebabToCamel = (id) => !id ? '' : id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const [selectedSpec, setSelectedSpec] = useState(propSpec ? kebabToCamel(propSpec) : 'virulentSpreader');
    const [showTooltip, setShowTooltip] = useState(false);
    const [showControls, setShowControls] = useState(false);

    useEffect(() => { if (propVirulence != null) setLocalVirulence(propVirulence); }, [propVirulence]);
    useEffect(() => { if (propAfflictions != null) setLocalAfflictions(propAfflictions); }, [propAfflictions]);
    useEffect(() => { if (propSpec) setSelectedSpec(kebabToCamel(propSpec)); }, [propSpec]);

    const displayVirulence = inMultiplayerRoom ? (isHidden ? 0 : propVirulence) : localVirulence;
    const displayAfflictions = inMultiplayerRoom ? (isHidden ? 0 : propAfflictions) : localAfflictions;
    const canEditOffline = Boolean(isOwner && !isHidden && !inMultiplayerRoom);

    const barRef = useRef(null);
    const controlsMenuRef = useRef(null);
    const tooltipRef = useResourceBarTooltip(barRef, showTooltip, [displayVirulence, displayAfflictions, selectedSpec, isHidden]);

    // Namespace SVG def ids per instance so stacked PartyHUD frames never collide.
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
    const ids = {
        glow: `plagueGlow${uid}`,
        shadow: `plagueShadow${uid}`,
        brass: `plagueBrass${uid}`,
        glass: `plagueGlass${uid}`,
        fluid: `plagueFluid${uid}`,
        spore: `plagueSpore${uid}`,
        lead: `plagueLead${uid}`,
        clip: `plagueClip${uid}`
    };

    // Close controls menu when clicking outside or pressing Escape
    useEffect(() => {
        if (!showControls) return;
        const handleClickOutside = (e) => {
            if (controlsMenuRef.current && controlsMenuRef.current.contains(e.target)) return;
            if (barRef.current && barRef.current.contains(e.target)) return;
            setShowControls(false);
        };
        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                setShowControls(false);
                setShowTooltip(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [showControls]);

    const { addCombatNotification } = useChatStore();
    const isGMMode = useGameStore(state => state.isGMMode);
    const currentPlayerName = useCharacterStore(state => state.name || 'Player');

    const getActorName = () => {
        const actorName = currentPlayerName || 'Player';
        return isGMMode ? `${actorName} (GM)` : actorName;
    };

    const logClassResourceChange = (resourceName, amount, isPositive, resourceType = 'classResource') => {
        const absAmount = Math.abs(amount);
        const actorName = getActorName();
        const characterName = currentPlayerName || 'Character';

        const message = isPositive
            ? `${characterName} cultivated ${absAmount} ${resourceName}`
            : `${characterName} withered ${absAmount} ${resourceName}`;

        addCombatNotification({
            type: 'combat_resource',
            attacker: actorName,
            target: characterName,
            amount: absAmount,
            resourceType: resourceType,
            isPositive: isPositive,
            customMessage: message
        });
    };

    const maxVirulence = 100;
    const maxAfflictions = 10;

    const getVirulenceTier = (virulence) => {
        if (virulence >= 75) return { name: 'Peak Harvest', color: '#a3e635', bonus: '+2 dmg dice, ignore first dispel', fluid: ['#65a30d', '#a3e635', '#f7fee7'] };
        if (virulence >= 50) return { name: 'Blooming', color: '#84cc16', bonus: '+1 duration round, +5ft spread', fluid: ['#4d7c0f', '#84cc16', '#d9f99d'] };
        if (virulence >= 25) return { name: 'Sprouting', color: '#65a30d', bonus: '+1 dmg die to all afflictions', fluid: ['#3f6212', '#65a30d', '#a3e635'] };
        return { name: 'Dormant', color: '#4d7c0f', bonus: 'No bonus', fluid: ['#2c440f', '#4d7c0f', '#7ba428'] };
    };

    const virulenceTier = getVirulenceTier(displayVirulence);
    const tierInk = inked(virulenceTier.color, 0.5);
    const tierWash = washed(virulenceTier.color, 0.34);

    const handleVirulenceChange = (delta) => {
        if (!canEditOffline) return;
        const newValue = Math.max(0, Math.min(maxVirulence, displayVirulence + delta));
        const diff = Math.abs(newValue - displayVirulence);
        if (diff > 0) {
            setLocalVirulence(newValue);
            logClassResourceChange('Virulence', diff, delta > 0, 'virulence');
            if (onClassResourceUpdate) onClassResourceUpdate('virulence', newValue);
        }
    };

    const handleAfflictionsChange = (delta) => {
        if (!canEditOffline) return;
        const newValue = Math.max(0, Math.min(maxAfflictions, displayAfflictions + delta));
        const diff = Math.abs(newValue - displayAfflictions);
        if (diff > 0) {
            setLocalAfflictions(newValue);
            logClassResourceChange('Afflictions', diff, delta > 0, 'afflictions');
            if (onClassResourceUpdate) onClassResourceUpdate('afflictions', newValue);
        }
    };

    // Click a pod to cultivate straight to it (click the lit count to wither one back).
    const handleAfflictionsSet = (id) => {
        if (!canEditOffline) return;
        const newValue = displayAfflictions === id ? id - 1 : Math.max(0, Math.min(maxAfflictions, id));
        const diff = Math.abs(newValue - displayAfflictions);
        if (diff === 0) return;
        setLocalAfflictions(newValue);
        logClassResourceChange('Afflictions', diff, newValue > displayAfflictions, 'afflictions');
        if (onClassResourceUpdate) onClassResourceUpdate('afflictions', newValue);
    };

    // Click the vat to pour virulence straight to that mark (snapped to 5s).
    const handleVatClick = (e) => {
        if (!canEditOffline || !barRef.current) return;
        e.stopPropagation();
        const svg = barRef.current.querySelector('.plaguebringer-vat-svg');
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const vx = ((e.clientX - rect.left) / rect.width) * 300;
        const newValue = Math.max(0, Math.min(maxVirulence, Math.round(((vx - 20) / 260) * 100 / 5) * 5));
        const diff = Math.abs(newValue - displayVirulence);
        if (diff === 0) return;
        setLocalVirulence(newValue);
        logClassResourceChange('Virulence', diff, newValue > displayVirulence, 'virulence');
        if (onClassResourceUpdate) onClassResourceUpdate('virulence', newValue);
    };

    const handleKeyDown = (e) => {
        if (!isOwner && !inMultiplayerRoom) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            if (!canEditOffline) return;
            e.preventDefault();
            handleVirulenceChange(e.shiftKey ? 10 : 5);
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            if (!canEditOffline) return;
            e.preventDefault();
            handleVirulenceChange(e.shiftKey ? -10 : -5);
        }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowControls(!showControls); }
        if (e.key === 'Escape') { setShowControls(false); setShowTooltip(false); }
    };

    // 10 spore pods along the incubator rims (viewBox 0 0 300 64):
    // ids 1-5 across the upper rim, 6-10 across the lower rim.
    const podPositions = [
        { id: 1, cx: 52, cy: 13 },
        { id: 2, cx: 96, cy: 13 },
        { id: 3, cx: 150, cy: 12 },
        { id: 4, cx: 204, cy: 13 },
        { id: 5, cx: 248, cy: 13 },
        { id: 6, cx: 52, cy: 51 },
        { id: 7, cx: 96, cy: 51 },
        { id: 8, cx: 150, cy: 52 },
        { id: 9, cx: 204, cy: 51 },
        { id: 10, cx: 248, cy: 51 }
    ];

    // Root-Veil mycelium creeping across the slab — kindles with virulence.
    const tendrils = [
        'M 8,50 L 40,44 L 70,47 L 105,42 M 40,44 L 52,36 M 70,47 L 84,52',
        'M 292,20 L 260,26 L 228,22 L 196,27 M 260,26 L 248,34 M 228,22 L 216,15',
        'M 200,56 L 232,52 L 264,55 M 232,52 L 240,45'
    ];

    // Config-cog teeth around the menu button.
    const cogTeeth = Array.from({ length: 16 }, (_, k) => {
        const a = (k * Math.PI) / 8;
        const r = k % 2 ? 3.4 : 5.4;
        return `${(289 + Math.cos(a) * r).toFixed(2)},${(34 + Math.sin(a) * r).toFixed(2)}`;
    }).join(' ');
    const podShell = (cx, cy, r) =>
        `${cx},${cy - r} ${cx + r * 0.87},${cy - r * 0.5} ${cx + r * 0.87},${cy + r * 0.5} ` +
        `${cx},${cy + r} ${cx - r * 0.87},${cy + r * 0.5} ${cx - r * 0.87},${cy - r * 0.5}`;

    const isPeakHarvest = !isHidden && displayVirulence >= 75;

    // Culture vat chamber: x=20, width=260. Tier marks at 25/50/75.
    const vatFillWidth = isHidden ? 0 : (displayVirulence / maxVirulence) * 260;
    const tierMarks = [25, 50, 75];
    // Rising spore motes drift through live culture.
    const motes = [
        { cx: 70, cy: 40, r: 1.6, delay: '0s' },
        { cx: 130, cy: 42, r: 1.2, delay: '0.9s' },
        { cx: 185, cy: 39, r: 1.8, delay: '1.7s' },
        { cx: 235, cy: 41, r: 1.3, delay: '0.4s' }
    ];

    return (
        <div
            className={`plaguebringer-resource-wrapper ${size} context-${context}`}
            {...(isHidden ? { 'data-pb-hidden': 'true' } : {})}
        >
            <div className="resource-bar-row">
                <div
                    ref={barRef}
                    role="group"
                    tabIndex={isOwner || inMultiplayerRoom ? 0 : -1}
                    aria-label={isHidden
                        ? 'Cultivar vat: concealed'
                        : `Cultivar vat: virulence ${displayVirulence} of ${maxVirulence}, ${displayAfflictions} of ${maxAfflictions} afflictions, ${virulenceTier.name}`}
                    className={`plaguebringer-resource-bar ${size} clickable ${isPeakHarvest ? 'peak-harvest' : ''}`}
                    onMouseEnter={() => { if (!showControls) setShowTooltip(true); }}
                    onMouseLeave={() => setShowTooltip(false)}
                    onFocus={() => { if (!showControls) setShowTooltip(false); }}
                    onKeyDown={handleKeyDown}
                    onClick={() => {
                        if (isOwner || inMultiplayerRoom) {
                            setShowControls(!showControls);
                            if (showControls) setShowTooltip(false);
                        }
                    }}
                >
                    <svg
                        className="plaguebringer-vat-svg"
                        viewBox="0 0 300 64"
                        preserveAspectRatio="xMidYMid meet"
                        xmlns="http://www.w3.org/2000/svg"
                    >
                        <defs />

                        {/* 1. PARCHMENT CASING with a tier-colored top seam */}
                        <path
                            d="M 5 8 L 295 8 L 297 14 L 297 50 L 295 56 L 5 56 L 3 50 L 3 14 Z"
                            fill={PAGE}
                            stroke={isPeakHarvest ? tierInk : RULE}
                            strokeWidth={isPeakHarvest ? 1.6 : 1.2}
                        />
                        <line
                            x1="12" y1="10.5" x2="288" y2="10.5"
                            stroke={isHidden || displayVirulence === 0 ? ETCH : tierInk}
                            strokeWidth="1"
                            strokeLinecap="round"
                        />

                        {/* Root-Veil mycelium, drawn as faint ink etching */}
                        <g
                            fill="none"
                            stroke={!isHidden && displayVirulence >= 25 ? tierInk : ETCH}
                            strokeWidth="0.8"
                            strokeLinecap="round"
                            opacity={0.45}
                            pointerEvents="none"
                        >
                            {tendrils.map((d, i) => (
                                <path key={i} d={d} />
                            ))}
                        </g>

                        {/* 2. CULTURE CYLINDER: click to pour virulence */}
                        <g onClick={handleVatClick} style={{ cursor: canEditOffline ? 'pointer' : 'default' }}>
                            <title>{isHidden ? 'Virulence concealed' : `Virulence ${displayVirulence}/${maxVirulence}: click to pour`}</title>
                            <rect
                                x="20" y="22" width="260" height="24" rx="3"
                                fill={PAPER}
                                stroke={RULE}
                                strokeWidth="1"
                                pointerEvents="all"
                            />
                        </g>

                        {/* Culture fluid: flat tier wash with an inked leading edge */}
                        {!isHidden && displayVirulence > 0 && (
                            <g pointerEvents="none">
                                <rect x="20" y="22" width={vatFillWidth} height="24" rx="3" fill={tierWash} />
                                <line x1={20 + vatFillWidth} y1="22" x2={20 + vatFillWidth} y2="46" stroke={tierInk} strokeWidth="1.2" />
                            </g>
                        )}

                        {/* Tier calibration marks (25 / 50 / 75) */}
                        {tierMarks.map((mark) => {
                            const x = 20 + 260 * (mark / 100);
                            const passed = !isHidden && displayVirulence >= mark;
                            return (
                                <g key={mark} pointerEvents="none">
                                    <line x1={x} y1="21" x2={x} y2="47" stroke={passed ? tierInk : RULE} strokeWidth="1" strokeDasharray="2 2" />
                                    <polygon
                                        points={`${x},15.5 ${x + 2.2},18 ${x},20.5 ${x - 2.2},18`}
                                        fill={passed ? tierInk : PAPER}
                                        stroke={passed ? tierInk : RULE}
                                        strokeWidth="0.7"
                                    />
                                </g>
                            );
                        })}

                        {/* 3. TRI-SPORE HEART at the vat's center */}
                        <g className="plague-center-emblem" pointerEvents="none">
                            <circle
                                cx="150" cy="34" r="11.5"
                                fill={PAGE}
                                stroke={!isHidden && displayVirulence >= 25 ? tierInk : RULE}
                                strokeWidth="1.2"
                            />
                            {/* Three spore lobes */}
                            {[[150, 28.5], [145.2, 37], [154.8, 37]].map(([cx, cy], i) => (
                                <circle
                                    key={i}
                                    cx={cx} cy={cy} r="3.1"
                                    fill={!isHidden && displayVirulence >= 25 ? tierWash : PANEL}
                                    stroke={!isHidden && displayVirulence >= 25 ? tierInk : ETCH}
                                    strokeWidth="0.8"
                                />
                            ))}
                            <circle cx="150" cy="34" r="1.3" fill={!isHidden && displayVirulence >= 25 ? tierInk : ETCH} />
                        </g>

                        {/* 4. 10 AFFLICTION SPORE PODS */}
                        {podPositions.map((pod) => {
                            const isActive = !isHidden && displayAfflictions >= pod.id;

                            return (
                                <g
                                    key={pod.id}
                                    className={`affliction-nodule nodule-${pod.id} ${isActive ? 'active' : 'inactive'}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (!canEditOffline) return;
                                        handleAfflictionsSet(pod.id);
                                    }}
                                    style={{ cursor: canEditOffline ? 'pointer' : 'default' }}
                                >
                                    <title>{isHidden ? 'Affliction concealed' : `Affliction ${pod.id}`}</title>
                                    {/* Hypha stalk binding the pod to the vat */}
                                    <line
                                        x1={pod.cx}
                                        y1={pod.id <= 5 ? pod.cy + 6 : pod.cy - 6}
                                        x2={pod.cx}
                                        y2={pod.id <= 5 ? 22 : 46}
                                        stroke={isActive ? tierInk : ETCH}
                                        strokeWidth="0.8"
                                    />
                                    {isActive && displayAfflictions === pod.id && (
                                        <circle
                                            cx={pod.cx} cy={pod.cy} r="9.5"
                                            fill="none" stroke={tierInk} strokeWidth="1" strokeDasharray="2 2"
                                            className="plague-halo"
                                        />
                                    )}
                                    {/* Hex-carapace shell */}
                                    <polygon
                                        points={podShell(pod.cx, pod.cy, 6)}
                                        fill={isActive ? tierWash : PAPER}
                                        stroke={isActive ? tierInk : RULE}
                                        strokeWidth={isActive ? 1.3 : 1}
                                        strokeLinejoin="round"
                                    />
                                    {/* Spore heart */}
                                    <circle
                                        cx={pod.cx} cy={pod.cy} r="3.3"
                                        fill={isActive ? tierInk : PANEL}
                                        stroke={isActive ? tierInk : ETCH}
                                        strokeWidth="0.5"
                                    />
                                    {isActive && (
                                        <circle cx={pod.cx - 0.8} cy={pod.cy - 0.8} r="0.9" fill={PAGE} className="plague-pod-heart" />
                                    )}
                                </g>
                            );
                        })}

                        {/* Config cog — the visible door to the setup menu */}
                        <g
                            className="plague-cog"
                            onClick={(e) => {
                                e.stopPropagation();
                                if (isOwner || inMultiplayerRoom) {
                                    setShowControls(true);
                                    setShowTooltip(false);
                                }
                            }}
                            style={{ cursor: isOwner || inMultiplayerRoom ? 'pointer' : 'default' }}
                        >
                            <title>Cultivar controls</title>
                            <circle cx="289" cy="34" r="8" fill={PAPER} stroke={RULE} strokeWidth="1" />
                            <polygon
                                points={cogTeeth}
                                fill="none"
                                stroke={showControls ? BRICK : MUTED}
                                strokeWidth="1.2"
                                strokeLinejoin="round"
                            />
                            <circle cx="289" cy="34" r="2" fill={showControls ? BRICK : ETCH} />
                        </g>
                    </svg>
                </div>
            </div>

            {/* Shared ClassTip Tooltip */}
            {showTooltip && !showControls && ReactDOM.createPortal(
                <div
                    ref={tooltipRef}
                    role="tooltip"
                    className="unified-resourcebar-tooltip pathfinder-tooltip plaguebringer-tooltip"
                    style={{ position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none' }}
                >
                    {isHidden ? (
                        <ClassTip
                            icon="fas fa-eye-slash"
                            tint="#5e7a2e"
                            title="Virulence"
                            subtitle="Plaguebringer Alchemical Vat"
                            state="Concealed"
                            stateTone="neutral"
                            mechanic="Virulence, Afflictions, and retained Wildcard sockets are hidden for concealed tokens."
                            status={[
                                'Hidden actor — Virulence and Afflictions are concealed.',
                                'Visible only to the owner and GM.'
                            ]}
                        >
                            <PlaguebringerWildcardSlotsSvg isHidden />
                        </ClassTip>
                    ) : (
                        <ClassTip
                            icon="fas fa-biohazard"
                            tint={virulenceTier.color}
                            title={`Virulence · ${virulenceTier.name}`}
                            subtitle="Plaguebringer Alchemical Vat"
                            state={`${displayVirulence}/${maxVirulence} · ${displayAfflictions}/${maxAfflictions} afflictions`}
                            stateTone={displayVirulence >= maxVirulence * 0.75 ? 'good' : 'neutral'}
                            mechanic="Sow seeds and advance them to Stage 3 with cultivation spells. Virulence (0–100) tracks the garden's maturity: −2/round without a plague cast, burned back by ember damage."
                            status={[
                                `${virulenceTier.name}: ${virulenceTier.bonus}.`,
                                displayAfflictions > 0
                                    ? `${displayAfflictions} affliction(s) growing in the vat.`
                                    : 'Nothing cultivated — seed something.',
                                'Ember damage strips rot and Virulence.'
                            ]}
                            usage={canEditOffline ? 'Click the vat to pour Virulence · Click a pod to set afflictions · Cog opens setup.' : 'Click bar or cog to inspect cultivar & admitted spells.'}
                        >
                            <PlaguebringerWildcardSlotsSvg isHidden={false} />
                        </ClassTip>
                    )}
                </div>,
                document.body
            )}

            {/* Player Controls Menu - Compact Unified Pathfinder Theme */}
            {showControls && ReactDOM.createPortal(
                <div
                    ref={controlsMenuRef}
                    role="dialog"
                    aria-label="Plaguebringer Cultivar Menu"
                    className={`unified-context-menu compact context-menu-container plaguebringer-menu-container class-resource-menu ${context === 'party' ? 'chronarch-party' : ''}`}
                    onMouseDown={(e) => { e.stopPropagation(); if (e.nativeEvent && e.nativeEvent.stopImmediatePropagation) { e.nativeEvent.stopImmediatePropagation(); } }}
                    onClick={(e) => { e.stopPropagation(); if (e.nativeEvent && e.nativeEvent.stopImmediatePropagation) { e.nativeEvent.stopImmediatePropagation(); } }}
                    onMouseEnter={(e) => {
                        e.stopPropagation();
                        setShowTooltip(false);
                    }}
                    onMouseMove={(e) => e.stopPropagation()}
                    onMouseOver={(e) => e.stopPropagation()}
                    style={{
                        position: 'fixed',
                        top: (() => {
                            if (!barRef.current) return '50%';
                            const rect = barRef.current.getBoundingClientRect();
                            let hudContainer = barRef.current.closest('.party-hud, .party-member-frame, .character-portrait-hud');
                            let hudBottom = rect.bottom;
                            if (hudContainer) {
                                const hudRect = hudContainer.getBoundingClientRect();
                                hudBottom = hudRect.bottom;
                            }
                            return hudBottom + 8;
                        })(),
                        left: (() => {
                            if (!barRef.current) return '50%';
                            const rect = barRef.current.getBoundingClientRect();
                            return rect.left + (rect.width / 2);
                        })(),
                        transform: 'translateX(-50%)',
                        zIndex: 100000
                    }}
                >
                    <SyncPlaguebringerSpellsOnOpen syncIfStale={syncIfStale} enabled={inMultiplayerRoom && isOwner} />
                    <div className="cm" style={{ '--cm-accent': '#5e7a2e', '--cm-accent-deep': '#2f4214', '--cm-wash': '#e6ebd2' }}>
                        <header className="cm-head">
                            <span className={`cm-seal ${isHidden || displayVirulence === 0 ? 'is-quiet' : ''}`}>{isHidden ? '?' : displayVirulence}</span>
                            <div className="cm-titles">
                                <div className="cm-eyebrow">{isHidden ? 'Plaguebringer · Concealed' : `Virulence: ${displayVirulence}/${maxVirulence}`}</div>
                                <div className="cm-title">{isHidden ? 'Concealed' : virulenceTier.name}</div>
                                <div className="cm-sub">{isHidden ? 'Virulence and Afflictions withheld' : `${displayAfflictions} of ${maxAfflictions} afflictions festering`}</div>
                            </div>
                            <button type="button" className="cm-x" aria-label="Close menu" onClick={() => setShowControls(false)}>
                                <i className="fas fa-times" aria-hidden="true"></i>
                            </button>
                        </header>
                        {isHidden ? (
                            <>
                                <div className="crm-status-banner is-warn" role="status">
                                    Token is hidden from players — Virulence and Afflictions are concealed.
                                </div>
                                <div className="cm-section">
                                    Wildcard Card Sockets
                                    <span className="cm-section-aside">Concealed</span>
                                </div>
                                <PlaguebringerWildcardSlotsSvg isHidden />
                            </>
                        ) : (
                            <>
                                <div className="cm-meter" aria-hidden="true"><span style={{ width: `${maxVirulence ? Math.min(100, (displayVirulence / maxVirulence) * 100) : 0}%` }}></span></div>
                                <div className={`cm-burden ${displayVirulence === 0 ? 'is-quiet' : ''}`}>
                                    <span className="cm-burden-label">The rot grants</span>
                                    <p className="cm-burden-text">{virulenceTier.bonus}</p>
                                </div>
                                <div className="cm-section">
                                    Wildcard Card Sockets
                                    <span className="cm-section-aside">Aces / Jokers</span>
                                </div>
                                <PlaguebringerWildcardSlotsSvg isHidden={false} />
                                <div className="cm-section">Virulence</div>
                                <div className="cm-row" style={{ '--cm-cols': 4 }}>
                                    <button type="button" className="context-menu-button spend" disabled={!canEditOffline} onClick={() => handleVirulenceChange(-10)}>-10</button>
                                    <button type="button" className="context-menu-button spend" disabled={!canEditOffline} onClick={() => handleVirulenceChange(-5)}>-5</button>
                                    <button type="button" className="context-menu-button gain" disabled={!canEditOffline} onClick={() => handleVirulenceChange(5)}>+5</button>
                                    <button type="button" className="context-menu-button gain" disabled={!canEditOffline} onClick={() => handleVirulenceChange(10)}>+10</button>
                                </div>
                                <div className="cm-section">
                                    Afflictions
                                    <span className="cm-section-aside">{displayAfflictions}/{maxAfflictions} stacks</span>
                                </div>
                                <div className="cm-track cm-track-static" style={{ '--cm-cols': Math.max(1, maxAfflictions) }} aria-hidden="true">
                                    {Array.from({ length: maxAfflictions }).map((_, i) => <span key={i} className={`cm-pip ${i < displayAfflictions ? 'active' : ''}`}></span>)}
                                </div>
                                <div className="cm-row">
                                    <button type="button" className="context-menu-button spend" disabled={!canEditOffline} onClick={() => handleAfflictionsChange(-1)}>
                                        -1 Stack
                                    </button>
                                    <button type="button" className="context-menu-button gain" disabled={!canEditOffline} onClick={() => handleAfflictionsChange(1)}>
                                        +1 Stack
                                    </button>
                                </div>
                                {!canEditOffline && (
                                    <div className="crm-action-reason" role="status">
                                        {inMultiplayerRoom ? 'Offline tracker only — awaiting PB-Q1..PB-Q4' : 'Owner only'}
                                    </div>
                                )}
                                <div className="pb-admitted-spells" data-pb-admitted-spells="true">
                                    <div className="cm-section">
                                        Admitted Plaguebringer Plagues &amp; Spells
                                        <span className="cm-section-aside">AP/Mana · Room Admitted</span>
                                    </div>
                                    {!inMultiplayerRoom ? (
                                        <p className="cm-line is-quiet">
                                            Join a shared multiplayer room to cast GM-admitted Plaguebringer plagues &amp; spells.
                                        </p>
                                    ) : spells.length > 0 ? (
                                        spells.map((spell) => (
                                            <div key={spell.id} className="crm-action-row" data-pb-admitted-spell={spell.id}>
                                                <button
                                                    type="button"
                                                    className={`context-menu-button pb-combat-btn ${spell.eligible ? 'is-ready gain' : ''}`}
                                                    disabled={!spell.eligible}
                                                    onClick={() => {
                                                        if (!spell.eligible) return;
                                                        const routed = routeSpellCast({ id: spell.id }, { producer: 'plaguebringer-hud' });
                                                        if (routed !== false) setShowControls(false);
                                                    }}
                                                >
                                                    <i className="fas fa-biohazard" aria-hidden="true"></i> Cast {spell.name}
                                                </button>
                                                <p className="cm-line">
                                                    v{spell.defVersion} · {spell.price?.ap ?? 0} AP · {spell.price?.mana ?? 0} Mana
                                                </p>
                                                {spell.summary && (
                                                    <p className="cm-line is-quiet">{spell.summary}</p>
                                                )}
                                                {!spell.eligible && spell.blocker && (
                                                    <span className="crm-action-reason" role="status">{spell.blocker}</span>
                                                )}
                                            </div>
                                        ))
                                    ) : (
                                        <p className="cm-line is-quiet">
                                            {isOwner && !ownerActorCheck.hasBoundSource
                                                ? 'Bind token in room to cast admitted Plaguebringer spells.'
                                                : 'No Plaguebringer spells admitted in this room yet — author an AP/Mana blight curse in the Spellcrafting Wizard and ask the GM to admit it.'}
                                        </p>
                                    )}
                                </div>
                                <ClassMenuSpells className="Plaguebringer" resourceTypes={['virulence']} resourceLabel="Virulence" current={displayVirulence} />
                                <div className="cm-foot">
                                    <button
                                        type="button"
                                        className="context-menu-button quiet"
                                        disabled={!canEditOffline}
                                        onClick={() => {
                                            if (!canEditOffline) return;
                                            setLocalVirulence(0);
                                            setLocalAfflictions(0);
                                            if (onClassResourceUpdate) {
                                                onClassResourceUpdate('virulence', 0);
                                                onClassResourceUpdate('afflictions', 0);
                                            }
                                            setShowControls(false);
                                        }}
                                    >
                                        <i className="fas fa-undo" aria-hidden="true"></i> Reset
                                    </button>
                                    <button
                                        type="button"
                                        className="context-menu-button"
                                        disabled={!canEditOffline}
                                        onClick={() => {
                                            if (!canEditOffline) return;
                                            setLocalVirulence(maxVirulence);
                                            setLocalAfflictions(maxAfflictions);
                                            if (onClassResourceUpdate) {
                                                onClassResourceUpdate('virulence', maxVirulence);
                                                onClassResourceUpdate('afflictions', maxAfflictions);
                                            }
                                            setShowControls(false);
                                        }}
                                    >
                                        <i className="fas fa-arrow-up" aria-hidden="true"></i> Max
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default PlaguebringerResourceBar;
