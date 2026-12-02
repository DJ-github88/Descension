/**
 * Client Thin Plumbing for Server-Authoritative Private Inventory Holdings (MYTHRILL B42)
 *
 * Keeps inventory authority on the server (`room.gameState.privateHoldings`) and exposes
 * explicit owner / H14 GM-shared accessors (`actor_inventory_view`, `actor_inventory_sync`,
 * and `actor_inventory_updated` subscription).
 */

import { requestActorEvent } from './actorConsequenceService';
import spellMaterialPolicy from './spellMaterialPolicy';

export const CONTRACT_VERSION = spellMaterialPolicy.INVENTORY_CONTRACT_VERSION;

function emitActorSocket(socket, event, payload, timeoutMs = 10000) {
  if (!socket || typeof socket.emit !== 'function') {
    return requestActorEvent(event, payload, timeoutMs);
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ success: false, code: 'timeout', error: `${event} request timed out` });
    }, timeoutMs);
    socket.emit(event, payload, (response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(response || { success: false, code: 'empty_response' });
    });
  });
}

export async function viewPrivateInventory(socketOrParams, maybeParams) {
  const hasSocket = socketOrParams && typeof socketOrParams.emit === 'function';
  const socket = hasSocket ? socketOrParams : null;
  const { roomId, characterId } = (hasSocket ? maybeParams : socketOrParams) || {};
  return emitActorSocket(socket, 'actor_inventory_view', { roomId, characterId });
}

export async function syncPrivateInventory(socketOrParams, maybeParams) {
  const hasSocket = socketOrParams && typeof socketOrParams.emit === 'function';
  const socket = hasSocket ? socketOrParams : null;
  const { roomId, characterId, items, expectedRevision } = (hasSocket ? maybeParams : socketOrParams) || {};
  const payload = {
    roomId,
    characterId,
    items: Array.isArray(items) ? items : []
  };
  if (expectedRevision !== undefined) {
    payload.expectedRevision = expectedRevision;
  }
  return emitActorSocket(socket, 'actor_inventory_sync', payload);
}

export function subscribePrivateInventoryUpdates(socket, handler) {
  if (!socket || typeof socket.on !== 'function' || typeof handler !== 'function') {
    return () => {};
  }
  const listener = (payload) => {
    handler(payload);
  };
  socket.on('actor_inventory_updated', listener);
  return () => {
    if (typeof socket.off === 'function') {
      socket.off('actor_inventory_updated', listener);
    } else if (typeof socket.removeListener === 'function') {
      socket.removeListener('actor_inventory_updated', listener);
    }
  };
}

export default {
  CONTRACT_VERSION,
  viewPrivateInventory,
  syncPrivateInventory,
  subscribePrivateInventoryUpdates
};
