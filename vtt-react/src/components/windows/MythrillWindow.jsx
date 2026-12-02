import React, { useRef, useState, forwardRef, useImperativeHandle, useEffect, useCallback } from 'react';
import { Resizable } from 'react-resizable';
import { createPortal } from 'react-dom';
import DraggableWindow from './DraggableWindow';
import TabDropdownButton from '../common/TabDropdownButton';
import useSettingsStore from '../../store/settingsStore';
import useWindowManagerStore from '../../store/windowManagerStore';
import { getSafePortalTarget } from '../../utils/portalUtils';
import { getIconUrl } from '../../utils/assetManager';
import { usePrivateWindowIsolation } from '../../persistence/PrivateProjectionBoundary';
import '../../styles/wow-window.css';
import '../../styles/draggable-window.css';
import 'react-resizable/css/styles.css';

const MythrillWindow = forwardRef((props, ref) => {
    const {
        title,
        children,
        isOpen,
        onClose,
        defaultPosition = { x: 100, y: 100 },
        defaultSize = { width: 400, height: 600 },
        customHeader,
        headerTabs = [],
        tabs = null,
        activeTab,
        onTabChange,
        centered = false,
        bounds = "body",
        onDrag = null,
        onResize = null,
        handleClassName = "window-header,.wow-window-drag-handle",
        className = "",
        resizable = true,
        minConstraints = [300, 400],
        maxConstraints = [2560, 1600],
        modal = false,
        backdrop = true,
        centerTitle = false,
        // When true, only the header/tab strip starts a drag (legacy
        // behaviour). By default the window-content background is also a drag
        // surface so tab-styled windows (no visible header bar) stay movable.
        disableContentDrag = false,
        // Optional react-draggable `cancel` selector override. The default
        // keeps form controls, links, media, canvas/maps, HTML5-draggable
        // elements and `.window-no-drag` regions interactive, while leaving
        // the tab buttons themselves draggable (a real drag suppresses the
        // follow-up click, so tab switching still works on plain clicks).
        cancel = null,
        // P5-01: account-private window. While a handoff/retirement is active
        // the window is hidden (and unmounted) so the previous owner's portal
        // content can never remain visible under the new live principal.
        privateProjection = false,
        ariaLabel
    } = props;

    // Ensure title is always defined. Allow explicit empty string to suppress the title.
    const safeTitle = title === undefined || title === null ? 'Window' : title;

    // Create refs for components (hooks must be called before early returns)
    const draggableRef = useRef(null);
    const windowElementRef = useRef(null);

    // P5-01: private windows that portal to document.body must also disappear
    // during account handoff. The hook hides the live portal node in the same
    // gate notification and unmounts the window while isolation is active.
    const privateIsolated = usePrivateWindowIsolation(windowElementRef, privateProjection === true);

    // Generate unique window ID (stable across re-renders)
    const windowId = useRef(`wow-window-${Date.now()}-${Math.random()}`).current;

    // Get window scale from store
    const windowScale = useSettingsStore(state => state.windowScale);

    // Window manager store actions
    const registerWindow = useWindowManagerStore(state => state.registerWindow);
    const bringToFront = useWindowManagerStore(state => state.bringToFront);
    const unregisterWindow = useWindowManagerStore(state => state.unregisterWindow);
    const layoutVersion = useWindowManagerStore(state => state.layoutVersion);

    const initialClampedSize = (() => {
        if (typeof window === 'undefined') {
            return { width: defaultSize.width, height: defaultSize.height };
        }
        return {
            width: Math.min(defaultSize.width, Math.max(300, window.innerWidth - 24)),
            height: Math.min(defaultSize.height, Math.max(260, window.innerHeight - 64))
        };
    })();

    // Compute a cascade offset once on mount so successive windows don't pile
    // at the same (x, y). Centered windows skip this (they self-position).
    const cascadedPosition = useState(() => {
        if (centered || typeof window === 'undefined') return defaultPosition;
        const offset = useWindowManagerStore.getState().getCascadeOffset();
        const rawX = defaultPosition.x + offset.x;
        const rawY = defaultPosition.y + offset.y;
        const maxX = Math.max(12, window.innerWidth - initialClampedSize.width - 12);
        const maxY = Math.max(12, window.innerHeight - initialClampedSize.height - 48);
        return {
            x: Math.max(12, Math.min(rawX, maxX)),
            y: Math.max(12, Math.min(rawY, maxY))
        };
    })[0];

    // State for window size
    const [windowSize, setWindowSize] = useState(initialClampedSize);

    // Listen for window scale changes - DraggableWindow now handles scaling properly
    useEffect(() => {
        const handleWindowScaleChange = () => {
            // DraggableWindow handles all scaling with proper hit detection
        };

        window.addEventListener('windowScaleChanged', handleWindowScaleChange);
        return () => window.removeEventListener('windowScaleChanged', handleWindowScaleChange);
    }, [windowScale]);

    // Expose methods to parent component
    useImperativeHandle(ref, () => ({
        getElement: () => windowElementRef.current,
        centerWindow: () => {
            if (draggableRef.current) {
                draggableRef.current.centerWindow();
            }
        }
    }));

    const hasBeenCentered = useRef(false);
    const prevCentered = useRef(centered);

    // Effect to handle window centering
    useEffect(() => {
        // Center the window on mount if centered is true, but only once
        if (centered && draggableRef.current && !hasBeenCentered.current) {
            // Use a timeout to ensure the window has rendered with its actual size
            const timer = setTimeout(() => {
                if (draggableRef.current) {
                    draggableRef.current.centerWindow();
                    hasBeenCentered.current = true;
                }
            }, 100);

            return () => clearTimeout(timer);
        }
    }, [centered]);

    // Reset centering flag if centered prop changes or window re-opens
    useEffect(() => {
        if (centered && !prevCentered.current) {
            hasBeenCentered.current = false;
        }
        prevCentered.current = centered;
    }, [centered]);

    // Effect to handle window resize for centered windows
    useEffect(() => {
        if (centered) {
            const handleResize = () => {
                if (draggableRef.current) {
                    draggableRef.current.centerWindow();
                }
            };

            window.addEventListener('resize', handleResize);
            return () => window.removeEventListener('resize', handleResize);
        }
    }, [centered]);

    // Track if window is being dragged or resized to prevent conflicts
    const [isDragging, setIsDragging] = useState(false);
    const [isResizing, setIsResizing] = useState(false);
    const [zIndex, setZIndex] = useState(1000);

    // Register window with window manager on mount
    useEffect(() => {
        const windowType = modal ? 'modal' : 'window';
        const initialZIndex = registerWindow(windowId, windowType, onClose);
        setZIndex(initialZIndex);

        return () => {
            unregisterWindow(windowId);
        };
    }, [windowId, registerWindow, unregisterWindow, modal]); // onClose intentionally omitted – it's kept fresh via updateWindowOnClose below

    // Keep the latest onClose in a ref so we can register a STABLE wrapper with
    // the window manager. This breaks an infinite loop: previously the effect
    // depended on `onClose`, and parent components (e.g. Navigation) frequently
    // pass a new inline onClose on every render. Each call to
    // updateWindowOnClose replaced the store's `windows` Map, which re-rendered
    // those parents, which produced yet another new onClose reference, etc.
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    // Register a stable wrapper once per window. The wrapper always invokes the
    // freshest onClose via the ref, so we never need to re-register.
    useEffect(() => {
        const updateWindowOnClose = useWindowManagerStore.getState().updateWindowOnClose;
        if (updateWindowOnClose) {
            const stableWrapper = () => {
                if (typeof onCloseRef.current === 'function') {
                    onCloseRef.current();
                }
            };
            updateWindowOnClose(windowId, stableWrapper);
        }
    }, [windowId]);

    // Bring window to front when it opens
    useEffect(() => {
        if (isOpen) {
            // Small delay to ensure the window is registered first
            const timer = setTimeout(() => {
                const newZIndex = bringToFront(windowId);
                if (newZIndex) {
                    setZIndex(newZIndex);
                }
            }, 0);
            return () => clearTimeout(timer);
        }
    }, [isOpen, windowId, bringToFront]);

    // Handle window click to bring to front
    const handleWindowClick = useCallback((e) => {
        e.stopPropagation();

        if (!windowElementRef.current) return;
        if (!windowElementRef.current.contains(e.target)) return;

        const target = e.target;
        if (target.tagName === 'BUTTON' ||
            target.tagName === 'INPUT' ||
            target.tagName === 'SELECT' ||
            target.tagName === 'TEXTAREA' ||
            target.closest('button') ||
            target.closest('input') ||
            target.closest('select') ||
            target.closest('textarea')) {
            return;
        }

        if (!isDragging) {
            const newZIndex = bringToFront(windowId);
            if (newZIndex) {
                setZIndex(newZIndex);
            }
        }
    }, [isDragging, windowId, bringToFront]);

    const handleWindowMouseDown = useCallback((e) => {
        if (!isDragging && windowElementRef.current && windowElementRef.current.contains(e.target)) {
            const newZIndex = bringToFront(windowId);
            if (newZIndex) {
                setZIndex(newZIndex);
            }
        }
    }, [isDragging, windowId, bringToFront]);

    // Ref to track resize size and RAF handle for smooth resizing
    const resizeSizeRef = useRef({ width: windowSize.width, height: windowSize.height });
    const rafResizeRef = useRef(null);

    // Handle resize start - disable transitions for smooth resizing
    const handleResizeStart = useCallback((event) => {
        setIsResizing(true);
        document.body.classList.add('window-resizing');
        // Sync resizing state to store
        useWindowManagerStore.getState().setResizingWindowId(windowId);
        
        // Store initial size
        resizeSizeRef.current = { width: windowSize.width, height: windowSize.height };
        // Bring window to front when resize starts
        const newZIndex = bringToFront(windowId);
        if (newZIndex) {
            setZIndex(newZIndex);
        }
    }, [windowId, bringToFront, windowSize.width, windowSize.height]);

    // Handle resize - directly update window size for responsive tracking
    const handleResize = useCallback((event, { size }) => {
        setWindowSize({
            width: size.width,
            height: size.height
        });
    }, []);

    // Handle resize stop - notify parent once when done
    const handleResizeStop = useCallback((event, { size }) => {
        setIsResizing(false);
        document.body.classList.remove('window-resizing');
        useWindowManagerStore.getState().setResizingWindowId(null);

        if (onResize) {
            onResize(size);
        }
    }, [onResize]);

    // Handle drag start/stop to prevent resize conflicts. Returning false
    // vetoes the drag (honoured by DraggableWindow) so window moves never
    // fight item/token drags originating inside the window content.
    const handleDragStart = useCallback(() => {
        // Don't allow window dragging if an item is being dragged
        if (window.isDraggingItem) {
            return false;
        }

        setIsDragging(true);
        // Sync dragging state to store
        useWindowManagerStore.getState().setDraggingWindowId(windowId);
        
        // Bring window to front when drag starts
        const newZIndex = bringToFront(windowId);
        if (newZIndex) {
            setZIndex(newZIndex);
        }
    }, [windowId, bringToFront]);

    const handleDragStop = useCallback((position) => {
        setIsDragging(false);
        // Clear dragging state in store
        useWindowManagerStore.getState().setDraggingWindowId(null);

        if (onDrag) {
            onDrag(position);
        }
    }, [onDrag]);

    useEffect(() => {
        if (!modal || !isOpen) return;
        const dialog = windowElementRef.current;
        if (!dialog) return;

        const previouslyFocused = document.activeElement;
        dialog.focus();

        const handleKeydown = (e) => {
            if (e.key === 'Tab') {
                const items = dialog.querySelectorAll(
                    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                );
                if (items.length === 0) return;
                const first = items[0];
                const last = items[items.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        };
        dialog.addEventListener('keydown', handleKeydown);

        return () => {
            dialog.removeEventListener('keydown', handleKeydown);
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                try { previouslyFocused.focus(); } catch (_) {}
            }
        };
    }, [modal, isOpen]);

    // Don't render if not open (early return after all hooks)
    if (!isOpen) return null;

    // P5-01: a private window renders nothing while the private projection is
    // isolated (handoff pending/retiring/loading or a fail-closed hold).
    if (privateIsolated) return null;

    // Use createPortal to render the window at the document body level
    // This ensures it's not constrained by any parent containers
    const portalTarget = getSafePortalTarget();

    // Safety check - don't render if no portal target available
    if (!portalTarget) {
        console.error('MythrillWindow: No portal target available, cannot render');
        return null;
    }

    // Drag handles: the classic header bar plus the protruding tab strips
    // (most windows hide the header and show only tabs) plus — unless opted
    // out — the window-content background itself.
    const defaultHandles = "window-header, wow-window-drag-handle, wow-custom-header-handle, spellbook-tab-container, tk-tab-container, tt-custom-header, library-drag-handle";
    const contentHandle = disableContentDrag ? "" : ", window-content";
    const effectiveHandles = (handleClassName
        ? Array.from(new Set(`${defaultHandles}${contentHandle}, ${handleClassName}`.split(',').map(s => s.trim().replace(/^\./, '')))).join(', ')
        : `${defaultHandles}${contentHandle}`).trim().replace(/,\s*$/, '');

    // Tab buttons stay draggable (they live inside the tab-strip handles) so
    // they are carved OUT of the button cancel below. Every other button, form
    // control, link, media element, canvas/map and `.window-no-drag` region
    // cancels content-drag and keeps its native behaviour.
    const DEFAULT_DRAG_CANCEL = 'input, select, textarea, '
        + 'button:not(.spellbook-tab-button):not(.tk-tab):not(.window-header-tab):not(.tab-overflow-trigger), '
        + 'a, a[href], [role="button"], [role="menu"], [role="menuitem"], [role="option"], '
        + '[contenteditable="true"], [contenteditable=""], '
        + '[data-no-drag], .window-no-drag, .window-no-drag *, '
        + '[draggable="true"], .react-resizable-handle, canvas, audio, video';
    const effectiveCancel = cancel ?? (disableContentDrag ? undefined : DEFAULT_DRAG_CANCEL);

    const closeControl = (
        <button
            className="window-close wow-window-close-btn"
            aria-label="Close"
            onClick={(e) => {
                e.stopPropagation();
                if (onClose) onClose();
            }}
        >
            {"×"}
        </button>
    );
    const effectiveTabs = (tabs && tabs.length > 0) ? tabs : (headerTabs && headerTabs.length > 0 ? headerTabs : null);
    const resolvedCustomHeader = customHeader !== undefined ? customHeader : (effectiveTabs ? (
        <TabDropdownButton
            tabs={effectiveTabs}
            activeTab={activeTab}
            onTabClick={onTabChange}
            onDropdownTabClick={onTabChange}
        />
    ) : null);
    const hasHeader = Boolean(resolvedCustomHeader || safeTitle);

    return createPortal(
        <React.Fragment>
            {modal && backdrop !== false && (
                <div
                    className="wow-window-modal-backdrop"
                    style={{ zIndex: zIndex - 1 }}
                    onClick={backdrop === 'static' ? undefined : () => { if (onClose) onClose(); }}
                    aria-hidden="true"
                />
            )}
        <DraggableWindow
            ref={draggableRef}
            isOpen={isOpen}
            defaultPosition={cascadedPosition}
            defaultSize={windowSize}
            centered={centered}
            bounds={bounds}
            handleClassName={effectiveHandles}
            cancel={effectiveCancel}
            zIndex={zIndex}
            onDragStart={handleDragStart}
            onDragStop={handleDragStop}
            className={isResizing ? 'resizing' : ''}
            resetSignal={layoutVersion}
        >
            <Resizable
                width={windowSize.width}
                height={windowSize.height}
                minConstraints={minConstraints}
                maxConstraints={maxConstraints}
                onResizeStart={handleResizeStart}
                onResize={handleResize}
                onResizeStop={handleResizeStop}
                resizeHandles={resizable ? ['se'] : []}
                transformScale={windowScale}
            >
                <div
                    className={`wow-window adventurer-window ${className}`}
                    style={{
                        width: windowSize.width,
                        height: windowSize.height
                    }}
                    ref={windowElementRef}
                    role="dialog"
                    aria-modal={modal ? true : undefined}
                    aria-label={ariaLabel || safeTitle || 'Window'}
                    tabIndex={modal ? -1 : undefined}
                    onClick={handleWindowClick}
                    onMouseDown={handleWindowMouseDown}
                >
                    {resolvedCustomHeader ? (
                        <div className="window-header wow-custom-header-handle">
                            <div className="adventurer-window-tabs">{resolvedCustomHeader}</div>
                            <div className="adventurer-window-actions">
                                {safeTitle && <div className={`window-title ${centerTitle ? 'centered' : 'window-title-right'}`}>{safeTitle}</div>}
                                {closeControl}
                            </div>
                        </div>
                    ) : safeTitle ? (
                        <div className="window-header wow-custom-header-handle">
                            <div className="adventurer-window-tabs"></div>
                            <div className="adventurer-window-actions">
                                <div className={`window-title ${centerTitle ? 'centered' : 'window-title-right'}`}>{safeTitle}</div>
                                {closeControl}
                            </div>
                        </div>
                    ) : null}
                    <div className={`window-content${disableContentDrag ? '' : ' window-content-draggable'}`} tabIndex={-1}>
                        {!hasHeader && closeControl}
                        {children}
                    </div>
                </div>
            </Resizable>
        </DraggableWindow>
        </React.Fragment>,
        portalTarget
    );
});

// Add display name to fix React warning about missing static flag
MythrillWindow.displayName = 'MythrillWindow';

export default MythrillWindow;
