import React, { useState, useEffect, useLayoutEffect, useCallback, lazy, Suspense, Fragment, useRef, useMemo } from 'react';
import ReactDOM from 'react-dom';
import Draggable from 'react-draggable';
import useGameStore from '../store/gameStore';
import useLevelEditorStore from '../store/levelEditorStore';
import usePartyStore from '../store/partyStore';
import useWindowManagerStore from '../store/windowManagerStore';
import usePresenceStore from '../store/presenceStore';
import MythrillWindow from './windows/MythrillWindow';
import useCombatStore from '../store/combatStore';
import useInventoryStore from '../store/inventoryStore';
import ErrorBoundary from './common/ErrorBoundary';
import TabDropdownButton from './common/TabDropdownButton';
import CharacterSheetWindow from './character-sheet/CharacterSheetWindow';
import '../styles/resizable-nav.css';
import useIsPhone from '../hooks/useIsPhone';

const SettingsWindow = lazy(() => import('./windows/SettingsWindow'));
const ExitGameConfirmDialog = lazy(() => import('./dialogs/ExitGameConfirmDialog'));

const InventoryWindow = lazy(() => import('./windows/InventoryWindow'));
const LibraryWindow = lazy(() => import('./windows/LibraryWindow'));
const Toolkit = lazy(() => import('./windows/Toolkit'));
const SpellbookWindow = lazy(() => import('./windows/SpellbookWindow'));
const CampaignManagerWindow = lazy(() => import('./windows/CampaignManagerWindow'));
const PlayerJournalWindow = lazy(() => import('./windows/PlayerJournalWindow'));
const PlayerDisplayOverlay = lazy(() => import('./dialogs/PlayerDisplayOverlay'));
const TalentTreeWindow = lazy(() =>
    import('./windows/TalentTreeWindow').catch(err => {
        console.error('Failed to load TalentTreeWindow:', err);
        return { default: () => <div>Error loading Talent Tree</div> };
    })
);
const QuestLogWindow = lazy(() =>
    import('./windows/QuestLogWindow').catch(err => {
        console.error('Failed to load QuestLogWindow:', err);
        return { default: () => <div>Error loading Quest Log</div> };
    })
);
const GlobalChatWindowWrapper = lazy(() =>
    import('./social/GlobalChatWindowWrapper').catch(err => {
        console.error('Failed to load GlobalChatWindowWrapper:', err);
        return {
            default: () => (
                <div style={{ padding: '20px', textAlign: 'center', color: '#ff6b6b' }}>
                    <h3>🚫 Community Window Unavailable</h3>
                    <p>The community features are temporarily unavailable.</p>
                    <p>Please try refreshing the page.</p>
                </div>
            )
        };
    })
);
const CraftingWindow = lazy(() =>
    import('./windows/CraftingWindow').catch(err => {
        console.error('Failed to load CraftingWindow:', err);
        return {
            default: () => (
                <div style={{ padding: '20px', textAlign: 'center', color: '#ff6b6b' }}>
                    <h3>🔨 Crafting Window Unavailable</h3>
                    <p>The crafting system is temporarily unavailable.</p>
                    <p>Please try refreshing the page.</p>
                </div>
            )
        };
    })
);

const PlayerTravelDashboard = lazy(() =>
    import('./windows/PlayerTravelDashboard').catch(err => {
        console.error('Failed to load PlayerTravelDashboard:', err);
        return {
            default: () => (
                <div style={{ padding: '20px', textAlign: 'center', color: '#ff6b6b' }}>
                    <h3>Travel Dashboard Unavailable</h3>
                    <p>The travel system is temporarily unavailable.</p>
                    <p>Please try refreshing the page.</p>
                </div>
            )
        };
    })
);

// Quest Log Window Wrapper - simplified to prevent double window loading
function QuestLogWindowWrapper({ isOpen, onClose }) {
    // Use the QuestLogWindow directly without nesting it in another MythrillWindow
    // This prevents the double window loading issue
    return (
        <QuestLogWindow
            isOpen={isOpen}
            onClose={onClose}
        // Remove contentOnly to let QuestLogWindow handle its own window
        />
    );
}

// Settings Window Wrapper with spellbook-style tabs
function SettingsWindowWrapper({ isOpen, onClose }) {
    const [activeTab, setActiveTab] = useState('interface');
    const isGMMode = useGameStore(state => state.isGMMode);
    // Select the (stable) actions individually. A bare useWindowManagerStore() subscribes to the whole store,
    // so every window drag start/stop re-rendered this component and everything under it.
    // layoutVersion is subscribed on purpose so a layout reset still re-reads saved positions.
    const getWindowPosition = useWindowManagerStore(state => state.getWindowPosition);
    const getWindowSize = useWindowManagerStore(state => state.getWindowSize);
    const setWindowPosition = useWindowManagerStore(state => state.setWindowPosition);
    const setWindowSize = useWindowManagerStore(state => state.setWindowSize);
    useWindowManagerStore(state => state.layoutVersion);

    const SETTINGS_ID = 'settings';
    const savedPos = getWindowPosition(SETTINGS_ID, { x: 100, y: 100 });
    const savedSize = getWindowSize(SETTINGS_ID, { width: 800, height: 600 });

    const handleDrag = useCallback((pos) => {
        setWindowPosition(SETTINGS_ID, { x: pos.x, y: pos.y });
    }, [setWindowPosition]);

    const handleResize = useCallback((size) => {
        setWindowSize(SETTINGS_ID, size);
    }, [setWindowSize]);

    // Tab definitions - filter based on GM/Player mode
    const getAllTabs = () => [
        {
            id: 'interface',
            label: 'Interface',
            icon: 'fa-sliders-h'
        },
        {
            id: 'gameplay',
            label: 'Gameplay',
            icon: 'fa-dice-d20'
        }
    ];

    const getVisibleTabs = () => {
        const allTabs = getAllTabs();
        if (isGMMode) {
            // GM sees all tabs
            return allTabs;
        } else {
            // Player mode - only show Interface tab
            return allTabs.filter(tab => tab.id === 'interface');
        }
    };

    const tabs = getVisibleTabs();

    // Reset to interface tab when switching to player mode
    useEffect(() => {
        if (!isGMMode && activeTab !== 'interface') {
            setActiveTab('interface');
        }
    }, [isGMMode, activeTab]);

    return (
        <MythrillWindow
            isOpen={isOpen}
            onClose={onClose}
            title="Settings"
            defaultSize={savedSize}
            defaultPosition={savedPos}
            onDrag={handleDrag}
            onResize={handleResize}
            customHeader={
                <TabDropdownButton
                    tabs={tabs}
                    activeTab={activeTab}
                    onTabClick={setActiveTab}
                />
            }
        >
            <Suspense fallback={
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%', color: '#8b6f47', fontFamily: 'Bookman Old Style, serif' }}>
                    Loading Settings...
                </div>
            }>
                <SettingsWindow activeTab={activeTab} />
            </Suspense>
        </MythrillWindow>
    );
}




// Define buttons array outside component to avoid any temporal dead zone issues
// Centre the nav bar, but keep it clear of the player frame (top-left, ~350px wide)
// on narrower screens where the centred position would overlap it.
const PLAYER_FRAME_CLEARANCE = 352;
const centeredNavX = (width) => {
    const centered = Math.max(20, (window.innerWidth - width) / 2);
    if (centered >= PLAYER_FRAME_CLEARANCE) return centered;
    return window.innerWidth - width - 20 >= PLAYER_FRAME_CLEARANCE ? PLAYER_FRAME_CLEARANCE : centered;
};

const NAVIGATION_BUTTONS = [
    {
        id: 'character',
        title: 'Character Sheet',
        shortcut: 'C',
        svg: <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
    },
    {
        id: 'inventory',
        title: 'Inventory',
        shortcut: 'B',
        svg: <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
    },
    {
        id: 'crafting',
        title: 'Crafting',
        shortcut: 'R',
        svg: <path d="M12 2l3.09 6.26L22 9l-5 4.87L18.18 22 12 18.77 5.82 22 7 13.87 2 9l6.91-.74L12 2z" />
    },
    {
        id: 'spellbook',
        title: 'Spellbook',
        shortcut: 'S',
        svg: <path d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    },
    {
        id: 'library',
        title: 'Library',
        shortcut: 'L',
        svg: <>
            <path d="M4 6h16M4 12h16M4 18h16" />
            <path d="M8 6v12M16 6v12" />
            <circle cx="12" cy="6" r="1" />
            <circle cx="12" cy="12" r="1" />
            <circle cx="12" cy="18" r="1" />
        </>,
    },
    {
        id: 'armory',
        title: 'Armory (Item Library)',
        shortcut: 'I',
        gmOnly: true,
        svg: <>
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="M12 6v12" />
            <path d="M9 10h6" />
        </>,
    },
    {
        id: 'bestiary',
        title: 'Bestiary (Creatures)',
        shortcut: 'N',
        gmOnly: true,
        svg: <>
            <path d="M12 11c1.5 0 3 1 3 3 0 1.5-1.5 3-3 3s-3-1.5-3-3c0-2 1.5-3 3-3z" />
            <circle cx="8" cy="8" r="1.5" />
            <circle cx="12" cy="6" r="1.5" />
            <circle cx="16" cy="8" r="1.5" />
            <circle cx="6" cy="11" r="1" />
            <circle cx="18" cy="11" r="1" />
        </>,
    },
    {
        id: 'atlas',
        title: 'Atlas (Map Library)',
        shortcut: 'A',
        gmOnly: true,
        svg: <>
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
            <line x1="8" y1="2" x2="8" y2="18" />
            <line x1="16" y1="6" x2="16" y2="22" />
        </>,
    },
    {
        id: 'quests',
        title: 'Quest Log',
        shortcut: 'Q',
        svg: <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
    },
    {
        id: 'journal',
        title: 'Journal & Sourcebook',
        shortcut: 'J',
        svg: <>
            <path d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" />
        </>
    },
    {
        id: 'campaign',
        title: 'Campaign Manager',
        shortcut: 'P',
        svg: <>
            <path d="M12 2l3.09 6.26L22 9l-5 4.87L18.18 22 12 18.77 5.82 22 7 13.87 2 9l6.91-.74L12 2z" />
            <path d="M8 14l2 2 4-4" />
            <circle cx="12" cy="8" r="2" />
        </>,
        premium: true
    },
    {
        id: 'community',
        title: 'Community',
        shortcut: 'H',
        svg: <path d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
    },

    {
        id: 'combat',
        title: 'Combat Initiator',
        shortcut: 'X',
        svg: <>
            <path d="M12 2L2 7v10c0 5.55 3.84 9.74 9 11 5.16-1.26 9-5.45 9-11V7l-10-5z" />
            <path d="M9 12l2 2 4-4" />
        </>,
    },

    {
        id: 'settings',
        title: 'Settings',
        shortcut: 'G',
        window: SettingsWindow,
        svg: <>
            <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path d="M12 15a3 3 0 100-6 3 3 0 000 6z" />
        </>
    },



    {
        id: 'travel',
        title: 'Travel',
        shortcut: 'W',
        playerOnly: true,
        svg: <>
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 110-5 2.5 2.5 0 010 5z" />
            <path d="M12 11.5a2.5 2.5 0 110-5 2.5 2.5 0 010 5z" />
        </>
    },

    {
        id: 'leveleditor',
        title: 'Level Editor',
        shortcut: 'E',
        gmOnly: true,
        svg: <>
            <rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="currentColor" strokeWidth="2"/>
            <path d="M9 3v18M15 3v18M3 9h18M3 15h18" stroke="currentColor" strokeWidth="1" opacity="0.6"/>
            <rect x="9" y="9" width="6" height="6" fill="currentColor" opacity="0.3"/>
        </>
    },
    {
        id: 'locationscene',
        title: 'Exploration Mode',
        shortcut: 'M',
        gmOnly: true,
        svg: <>
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 110-5 2.5 2.5 0 010 5z" />
            <circle cx="12" cy="9" r="2.5" fill="currentColor"/>
        </>
    },
    {
        id: 'toolkit',
        title: 'GM Toolkit',
        shortcut: 'K',
        gmOnly: true,
        svg: <>
            <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="currentColor"/>
            <polygon points="12,2 13.5,10 16,8 14,10.5 22,12 14,13.5 16,16 13.5,14 12,22 10.5,14 8,16 10,13.5 2,12 10,10.5 8,8 10.5,10" fill="currentColor" opacity="0.8"/>
            <polygon points="12,2 13.5,10 12,8 10.5,10" fill="currentColor" opacity="0.6"/>
            <polygon points="12,22 10.5,14 12,16 13.5,14" fill="currentColor" opacity="0.6"/>
            <polygon points="2,12 10,10.5 8,12 10,13.5" fill="currentColor" opacity="0.4"/>
            <polygon points="22,12 14,13.5 16,12 14,10.5" fill="currentColor" opacity="0.4"/>
            <circle cx="12" cy="12" r="2" fill="currentColor"/>
        </>
    },
];

const BUTTON_CATEGORY = {
    character: 'character', inventory: 'character', spellbook: 'character', journal: 'character',
    quests: 'adventure', combat: 'adventure', travel: 'adventure', campaign: 'adventure', locationscene: 'adventure',
    crafting: 'tools', library: 'tools', armory: 'tools', bestiary: 'tools', atlas: 'tools', leveleditor: 'tools', toolkit: 'tools', community: 'tools',
    settings: 'system',
};

const NAV_CATEGORIES = [
    { id: 'character', label: 'Character', svg: <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /> },
    { id: 'adventure', label: 'Adventure', svg: <path d="M12 2l3.09 6.26L22 9l-5 4.87L18.18 22 12 18.77 5.82 22 7 13.87 2 9l6.91-.74L12 2z" /> },
    { id: 'tools', label: 'Tools', svg: <path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.5 2.5-2-2 2.5-2.5z" /> },
];

// Inventory Header Button Component
const InventoryHeaderButton = () => {
    const [showConfirm, setShowConfirm] = useState(false);
    const { clearInventory } = useInventoryStore();

    const handleClearClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setShowConfirm(true);
    };

    const confirmClear = (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearInventory();
        setShowConfirm(false);
    };

    return (
        <div className="inventory-header-actions">
            <button
                className="inventory-clear-btn"
                onClick={handleClearClick}
                title="Clear all items from inventory"
            >
                <i className="fas fa-trash"></i>
            </button>

            {showConfirm && ReactDOM.createPortal(
                <div
                    className="wow-modal-overlay"
                    style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.75)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 1000000,
                        backdropFilter: 'blur(3px)'
                    }}
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowConfirm(false);
                    }}
                >
                    <div
                        className="wow-confirm-dialog"
                        style={{
                            background: 'linear-gradient(180deg, #fdf8ee 0%, #f4eee2 100%)',
                            border: '2px solid #8b6f47',
                            borderRadius: '8px',
                            padding: '24px',
                            maxWidth: '400px',
                            width: '90%',
                            boxShadow: '0 16px 40px rgba(24, 16, 10, 0.45), 0 2px 6px rgba(24, 16, 10, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.7)',
                            color: '#34251a',
                            fontFamily: "'Cinzel', Georgia, serif",
                            textAlign: 'center'
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 style={{
                            color: '#663c32',
                            margin: '0 0 14px 0',
                            fontSize: '18px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            letterSpacing: '1px'
                        }}>
                            Empty All Bags?
                        </h3>
                        <p style={{
                            margin: '0 0 20px 0',
                            lineHeight: '1.5',
                            fontSize: '14px',
                            fontFamily: 'Georgia, serif',
                            color: '#68533e'
                        }}>
                            Are you sure you want to clear your entire inventory? This action cannot be undone.
                        </p>
                        <div style={{
                            display: 'flex',
                            justifyContent: 'center',
                            gap: '12px',
                            paddingTop: '16px',
                            borderTop: '1px solid #c4baa6'
                        }}>
                            <button
                                className="wow-button secondary"
                                onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setShowConfirm(false);
                                }}
                                style={{
                                    minWidth: '100px',
                                    padding: '9px 20px',
                                    background: '#e8e2d4',
                                    border: '1px solid #9c8970',
                                    borderRadius: '6px',
                                    color: '#34251a',
                                    fontFamily: "'Cinzel', Georgia, serif",
                                    fontSize: '12px',
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.8px',
                                    cursor: 'pointer',
                                    boxShadow: '0 1px 3px rgba(40, 30, 20, 0.1)'
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                className="wow-button primary danger"
                                onClick={confirmClear}
                                style={{
                                    minWidth: '100px',
                                    padding: '9px 22px',
                                    background: 'linear-gradient(180deg, #663c32 0%, #522d25 100%)',
                                    border: '1px solid #421e17',
                                    borderRadius: '6px',
                                    color: '#fdf8ee',
                                    fontFamily: "'Cinzel', Georgia, serif",
                                    fontSize: '12px',
                                    fontWeight: 700,
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.8px',
                                    cursor: 'pointer',
                                    boxShadow: '0 2px 5px rgba(60, 20, 15, 0.25)',
                                    textShadow: '0 1px 2px rgba(0, 0, 0, 0.4)'
                                }}
                            >
                                Clear Bags
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};


export default function Navigation({ onReturnToLanding }) {
    const [openWindows, setOpenWindows] = useState(new Set());
    const [librarySection, setLibrarySection] = useState(null);
    const [showExitConfirm, setShowExitConfirm] = useState(false);
    const [isNavCollapsed, setIsNavCollapsed] = useState(false);
    const [isNavHovered, setIsNavHovered] = useState(false);
    const [orbPosition, setOrbPosition] = useState(() => {
        try {
            const saved = localStorage.getItem('mythrill-nav-orb');
            if (saved) return JSON.parse(saved);
        } catch {}
        return { x: window.innerWidth / 2 - 20, y: 80 };
    });
    const orbRef = useRef(null);
    const orbPositionRef = useRef(orbPosition);
    orbPositionRef.current = orbPosition;
    const orbDragRef = useRef(false);

    // Level editor store
    const { isEditorMode, setEditorMode } = useLevelEditorStore();

    // Game store for GM mode and camera position - granular selectors to prevent excessive re-renders
    const isGMMode = useGameStore(state => state.isGMMode);
    const activeSceneMode = useGameStore(state => state.activeSceneMode);
    const cameraX = useGameStore(state => state.cameraX);
    const cameraY = useGameStore(state => state.cameraY);
    const gridSize = useGameStore(state => state.gridSize);
    const gridOffsetX = useGameStore(state => state.gridOffsetX);
    const gridOffsetY = useGameStore(state => state.gridOffsetY);
    const gridBackgroundColor = useGameStore(state => state.gridBackgroundColor);
    const setCameraPosition = useGameStore(state => state.setCameraPosition);

    // Guarantee navigation bar is visible and expanded when changing scene modes
    useEffect(() => {
        setIsNavCollapsed(false);
        try { localStorage.removeItem('mythrill-nav-collapsed'); } catch {}
        const curSize = getInitialSize();
        setPosition({
            x: centeredNavX(curSize.width),
            y: 20
        });
    }, [activeSceneMode]);

    // State for coordinate input popup
    const [showCoordinatePopup, setShowCoordinatePopup] = useState(false);
    const [inputX, setInputX] = useState('');
    const [inputY, setInputY] = useState('');

    // Combat store for selection mode - granular selectors to prevent excessive re-renders
    const isSelectionMode = useCombatStore(state => state.isSelectionMode);
    const isInCombat = useCombatStore(state => state.isInCombat);
    const startSelectionMode = useCombatStore(state => state.startSelectionMode);
    const cancelSelectionMode = useCombatStore(state => state.cancelSelectionMode);
    const endCombat = useCombatStore(state => state.endCombat);
    const forceResetCombat = useCombatStore(state => state.forceResetCombat);
    const clearCombatStorage = useCombatStore(state => state.clearCombatStorage);

    // Presence store for community window state and unread notifications
    const isCommunityWindowOpen = usePresenceStore(state => state.isCommunityWindowOpen);
    const setCommunityWindowOpen = usePresenceStore(state => state.setCommunityWindowOpen);
    const whisperTabs = usePresenceStore(state => state.whisperTabs);
    const partyChatUnreadCount = usePresenceStore(state => state.partyChatUnreadCount);

    // Navigation sprite assets (parchment background, button images)
    // Calm HUD: the sprite art is retired, so the CSS-drawn bar and labels are always used.
    const navAssets = null;

    // Recalculate nav bar size when sprite assets load (changes height)
    useEffect(() => {
        if (navAssets) {
            setSize(getInitialSize());
        }
    }, [navAssets]);

    // Calculate total unread count for community badge
    const totalCommunityUnread = React.useMemo(() => {
        let total = partyChatUnreadCount || 0;
        whisperTabs?.forEach(tab => {
            total += tab.unreadCount || 0;
        });
        return total;
    }, [whisperTabs, partyChatUnreadCount]);

    // Sync community window state with openWindows Set
    useEffect(() => {
        setOpenWindows(prev => {
            const newSet = new Set(prev);
            if (isCommunityWindowOpen) {
                newSet.add('community');
            } else {
                newSet.delete('community');
            }
            return newSet;
        });
    }, [isCommunityWindowOpen]);

    // Player restricted buttons set - memoized to avoid recreation every render
    const playerRestrictedButtonsSet = useMemo(() => new Set([
        'leveleditor',
        'library',
        'armory',
        'bestiary',
        'atlas',
        'campaign',
        'combat',
        'encounters'
    ]), []);

    // Filter buttons based on GM/Player mode
    const getVisibleButtons = () => {
        // Ensure NAVIGATION_BUTTONS is valid
        if (!NAVIGATION_BUTTONS || !Array.isArray(NAVIGATION_BUTTONS)) {
            console.error('🚨 NAVIGATION_BUTTONS is not properly defined');
            return [];
        }

        const validButtons = NAVIGATION_BUTTONS.filter(button =>
            button && button.id && button.shortcut
        );

        if (isGMMode) {
            // GM sees all buttons except player-only buttons
            return validButtons.filter(button => !button.playerOnly);
        } else {
            // Player mode - filter out restricted buttons and GM-only buttons
            return validButtons.filter(button =>
                !playerRestrictedButtonsSet.has(button.id) && !button.gmOnly
            );
        }
    };

    // Calculate initial size based on screen width and number of visible buttons
    const getInitialSize = () => {
        const vis = getVisibleButtons();
        const visibleCats = NAV_CATEGORIES.filter(c => vis.some(b => b && b.id && (BUTTON_CATEGORY[b.id] || 'system') === c.id));
        const standaloneCount = vis.filter(b => b && b.id && (BUTTON_CATEGORY[b.id] || 'system') === 'system').length;
        const utilCount = standaloneCount + 2;
        const isCompact = window.innerWidth <= 1024 && window.innerWidth > 768;

        const buttonWidth = isCompact ? 34 : 44;
        const gap = isCompact ? 2 : 4;
        const padding = isCompact ? 8 : 16;
        const headerBase = isCompact ? 50 : 64;
        const headerCharWidth = isCompact ? 6.5 : 7.6;
        const dividerAllowance = 14;

        const headersWidth = visibleCats.reduce((s, c) => s + headerBase + c.label.length * headerCharWidth, 0);
        const utilWidth = utilCount * buttonWidth;
        const totalElements = visibleCats.length + utilCount;
        const gapsWidth = Math.max(0, totalElements - 1) * gap;

        const calculatedWidth = headersWidth + utilWidth + gapsWidth + padding + dividerAllowance;

        return {
            width: Math.min(calculatedWidth, window.innerWidth - 40),
            height: isCompact ? 60 : 72
        };
    };

    const [size, setSize] = useState(getInitialSize());
    const [position, setPosition] = useState(() => {
        const initialSize = getInitialSize();
        return {
            x: centeredNavX(initialSize.width), // Centre, clear of the player frame
            y: 20 // Position at top with 20px margin
        };
    });
    const nodeRef = useRef(null);

    const handleToggleCollapse = useCallback(() => {
        setIsNavCollapsed(prev => {
            const next = !prev;
            try { localStorage.setItem('mythrill-nav-collapsed', String(next)); } catch {}
            if (next) {
                setPosition(cur => {
                    const orbPos = { x: cur.x + size.width / 2 - 20, y: cur.y + size.height + 10 };
                    setOrbPosition(orbPos);
                    orbPositionRef.current = orbPos;
                    try { localStorage.setItem('mythrill-nav-orb', JSON.stringify(orbPos)); } catch {}
                    return cur;
                });
            } else {
                const op = orbPositionRef.current;
                setPosition({
                    x: Math.max(0, op.x - size.width / 2),
                    y: Math.max(0, op.y - size.height - 40)
                });
            }
            return next;
        });
    }, [size.width, size.height]);

    // Memoize buttons to prevent unnecessary re-renders
    const buttons = useMemo(() => getVisibleButtons(), [isGMMode]);

    const gridRef = useRef(null);
    useLayoutEffect(() => {
        const grid = gridRef.current;
        if (!grid) return;
        const fit = () => {
            const children = [...grid.children];
            if (!children.length) return;
            const gcs = getComputedStyle(grid);
            const gap = parseFloat(gcs.columnGap) || 0;
            const gridPad = (parseFloat(gcs.paddingLeft) || 0) + (parseFloat(gcs.paddingRight) || 0);
            let content = 0;
            children.forEach(el => {
                const ecs = getComputedStyle(el);
                content += el.getBoundingClientRect().width
                    + (parseFloat(ecs.marginLeft) || 0) + (parseFloat(ecs.marginRight) || 0);
            });
            content += (children.length - 1) * gap;
            const needed = Math.ceil(content + gridPad) + 8;
            setSize(prev => {
                if (Math.abs(prev.width - needed) <= 6) return prev;
                return { ...prev, width: Math.min(Math.max(needed, 200), window.innerWidth - 40) };
            });
        };
        fit();
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    }, [buttons]);

    const [openCategory, setOpenCategory] = useState(null);
    const toggleCategoryMenu = useCallback((catId) => {
        setOpenCategory(prev => (prev === catId ? null : catId));
    }, []);
    useEffect(() => {
        if (openCategory === null) return;
        const close = () => setOpenCategory(null);
        window.addEventListener('click', close);
        window.addEventListener('resize', close);
        return () => {
            window.removeEventListener('click', close);
            window.removeEventListener('resize', close);
        };
    }, [openCategory]);

    const isButtonActive = useCallback((buttonId) => {
        if (buttonId === 'leveleditor') return isEditorMode;
        if (buttonId === 'combat') return isSelectionMode || isInCombat;
        if (buttonId === 'library') return openWindows.has('library') && librarySection === null;
        if (buttonId === 'armory') return openWindows.has('library') && librarySection === 'items';
        if (buttonId === 'bestiary') return openWindows.has('library') && librarySection === 'creatures';
        if (buttonId === 'atlas') return openWindows.has('library') && librarySection === 'maps';
        return openWindows.has(buttonId);
    }, [isEditorMode, isSelectionMode, isInCombat, openWindows, librarySection]);

    const renderWowNavButton = (button) => {
        const isActive = isButtonActive(button.id);
        return (
            <button
                key={button.id}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleButtonClick(button.id); }}
                onTouchStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onTouchEnd={(e) => { e.preventDefault(); e.stopPropagation(); handleButtonClick(button.id); }}
                className={`wow-nav-button ${isActive ? 'active' : ''} ${button.premium ? 'premium' : ''} ${navAssets && button.id === 'settings' ? 'nav-sprite-btn-wrapper' : ''}`}
                title={`${button.title || button.id || 'Button'} (${button.shortcut || ''})${button.premium ? ' - Premium Feature' : ''}`}
                style={{ pointerEvents: 'auto', cursor: 'pointer', touchAction: 'manipulation' }}
            >
                {navAssets && button.id === 'settings' ? (
                    <img
                        src={navAssets.settings}
                        alt="Settings"
                        className="nav-sprite-btn-img"
                        draggable={false}
                    />
                ) : (
                    <svg viewBox="0 0 24 24" className="wow-nav-icon" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        {button.svg}
                    </svg>
                )}
                {button.id === 'community' && totalCommunityUnread > 0 && (
                    <span className="nav-notification-badge">
                        {totalCommunityUnread > 99 ? '99+' : totalCommunityUnread}
                    </span>
                )}
                {!navAssets && (
                    <div className="shortcut">
                        {button.shortcut}
                    </div>
                )}
            </button>
        );
    };

    const handleButtonClick = useCallback((windowId) => {
        // Special handling for library and its direct book shortcuts (armory, bestiary, atlas)
        if (windowId === 'library') {
            if (openWindows.has('library')) {
                if (librarySection !== null) {
                    setLibrarySection(null);
                } else {
                    setOpenWindows(prev => {
                        const next = new Set(prev);
                        next.delete('library');
                        return next;
                    });
                }
            } else {
                setLibrarySection(null);
                setOpenWindows(prev => new Set(prev).add('library'));
            }
            return;
        }

        if (windowId === 'armory') {
            if (openWindows.has('library')) {
                if (librarySection === 'items') {
                    setOpenWindows(prev => {
                        const next = new Set(prev);
                        next.delete('library');
                        return next;
                    });
                    setLibrarySection(null);
                } else {
                    setLibrarySection('items');
                }
            } else {
                setLibrarySection('items');
                setOpenWindows(prev => new Set(prev).add('library'));
            }
            return;
        }

        if (windowId === 'bestiary') {
            if (openWindows.has('library')) {
                if (librarySection === 'creatures') {
                    setOpenWindows(prev => {
                        const next = new Set(prev);
                        next.delete('library');
                        return next;
                    });
                    setLibrarySection(null);
                } else {
                    setLibrarySection('creatures');
                }
            } else {
                setLibrarySection('creatures');
                setOpenWindows(prev => new Set(prev).add('library'));
            }
            return;
        }

        if (windowId === 'atlas') {
            if (openWindows.has('library')) {
                if (librarySection === 'maps') {
                    setOpenWindows(prev => {
                        const next = new Set(prev);
                        next.delete('library');
                        return next;
                    });
                    setLibrarySection(null);
                } else {
                    setLibrarySection('maps');
                }
            } else {
                setLibrarySection('maps');
                setOpenWindows(prev => new Set(prev).add('library'));
            }
            return;
        }

        // Special handling for level editor
        if (windowId === 'leveleditor') {
            const currentGameStore = useGameStore.getState();
            if (currentGameStore.activeSceneMode === 'location') {
                currentGameStore.setActiveSceneMode('tactical');
                const socket = currentGameStore.multiplayerSocket;
                const room = currentGameStore.multiplayerRoom;
                if (socket && socket.connected && room?.id) {
                    socket.emit('set_scene_mode', {
                        roomId: room.id,
                        mode: 'tactical',
                        activeLocationMapId: currentGameStore.activeLocationMapId
                    });
                }
                setEditorMode(true);
                return;
            }
            setEditorMode(!useLevelEditorStore.getState().isEditorMode);
            return;
        }

        // Special handling for Location Scene mode toggle
        if (windowId === 'locationscene') {
            const currentGameStore = useGameStore.getState();
            const nextMode = currentGameStore.activeSceneMode === 'location' ? 'tactical' : 'location';
            currentGameStore.setActiveSceneMode(nextMode);

            // Broadcast over socket if in multiplayer
            const socket = currentGameStore.multiplayerSocket;
            const room = currentGameStore.multiplayerRoom;
            if (socket && socket.connected && room?.id) {
                socket.emit('set_scene_mode', {
                    roomId: room.id,
                    mode: nextMode,
                    activeLocationMapId: currentGameStore.activeLocationMapId
                });
            }
            return;
        }

        // Special handling for combat initiator
        if (windowId === 'combat') {
            if (isSelectionMode) {
                // Cancel selection mode if currently selecting
                cancelSelectionMode();
            } else if (isInCombat) {
                // End combat if currently in combat
                endCombat();
            } else {
                // Start selection mode if not in combat
                startSelectionMode();
            }
            return;
        }

        // Special handling for community window (use presence store state)
        if (windowId === 'community') {
            setCommunityWindowOpen(!isCommunityWindowOpen);
            return;
        }

        const newOpenWindows = new Set(openWindows);
        if (openWindows.has(windowId)) {
            newOpenWindows.delete(windowId);
        } else {
            newOpenWindows.add(windowId);
        }
        setOpenWindows(newOpenWindows);
    }, [openWindows, librarySection, isEditorMode, setEditorMode, isGMMode, isSelectionMode, isInCombat, startSelectionMode, cancelSelectionMode, isCommunityWindowOpen, setCommunityWindowOpen]);

    const handleKeyPress = useCallback((e) => {
        if (e.defaultPrevented || e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA' || e.target?.tagName === 'SELECT' || e.target?.isContentEditable) return;

        if (e.key === '`' || e.key === '~') {
            e.preventDefault();
            handleToggleCollapse();
            return;
        }

        const key = e.key.toUpperCase();
        const button = buttons.find(b => b.shortcut.toUpperCase() === key);



        // Emergency combat reset (Ctrl+Shift+C)
        if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'C') {
            e.preventDefault();
            forceResetCombat();
            console.log('Emergency combat reset triggered');
            return;
        }

        // Clear combat storage (Ctrl+Shift+X)
        if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'X') {
            e.preventDefault();
            clearCombatStorage();
            forceResetCombat();
            console.log('Combat storage cleared and reset');
            return;
        }

        if (e.code === 'Space') {
            if (
                e.target?.classList?.contains?.('wow-nav-button') ||
                e.target?.closest?.('button, a, select, summary, [role="button"], [role="checkbox"], [role="menuitem"], [role="tab"], [role="dialog"], .rw-overlay, .actor-consequence-layer, .combat-timeline-window-compact, .p9-overlay, .p12-panel, .tpo-bar, .b2-panel, .peo-bar')
            ) {
                return;
            }
            e.preventDefault();
            const chatButton = buttons.find(b => b.id === 'chat');
            if (chatButton) handleButtonClick('chat');
            return;
        }

        // ESC key handling: close windows first, then show exit confirmation
        if (e.key === 'Escape' && onReturnToLanding) {
            // Check if any Navigation windows are open
            const hasOpenWindows = openWindows.size > 0;

            if (hasOpenWindows) {
                // Close all Navigation windows
                e.preventDefault();
                setOpenWindows(new Set());
                setLibrarySection(null);

                // Dispatch custom event to close all registered windows/modals
                // Modals/wizards can listen to this event and close themselves
                const closeAllWindowsEvent = new CustomEvent('closeAllWindows', {
                    bubbles: true,
                    cancelable: true
                });
                window.dispatchEvent(closeAllWindowsEvent);

                return;
            }

            if (
                useWindowManagerStore.getState().windows.size > 0 ||
                document.querySelector('.p9-overlay, .rw-overlay, .unified-context-menu, .context-menu-container, .tpo-catcher, .b2-catcher, .peo-catcher, dialog[open]')
            ) {
                // Let registered windows (modals/wizards) or active overlays/menus handle their own escape
                // They have their own escape handlers that will close them
                // Don't preventDefault so their handlers can run
                // After they close, user can press escape again to show confirmation
                return;
            }

            // No windows open - show exit confirmation
            e.preventDefault();
            setShowExitConfirm(true);
            return;
        }

        // Ignore single-key shortcuts if any modifier key (Shift, Alt, Ctrl, Meta) is held
        if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;


        if (button) {
            e.preventDefault();
            handleButtonClick(button.id);
        }
    }, [handleButtonClick, onReturnToLanding, handleToggleCollapse]);

    useEffect(() => {
        window.addEventListener('keydown', handleKeyPress);
        return () => window.removeEventListener('keydown', handleKeyPress);
    }, [handleKeyPress]);

    // Allow other UI (e.g. inspecting your own token in the HUD) to open the
    // character sheet without toggling it closed when it is already visible.
    useEffect(() => {
        const handleOpenCharacterSheet = () => {
            setOpenWindows(prev => {
                if (prev.has('character')) return prev;
                const next = new Set(prev);
                next.add('character');
                return next;
            });
        };
        window.addEventListener('mythrill_open_character_sheet', handleOpenCharacterSheet);
        return () => window.removeEventListener('mythrill_open_character_sheet', handleOpenCharacterSheet);
    }, []);

    // Listen for external requests to open library directly to a book/section
    useEffect(() => {
        const handleOpenLibrary = (e) => {
            const section = e.detail?.section || null;
            setLibrarySection(section);
            setOpenWindows(prev => {
                if (prev.has('library')) return prev;
                const next = new Set(prev);
                next.add('library');
                return next;
            });
        };
        window.addEventListener('mythrill_open_library', handleOpenLibrary);
        return () => window.removeEventListener('mythrill_open_library', handleOpenLibrary);
    }, []);

    // Listen for browser back interception or external exit requests to display confirmation dialog
    useEffect(() => {
        const handleRequestExit = () => {
            setShowExitConfirm(true);
        };
        window.addEventListener('mythrill_request_exit_game', handleRequestExit);
        return () => window.removeEventListener('mythrill_request_exit_game', handleRequestExit);
    }, []);

    // Handle window resize and GM mode changes to adjust navigation bar position
    useEffect(() => {
        const handleResize = () => {
            const newSize = getInitialSize();
            if (newSize.width !== size.width || newSize.height !== size.height) {
                setSize(newSize);
                setPosition(prev => ({
                    x: Math.max(20, Math.min(prev.x, window.innerWidth - newSize.width - 20)),
                    y: Math.max(20, Math.min(prev.y, 100))
                }));
            }
        };

        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, [size.width, size.height]);

    // Update navigation bar size when GM mode changes
    useEffect(() => {
        const newSize = getInitialSize();
        if (newSize.width !== size.width) {
            setSize(newSize);
            // Keep navigation bar centered
            setPosition(prev => ({
                x: centeredNavX(newSize.width),
                y: prev.y
            }));
        }
    }, [isGMMode]);

    const getWindowContent = (button) => {
        // Safety check to ensure button object is valid
        if (!button || !button.id) {
            console.warn('🚨 Invalid button object passed to getWindowContent:', button);
            return null;
        }

        // Ensure title is always defined with fallback
        const safeTitle = button.title || button.id || 'Window';

        const shouldRender = openWindows.has(button.id);

        switch (button.id) {
            case 'character':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={null}>
                            <CharacterSheetWindow
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                                title={safeTitle}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'inventory':
                return shouldRender && (() => {
                    const ws = useWindowManagerStore.getState();
                    const invId = 'inventory';
                    const invPos = ws.getWindowPosition(invId, { x: 150, y: 150 });
                    const invSize = ws.getWindowSize(invId, { width: 900, height: 550 });
                    return (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={null}>
                            <MythrillWindow
                                key={button.id}
                                title=""
                                ariaLabel={safeTitle || 'Inventory'}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                                privateProjection
                                defaultSize={invSize}
                                defaultPosition={invPos}
                                onDrag={(pos) => useWindowManagerStore.getState().setWindowPosition(invId, { x: pos.x, y: pos.y })}
                                onResize={(size) => useWindowManagerStore.getState().setWindowSize(invId, size)}
                                customHeader={
                                    <div className="spellbook-tab-container inventory-tab-container" style={{ width: '100%', display: 'flex', alignItems: 'center' }}>
                                        <button className="spellbook-tab-button inventory-nav-tab active">
                                            <i className="fas fa-backpack"></i>
                                            <span>Inventory</span>
                                        </button>
                                        <div style={{ flex: 1 }}></div>
                                        <div style={{ marginRight: '16px', display: 'flex', alignItems: 'center' }}>
                                            <InventoryHeaderButton />
                                        </div>
                                    </div>
                                }
                            >
                                <InventoryWindow />
                            </MythrillWindow>
                        </Suspense>
                    </ErrorBoundary>
                )})();
            case 'crafting':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <CraftingWindow
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'spellbook':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <SpellbookWindow
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'talents':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <TalentTreeWindow
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'quests':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <QuestLogWindowWrapper
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'campaign':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <CampaignManagerWindow
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'community':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <GlobalChatWindowWrapper
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );

            case 'combat':
                // Combat is handled as a toggle mode, not a window
                return null;

            case 'library':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={null}>
                            <LibraryWindow
                                key={button.id}
                                isOpen={true}
                                targetSection={librarySection}
                                onSectionChange={setLibrarySection}
                                onClose={() => {
                                    setOpenWindows(prev => {
                                        const next = new Set(prev);
                                        next.delete('library');
                                        return next;
                                    });
                                    setLibrarySection(null);
                                }}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );

            case 'armory':
            case 'bestiary':
            case 'atlas':
                return null;
            case 'leveleditor':
                // Level editor is handled directly in the Grid component, not as a window
                return null;

            case 'travel':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={<div>Loading...</div>}>
                            <PlayerTravelDashboard
                                key={`${button.id}-player`}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );

            case 'toolkit':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={null}>
                            <Toolkit
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );
            case 'settings':
                return shouldRender && (
                    <SettingsWindowWrapper
                        key={button.id}
                        isOpen={true}
                        onClose={() => handleButtonClick(button.id)}
                    />
                );

            case 'journal':
                return shouldRender && (
                    <ErrorBoundary key={`${button.id}-error-boundary`}>
                        <Suspense fallback={null}>
                            <PlayerJournalWindow
                                key={button.id}
                                isOpen={true}
                                onClose={() => handleButtonClick(button.id)}
                            />
                        </Suspense>
                    </ErrorBoundary>
                );

            default:
                if (button.window) {
                    const Window = button.window;
                    return shouldRender && (
                        <MythrillWindow
                            key={button.id}
                            title={safeTitle}
                            isOpen={true}
                            onClose={() => handleButtonClick(button.id)}
                            defaultSize={{ width: 800, height: 600 }}
                            defaultPosition={{ x: 100, y: 100 }}
                        >
                            <Window />
                        </MythrillWindow>
                    );
                }
                return shouldRender && (
                    <MythrillWindow
                        key={button.id}
                        title={safeTitle}
                        isOpen={true}
                        onClose={() => handleButtonClick(button.id)}
                        defaultSize={{ width: 800, height: 600 }}
                        defaultPosition={{ x: 100, y: 100 }}
                    >
                        <div style={{ padding: '20px' }}>
                            <h2 style={{ color: '#89dceb', marginBottom: '16px' }}>{safeTitle}</h2>
                            <p>Content for {safeTitle} window coming soon...</p>
                        </div>
                    </MythrillWindow>
                );
        }
    };

    // Detect mobile phone device (tablets and iPads are treated as desktop-class)
    const isPhone = useIsPhone();
    const [isSmallScreen, setIsSmallScreen] = useState(() => {
        if (typeof window === 'undefined') return false;
        return window.innerWidth < 640;
    });

    // Update mobile detection on resize
    useEffect(() => {
        const handleResize = () => {
            setIsSmallScreen(window.innerWidth < 640);
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const isMobile = isPhone || isSmallScreen;

    // Mobile navigation popout state
    const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
    const [mobileNavPage, setMobileNavPage] = useState(0);
    const itemsPerPage = 3;
    const totalPages = Math.ceil(buttons.filter(b => b && b.id).length / itemsPerPage);

    // On mobile, position at bottom center
    
    // Get buttons for current page (mobile pagination)
    const getMobileVisibleButtons = () => {
        const allButtons = buttons.filter(button => button && button.id);
        const start = mobileNavPage * itemsPerPage;
        return allButtons.slice(start, start + itemsPerPage);
    };

    // Close popout when clicking outside
    useEffect(() => {
        if (!isMobileNavOpen || !isMobile) return;

        const handleClickOutside = (e) => {
            if (!e.target.closest('.mobile-nav-popout') && !e.target.closest('.mobile-nav-trigger')) {
                setIsMobileNavOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, [isMobileNavOpen, isMobile]);

    const handleMobileNavPrev = () => {
        setMobileNavPage(prev => Math.max(0, prev - 1));
    };

    const handleMobileNavNext = () => {
        setMobileNavPage(prev => Math.min(totalPages - 1, prev + 1));
    };

    return (
        <Fragment>
                {/* Mobile Navigation Button */}
                {isMobile && (
                    <button
                        className="mobile-nav-trigger"
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsMobileNavOpen(!isMobileNavOpen);
                        }}
                        title="Navigation Menu"
                    >
                        <i className="fas fa-bars"></i>
                    </button>
                )}

                {/* Mobile Navigation Popout */}
                {isMobile && isMobileNavOpen && (
                    <div className="mobile-nav-backdrop" onClick={() => setIsMobileNavOpen(false)}>
                    <div className="mobile-nav-popout" onClick={(e) => e.stopPropagation()}>
                        <div className="mobile-nav-popout-header">
                            <span>Navigation</span>
                            <button
                                className="mobile-nav-close"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setIsMobileNavOpen(false);
                                }}
                            >
                                <i className="fas fa-times"></i>
                            </button>
                        </div>
                        <div className="mobile-nav-popout-content">
                            <button
                                className="mobile-nav-arrow mobile-nav-arrow-prev"
                                onClick={handleMobileNavPrev}
                                disabled={mobileNavPage === 0}
                                aria-label="Previous"
                            >
                                <i className="fas fa-chevron-left"></i>
                            </button>
                            <div className="mobile-nav-buttons">
                                {getMobileVisibleButtons().map(button => {
                                    const isActive = isButtonActive(button.id);

                                    return (
                                        <button
                                            key={button.id}
                                            className={`mobile-nav-item ${isActive ? 'active' : ''} ${button.premium ? 'premium' : ''}`}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleButtonClick(button.id);
                                                setIsMobileNavOpen(false);
                                            }}
                                            title={button.title || button.id}
                                        >
                                            <svg
                                                viewBox="0 0 24 24"
                                                className="mobile-nav-icon"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth="2"
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                            >
                                                {button.svg}
                                            </svg>
                                            <span className="mobile-nav-label">{button.title || button.id}</span>
                                        </button>
                                    );
                                })}
                                {/* Dialogue Controls shortcut (GM-only) */}
                                {isGMMode && (
                                    <button
                                        className="mobile-nav-item"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            window.dispatchEvent(new Event('toggleDialogueControls'));
                                            setIsMobileNavOpen(false);
                                        }}
                                        title="Dialogue"
                                    >
                                        <i className="fas fa-comment-dots" style={{ width: 24, textAlign: 'center' }}></i>
                                        <span className="mobile-nav-label">Dialogue</span>
                                    </button>
                                )}

                                {/* Regain Leadership Button (GM-only when in Player Preview) */}
                                {(() => {
                                    const partyState = usePartyStore.getState();
                                    const currentMember = partyState.partyMembers.find(m => m.id === 'current-player');
                                    const isActualGM = currentMember?.isGM;
                                    const isLeader = partyState.leaderId === 'current-player';

                                    if (isActualGM && !isLeader) {
                                        return (
                                            <button
                                                onClick={() => partyState.setLeader('current-player')}
                                                className="wow-nav-button leadership-regain"
                                                title="Regain Leadership & Restore GM Tools"
                                                style={{
                                                    pointerEvents: 'auto',
                                                    cursor: 'pointer',
                                                    touchAction: 'manipulation',
                                                    backgroundColor: 'rgba(212, 175, 55, 0.2)',
                                                    borderColor: '#d4af37'
                                                }}
                                            >
                                                <svg
                                                    viewBox="0 0 24 24"
                                                    className="wow-nav-icon"
                                                    fill="none"
                                                    stroke="#d4af37"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                >
                                                    <path d="M2 20h20M2 19V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v14M8 19v-4M16 19v-4M4 8l3 3 5-5 5 5 3-3" />
                                                </svg>
                                                <div className="shortcut" style={{ color: '#d4af37' }}>
                                                    GM
                                                </div>
                                            </button>
                                        );
                                    }
                                    return null;
                                })()}
                            </div>
                            <button
                                className="mobile-nav-arrow mobile-nav-arrow-next"
                                onClick={handleMobileNavNext}
                                disabled={mobileNavPage >= totalPages - 1}
                                aria-label="Next"
                            >
                                <i className="fas fa-chevron-right"></i>
                            </button>
                        </div>
                        <div className="mobile-nav-page-indicator">
                            {mobileNavPage + 1} / {totalPages}
                        </div>
                        {/* Back to Landing Button */}
                        {onReturnToLanding && (
                            <button
                                className="mobile-nav-back-button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onReturnToLanding();
                                    setIsMobileNavOpen(false);
                                }}
                            >
                                <i className="fas fa-arrow-left"></i>
                                <span>Return to Menu</span>
                            </button>
                        )}
                    </div>
                    </div>
                )}

                {/* Desktop Navigation */}
                {!isMobile && (
                    <>
                        {/* Navigation Orb - shown when nav is collapsed */}
                        {isNavCollapsed && (
                            <Draggable
                                position={orbPosition}
                                onStart={() => { orbDragRef.current = false; }}
                                onDrag={() => { orbDragRef.current = true; }}
                                onStop={(e, data) => {
                                    const newPos = { x: data.x, y: data.y };
                                    setOrbPosition(newPos);
                                    orbPositionRef.current = newPos;
                                    try { localStorage.setItem('mythrill-nav-orb', JSON.stringify(newPos)); } catch {}
                                    if (!orbDragRef.current) {
                                        setIsNavCollapsed(false);
                                        try { localStorage.setItem('mythrill-nav-collapsed', 'false'); } catch {}
                                        setPosition({
                                            x: Math.max(0, newPos.x - size.width / 2),
                                            y: Math.max(0, newPos.y - size.height - 40)
                                        });
                                    }
                                }}
                                nodeRef={orbRef}
                            >
                                <div
                                    ref={orbRef}
                                    className="nav-orb nav-quill-collapsed"
                                    title="Expand Navigation (~)"
                                >
                                    <svg className="nav-quill-icon nav-quill-collapsed-icon" viewBox="0 0 24 24" width="22" height="22" role="img" aria-label="Expand Navigation">
                                        <path d="M20.5 3.5C14 4 8.5 8.5 6.5 15l-1 4 3.2-2.6c5.8-1.6 10.4-6.6 11.8-12.9Z" fill="#f8f5ee" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                                        <path d="M18 6.5C13.5 9 10 12.5 7.6 16.8M15.6 6.4l-.6 3.2 3-1M12.4 9.6l-.4 3 2.8-1.1" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                                        <path d="M3.5 21.5l2-2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                                    </svg>
                                    <div className="nav-orb-pulse" />
                                </div>
                            </Draggable>
                        )}
                        <Draggable
                            handle=".wow-nav-grid"
                            position={position}
                            onStop={(e, data) => setPosition({ x: data.x, y: data.y })}
                            nodeRef={nodeRef}
                        >
                            <div
                                ref={nodeRef}
                                className={`nav-wrapper ${isNavCollapsed ? 'nav-wrapper--collapsed' : ''}`}
                                style={{
                                    position: 'fixed',
                                    top: 0,
                                    left: 0,
                                    zIndex: 1000,
                                    pointerEvents: isNavCollapsed ? 'none' : 'auto'
                                }}
                                onMouseEnter={() => setIsNavHovered(true)}
                                onMouseLeave={() => setIsNavHovered(false)}
                            >
                            <div className="wow-nav-container nav-sprite-mode" style={{
                                    width: size.width,
                                    height: size.height,
                                    ...(navAssets ? {
                                        backgroundImage: `url(${navAssets.background})`,
                                        backgroundSize: '100% 100%',
                                        backgroundRepeat: 'no-repeat',
                                        backgroundPosition: 'center',
                                    } : {}),
                                }}>
                                    <div className="wow-nav-grid" ref={gridRef}>
                                        {NAV_CATEGORIES.map(cat => {
                                            const members = buttons.filter(b => b && b.id && (BUTTON_CATEGORY[b.id] || 'system') === cat.id);
                                            if (!members.length) return null;
                                            const isOpen = openCategory === cat.id;
                                            return (
                                                <div className="wow-nav-category" key={cat.id}>
                                                    <button
                                                        className={`wow-nav-category-header ${isOpen ? 'open' : ''} ${navAssets ? 'nav-sprite-category' : ''}`}
                                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleCategoryMenu(cat.id); }}
                                                        onTouchEnd={(e) => { e.preventDefault(); e.stopPropagation(); toggleCategoryMenu(cat.id); }}
                                                        title={`${cat.label} (${members.length})`}
                                                        aria-expanded={isOpen}
                                                        style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                                                    >
                                                        {navAssets ? (
                                                            <img
                                                                src={navAssets[cat.id]}
                                                                alt={cat.label}
                                                                className="nav-sprite-category-img"
                                                                draggable={false}
                                                            />
                                                        ) : (
                                                            <>
                                                                <svg viewBox="0 0 24 24" className="wow-nav-category-icon" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                    {cat.svg}
                                                                </svg>
                                                                <span className="wow-nav-category-label">{cat.label}</span>
                                                            </>
                                                        )}
                                                    </button>
                                                    {isOpen && (
                                                        <div className="wow-nav-flyout" onClick={(e) => e.stopPropagation()}>
                                                            <div className="wow-nav-flyout-title">{cat.label}</div>
                                                            {members.map(b => {
                                                                const bActive = isButtonActive(b.id);
                                                                return (
                                                                    <button
                                                                        key={b.id}
                                                                        className={`wow-nav-flyout-item ${bActive ? 'active' : ''} ${b.premium ? 'premium' : ''}`}
                                                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleButtonClick(b.id); setOpenCategory(null); }}
                                                                        onTouchEnd={(e) => { e.preventDefault(); e.stopPropagation(); handleButtonClick(b.id); setOpenCategory(null); }}
                                                                        title={`${b.title || b.id}${b.shortcut ? ' (' + b.shortcut + ')' : ''}${b.premium ? ' - Premium' : ''}`}
                                                                        aria-pressed={bActive}
                                                                    >
                                                                        <svg viewBox="0 0 24 24" className="wow-nav-flyout-item-icon" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                            {b.svg}
                                                                        </svg>
                                                                        <span className="wow-nav-flyout-item-label">{b.title || b.id}</span>
                                                                        {b.shortcut && <em className="wow-nav-flyout-item-shortcut">{b.shortcut}</em>}
                                                                        {b.id === 'community' && totalCommunityUnread > 0 && (
                                                                            <span className="nav-notification-badge">{totalCommunityUnread > 99 ? '99+' : totalCommunityUnread}</span>
                                                                        )}
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        <span className={`wow-nav-divider ${navAssets ? 'nav-sprite-divider' : ''}`} aria-hidden="true" />
                                        {buttons.filter(b => b && b.id && (BUTTON_CATEGORY[b.id] || 'system') === 'system').map(renderWowNavButton)}

                                        {/* Back to Landing Page Button */}
                                        {onReturnToLanding && (
                                            <button
                                                onClick={() => setShowExitConfirm(true)}
                                                onTouchStart={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                }}
                                                onTouchEnd={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setShowExitConfirm(true);
                                                }}
                                                className={`wow-nav-button back-button ${navAssets ? 'nav-sprite-btn-wrapper' : ''}`}
                                                title="Return to Main Menu (ESC)"
                                                style={{ pointerEvents: 'auto', cursor: 'pointer', touchAction: 'manipulation' }}
                                            >
                                                {navAssets ? (
                                                    <img
                                                        src={navAssets.esc}
                                                        alt="ESC"
                                                        className="nav-sprite-btn-img"
                                                        draggable={false}
                                                    />
                                                ) : (
                                                    <>
                                                        <svg
                                                            viewBox="0 0 24 24"
                                                            className="wow-nav-icon"
                                                            fill="none"
                                                            stroke="currentColor"
                                                            strokeWidth="2"
                                                            strokeLinecap="round"
                                                            strokeLinejoin="round"
                                                        >
                                                            <path d="M19 12H5M12 19l-7-7 7-7" />
                                                        </svg>
                                                        <div className="shortcut">
                                                            ESC
                                                        </div>
                                                    </>
                                                )}
                                            </button>
                                        )}

                                        <button
                                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleToggleCollapse(); }}
                                            onTouchEnd={(e) => { e.preventDefault(); e.stopPropagation(); handleToggleCollapse(); }}
                                            className="wow-nav-button wow-nav-minimize nav-quill-btn"
                                            title="Minimize Navigation (~)"
                                            aria-label="Minimize navigation"
                                            style={{ pointerEvents: 'auto', cursor: 'pointer', touchAction: 'manipulation' }}
                                        >
                                            <svg className="nav-quill-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                                                <path d="M20.5 3.5C14 4 8.5 8.5 6.5 15l-1 4 3.2-2.6c5.8-1.6 10.4-6.6 11.8-12.9Z" fill="#f8f5ee" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                                                <path d="M18 6.5C13.5 9 10 12.5 7.6 16.8M15.6 6.4l-.6 3.2 3-1M12.4 9.6l-.4 3 2.8-1.1" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
                                                <path d="M3.5 21.5l2-2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                                            </svg>
                                        </button>

                                    </div>
                                </div>
                        </div>
                    </Draggable>
                    </>
                )}

                {/* Grid Coordinates Display */}
                {(() => {
                    // Calculate grid coordinates with decimal precision
                    // Note: Negative sign accounts for coordinate system inversion
                    const gridX = -(cameraX || 0) / (gridSize || 50);
                    const gridY = -(cameraY || 0) / (gridSize || 50);

                    // Calculate a contrasting color based on background
                    const getContrastColor = (bgColor) => {
                        if (!bgColor) return '#5a3b2e'; // Default dark brown

                        // Parse hex color
                        const hex = bgColor.replace('#', '');
                        const r = parseInt(hex.substr(0, 2), 16);
                        const g = parseInt(hex.substr(2, 2), 16);
                        const b = parseInt(hex.substr(4, 2), 16);

                        // Calculate luminance
                        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

                        // Return dark color for light backgrounds, light color for dark backgrounds
                        // But make it a nice color, not pure black/white
                        if (luminance > 0.6) {
                            // Light background - use dark brown/rust color
                            return '#5a3b2e';
                        } else if (luminance > 0.4) {
                            // Medium background - use medium brown
                            return '#8b6f47';
                        } else {
                            // Dark background - use light beige
                            return '#d4c5b9';
                        }
                    };

                    const textColor = getContrastColor(gridBackgroundColor || '#d4c5b9');

                    return (
                        <div
                            className="grid-coordinates-display"
                            title="Click to center on origin (0, 0)"
                            onClick={() => setCameraPosition(0, 0)}
                            style={{
                                color: textColor,
                                visibility: 'visible',
                                opacity: 1
                            }}
                        >
                            <i className="fas fa-crosshairs" style={{ marginRight: '6px', color: textColor, fontSize: '12px', opacity: 0.8 }}></i>
                            <span style={{ color: textColor }}>X: {gridX.toFixed(1)}</span>
                            <span className="coord-separator" style={{ color: textColor }}>|</span>
                            <span style={{ color: textColor }}>Y: {gridY.toFixed(1)}</span>
                            <i
                                className="fas fa-map-marker-alt coord-jump-icon"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setInputX(gridX.toFixed(1));
                                    setInputY(gridY.toFixed(1));
                                    setShowCoordinatePopup(true);
                                }}
                                style={{
                                    color: textColor,
                                    cursor: 'pointer'
                                }}
                                onMouseEnter={(e) => e.target.style.opacity = '1'}
                                onMouseLeave={(e) => e.target.style.opacity = '0.8'}
                                title="Jump to coordinates"
                            ></i>
                        </div>
                    );
                })()}



                {/* Coordinate Input Popup */}
                {showCoordinatePopup && (
                    <div
                        className="coord-popup"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="coord-jump-title" style={{ color: 'var(--adventure-ink, #34251a)', fontWeight: '600', fontSize: '15px', marginBottom: '14px', letterSpacing: '0.5px' }}>
                            Jump to Coordinates
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <label style={{ color: 'var(--adventure-muted, #68533e)', minWidth: '30px', fontFamily: "'Courier New', Monaco, monospace", fontWeight: '600' }}>X:</label>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={inputX}
                                    onChange={(e) => setInputX(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            const x = parseFloat(inputX) || 0;
                                            const y = parseFloat(inputY) || 0;
                                            // Convert grid coordinates to camera position
                                            const cameraXPos = -(x * (gridSize || 50));
                                            const cameraYPos = -(y * (gridSize || 50));
                                            setCameraPosition(cameraXPos, cameraYPos);
                                            setShowCoordinatePopup(false);
                                        } else if (e.key === 'Escape') {
                                            setShowCoordinatePopup(false);
                                        }
                                    }}
                                    style={{
                                        flex: 1,
                                        padding: '6px 10px',
                                        backgroundColor: 'var(--adventure-paper, #f1ece1)',
                                        border: '1px solid var(--adventure-rule, #c4baa6)',
                                        borderRadius: '3px',
                                        color: 'var(--adventure-ink, #34251a)',
                                        fontFamily: "'Courier New', Monaco, monospace",
                                        fontSize: '14px'
                                    }}
                                    autoFocus
                                />
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <label style={{ color: 'var(--adventure-muted, #68533e)', minWidth: '30px', fontFamily: "'Courier New', Monaco, monospace", fontWeight: '600' }}>Y:</label>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={inputY}
                                    onChange={(e) => setInputY(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            const x = parseFloat(inputX) || 0;
                                            const y = parseFloat(inputY) || 0;
                                            // Convert grid coordinates to camera position
                                            const cameraXPos = -(x * (gridSize || 50));
                                            const cameraYPos = -(y * (gridSize || 50));
                                            setCameraPosition(cameraXPos, cameraYPos);
                                            setShowCoordinatePopup(false);
                                        } else if (e.key === 'Escape') {
                                            setShowCoordinatePopup(false);
                                        }
                                    }}
                                    style={{
                                        flex: 1,
                                        padding: '6px 10px',
                                        backgroundColor: 'var(--adventure-paper, #f1ece1)',
                                        border: '1px solid var(--adventure-rule, #c4baa6)',
                                        borderRadius: '3px',
                                        color: 'var(--adventure-ink, #34251a)',
                                        fontFamily: "'Courier New', Monaco, monospace",
                                        fontSize: '14px'
                                    }}
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '10px', marginTop: '8px' }}>
                                <button
                                    onClick={() => {
                                        const x = parseFloat(inputX) || 0;
                                        const y = parseFloat(inputY) || 0;
                                        // Convert grid coordinates to camera position
                                        const cameraXPos = -(x * (gridSize || 50));
                                        const cameraYPos = -(y * (gridSize || 50));
                                        setCameraPosition(cameraXPos, cameraYPos);
                                        setShowCoordinatePopup(false);
                                    }}
                                    style={{
                                        flex: 1,
                                        padding: '8px 14px',
                                        backgroundColor: 'var(--adventure-seal, #663c32)',
                                        border: '1px solid #4a2820',
                                        borderRadius: '3px',
                                        color: '#fdfaf3',
                                        fontFamily: "'Cinzel', Georgia, serif",
                                        fontSize: '12px',
                                        fontWeight: '600',
                                        letterSpacing: '0.5px',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s ease'
                                    }}
                                    onMouseEnter={(e) => e.target.style.backgroundColor = '#7a463a'}
                                    onMouseLeave={(e) => e.target.style.backgroundColor = 'var(--adventure-seal, #663c32)'}
                                >
                                    Jump
                                </button>
                                <button
                                    onClick={() => setShowCoordinatePopup(false)}
                                    style={{
                                        flex: 1,
                                        padding: '8px 14px',
                                        backgroundColor: 'var(--adventure-paper, #f1ece1)',
                                        border: '1px solid var(--adventure-rule, #c4baa6)',
                                        borderRadius: '3px',
                                        color: 'var(--adventure-ink, #34251a)',
                                        fontFamily: "'Cinzel', Georgia, serif",
                                        fontSize: '12px',
                                        fontWeight: '600',
                                        letterSpacing: '0.5px',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s ease'
                                    }}
                                    onMouseEnter={(e) => e.target.style.backgroundColor = 'var(--adventure-panel, #e8e2d4)'}
                                    onMouseLeave={(e) => e.target.style.backgroundColor = 'var(--adventure-paper, #f1ece1)'}
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Backdrop to close popup when clicking outside */}
                {showCoordinatePopup && (
                    <div
                        style={{
                            position: 'fixed',
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: 0,
                            backgroundColor: 'rgba(0, 0, 0, 0.5)',
                            zIndex: 99999
                        }}
                        onClick={() => setShowCoordinatePopup(false)}
                    />
                )}

                {buttons.filter(button => button && button.id).map(button => (
                    <React.Fragment key={`window-${button.id}`}>
                        {getWindowContent(button)}
                    </React.Fragment>
                ))}
                {/* Exit Game Confirmation Dialog */}
                {showExitConfirm && (
                    <Suspense fallback={null}>
                        <ExitGameConfirmDialog
                            gameName="Mythrill"
                            onConfirm={() => {
                                setShowExitConfirm(false);
                                if (onReturnToLanding) {
                                    onReturnToLanding();
                                }
                            }}
                            onCancel={() => setShowExitConfirm(false)}
                        />
                    </Suspense>
                )}

                {/* Player Display Overlay - Shows GM-shared content */}
                <PlayerDisplayOverlay />
            </Fragment>
    );
}
