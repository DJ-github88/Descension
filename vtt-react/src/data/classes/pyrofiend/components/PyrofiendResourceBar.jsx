import ClassMenuSpells from '../../../../components/hud/ClassMenuSpells';
import React, { useState, useRef, useEffect } from 'react';
import ReactDOM from 'react-dom';
import useChatStore from '../../../../store/chatStore';
import useGameStore from '../../../../store/gameStore';
import useCharacterStore from '../../../../store/characterStore';
import useCharacterTokenStore from '../../../../store/characterTokenStore';
import useCommittedRoomResource from '../../../../components/hud/useCommittedRoomResource';
import { actionId } from '../../../../services/authoredAbility';
import {
    useSpellConsequenceStore,
    spellSupport,
    routeSpellCast,
    ownerSource,
    refreshAuthoredAbilities,
} from '../../../../services/spellConsequenceService';
import '../styles/PyrofiendResourceBar.css';
import '../../../../styles/unified-context-menu.css';
import { useResourceBarTooltip } from '../../../../components/hud/useResourceBarTooltip';
import ClassTip from '../../../../components/hud/ClassTip';
import PyrofiendVeilArt from './PyrofiendVeilArt';
import { PYRO_VEIL_MAX, normalizePyroResource, advancePyroDebtCall, getPyroRingLabel } from '../../../pyrofiendResourceContract';

const readAvailablePool = (pool, tempValue = 0) => {
    if (!pool || typeof pool !== 'object') return null;
    if (Number.isFinite(Number(pool.available))) {
        return Math.max(0, Math.trunc(Number(pool.available)));
    }
    const rawCurrent = Number(pool.current);
    if (!Number.isFinite(rawCurrent)) return null;
    const rawTemp = Number(pool.temp ?? tempValue ?? 0);
    return Math.max(0, Math.trunc(rawCurrent + (Number.isFinite(rawTemp) ? rawTemp : 0)));
};

const formatUnsupportedSpellReason = (support) => {
    const raw = String(support?.reason || '').trim();
    if (!raw || /refresh admitted abilities|missing|revoked|unavailable/i.test(raw)) {
        return 'Not admitted in room — ask GM to admit this spell.';
    }
    return raw;
};

const STAGE_NAMES = {
    0: 'Mortal',
    1: 'Ember',
    2: 'Smolder',
    3: 'Scorch',
    4: 'Blaze',
    5: 'Inferno',
    6: 'Conflagration',
    7: 'Cataclysm',
    8: 'Apocalypse',
    9: 'Oblivion'
};

const DRAWBACK_TEXTS = {
    0: 'None',
    1: '-2 Hit chance (distortions)',
    2: '1d4 Wyrd dmg/turn',
    3: '-10ft Movement, Fatigue',
    4: '+1d6 Damage taken from all sources (4+ Surge tier)',
    5: 'Bleeding: 1d6 blight/turn · Whisper & 5+ Surge',
    6: 'Cannot be healed by others, disadvantage on Insight/Perception',
    7: '-15ft Speed, 1d6 Suffocation',
    8: '2d4 self-damage, disadvantage on Agility checks',
    9: 'Debt Call latches for three own turns; cooling does not cancel it. Terminal consequences require resolution.'
};

const PyrofiendResourceBar = ({
    classResource = {},
    size = 'normal',
    config = {},
    context = 'hud',
    isOwner = true,
    ownerUid = undefined,
    characterId = undefined,
    tokenId = undefined,
    instanceId = undefined,
    onClassResourceUpdate = null,
    showcase = false,
}) => {
    const room = useCommittedRoomResource({
        className: 'Pyrofiend',
        resourceTypes: ['infernoVeil', 'inferno_veil', 'inferno-veil'],
        isOwner,
        ownerUid,
        characterId,
        tokenId,
        instanceId,
        showcase,
    });

    const inMultiplayerRoom = Boolean(room.isInMultiplayer && !showcase);
    const isHidden = Boolean(inMultiplayerRoom && room.isHidden);
    const effectiveResource = isHidden
        ? { type: 'infernoVeil', current: 0, max: PYRO_VEIL_MAX }
        : (inMultiplayerRoom && room.committedResource ? room.committedResource : classResource);
    const normalizedResource = normalizePyroResource(effectiveResource);
    const infernoLevel = isHidden ? 0 : normalizedResource.current;
    const maxInfernoLevel = PYRO_VEIL_MAX;
    const debtCall = isHidden
        ? { latched: false, turnsRemaining: 3, expired: false, status: 'inactive', processedOwnTurns: [] }
        : normalizedResource.debtCall;
    const remainingTurnsLabel = `${debtCall.turnsRemaining} own turn${debtCall.turnsRemaining === 1 ? '' : 's'}`;
    const ownTurnSequence = useRef(0);

    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [tooltipPinned, setTooltipPinned] = useState(false);
    const [showControls, setShowControls] = useState(false);
    const [hoveredRune, setHoveredRune] = useState(null);

    const wrapperRef = useRef(null);
    const barRef = useRef(null);
    const infoBtnRef = useRef(null);
    const controlsMenuRef = useRef(null);

    const { addCombatNotification } = useChatStore();
    const storeIsGMMode = useGameStore(state => state.isGMMode === true);
    const isGMMode = Boolean(room.isGMMode || storeIsGMMode);
    const isInMultiplayer = useGameStore(state => state.isInMultiplayer === true);
    useGameStore(state => state.actorConsequenceStatus);
    const currentPlayerName = useCharacterStore(state => state.name || 'Player');
    const charActionPoints = useCharacterStore(state => (isOwner ? state.actionPoints : null));
    const charTempActionPoints = useCharacterStore(state => (isOwner ? state.tempActionPoints : 0));
    const charMana = useCharacterStore(state => (isOwner ? state.mana : null));
    const charTempMana = useCharacterStore(state => (isOwner ? state.tempMana : 0));
    useCharacterTokenStore(state => state.characterTokens);
    const storeAuthoredEntries = useSpellConsequenceStore(state => state.authoredEntries);
    const storeAuthoredRoomId = useSpellConsequenceStore(state => state.authoredRoomId);
    useSpellConsequenceStore(state => state.registryRevision);

    const canEditOffline = Boolean(isOwner && !isHidden && (showcase || !isInMultiplayer));
    const offlineBlockedReason = !isOwner
        ? 'Owner only'
        : 'Offline tracker only — awaiting PYRO-S1';

    useEffect(() => {
        if (!showControls || !isOwner || !inMultiplayerRoom || !room.roomId) return;
        if (useSpellConsequenceStore.getState()?.authoredRoomId !== room.roomId) {
            Promise.resolve(refreshAuthoredAbilities()).catch(() => {});
        }
    }, [showControls, isOwner, inMultiplayerRoom, room.roomId]);

    const isTooltipVisible = tooltipPinned || (!showControls && (hovered || focused));
    const tooltipRef = useResourceBarTooltip(
        barRef,
        isTooltipVisible,
        [infernoLevel, debtCall.turnsRemaining, debtCall.latched, debtCall.expired, hoveredRune, isTooltipVisible, isHidden],
        { preferredWidth: 310, preferredHeight: 210 }
    );

    useEffect(() => {
        if (!showControls && !isTooltipVisible) return undefined;
        const handleClickOutside = (e) => {
            if (!showControls && !tooltipPinned) return;
            const inMenu = controlsMenuRef.current && controlsMenuRef.current.contains(e.target);
            const inWrapper = wrapperRef.current && wrapperRef.current.contains(e.target);
            const inInfo = infoBtnRef.current && infoBtnRef.current.contains(e.target);
            if (!inMenu && !inWrapper && !inInfo) {
                setShowControls(false);
                setTooltipPinned(false);
            }
        };
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                const wasOpen = showControls;
                setShowControls(false);
                setTooltipPinned(false);
                setHovered(false);
                setFocused(false);
                if (wasOpen && barRef.current) {
                    barRef.current.focus();
                }
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [showControls, tooltipPinned, isTooltipVisible]);

    const getActorName = () => {
        const actorName = currentPlayerName || 'Player';
        return isGMMode ? `${actorName} (GM)` : actorName;
    };

    const logClassResourceChange = (resourceName, amount, isPositive) => {
        const absAmount = Math.abs(amount);
        const actorName = getActorName();
        const characterName = currentPlayerName || 'Character';

        const message = isPositive
            ? `${characterName} stoked ${absAmount} ${resourceName}`
            : `${characterName} cooled ${absAmount} ${resourceName}`;

        addCombatNotification({
            type: 'combat_resource',
            attacker: actorName,
            target: characterName,
            amount: absAmount,
            resourceType: 'infernoLevel',
            isPositive,
            customMessage: message
        });
    };

    const handleInfernoChange = (delta) => {
        if (!canEditOffline) return;
        const newLevel = Math.max(0, Math.min(maxInfernoLevel, infernoLevel + delta));
        const actualAmount = Math.abs(newLevel - infernoLevel);
        if (actualAmount > 0) {
            logClassResourceChange('Inferno Level', actualAmount, delta > 0);
            if (onClassResourceUpdate) onClassResourceUpdate('current', newLevel);
        }
    };

    const handleInfernoSet = (level) => {
        if (!canEditOffline) return;
        const newLevel = Math.max(0, Math.min(maxInfernoLevel, level));
        const actualAmount = Math.abs(newLevel - infernoLevel);
        if (actualAmount > 0) {
            logClassResourceChange('Inferno Level', actualAmount, newLevel > infernoLevel);
            if (onClassResourceUpdate) onClassResourceUpdate('current', newLevel);
        }
    };

    const reportOwnTurn = () => {
        if (!canEditOffline || !onClassResourceUpdate) return;
        const result = advancePyroDebtCall(normalizedResource, `reported-own-turn:${Date.now()}:${++ownTurnSequence.current}`);
        if (!result.accepted) return;
        onClassResourceUpdate('debtCall', result.resource.debtCall);
        addCombatNotification({
            type: 'combat_resource',
            attacker: getActorName(),
            target: currentPlayerName,
            amount: 1,
            resourceType: 'debtCall',
            isPositive: false,
            customMessage: `${currentPlayerName} reported an own turn: Debt Call ${result.resource.debtCall.turnsRemaining} remaining${result.resource.debtCall.expired ? ' — terminal consequence due' : ''}.`
        });
    };

    const getStageName = (level) => STAGE_NAMES[level] || 'Unknown';
    const getDrawbackText = (level) => DRAWBACK_TEXTS[level] || 'Unknown';

    const ringLabel = isHidden ? 'Hidden' : getPyroRingLabel(infernoLevel);
    const debtBadgeText = isHidden
        ? 'Hidden'
        : !debtCall.latched
            ? 'Inactive'
            : debtCall.expired
                ? 'Expired'
                : `Latched: ${debtCall.turnsRemaining}/3 own turns`;

    const isSurging = !isHidden && infernoLevel >= 5;
    const isHeresy = !isHidden && infernoLevel >= 6;
    const isCatastrophic = !isHidden && debtCall.latched;

    const ownerActorCheck = (() => {
        if (!isOwner || !inMultiplayerRoom || !room.roomId) {
            return {
                hasBoundSource: false,
                sourceAp: readAvailablePool(charActionPoints, charTempActionPoints) ?? 0,
                sourceMana: readAvailablePool(charMana, charTempMana) ?? 0,
            };
        }
        let source = null;
        try {
            source = ownerSource();
        } catch (_) {
            source = { error: 'Bind token in room' };
        }
        const hasBoundSource = Boolean(
            source &&
            !source.error &&
            source.token &&
            (!room.matchedToken || !source.token.id || source.token.id === room.matchedToken.id)
        );
        const apFromSource = readAvailablePool(source?.token?.character?.actionPoints, source?.token?.character?.tempActionPoints);
        const manaFromSource = readAvailablePool(source?.token?.character?.mana, source?.token?.character?.tempMana);
        return {
            hasBoundSource,
            sourceAp: apFromSource ?? room.tokenAp?.available ?? readAvailablePool(charActionPoints, charTempActionPoints) ?? 0,
            sourceMana: manaFromSource ?? room.tokenMana?.available ?? readAvailablePool(charMana, charTempMana) ?? 0,
        };
    })();

    const roomEntries = (
        inMultiplayerRoom &&
        room.roomId &&
        storeAuthoredRoomId === room.roomId &&
        Array.isArray(storeAuthoredEntries)
    )
        ? storeAuthoredEntries
        : [];

    const roomPyroSpells = roomEntries
        .filter((entry) => {
            if (!entry || entry.revoked || entry.creatureOnly) return false;
            const rawClassId = entry.classId ?? entry.canonicalDefinition?.binding?.classId;
            if (!rawClassId) return false;
            return String(rawClassId).trim().toLowerCase().replace(/[\s-]+/g, '_') === 'pyrofiend';
        })
        .map((entry) => {
            const def = entry.canonicalDefinition || {};
            const id = actionId(entry.definitionRef);
            const price = entry.descriptor?.price || { ap: 0, mana: 0 };
            const defVersion = entry.definitionRef?.definitionVersion ?? 1;
            let support = null;
            if (isOwner && inMultiplayerRoom && room.roomId && ownerActorCheck.hasBoundSource) {
                try {
                    support = spellSupport({ id });
                } catch (_) {
                    support = { supported: false, reason: 'Not admitted in room — ask GM to admit this spell.' };
                }
            }
            let blocker = null;
            if (!isOwner) {
                blocker = 'Owner only';
            } else if (!inMultiplayerRoom || !room.roomId) {
                blocker = 'Multiplayer combat only — cast in a shared room.';
            } else if (!ownerActorCheck.hasBoundSource) {
                blocker = 'Bind token in room';
            } else if (debtCall.expired) {
                blocker = 'Debt Call expired — terminal consequence due';
            } else if (!support?.supported) {
                blocker = formatUnsupportedSpellReason(support);
            } else if (ownerActorCheck.sourceAp < (price.ap || 0)) {
                blocker = `Need ${price.ap} AP (have ${ownerActorCheck.sourceAp}).`;
            } else if (ownerActorCheck.sourceMana < (price.mana || 0)) {
                blocker = `Need ${price.mana} Mana (have ${ownerActorCheck.sourceMana}).`;
            }
            return {
                id,
                name: def.name || 'Pyrofiend Spell',
                defVersion,
                price,
                eligible: !blocker,
                blocker,
            };
        });

    const handleKeyDown = (e) => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            setShowControls(false);
            setTooltipPinned(false);
            setHovered(false);
            setFocused(false);
            return;
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            e.stopPropagation();
            setShowControls((prev) => {
                const next = !prev;
                if (next) {
                    setTooltipPinned(false);
                    setHovered(false);
                }
                return next;
            });
            return;
        }
        if (!canEditOffline) return;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); handleInfernoChange(1); }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); handleInfernoChange(-1); }
    };

    const renderMenu = () => {
        if (!showControls || !barRef.current) return null;
        const rect = barRef.current.getBoundingClientRect();
        const hudContainer = barRef.current.closest('.party-hud, .party-member-frame, .character-portrait-hud, .target-hud-frame');
        const anchorRect = hudContainer ? hudContainer.getBoundingClientRect() : rect;
        const menuWidth = Math.min(340, Math.max(260, window.innerWidth - 20));

        let left = anchorRect.left + (anchorRect.width / 2) - (menuWidth / 2);
        if (left < 10) left = 10;
        if (left + menuWidth > window.innerWidth - 10) {
            left = Math.max(10, window.innerWidth - menuWidth - 10);
        }

        const below = window.innerHeight - anchorRect.bottom - 16;
        const above = anchorRect.top - 16;
        const openBelow = below >= 300 || below >= above;
        const maxHeight = Math.max(220, Math.min(560, openBelow ? below : above));
        const top = openBelow ? anchorRect.bottom + 6 : Math.max(8, anchorRect.top - 6 - maxHeight);

        return ReactDOM.createPortal(
            <div
                ref={controlsMenuRef}
                role="dialog"
                aria-label="Pyrofiend Inferno Veil Menu"
                className={`unified-context-menu compact context-menu-container pyrofiend-menu-container class-resource-menu ${context === 'party' ? 'chronarch-party' : ''}`}
                onMouseDown={(e) => { e.stopPropagation(); if (e.nativeEvent && e.nativeEvent.stopImmediatePropagation) { e.nativeEvent.stopImmediatePropagation(); } }}
                onClick={(e) => { e.stopPropagation(); if (e.nativeEvent && e.nativeEvent.stopImmediatePropagation) { e.nativeEvent.stopImmediatePropagation(); } }}
                onMouseEnter={(e) => {
                    e.stopPropagation();
                    setHovered(false);
                }}
                onMouseMove={(e) => e.stopPropagation()}
                onMouseOver={(e) => e.stopPropagation()}
                style={{
                    position: 'fixed',
                    top: `${top}px`,
                    left: `${left}px`,
                    width: `${menuWidth}px`,
                    maxHeight: `${maxHeight}px`,
                    overflowY: 'auto',
                    boxSizing: 'border-box',
                    zIndex: 100000
                }}
            >
                <div className="pyro-menu">
                    <header className="pyro-menu-head">
                        <span className={`pyro-menu-seal tier-${isHidden ? 'calm' : infernoLevel >= 7 ? 'severe' : infernoLevel >= 5 ? 'warn' : 'calm'}`}>{isHidden ? '?' : infernoLevel}</span>
                        <div className="pyro-menu-titles">
                            <div className="pyro-menu-eyebrow">{isHidden ? 'Inferno Veil · Concealed' : `Inferno: Stage ${infernoLevel}/${maxInfernoLevel}`}</div>
                            <div className="pyro-menu-phase">{isHidden ? 'Concealed' : getStageName(infernoLevel)}</div>
                            <div className="pyro-menu-ring">{ringLabel}</div>
                        </div>
                        <button
                            type="button"
                            className="pyro-menu-x"
                            aria-label="Close menu"
                            onClick={() => {
                                setShowControls(false);
                                if (barRef.current) barRef.current.focus();
                            }}
                        >
                            <i className="fas fa-times" aria-hidden="true"></i>
                        </button>
                    </header>

                    {isHidden ? (
                        <div className="crm-status-banner is-warn" role="status">
                            Token is hidden from players — Inferno Veil is withheld.
                        </div>
                    ) : (
                        <>
                    <div className={`pyro-burden ${infernoLevel >= 7 ? 'is-severe' : infernoLevel >= 5 ? 'is-warn' : ''}`}>
                        <span className="pyro-burden-label">{infernoLevel === 0 ? 'The fire is quiet' : 'The fire takes its due'}</span>
                        <p className="pyro-burden-text">{getDrawbackText(infernoLevel)}</p>
                    </div>

                    <div className="pyro-track" role="group" aria-label="Set Inferno stage">
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((lvl) => (
                            <button
                                key={lvl}
                                type="button"
                                disabled={!canEditOffline}
                                title={`${getStageName(lvl)} — ${getDrawbackText(lvl)}`}
                                className={`pyro-pip ${infernoLevel === lvl ? 'active' : ''} ${lvl <= infernoLevel ? 'lit' : ''} ${[4, 5, 6, 9].includes(lvl) ? 'gate' : ''}`}
                                onClick={() => handleInfernoSet(lvl)}
                            >
                                {lvl}
                            </button>
                        ))}
                    </div>

                    <div className="pyro-stoke-row">
                        <button type="button" className="context-menu-button spend" disabled={!canEditOffline} onClick={() => handleInfernoChange(-1)}>
                            <i className="fas fa-snowflake" aria-hidden="true"></i> -1 (Cool)
                        </button>
                        <button type="button" className="context-menu-button gain" disabled={!canEditOffline} onClick={() => handleInfernoChange(1)}>
                            <i className="fas fa-fire" aria-hidden="true"></i> +1 (Stoke)
                        </button>
                    </div>
                    {!canEditOffline && (
                        <div className="crm-action-reason" role="status">{offlineBlockedReason}</div>
                    )}

                    <section className={`pyro-debt ${debtCall.latched ? (debtCall.expired ? 'is-expired' : 'is-latched') : 'is-idle'}`}>
                        <div className={`pyro-menu-line ${debtCall.latched ? 'is-debt' : ''}`}>
                            {!debtCall.latched ? 'Debt Call: Inactive' : debtCall.expired
                                ? 'Debt Call expired — terminal consequence due'
                                : `Debt Call latched: ${remainingTurnsLabel} remaining`}
                        </div>
                        <button
                            type="button"
                            className="context-menu-button pyro-debt-btn"
                            onClick={reportOwnTurn}
                            disabled={!canEditOffline || !debtCall.latched || debtCall.expired}
                        >
                            Record next own turn
                        </button>
                    </section>

                    <div className="pyro-admitted-spells">
                        <div className="cm-section">
                            Admitted Pyrofiend Spells
                            <span className="cm-section-aside">AP/Mana · Room Admitted</span>
                        </div>
                        {roomPyroSpells.length > 0 ? (
                            roomPyroSpells.map((item) => (
                                <div key={item.id} className="crm-action-row" data-pyro-admitted-spell={item.id}>
                                    <button
                                        type="button"
                                        className={`context-menu-button pyro-combat-btn ${item.eligible ? 'is-ready gain' : ''}`}
                                        disabled={!item.eligible}
                                        onClick={() => {
                                            if (!item.eligible) return;
                                            const routed = routeSpellCast({ id: item.id }, { producer: 'pyrofiend-hud' });
                                            if (routed !== false) setShowControls(false);
                                        }}
                                    >
                                        <i className="fas fa-fire-alt" aria-hidden="true"></i> Cast {item.name}
                                    </button>
                                    <p className="cm-line">
                                        v{item.defVersion} · {item.price.ap || 0} AP · {item.price.mana || 0} Mana · Room cast (Veil transitions await PYRO-S1).
                                    </p>
                                    {!item.eligible && item.blocker && (
                                        <span className="crm-action-reason" role="status">{item.blocker}</span>
                                    )}
                                </div>
                            ))
                        ) : (
                            <p className="cm-line">
                                {inMultiplayerRoom && isOwner && !ownerActorCheck.hasBoundSource
                                    ? 'Bind token in room to cast admitted Pyrofiend spells.'
                                    : 'No Pyrofiend spells admitted in this room yet — author an AP/Mana spell in the Spellcrafting Wizard and ask the GM to admit it.'}
                            </p>
                        )}
                    </div>

                    <div className="pyro-combat-automation">
                        <button
                            type="button"
                            className="context-menu-button pyro-combat-btn"
                            disabled={true}
                            aria-disabled="true"
                        >
                            <i className="fas fa-fire-alt" aria-hidden="true"></i> Automated Veil Cast / Cooling
                        </button>
                        <div className="crm-action-reason" role="status">
                            Awaiting PYRO-S1 (combat-end reset, cooling &amp; Mana Tax scope)
                        </div>
                    </div>

                    <div className="pyro-gates-title">Ring I–III &amp; Surge Thresholds</div>
                    <ul className="pyro-gates" aria-label="Veil thresholds">
                        <li className={`pyro-gate gate-ring1 ${infernoLevel >= 1 && infernoLevel <= 3 ? 'reached' : ''}`}>
                            <span className="pyro-gate-seal">I</span>
                            <span className="pyro-gate-name">Ring I (1–3)</span>
                            <span className="pyro-gate-note">+1 to +3 ember/hit; minor distortions and 1d4 Wyrd chip.</span>
                        </li>
                        <li className={`pyro-gate gate-ring2 ${infernoLevel >= 4 ? 'reached' : ''}`}>
                            <span className="pyro-gate-seal">II</span>
                            <span className="pyro-gate-name">Ring II (4–6) · 4+/5+ Surges</span>
                            <span className="pyro-gate-note">4+ unlocks Infernal Blast surge; 5+ Whisper (+2d6 surge, Spirit DC 12+level); 6 Heresy blocks outside healing.</span>
                        </li>
                        <li className={`pyro-gate gate-oblivion ${infernoLevel >= 7 ? 'reached' : ''}`}>
                            <span className="pyro-gate-seal">III</span>
                            <span className="pyro-gate-name">Ring III (7–9) · Oblivion</span>
                            <span className="pyro-gate-note">7–8 severe penalties; 9 latches Debt Call for 3 own turns.</span>
                        </li>
                    </ul>

                    <ClassMenuSpells className="Pyrofiend" resourceTypes={['inferno_veil']} resourceLabel="Inferno" current={infernoLevel} />
                    <details className="pyro-notes">
                        <summary>How this tracker works</summary>
                        <p>Damage comes from your spell; this tracker adds no bonuses or Surge.</p>
                        <p>Record your own turns here. Enemy turns, cooling and rest neither advance nor cancel the Debt Call.</p>
                    </details>
                        </>
                    )}
                </div>
            </div>,
            document.body
        );
    };

    const renderTooltip = () => {
        if (!isTooltipVisible) return null;
        if (isHidden) {
            return ReactDOM.createPortal(
                <div
                    ref={tooltipRef}
                    role="tooltip"
                    className="unified-resourcebar-tooltip pathfinder-tooltip pyrofiend-tooltip"
                    style={{ position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none', zIndex: 100000 }}
                >
                    <ClassTip
                        icon="fas fa-eye-slash"
                        tint="#ff4500"
                        title="Inferno Veil"
                        subtitle="Pyrofiend"
                        state="Concealed"
                        stateTone="neutral"
                        mechanic="Inferno Veil stage and Debt Call state are hidden for concealed tokens."
                        status={[
                            'Hidden actor — Inferno Veil is concealed.',
                            'Visible only to the owner and GM.'
                        ]}
                    />
                </div>,
                document.body
            );
        }
        return ReactDOM.createPortal(
            <div
                ref={tooltipRef}
                role="tooltip"
                className="unified-resourcebar-tooltip pathfinder-tooltip pyrofiend-tooltip"
                style={{ position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none', zIndex: 100000 }}
            >
                <ClassTip
                    icon="fas fa-fire-flame-curved"
                    tint="#ff4500"
                    title={`${getStageName(infernoLevel)} (Stage ${infernoLevel}/${maxInfernoLevel})`}
                    subtitle={`Pyrofiend · ${ringLabel}`}
                    state={debtCall.latched ? (debtCall.expired ? 'Expired' : `Debt ${debtCall.turnsRemaining}/3`) : `${infernoLevel}/${maxInfernoLevel}`}
                    stateTone={debtCall.expired ? 'critical' : debtCall.latched ? 'bad' : infernoLevel >= 5 ? 'warn' : 'neutral'}
                    mechanic="Veil 0–9 crosses Ring I (1–3), Ring II (4–6; 4+/5+ surges) & Ring III (7–9). Stage 9 latches a 3-own-turn Debt Call; cooling cannot cancel it."
                    status={[
                        infernoLevel > 0
                            ? `${ringLabel}: ${getDrawbackText(infernoLevel)}`
                            : 'Cold (Ring 0) — cast ember spells to ascend.',
                        debtCall.latched
                            ? { text: debtCall.expired ? 'Debt Call: Expired — terminal consequence due.' : `Debt Call: Latched: ${debtCall.turnsRemaining}/3 own turns.`, tone: debtCall.expired ? 'critical' : 'bad' }
                            : 'Debt Call: Inactive.'
                    ]}
                    usage={canEditOffline ? 'Click bar or Enter for menu · Click a seal to set stage · ? toggles tip' : 'Click bar or Enter to inspect Veil · ? toggles tip'}
                />
            </div>,
            document.body
        );
    };

    return (
        <div
            ref={wrapperRef}
            className={`pyrofiend-resource-wrapper ${size} ${isCatastrophic ? 'catastrophic-warning' : ''} context-${context}`}
            data-pyro-veil={infernoLevel}
            data-pyro-ring={ringLabel}
            data-pyro-debt={isHidden ? 'hidden' : debtCall.expired ? 'expired' : debtCall.latched ? 'latched' : 'inactive'}
            {...(isHidden ? { 'data-pyro-hidden': 'true' } : {})}
        >
            <div className="pyro-anchor-row">
                <span className="pyro-anchor-label">
                    {isHidden ? 'Veil Concealed' : `Veil ${infernoLevel}/${maxInfernoLevel} · ${ringLabel}`}
                </span>
                <span className="pyro-anchor-right">
                    <span className={`pyro-debt-pill ${!isHidden && debtCall.expired ? 'is-expired' : !isHidden && debtCall.latched ? 'is-latched' : 'is-inactive'}`}>
                        {debtBadgeText}
                    </span>
                    <button
                        ref={infoBtnRef}
                        type="button"
                        className={`crm-info-btn pyro-info-btn ${tooltipPinned ? 'is-active' : ''}`}
                        aria-label="Pyrofiend Inferno Veil info"
                        aria-expanded={tooltipPinned}
                        aria-pressed={tooltipPinned}
                        title="Show Pyrofiend Inferno Veil info"
                        onClick={(e) => {
                            e.stopPropagation();
                            const nextPinned = !tooltipPinned;
                            setShowControls(false);
                            setTooltipPinned(nextPinned);
                            if (!nextPinned) {
                                setHovered(false);
                                setFocused(false);
                            }
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                e.stopPropagation();
                                setTooltipPinned(false);
                                setHovered(false);
                                setFocused(false);
                            }
                        }}
                    >
                        ?
                    </button>
                </span>
            </div>
            <div className="resource-bar-row">
                <div
                    ref={barRef}
                    role="slider"
                    tabIndex={0}
                    aria-label={isHidden ? 'Inferno Veil concealed' : `Inferno Veil, stage ${infernoLevel} of ${maxInfernoLevel}, ${getStageName(infernoLevel)}, ${ringLabel}, Debt Call ${debtBadgeText}`}
                    aria-valuemin={0}
                    aria-valuemax={maxInfernoLevel}
                    aria-valuenow={infernoLevel}
                    className={`pyrofiend-resource-bar ${size} clickable ${isSurging ? 'surging' : ''} ${isHeresy ? 'heresy' : ''} ${isCatastrophic ? 'catastrophic' : ''}`}
                    onMouseEnter={() => { if (!showControls) setHovered(true); }}
                    onMouseLeave={() => {
                        setHovered(false);
                        setHoveredRune(null);
                    }}
                    onFocus={() => { if (!showControls) setFocused(true); }}
                    onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) {
                            setFocused(false);
                        }
                    }}
                    onKeyDown={handleKeyDown}
                    onClick={(e) => {
                        e.stopPropagation();
                        setShowControls((prev) => {
                            const next = !prev;
                            if (next) {
                                setTooltipPinned(false);
                                setHovered(false);
                            }
                            return next;
                        });
                    }}
                >
                    <PyrofiendVeilArt
                        infernoLevel={infernoLevel}
                        debtLatched={!isHidden && debtCall.latched}
                        hoveredRune={isHidden ? null : hoveredRune}
                        isOwner={canEditOffline}
                        getStageName={getStageName}
                        onRuneEnter={(id) => { if (!isHidden) setHoveredRune(id); }}
                        onRuneLeave={() => setHoveredRune(null)}
                        onRuneSelect={handleInfernoSet}
                    />
                </div>
            </div>

            {renderTooltip()}
            {renderMenu()}
        </div>
    );
};

export default PyrofiendResourceBar;
