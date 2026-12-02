import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import PropTypes from 'prop-types';
import { getAbilityIconUrl, getCustomIconUrl, getIconUrl } from '../../utils/assetManager';
import { resolveCreatureAbilityIcon, transformAbilityToSpell } from '../../utils/creatureAbilityUtils';
import { normalizeDamageType } from '../spellcrafting-wizard/core/data/damageTypes';
import UnifiedSpellCard from '../spellcrafting-wizard/components/common/UnifiedSpellCard';
import useGameStore from '../../store/gameStore';
import '../spellcrafting-wizard/styles/pathfinder/main.css';
import '../ui/ActionFanOutMenu.css';
import './CreatureAbilityFanOut.css';

const MAX_FAN_BUBBLES = 8;

// Grace period that lets the pointer travel from a bubble to the portaled card
const CARD_CLOSE_GRACE_MS = 200;

// Fallback icons per ability type (matches assets used elsewhere in the app)
const ABILITY_TYPE_FALLBACK_ICONS = {
    melee: () => getIconUrl('Armor/Neck/magical-sword-pendant', 'items'),
    ranged: () => getIconUrl('Weapons/Bows/bow-simple-brown-tan-grip', 'items'),
    spell: () => getCustomIconUrl('Arcane/Abstract Rune', 'abilities'),
    special: () => getCustomIconUrl('Utility/Ornate Symbol', 'abilities')
};

/**
 * Rolls a simple XdY+Z dice formula.
 * Returns { total, rolls, mod } or null if the formula can't be parsed.
 */
export const rollDiceFormula = (formula) => {
    if (!formula || typeof formula !== 'string') return null;
    const match = formula.replace(/\s+/g, '').match(/^(\d*)d(\d+)([+-]\d+)?$/i);
    if (!match) return null;
    const count = Math.min(Math.max(parseInt(match[1] || '1', 10) || 1, 1), 50);
    const sides = parseInt(match[2], 10);
    const mod = match[3] ? parseInt(match[3], 10) : 0;
    if (!sides || sides < 1) return null;
    const rolls = Array.from({ length: count }, () => Math.floor(Math.random() * sides) + 1);
    const total = rolls.reduce((sum, r) => sum + r, 0) + mod;
    return { total, rolls, mod };
};

const unwrapCreatureAbility = (ability) => {
    if (!ability) return null;
    if (ability.schemaVersion === 1 && ability.record) {
        return ability.record;
    }
    return ability;
};

/**
 * Normalizes a creature ability (legacy creature-wizard format or
 * spell-wizard format) into the shape used by the fan-out bubbles.
 */
export const mapCreatureAbility = (ability, index) => {
    const resolved = unwrapCreatureAbility(ability);
    if (!resolved) return null;

    const legacyDamage = resolved.damage && typeof resolved.damage === 'object' && resolved.damage.diceCount
        ? `${resolved.damage.diceCount}d${resolved.damage.diceType || 6}${resolved.damage.bonus ? `+${resolved.damage.bonus}` : ''}`
        : (typeof resolved.damage === 'string' ? resolved.damage : null);

    const formula = resolved.damageConfig?.formula
        || resolved.healingConfig?.formula
        || legacyDamage
        || null;

    return {
        id: resolved.id || resolved.authoredDefinitionId || `ability-${index}`,
        name: resolved.name || resolved.title || 'Ability',
        type: resolved.type || 'special',
        description: resolved.description || resolved.desc || '',
        // Resolved display icon: explicit icon, damage theme, or name-hashed
        // pick — never a shared placeholder, so abilities stay distinguishable
        icon: resolveCreatureAbilityIcon(resolved, index),
        apCost: resolved.resourceCost?.actionPoints
            ?? resolved.resourceCost?.resourceValues?.actionPoints
            ?? resolved.castingConfig?.actionPointCost
            ?? resolved.actionPointCost
            ?? resolved.apCost
            ?? 0,
        manaCost: resolved.resourceCost?.mana
            ?? resolved.resourceCost?.resourceValues?.mana
            ?? resolved.manaCost
            ?? 0,
        range: typeof resolved.range === 'number'
            ? resolved.range
            : (resolved.targetingConfig?.rangeDistance ?? null),
        cooldown: resolved.cooldown ?? resolved.cooldownConfig?.value ?? 0,
        damageType: normalizeDamageType(
            resolved.damage?.damageType
            || resolved.damageConfig?.elementType
            || resolved.damageType
        ) || null,
        formula
    };
};

// Resolve the display icon for a mapped ability
const resolveAbilityIcon = (mapped) => {
    const iconId = mapped.icon;
    if (iconId && typeof iconId === 'string') {
        if (iconId.startsWith('http')) {
            const match = iconId.match(/(?:spell_|ability_|inv_|achievement_)([^/]+)\.jpg/);
            if (match) return getAbilityIconUrl(match[0].replace('.jpg', ''));
            return iconId;
        }
        if (iconId.startsWith('/assets/')) return iconId;
        if (iconId.startsWith('inv_') || iconId.startsWith('spell_') || iconId.startsWith('ability_') || iconId.startsWith('achievement_')) {
            return getAbilityIconUrl(iconId);
        }
        if (iconId.includes('/')) return getAbilityIconUrl(iconId);
    }
    return (ABILITY_TYPE_FALLBACK_ICONS[mapped.type] || ABILITY_TYPE_FALLBACK_ICONS.special)();
};

// Evenly spread angles (degrees) across an upward arc, matching the
// off-hand fan spacing for <= 5 actions and tightening beyond that.
export const computeFanAngles = (count) => {
    if (count <= 1) return [0];
    const step = count <= 5 ? 28 : Math.min(28, 160 / (count - 1));
    const start = -((count - 1) * step) / 2;
    return Array.from({ length: count }, (_, i) => Math.round(start + i * step));
};

/**
 * CreatureAbilityFanOut
 * Fans a creature's ability icons out above its token when the GM hovers it,
 * mirroring the equipment-slot action fan (ActionFanOutMenu). Hovering a
 * bubble shows the full spell card (UnifiedSpellCard) for that ability —
 * the same card layout used in the creature inspect view.
 */
const CARD_SPACE_NEEDED = 404; // card width (380) + gap + viewport margin
const CARD_NATURAL_WIDTH = 380;
const CARD_MIN_WIDTH = 280;

/**
 * Compute hover-card geometry so the whole card stays inside the viewport.
 * Pure function (unit-tested).
 *
 * @param {{left:number,right:number,cy:number}} bubble - bubble screen rect
 * @param {{w:number,h:number}} card - measured card size (0s = not measured yet)
 * @param {{vw:number,vh:number}} viewport - viewport size
 * @param {'left'|'right'} preferredSide - natural side from the fan arc
 * @returns {{side:'left'|'right', dy:number, fitW:number}}
 */
export const computeCardGeometry = (bubble, card, viewport, preferredSide) => {
    const avail = Math.max(viewport.vw - bubble.right, bubble.left) - 24;
    const fitW = Math.round(Math.min(CARD_NATURAL_WIDTH, Math.max(CARD_MIN_WIDTH, avail)));

    const need = Math.min(card.w || CARD_NATURAL_WIDTH, fitW) + 24;
    const spaceRight = viewport.vw - bubble.right;
    const spaceLeft = bubble.left;
    const fitsRight = spaceRight >= need;
    const fitsLeft = spaceLeft >= need;
    let side;
    if (fitsRight && fitsLeft) side = preferredSide;
    else if (fitsRight) side = 'right';
    else if (fitsLeft) side = 'left';
    else side = spaceRight >= spaceLeft ? 'right' : 'left';

    let dy = 0;
    if (card.h > 0) {
        const top = bubble.cy - card.h / 2; // card top when dy = 0
        const lo = 8 - top; // min dy so the top edge clears the viewport top
        const hi = (viewport.vh - 8 - card.h) - top; // max dy for the bottom edge
        dy = lo > hi ? lo : Math.min(Math.max(0, lo), hi);
    }
    return { side, dy, fitW };
};

const CreatureAbilityFanOut = ({
    abilities = [],
    creature = null,
    isOpen = true,
    radius = 110,
    squash = 1,
    onUseAbility,
    onFanHoverChange
}) => {
    // Hovered bubble + precomputed card placement ({ id, side, cy, left, right })
    const [hover, setHover] = useState(null);
    const [cardSize, setCardSize] = useState({ w: 0, h: 0 });
    const [cardFitW, setCardFitW] = useState(CARD_NATURAL_WIDTH);
    const cardRef = useRef(null);
    const cardCloseTimerRef = useRef(null);
    const bubbleRefs = useRef({});

    const cancelCardClose = () => {
        if (cardCloseTimerRef.current) {
            clearTimeout(cardCloseTimerRef.current);
            cardCloseTimerRef.current = null;
        }
    };

    // Delay the card unmount so the pointer can cross the gap between a bubble
    // and the portaled card without the card vanishing mid-transition
    const scheduleCardClose = () => {
        cancelCardClose();
        cardCloseTimerRef.current = setTimeout(() => {
            cardCloseTimerRef.current = null;
            setHover(null);
        }, CARD_CLOSE_GRACE_MS);
    };

    useEffect(() => () => {
        if (cardCloseTimerRef.current) clearTimeout(cardCloseTimerRef.current);
    }, []);

    const items = useMemo(() => {
        const list = (Array.isArray(abilities) ? abilities : [])
            .map(unwrapCreatureAbility)
            .filter(Boolean);
        const authored = creature?.authoredAbility ? unwrapCreatureAbility(creature.authoredAbility) : null;
        if (authored && (authored.name || authored.title)) {
            const authoredKey = authored.authoredDefinitionId || authored.id;
            const alreadyIncluded = list.some((entry) =>
                (authoredKey && (entry.authoredDefinitionId === authoredKey || entry.id === authoredKey)) ||
                (entry.name && authored.name && entry.name === authored.name)
            );
            if (!alreadyIncluded) {
                list.push(authored);
            }
        }
        return list
            .map((raw, index) => ({ raw, mapped: mapCreatureAbility(raw, index) }))
            .filter(entry => entry.mapped);
    }, [abilities, creature]);

    const visible = useMemo(() => {
        if (items.length <= MAX_FAN_BUBBLES) {
            return { items, hiddenCount: 0 };
        }
        const shown = MAX_FAN_BUBBLES - 1;
        return {
            items: items.slice(0, shown),
            hiddenCount: items.length - shown
        };
    }, [items]);

    // Measure the open card pre-paint (no flicker): shrink it to fit narrow
    // viewports and re-flip the side / nudge vertically so the whole card
    // stays on screen. All hooks stay above the early return below.
    useLayoutEffect(() => {
        if (hover && cardRef.current) {
            const w = cardRef.current.offsetWidth;
            const h = cardRef.current.offsetHeight;
            setCardSize(prev => (prev.w === w && prev.h === h ? prev : { w, h }));

            const geom = computeCardGeometry(
                { left: hover.left, right: hover.right, cy: hover.cy },
                { w, h },
                { vw: window.innerWidth, vh: window.innerHeight },
                hover.side
            );
            if (geom.fitW !== cardFitW) {
                setCardFitW(geom.fitW);
            }
            if (geom.side !== hover.side) {
                setHover(prev => (prev && prev.id === hover.id ? { ...prev, side: geom.side } : prev));
            }
        } else if (!hover && (cardSize.w !== 0 || cardSize.h !== 0)) {
            setCardSize({ w: 0, h: 0 });
            setCardFitW(CARD_NATURAL_WIDTH);
        }
    }, [hover, cardSize, cardFitW]);

    // Vertical nudge (px, bubble-relative) keeping the card inside the viewport
    const cardDy = useMemo(() => {
        if (!hover || !cardSize.h) return 0;
        const geom = computeCardGeometry(
            { left: hover.left, right: hover.right, cy: hover.cy },
            { w: cardSize.w, h: cardSize.h },
            { vw: window.innerWidth, vh: window.innerHeight },
            hover.side
        );
        return geom.dy;
    }, [hover, cardSize]);

    // The card is portaled outside the grid, so it must be re-anchored to its
    // bubble whenever the camera pans/zooms under it.
    const hoverId = hover?.id || null;
    useEffect(() => {
        if (!hoverId) return undefined;
        const syncFromBubble = () => {
            const el = bubbleRefs.current[hoverId];
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const cy = rect.top + rect.height / 2;
            setHover(prev => {
                if (!prev || prev.id !== hoverId) return prev;
                if (prev.left === rect.left && prev.right === rect.right && prev.cy === cy) return prev;
                return { ...prev, left: rect.left, right: rect.right, cy };
            });
        };
        const unsubscribe = useGameStore.subscribe((state, prevState) => {
            if (
                state.cameraX !== prevState.cameraX ||
                state.cameraY !== prevState.cameraY ||
                state.zoomLevel !== prevState.zoomLevel ||
                state.playerZoom !== prevState.playerZoom ||
                state.viewTilt !== prevState.viewTilt ||
                state.viewRotation !== prevState.viewRotation ||
                state.viewMode !== prevState.viewMode
            ) {
                syncFromBubble();
            }
        });
        window.addEventListener('resize', syncFromBubble);
        return () => {
            unsubscribe();
            window.removeEventListener('resize', syncFromBubble);
        };
    }, [hoverId]);

    if (!isOpen || visible.items.length === 0) return null;

    const angles = computeFanAngles(visible.items.length + (visible.hiddenCount > 0 ? 1 : 0));
    const hoveredEntry = hover ? visible.items.find(entry => entry.mapped.id === hover.id) || null : null;

    const handleBubbleEnter = (e, ability, fanX) => {
        cancelCardClose();
        const rect = e.currentTarget.getBoundingClientRect();
        const spaceRight = window.innerWidth - rect.right;
        const spaceLeft = rect.left;
        const naturalSide = fanX >= 0 ? 'right' : 'left';
        const fitsRight = spaceRight >= CARD_SPACE_NEEDED;
        const fitsLeft = spaceLeft >= CARD_SPACE_NEEDED;
        let side;
        if (fitsRight && fitsLeft) side = naturalSide;
        else if (fitsRight) side = 'right';
        else if (fitsLeft) side = 'left';
        else side = spaceRight >= spaceLeft ? 'right' : 'left';
        setHover({ id: ability.id, side, cy: rect.top + rect.height / 2, left: rect.left, right: rect.right });
        if (onFanHoverChange) onFanHoverChange(true);
    };

    // Leaving a bubble hides the card after a grace period; the token's
    // creature tooltip is told to stay hidden while the pointer is on the fan
    const handleFanPartLeave = () => {
        scheduleCardClose();
        if (onFanHoverChange) onFanHoverChange(false);
    };

    const handleCardEnter = () => {
        cancelCardClose();
        if (onFanHoverChange) onFanHoverChange(true);
    };

    const handleBubbleClick = (e, ability, raw) => {
        e.stopPropagation();
        e.preventDefault();
        if (!onUseAbility) return;

        // Cards are presentation only. Quick-use records supported action dice
        // only after explicit target selection; manual notices never execute.
        onUseAbility(ability, null, raw);
    };

    const counterScale = squash && squash < 0.999 ? 1 / Math.max(0.2, squash) : 1;

    return (
        <div
            className="creature-ability-fanout"
            style={counterScale !== 1 ? {
                transform: `scaleY(${counterScale})`,
                transformOrigin: '0 0'
            } : undefined}
            onClick={(e) => e.stopPropagation()}
        >
            {visible.items.map(({ raw, mapped: ability }, index) => {
                const angleDeg = angles[index] || 0;
                const angleRad = (angleDeg * Math.PI) / 180;
                const x = Math.round(Math.sin(angleRad) * radius);
                const y = Math.round(-Math.cos(angleRad) * radius);

                const isSpecial = ability.apCost >= 2 || ability.type === 'spell';

                return (
                    <div
                        key={ability.id}
                        ref={(el) => {
                            if (el) bubbleRefs.current[ability.id] = el;
                            else delete bubbleRefs.current[ability.id];
                        }}
                        className={`action-fan-bubble creature-ability-bubble ${isSpecial ? 'special-action' : 'baseline-action'}`}
                        style={{
                            '--tx': `${x}px`,
                            '--ty': `${y}px`,
                            animationDelay: `${index * 35}ms`
                        }}
                        onClick={(e) => handleBubbleClick(e, ability, raw)}
                        onMouseDown={(e) => e.stopPropagation()}
                        onMouseEnter={(e) => handleBubbleEnter(e, ability, x)}
                        onMouseLeave={handleFanPartLeave}
                    >
                        <div className="fan-bubble-icon-wrap">
                            <img
                                src={resolveAbilityIcon(ability)}
                                alt={ability.name}
                                draggable={false}
                                onError={(e) => {
                                    e.target.src = (ABILITY_TYPE_FALLBACK_ICONS[ability.type] || ABILITY_TYPE_FALLBACK_ICONS.special)();
                                }}
                            />
                        </div>

                        <div className={`fan-bubble-ap-pill ${isSpecial ? 'special-cost' : ''}`}>
                            {ability.apCost} AP
                        </div>

                        {isSpecial && <div className="special-flourish-ring" />}
                    </div>
                );
            })}

            {/* Overflow indicator when the creature has many abilities */}
            {visible.hiddenCount > 0 && (
                <div
                    className="action-fan-bubble fan-more-bubble"
                    style={{
                        '--tx': `${Math.round(Math.sin((angles[angles.length - 1] * Math.PI) / 180) * radius)}px`,
                        '--ty': `${Math.round(-Math.cos((angles[angles.length - 1] * Math.PI) / 180) * radius)}px`,
                        animationDelay: `${visible.items.length * 35}ms`
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onMouseEnter={() => onFanHoverChange && onFanHoverChange(true)}
                    onMouseLeave={handleFanPartLeave}
                >
                    <span className="fan-more-label">+{visible.hiddenCount}</span>
                </div>
            )}

            {/* Full spell card for the hovered ability (same card as the inspect
                view). Portaled to <body> so the Party/Target HUD layers
                (z-index 9000) can never cover it. */}
            {hover && hoveredEntry && createPortal(
                <div
                    ref={cardRef}
                    className="fan-ability-card"
                    style={{
                        position: 'fixed',
                        top: `${hover.cy + cardDy}px`,
                        left: hover.side === 'right' ? `${hover.right + 14}px` : `${hover.left - 14}px`,
                        transform: hover.side === 'right' ? 'translateY(-50%)' : 'translate(-100%, -50%)',
                        maxWidth: cardFitW
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onMouseEnter={handleCardEnter}
                    onMouseLeave={handleFanPartLeave}
                >
                    <UnifiedSpellCard
                        spell={transformAbilityToSpell({ ...hoveredEntry.raw, icon: hoveredEntry.mapped.icon })}
                        variant="wizard"
                        showActions={false}
                        showDescription={true}
                        showStats={true}
                        showTags={false}
                    />
                </div>,
                document.body
            )}
        </div>
    );
};

CreatureAbilityFanOut.propTypes = {
    abilities: PropTypes.array,
    creature: PropTypes.object,
    isOpen: PropTypes.bool,
    radius: PropTypes.number,
    squash: PropTypes.number,
    onUseAbility: PropTypes.func,
    onFanHoverChange: PropTypes.func
};

export default CreatureAbilityFanOut;
