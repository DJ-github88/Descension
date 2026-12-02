import { getStore } from './storeRegistry';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createScopedStorageConfig } from '../persistence/scopedStoreStorage';
import { v4 as uuidv4 } from 'uuid';

export function setCombatSyncSocket(socket, roomId) {
  useChatStore.getState().setCombatSyncSocket(socket, roomId);
}

export function clearCombatSyncSocket() {
  useChatStore.getState().clearCombatSyncSocket();
}

// Initial state for the store
const initialState = {
 // Active tab
 activeTab: 'social', // 'social', 'combat', 'loot'

 // Notifications for each tab
 notifications: {
  social: [],
  combat: [],
  loot: []
 },

 // Window state
 isOpen: false,

 // Unread counts
 unreadCounts: {
  social: 0,
  combat: 0,
  loot: 0
 },

 // Online users
 onlineUsers: [
  { id: '1', name: 'Thordak', class: 'reaver', level: 12, status: 'online' },
  { id: '2', name: 'Elaria', class: 'arcanist', level: 10, status: 'online' },
  { id: '3', name: 'Grimjaw', class: 'trickster', level: 11, status: 'away' },
  { id: '4', name: 'Lyra', class: 'zealot', level: 9, status: 'offline' }
 ],

 // Current user
 currentUser: { id: 'current', name: 'Player', class: 'sentinel', level: 10 },

 // Multiplayer integration
 multiplayerSocket: null,
 sendMultiplayerMessage: null,
 combatSyncSocket: null,
 combatSyncRoomId: null,

 // Typing indicators
 typingUsers: {} // userId -> { name, timestamp, isTyping }
};

// Maximum number of messages to keep per tab
const MAX_MESSAGES = 100;

// Create the store
const useChatStore = create(
 persist(
  (set, get) => ({
   ...initialState,

   // Tab actions
   setActiveTab: (tab) => set(state => {
    // Reset unread count for the selected tab
    const newUnreadCounts = {
     ...state.unreadCounts,
     [tab]: 0
    };

    return {
     activeTab: tab,
     unreadCounts: newUnreadCounts
    };
   }),

   // Open/close window
   setIsOpen: (isOpen) => set(state => {
    // If opening the window, reset unread count for active tab
    const newUnreadCounts = { ...state.unreadCounts };
    if (isOpen) {
     newUnreadCounts[state.activeTab] = 0;
    }

    return {
     isOpen,
     unreadCounts: newUnreadCounts
    };
   }),

   // Add a notification to a specific tab
   addNotification: (tab, notification) => set(state => {
    // Guard against invalid tabs
    let targetTab = tab;
    if (!state.notifications[targetTab]) {
     console.warn(`[ChatStore] Attempted to add notification to invalid tab: '${tab}'. Defaulting to 'social'.`, notification);
     targetTab = 'social';
    }

    // Create a new notification with ID and timestamp
    const newNotification = {
     id: uuidv4(),
     timestamp: new Date().toISOString(),
     ...notification
    };

    // Add to the end of the array (newest last)
    const currentNotifications = state.notifications[targetTab] || [];
    const tabNotifications = [
     ...currentNotifications,
     newNotification
    ].slice(-MAX_MESSAGES); // Keep only the most recent notifications

    // Increment unread count if the window is not open or if a different tab is active
    const shouldIncrementUnread = !state.isOpen || state.activeTab !== targetTab;
    const newUnreadCounts = {
     ...state.unreadCounts,
     [targetTab]: shouldIncrementUnread ? (state.unreadCounts[targetTab] || 0) + 1 : 0
    };

    return {
     notifications: {
      ...state.notifications,
      [targetTab]: tabNotifications
     },
     unreadCounts: newUnreadCounts
    };
   }),

   // Add a loot notification
   addLootNotification: (notification) => {
    const { addNotification } = get();
    addNotification('loot', notification);
   },

   // Announce that a creature's loot was rolled (and what, if anything, dropped).
   // Shows in the Loot tab + a one-line system message in Social, and is relayed to
   // everyone in the room so the GM and all players see it, even if nothing dropped.
   addLootRollNotification: ({ creatureName = 'creature', dropped = [], roller = 'GM', creatureImage = null } = {}) => {
    const { addNotification, combatSyncSocket, combatSyncRoomId } = get();
    const nothingDropped = !dropped || dropped.length === 0;
    const content = nothingDropped
     ? `Rolled for loot on ${creatureName}: nothing dropped.`
     : `Rolled for loot on ${creatureName}: ${dropped.join(', ')}.`;

    const lootEntry = {
     type: 'loot_rolled',
     creatureName,
     dropped: dropped || [],
     nothingDropped,
     roller,
     // Token portrait for the "Nothing dropped" popup. Skip inline data: images so
     // the relay stays small; receivers fall back to a pouch icon.
     creatureImage: (typeof creatureImage === 'string' && creatureImage.length < 2000 && !creatureImage.startsWith('data:')) ? creatureImage : null,
     content,
     sender: { name: 'Loot', class: 'system', level: 0 }
    };

    addNotification('loot', lootEntry);
    addNotification('social', {
     sender: { name: 'System', class: 'system', level: 0 },
     content,
     type: 'system'
    });

    // Relay to the rest of the room (reuses the combat_log relay; the receiving
    // handler routes on targetTab).
    try {
     let socket = combatSyncSocket;
     let roomId = combatSyncRoomId;
     if (!socket || !socket.connected || !roomId) {
      const gameState = getStore('gameStore')?.getState?.();
      socket = gameState?.multiplayerSocket;
      roomId = gameState?.multiplayerRoom?.id;
     }
     if (socket && socket.connected && roomId) {
      socket.emit('combat_log', {
       roomId,
       playerName: roller,
       notification: { ...lootEntry, targetTab: 'loot', mirrorToSocial: true },
       timestamp: new Date().toISOString()
      });
     }
    } catch (e) {
     // Not in multiplayer or store unavailable
    }
   },

   // Add a combat notification
   addCombatNotification: (notification) => {
    const { addNotification, combatSyncSocket, combatSyncRoomId } = get();
    const id = notification?.id || uuidv4();
    const entry = { ...notification, id };
    addNotification('combat', entry);

    try {
     let socket = combatSyncSocket;
     let roomId = combatSyncRoomId;
     let gameState = null;
     if (!socket || !socket.connected || !roomId) {
      gameState = getStore('gameStore')?.getState?.();
      socket = gameState?.multiplayerSocket;
      roomId = gameState?.multiplayerRoom?.id;
     }
     if (socket && socket.connected && roomId) {
      const presenceState = getStore('presenceStore')?.getState?.();
      if (!gameState) {
       gameState = getStore('gameStore')?.getState?.();
      }
      const senderFallback = typeof entry?.sender === 'string'
       ? entry.sender
       : entry?.sender?.name;
      const playerName = presenceState?.currentUser?.name
       || presenceState?.displayName
       || senderFallback
       || gameState?.currentPlayer?.name
       || 'Player';
      socket.emit('combat_log', {
       roomId,
       playerName,
       notification: entry,
       timestamp: entry.timestamp || new Date().toISOString()
      });
     }
    } catch (e) {
     // Not in multiplayer or store unavailable
    }
   },

   // Immersion/interaction notifications (doors, chests, etc.). Previously
   // missing, so callers guarded on it and silently dropped the message.
   addChatNotification: (notification) => {
    const { addNotification } = get();
    addNotification('social', notification);
   },

   // Add a social notification
   addSocialNotification: (notification) => {
    const { addNotification } = get();
    addNotification('social', notification);
   },

   // Add a notification for item looted
   addItemLootedNotification: (item, quantity = 1, source = '', looter = 'Player') => {
    const { addNotification } = get();
    addNotification('loot', {
     type: 'item_looted',
     item,
     quantity,
     source,
     looter
    });
   },

   // Add a notification for currency looted
   addCurrencyLootedNotification: (platinum = 0, gold = 0, silver = 0, copper = 0, source = '', looter = 'Player') => {
    const { addNotification } = get();
    addNotification('loot', {
     type: 'currency_looted',
     platinum,
     gold,
     silver,
     copper,
     source,
     looter
    });
   },

   // Send a message to the social tab
   sendMessage: (tab, content) => {
    const { addNotification, currentUser, multiplayerSocket, sendMultiplayerMessage } = get();

    // If in multiplayer mode and sending to social tab, send through socket
    if (tab === 'social') {
     // Check if we should route to global chat via presenceStore
     try {
      const presenceStore = getStore('presenceStore');
      const presenceState = presenceStore.getState();
      if (presenceState.socket && presenceState.socket.connected) {
       presenceState.sendGlobalMessage(content);
       return;
      }
     } catch (e) {
      // Fallback to room chat if presence store is not available
     }

     if (multiplayerSocket && multiplayerSocket.connected && sendMultiplayerMessage) {
      sendMultiplayerMessage(content);
      return; // Don't add locally, it will come back through the socket
     }
    }

    // If socket is disconnected but we're in multiplayer mode, show error
    if (tab === 'social' && multiplayerSocket && !multiplayerSocket.connected) {
     console.error('Cannot send message: socket disconnected');
     addNotification('social', {
      sender: { name: 'System', class: 'system', level: 0 },
      content: 'Cannot send message: disconnected from server',
      type: 'system'
     });
     return;
    }

    // Create message object for local/single-player mode
    const message = {
     sender: currentUser,
     content,
     type: 'message'
    };

    // Add to the social tab
    addNotification('social', message);
   },

   // Clear all notifications for a specific tab
   clearNotifications: (tab) => set(state => ({
    notifications: {
     ...state.notifications,
     [tab]: []
    },
    unreadCounts: {
     ...state.unreadCounts,
     [tab]: 0
    }
   })),

   // Add a user to the online users list
   addUser: (user) => set(state => ({
    onlineUsers: [...state.onlineUsers, user]
   })),

   // Upsert a user in the online users list (used by character_updated sync).
   // Unlike addUser, this never creates duplicates when a known player changes.
   updateUser: (userId, updates) => set(state => {
    const exists = state.onlineUsers.some(user => user.id === userId);
    if (exists) {
     return {
      onlineUsers: state.onlineUsers.map(user =>
       user.id === userId ? { ...user, ...updates } : user
      )
     };
    }
    return {
     onlineUsers: [...state.onlineUsers, { id: userId, status: 'online', ...updates }]
    };
   }),

   // Remove a user from the online users list
   removeUser: (userId) => set(state => ({
    onlineUsers: state.onlineUsers.filter(user => user.id !== userId)
   })),

   // Update a user's status
   updateUserStatus: (userId, status) => set(state => ({
    onlineUsers: state.onlineUsers.map(user =>
     user.id === userId ? { ...user, status } : user
    )
   })),

   // Set multiplayer socket and send function
   setMultiplayerIntegration: (socket, sendFunction) => set({
    multiplayerSocket: socket,
    sendMultiplayerMessage: sendFunction
   }),

   // Clear multiplayer integration
   clearMultiplayerIntegration: () => set({
    multiplayerSocket: null,
    sendMultiplayerMessage: null
   }),

   // Set combat sync socket and room ID
   setCombatSyncSocket: (socket, roomId) => set({
    combatSyncSocket: socket,
    combatSyncRoomId: roomId
   }),

   // Clear combat sync socket and room ID
   clearCombatSyncSocket: () => set({
    combatSyncSocket: null,
    combatSyncRoomId: null
   }),

   // Typing indicators
   setUserTyping: (userId, userName, isTyping) => set(state => {
    const typingUsers = { ...state.typingUsers };

    if (isTyping) {
     typingUsers[userId] = {
      name: userName,
      timestamp: Date.now(),
      isTyping: true
     };
    } else {
     delete typingUsers[userId];
    }

    return { typingUsers };
   }),

   // Clean up stale typing indicators (older than 10 seconds)
   cleanupTypingIndicators: () => set(state => {
    const now = Date.now();
    const typingUsers = { ...state.typingUsers };

    Object.keys(typingUsers).forEach(userId => {
     if (now - typingUsers[userId].timestamp > 10000) { // 10 seconds
      delete typingUsers[userId];
     }
    });

    return { typingUsers };
   }),

   // Clear all typing indicators
   clearTypingIndicators: () => set({
    typingUsers: {}
   }),

   // Reset store to initial state
   resetStore: () => set(initialState)
  }),
  // Wave B (S5/C): chat history / private message projections are verified-
  // owner scoped. Socket handles are stripped before the scoped write; the
  // legacy `chat-store` raw content is quarantined and never auto-adopted.
  createScopedStorageConfig('core.chat', 'chat-store', {
   sanitize: (state) => {
    if (!state || typeof state !== 'object') return state;
    const clean = { ...state };
    delete clean.multiplayerSocket;
    delete clean.sendMultiplayerMessage;
    delete clean.combatSyncSocket;
    return clean;
   }
  })
 )
);

export default useChatStore;

// Expose for debugging/manual testing (matches window.combatStore / window.gameStore conventions)
if (typeof window !== 'undefined') {
  window.chatStore = useChatStore;
}
