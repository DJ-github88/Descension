import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import ReactDOM from 'react-dom';
import ClassTip from './ClassTip';
import { useResourceBarTooltip } from './useResourceBarTooltip';
import { BRASS, inked, washed } from './calmBarPalette';
import '../../styles/class-resource-menu.css';

const renderShellIcon = (icon) => {
    if (!icon) return null;
    if (typeof icon === 'string' && (icon.startsWith('fa ') || icon.startsWith('fas ') || icon.startsWith('far ') || icon.startsWith('fab ') || icon.includes('fa-'))) {
        return <i className={icon} aria-hidden="true" />;
    }
    return icon;
};

const computeMenuCoords = (barEl, menuEl, preferredWidth = 340) => {
    if (!barEl || typeof window === 'undefined') {
        return { top: 16, left: 16, width: preferredWidth, maxHeight: 480 };
    }

    const margin = 10;
    const viewportW = window.innerWidth || 1024;
    const viewportH = window.innerHeight || 768;

    const barRect = barEl.getBoundingClientRect();
    const frame =
        barEl.closest('.party-member-frame') ||
        barEl.closest('.target-hud-frame') ||
        barEl.closest('.character-portrait-hud');
    const anchorRect = frame ? frame.getBoundingClientRect() : barRect;

    const width = Math.min(Number(preferredWidth) || 340, Math.max(240, viewportW - margin * 2));
    let left = anchorRect.left + (anchorRect.width / 2) - (width / 2);
    if (left < margin) left = margin;
    if (left + width > viewportW - margin) {
        left = Math.max(margin, viewportW - width - margin);
    }

    const spaceBelow = Math.max(0, viewportH - anchorRect.bottom - margin - 6);
    const spaceAbove = Math.max(0, anchorRect.top - margin - 6);
    const openBelow = spaceBelow >= 260 || spaceBelow >= spaceAbove;
    const availableVertical = Math.max(180, Math.min(540, viewportH - margin * 2, openBelow ? spaceBelow : spaceAbove));

    const measuredHeight = menuEl ? menuEl.getBoundingClientRect().height : 0;
    const effectiveHeight = measuredHeight > 0 ? Math.min(measuredHeight, availableVertical) : Math.min(320, availableVertical);

    let top = openBelow
        ? anchorRect.bottom + 6
        : anchorRect.top - 6 - effectiveHeight;

    if (top + effectiveHeight > viewportH - margin) {
        top = Math.max(margin, viewportH - margin - effectiveHeight);
    }
    if (top < margin) {
        top = margin;
    }

    return {
        top: Math.round(top),
        left: Math.round(left),
        width: Math.round(width),
        maxHeight: Math.round(availableVertical),
    };
};

/**
 * Shared calm HUD shell for class resource bars: accessible bar trigger,
 * ClassTip hover/focus/touch-'?' tooltip, and viewport-clamped portal menu.
 */
const ClassResourceShell = ({
    className = '',
    menuClassName = '',
    tooltipClassName = '',
    size = 'normal',
    context = 'hud',
    isOwner = false,
    ariaLabel = 'Class Resource',
    icon = '✦',
    tint = BRASS,
    title = 'Class Resource',
    subtitle = null,
    state = null,
    stateTone = 'neutral',
    mechanic = null,
    status = [],
    usage = null,
    hint = null,
    tooltipChildren = null,
    menuTitle = null,
    menuSubtitle = null,
    menuEyebrow = null,
    menuSeal = null,
    menuWidth = 340,
    renderMenuContent = null,
    children = null,
    onToggleMenu = null,
    dataAttributes = {},
    showcase = false,
    accentDeep = null,
    accentWash = null,
    interactive = true,
    infoAriaLabel = null,
}) => {
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [tooltipPinned, setTooltipPinned] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [menuCoords, setMenuCoords] = useState(null);

    const barRef = useRef(null);
    const triggerRef = useRef(null);
    const infoBtnRef = useRef(null);
    const menuRef = useRef(null);

    const isCompact = size === 'small' || context === 'party' || context === 'target';
    const isSheet = context === 'sheet' || size === 'large';
    const hasMenu = Boolean(interactive && typeof renderMenuContent === 'function');

    const resolvedDeep = accentDeep || inked(tint || BRASS, 0.36);
    const resolvedWash = accentWash || washed(tint || BRASS, 0.22);

    const setMenuState = useCallback((updater) => {
        setMenuOpen((prev) => {
            const next = typeof updater === 'function' ? updater(prev) : Boolean(updater);
            if (next !== prev) {
                if (next) {
                    setTooltipPinned(false);
                    setHovered(false);
                }
                if (typeof onToggleMenu === 'function') {
                    onToggleMenu(next);
                }
            }
            return next;
        });
    }, [onToggleMenu]);

    const closeMenu = useCallback((restoreFocus = false) => {
        setMenuState(false);
        if (restoreFocus && triggerRef.current) {
            triggerRef.current.focus();
        }
    }, [setMenuState]);

    const toggleMenu = useCallback(() => {
        if (hasMenu) {
            setMenuState((prev) => !prev);
        } else {
            setTooltipPinned((prev) => !prev);
        }
    }, [hasMenu, setMenuState]);

    const isTooltipVisible = tooltipPinned || (!menuOpen && (hovered || focused));

    const tooltipRef = useResourceBarTooltip(
        barRef,
        isTooltipVisible,
        [title, subtitle, state, stateTone, mechanic, usage, hint, size, context, isOwner, isTooltipVisible],
        { preferredWidth: 320, preferredHeight: 220 }
    );

    const updateMenuPosition = useCallback(() => {
        if (!menuOpen || !barRef.current) return;
        setMenuCoords(computeMenuCoords(barRef.current, menuRef.current, menuWidth));
    }, [menuOpen, menuWidth]);

    useLayoutEffect(() => {
        if (!menuOpen) {
            setMenuCoords(null);
            return undefined;
        }
        updateMenuPosition();
        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(updateMenuPosition)
            : null;
        window.addEventListener('resize', updateMenuPosition);
        return () => {
            if (raf !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(raf);
            }
            window.removeEventListener('resize', updateMenuPosition);
        };
    }, [menuOpen, updateMenuPosition]);

    useEffect(() => {
        if (!menuOpen && !isTooltipVisible) return undefined;

        const handleMouseDown = (e) => {
            if (!menuOpen && !tooltipPinned) return;
            const inMenu = menuRef.current && menuRef.current.contains(e.target);
            const inBar = barRef.current && barRef.current.contains(e.target);
            if (!inMenu && !inBar) {
                setMenuState(false);
                setTooltipPinned(false);
            }
        };

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                const wasMenuOpen = menuOpen;
                setMenuState(false);
                setTooltipPinned(false);
                setHovered(false);
                setFocused(false);
                if (wasMenuOpen && triggerRef.current) {
                    triggerRef.current.focus();
                }
            }
        };

        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [menuOpen, tooltipPinned, isTooltipVisible, setMenuState]);

    const handleTriggerClick = (e) => {
        if (e.target !== e.currentTarget && e.target.closest('button, input, select, textarea, a, [data-crm-no-toggle]')) {
            return;
        }
        e.stopPropagation();
        toggleMenu();
    };

    const handleTriggerKeyDown = (e) => {
        if (e.target !== e.currentTarget && e.target.closest('button, input, select, textarea, a, [data-crm-no-toggle]')) {
            return;
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            e.stopPropagation();
            toggleMenu();
        } else if (e.key === 'Escape') {
            e.stopPropagation();
            const wasMenuOpen = menuOpen;
            setMenuState(false);
            setTooltipPinned(false);
            setHovered(false);
            setFocused(false);
            if (wasMenuOpen && triggerRef.current) {
                triggerRef.current.focus();
            }
        }
    };

    const handleInfoClick = (e) => {
        e.stopPropagation();
        setMenuState(false);
        setTooltipPinned((prev) => !prev);
    };

    const handleInfoKeyDown = (e) => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            setTooltipPinned(false);
            setHovered(false);
            setFocused(false);
        }
    };

    const resolvedSeal = (() => {
        if (menuSeal !== null && menuSeal !== undefined) return menuSeal;
        if (state !== null && state !== undefined && String(state).length <= 5) return state;
        return renderShellIcon(icon);
    })();

    const coords = menuOpen ? (menuCoords || computeMenuCoords(barRef.current, null, menuWidth)) : null;

    return (
        <section
            ref={barRef}
            aria-label={ariaLabel}
            data-crm-size={size}
            data-crm-context={context}
            data-crm-owner={isOwner ? 'true' : 'false'}
            data-crm-showcase={showcase ? 'true' : 'false'}
            {...dataAttributes}
            className={`crm-shell crm-size-${size} crm-ctx-${context} ${isOwner ? 'is-owner' : 'is-viewer'} ${showcase ? 'is-showcase' : ''} ${className}`.trim()}
            style={{
                '--crm-accent': tint || BRASS,
                '--crm-accent-deep': resolvedDeep,
                '--crm-wash': resolvedWash,
            }}
        >
            <div className="crm-bar-row">
                <div
                    ref={triggerRef}
                    role="button"
                    tabIndex={0}
                    className="crm-trigger"
                    aria-label={hasMenu ? `${ariaLabel} — open menu` : `${ariaLabel} — show details`}
                    aria-expanded={hasMenu ? menuOpen : tooltipPinned}
                    aria-haspopup={hasMenu ? 'dialog' : undefined}
                    onClick={handleTriggerClick}
                    onKeyDown={handleTriggerKeyDown}
                    onMouseEnter={() => setHovered(true)}
                    onMouseLeave={() => setHovered(false)}
                    onFocus={() => setFocused(true)}
                    onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) {
                            setFocused(false);
                        }
                    }}
                >
                    {children}
                </div>
                <button
                    ref={infoBtnRef}
                    type="button"
                    className={`crm-info-btn ${tooltipPinned ? 'is-active' : ''}`}
                    aria-label={infoAriaLabel || `${title} info`}
                    aria-expanded={tooltipPinned}
                    aria-pressed={tooltipPinned}
                    title={`Show ${title} info`}
                    onClick={handleInfoClick}
                    onMouseDown={(e) => e.stopPropagation()}
                    onKeyDown={handleInfoKeyDown}
                >
                    ?
                </button>
            </div>

            {isTooltipVisible && typeof document !== 'undefined' && ReactDOM.createPortal(
                <div
                    ref={tooltipRef}
                    role="tooltip"
                    className={`unified-resourcebar-tooltip pathfinder-tooltip ${tooltipClassName}`.trim()}
                    style={{ position: 'fixed', left: 0, top: 0, opacity: 0, pointerEvents: 'none', zIndex: 100000 }}
                >
                    <ClassTip
                        icon={icon}
                        tint={tint}
                        title={title}
                        subtitle={subtitle}
                        state={state}
                        stateTone={stateTone}
                        mechanic={mechanic}
                        status={status}
                        usage={usage}
                        hint={hint}
                    >
                        {tooltipChildren}
                    </ClassTip>
                </div>,
                document.body
            )}

            {menuOpen && hasMenu && coords && typeof document !== 'undefined' && ReactDOM.createPortal(
                <div
                    ref={menuRef}
                    role="dialog"
                    aria-label={`${menuTitle || title} Menu`}
                    className={`unified-context-menu class-resource-menu crm-menu-portal ${menuClassName}`.trim()}
                    onMouseDown={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation();
                    }}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent?.stopImmediatePropagation) e.nativeEvent.stopImmediatePropagation();
                    }}
                    style={{
                        position: 'fixed',
                        top: `${coords.top}px`,
                        left: `${coords.left}px`,
                        width: `${coords.width}px`,
                        maxHeight: `${coords.maxHeight}px`,
                        overflowY: 'auto',
                        zIndex: 100000,
                        '--crm-accent': tint || BRASS,
                    }}
                >
                    <div
                        className="cm crm-shell-menu"
                        style={{
                            '--cm-accent': tint || BRASS,
                            '--cm-accent-deep': resolvedDeep,
                            '--cm-wash': resolvedWash,
                        }}
                    >
                        <header className="cm-head">
                            <span className="cm-seal" aria-hidden="true">
                                {resolvedSeal}
                            </span>
                            <div className="cm-titles">
                                {menuEyebrow && <div className="cm-eyebrow">{menuEyebrow}</div>}
                                <div className="cm-title">{menuTitle || title}</div>
                                {(menuSubtitle || subtitle) && (
                                    <div className="cm-sub">{menuSubtitle || subtitle}</div>
                                )}
                            </div>
                            <button
                                type="button"
                                className="cm-x"
                                aria-label={`Close ${menuTitle || title} menu`}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    closeMenu(true);
                                }}
                            >
                                <i className="fas fa-times" aria-hidden="true" />
                            </button>
                        </header>
                        {renderMenuContent({
                            closeMenu: () => closeMenu(true),
                            isCompact,
                            isSheet,
                        })}
                    </div>
                </div>,
                document.body
            )}
        </section>
    );
};

export default ClassResourceShell;
