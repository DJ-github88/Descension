/**
 * Rate Limiting Service
 * Prevents spam and abuse by limiting the frequency of socket events
 */

const logger = require('./logger');
const { MemoryRateLimitStore } = require('./rateLimitStore');
const { ensureSingleAck, ackFailure } = require('../utils/socketAck');

class RateLimitService {
  constructor(options = {}) {
    // Rate limit configurations per event type
    this.rateLimits = {
      // Chat events - allow frequent but not spam
      chat_message: { maxPerMinute: 30, maxPerSecond: 3 },
      global_chat_message: { maxPerMinute: 10, maxPerSecond: 1 },
      whisper_message: { maxPerMinute: 20, maxPerSecond: 2 },

      // Token movement - high frequency but throttle aggressive spam
      token_moved: { maxPerMinute: 300, maxPerSecond: 10 },
      character_moved: { maxPerMinute: 300, maxPerSecond: 10 },
      // Cursor updates are intentionally high-frequency for smooth remote pointer tracking.
      // Keep limits high enough to avoid freezing cursor streams under normal movement.
      cursor_move: { maxPerMinute: 3600, maxPerSecond: 120 },

      // Combat actions - moderate frequency
      combat_action: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_consequence: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_manual_ruling: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_propose: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_adjudicate: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_bind: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_snapshot: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_recovery: { maxPerMinute: 10, maxPerSecond: 2 },
      // Shared trigger foundation v1.1 (diagnostic): named GM-read/registration limits.
      actor_trigger_list: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_trigger_register: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_trigger_revoke: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_trigger_dismiss: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_passive_list: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_passive_activate: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_passive_revoke: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_placed_effect_list: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_placed_effect_place: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_placed_effect_disarm: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_placed_effect_reveal: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_placed_effect_remove: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_spell_approve: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_spell_withdraw: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_spell_decline: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_spell_list: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_strike_approve: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_strike_withdraw: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_strike_decline: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_strike_list: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_blocking_view: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_block_offer: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_block_approve: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_block_withdraw: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_block_decline: { maxPerMinute: 30, maxPerSecond: 3 },
      actor_block_list: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_inventory_view: { maxPerMinute: 60, maxPerSecond: 5 },
      actor_inventory_sync: { maxPerMinute: 60, maxPerSecond: 5 },
      reaction_window_open: { maxPerMinute: 60, maxPerSecond: 4 },
      actor_riposte_offer: { maxPerMinute: 60, maxPerSecond: 4 },
      actor_riposte_parent: { maxPerMinute: 60, maxPerSecond: 4 },
      actor_riposte_list: { maxPerMinute: 180, maxPerSecond: 10 },
      actor_riposte_cancel: { maxPerMinute: 60, maxPerSecond: 4 },
      actor_riposte_revalidate: { maxPerMinute: 60, maxPerSecond: 4 },
      reaction_window_list: { maxPerMinute: 180, maxPerSecond: 10 },
      reaction_window_change: { maxPerMinute: 120, maxPerSecond: 15 },
      reaction_window_interrupt: { maxPerMinute: 30, maxPerSecond: 3 },
      dice_rolled: { maxPerMinute: 60, maxPerSecond: 5 },

      // Item operations - moderate frequency
      item_dropped: { maxPerMinute: 30, maxPerSecond: 2 },
      item_looted: { maxPerMinute: 30, maxPerSecond: 2 },

      // Character updates - moderate frequency
      character_updated: { maxPerMinute: 20, maxPerSecond: 2 },
      character_equipment_updated: { maxPerMinute: 30, maxPerSecond: 3 },

      // Map updates - GM only, high frequency allowed for fast drawing
      // CRITICAL FIX: Increased limits to prevent terrain tiles being dropped during fast drawing
      map_update: { maxPerMinute: 360, maxPerSecond: 15 },

      // Room operations - low frequency
      create_room: { maxPerMinute: 5, maxPerSecond: 1 },
      join_room: { maxPerMinute: 10, maxPerSecond: 2 },

      // General events - low frequency
      user_typing: { maxPerMinute: 60, maxPerSecond: 2 },
      update_player_color: { maxPerMinute: 10, maxPerSecond: 1 },

      // Default for unconfigured events
      default: { maxPerMinute: 60, maxPerSecond: 5 }
    };

    // Storage backend. Defaults to in-memory; pass a Redis-backed store for
    // multi-server deployments where rate limits must survive process restarts.
    this.store = options.store || new MemoryRateLimitStore();

    // Cleanup old entries every 5 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanupOldEntries();
    }, 5 * 60 * 1000);
  }

  /**
   * Replace the storage backend at runtime. The previous store is destroyed.
   * @param {Object} store - Store implementing isAllowed, getStatus, resetClient, cleanup, getStats, destroy
   */
  setStore(store) {
    if (this.store && typeof this.store.destroy === 'function') {
      this.store.destroy();
    }
    this.store = store;
  }

  /**
   * Check if an event should be rate limited
   * @param {string} clientId - Socket client ID
   * @param {string} eventType - The event type
   * @param {boolean} isGM - Whether the client is a GM (less restrictive)
   * @returns {Object} - { allowed: boolean, resetTime: number, remaining: number }
   */
  async checkRateLimit(clientId, eventType, isGM = false) {
    const now = Date.now();
    const limits = this.rateLimits[eventType] || this.rateLimits.default;

    // GMs get slightly higher limits (1.5x)
    const adjustedLimits = isGM ? {
      maxPerMinute: Math.floor(limits.maxPerMinute * 1.5),
      maxPerSecond: Math.floor(limits.maxPerSecond * 1.5)
    } : limits;

    return this.store.isAllowed(clientId, eventType, adjustedLimits, isGM, now);
  }

  /**
   * Get rate limit status for a client and event type
   * @param {string} clientId - Socket client ID
   * @param {string} eventType - The event type
   * @returns {Object} - Current rate limit status
   */
  async getRateLimitStatus(clientId, eventType) {
    const status = await this.store.getStatus(clientId, eventType);
    const limits = this.rateLimits[eventType] || this.rateLimits.default;

    if (!status) {
      return { minuteCount: 0, secondCount: 0, limits };
    }

    return {
      minuteCount: status.minuteCount || 0,
      secondCount: status.secondCount || 0,
      limits,
      lastMinuteReset: status.lastMinuteReset,
      lastSecondReset: status.lastSecondReset
    };
  }

  /**
   * Reset rate limits for a client (useful for testing or admin actions)
   * @param {string} clientId - Socket client ID
   */
  async resetClientLimits(clientId) {
    await this.store.resetClient(clientId);
  }

  /**
   * Update rate limits for an event type
   * @param {string} eventType - The event type
   * @param {Object} limits - New limits { maxPerMinute, maxPerSecond }
   */
  updateEventLimits(eventType, limits) {
    if (limits.maxPerMinute && limits.maxPerSecond) {
      this.rateLimits[eventType] = limits;
      logger.info(`Updated rate limits for ${eventType}:`, limits);
    }
  }

  /**
   * Clean up old entries to prevent memory leaks
   */
  async cleanupOldEntries() {
    await this.store.cleanup(30 * 60 * 1000); // 30 minutes
  }

  /**
   * Get statistics about rate limiting
   * @returns {Object} - Statistics
   */
  getStats() {
    const storeStats = this.store.getStats ? this.store.getStats() : {};
    return {
      totalClients: storeStats.totalClients ?? 0,
      totalEvents: storeStats.totalEvents ?? 0,
      rateLimitedEvents: 0, // Would need to track this separately
      rateLimits: this.rateLimits
    };
  }

  /**
   * Create Socket.IO middleware for rate limiting
   * @param {Object} options - Configuration options
   * @returns {Function} - Socket middleware function
   */
  createMiddleware(options = {}) {
    const {
      logViolations = true,
      disconnectOnViolation = false,
      violationThreshold = 5 // Disconnect after this many violations
    } = options;

    const violationCounts = new Map();

    return (socket, next) => {
      // Get player info for GM status check
      const getPlayerInfo = () => {
        const players = global.players || new Map();
        return players.get(socket.id);
      };

      // Override socket.on to add rate limiting
      const originalOn = socket.on.bind(socket);

      // Clean up violation tracking on disconnect (prevents unbounded Map growth)
      originalOn('disconnect', () => { violationCounts.delete(socket.data?.userId || socket.id); });

      socket.on = (event, handler) => {
        const rateLimitedHandler = async(...incomingArgs) => {
          // Preserve the complete Socket.IO argument list (payload + ack callback).
          const { args, ack } = ensureSingleAck(incomingArgs);
          const playerInfo = getPlayerInfo();
          const isGM = playerInfo?.isGM || false;

          // Key authenticated clients by uid so reconnecting does not reset the
          // limit; fall back to the socket id for guests.
          const clientKey = socket.data?.userId || socket.id;
          const rateLimitResult = await this.checkRateLimit(clientKey, event, isGM);

          if (!rateLimitResult.allowed) {
            // Track violations
            const violations = violationCounts.get(clientKey) || 0;
            violationCounts.set(clientKey, violations + 1);

            if (logViolations) {
              logger.warn(`Rate limit exceeded for event '${event}' from client ${clientKey}: ${rateLimitResult.reason}`);
            }

            // Send rate limit error to client
            socket.emit('rate_limit_exceeded', {
              event: event,
              resetTime: rateLimitResult.resetTime,
              reason: rateLimitResult.reason
            });

            // An ack-bearing request must not leave the client waiting.
            ackFailure(ack, {
              success: false,
              error: 'Rate limit exceeded',
              event,
              reason: rateLimitResult.reason
            });

            // Disconnect if too many violations
            if (disconnectOnViolation && violations >= violationThreshold) {
              logger.error(`Disconnecting client ${socket.id} due to repeated rate limit violations`);
              socket.disconnect(true);
              return;
            }

            return;
          }

          // Reset violation count on successful event
          violationCounts.set(socket.id, 0);

          // Process the event
          try {
            await handler(...args);
          } catch (error) {
            logger.error(`Error in rate-limited handler for event '${event}':`, error);
            ackFailure(ack, { success: false, error: 'Internal server error', event });
          }
        };

        return originalOn(event, rateLimitedHandler);
      };

      next();
    };
  }

  /**
   * Release resources held by the service and its store.
   */
  destroy() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    if (this.store && typeof this.store.destroy === 'function') {
      this.store.destroy();
    }
  }
}

module.exports = new RateLimitService();
module.exports.RateLimitService = RateLimitService;
module.exports.MemoryRateLimitStore = MemoryRateLimitStore;
