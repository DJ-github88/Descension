import { create } from 'zustand';
import { getStore, registerStore } from '../store/storeRegistry';
import { refOf, refreshActorSnapshot, requestActorEvent, applyAcceptedConsequence } from './actorConsequenceService';
import { captureBefore, chatLineFor, manualRulingChatLine } from './acceptedResultFeed';

export const MANUAL_RULING_CAPABILITY = 'gm-manual-ruling:v1';

const REF_KEYS = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];
const clone = value => JSON.parse(JSON.stringify(value));

export function actorRefKey(ref) {
  if (!ref || typeof ref !== 'object' || !ref.kind || !ref.roomId || !ref.mapId || !ref.tokenId || !ref.instanceId) {
    return '';
  }
  return JSON.stringify(Object.fromEntries(REF_KEYS.filter(key => ref[key] !== undefined).map(key => [key, ref[key]])));
}

export function sameActorRef(a, b) {
  return !!a && !!b && REF_KEYS.every(key => a[key] === b[key]);
}

export function tokenDisplayName(token, creatures = []) {
  if (!token) return 'Unknown';
  const isCharacter = token?.state?.actorContract?.kind === 'character' || !!token?.character;
  const raw = isCharacter
    ? (token?.character?.name || token?.name)
    : (token?.state?.customName || token?.customName || token?.name || creatures.find(c => c.id === token?.creatureId)?.name);
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 60) : (token?.id || 'Unknown');
}

export function readActorPools(token) {
  if (!token) return null;
  const kind = token?.state?.actorContract?.kind || (token?.character ? 'character' : 'creature');
  if (kind === 'character') {
    const ch = token.character || {};
    return {
      hp: { current: ch.health?.current, temp: ch.tempHealth ?? 0, max: ch.health?.max },
      mana: { current: ch.mana?.current, temp: ch.tempMana ?? 0, max: ch.mana?.max },
      ap: { current: ch.actionPoints?.current, temp: ch.tempActionPoints ?? 0, max: ch.actionPoints?.max }
    };
  }
  const st = token.state || {};
  return {
    hp: {
      current: st.currentHp,
      temp: st.tempHealth ?? 0,
      max: st.maxHp ?? token.stats?.maxHp ?? token.creature?.stats?.maxHp
    },
    mana: {
      current: st.currentMana,
      temp: st.tempMana ?? 0,
      max: st.maxMana ?? token.stats?.maxMana ?? token.creature?.stats?.maxMana
    },
    ap: {
      current: st.currentActionPoints,
      temp: st.tempActionPoints ?? 0,
      max: st.maxAP ?? token.stats?.maxAP ?? token.creature?.stats?.maxAP ?? token.stats?.maxActionPoints
    }
  };
}

export function listBoundRoomActors(roomId) {
  if (!roomId) return [];
  const creatureState = getStore('creatureStore')?.getState?.() || {};
  const charState = getStore('characterTokenStore')?.getState?.() || {};
  const creatures = creatureState.creatures || [];
  const allTokens = [
    ...(charState.characterTokens || []),
    ...(creatureState.creatureTokens || [])
  ];
  const seen = new Set();
  const list = [];
  for (const token of allTokens) {
    const ref = refOf(token);
    if (!ref || ref.roomId !== roomId) continue;
    if (ref.kind === 'character' && token?.state?.actorContract?.primary !== true) continue;
    const key = actorRefKey(ref);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    list.push({
      key,
      ref,
      token,
      revision: token.state.actorContract.revision,
      name: tokenDisplayName(token, creatures),
      pools: readActorPools(token)
    });
  }
  return list;
}

const isValidPool = pool => !!pool &&
  [pool.current, pool.temp, pool.max].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0) &&
  pool.current <= pool.max;

const parseWholeInt = (value, max) => {
  if (value === '' || value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!/^\d+$/.test(str)) return null;
  const num = Number(str);
  return Number.isSafeInteger(num) && num >= 0 && num <= max ? num : null;
};

const tempFirstPreview = (pool, cost) => {
  const fromTemp = Math.min(pool.temp, cost);
  return { current: pool.current - (cost - fromTemp), temp: pool.temp - fromTemp, max: pool.max };
};

export function previewManualRuling({ casterToken, targetToken, costs = {}, effect = {} }) {
  const errors = [];
  const warnings = [];
  const casterRef = refOf(casterToken);
  const targetRef = refOf(targetToken);
  if (!casterToken || !casterRef) errors.push('Select a bound caster.');
  if (!targetToken || !targetRef) errors.push('Select a bound target.');

  const apCost = parseWholeInt(costs.ap === '' || costs.ap === undefined ? 0 : costs.ap, 1000);
  const manaCost = parseWholeInt(costs.mana === '' || costs.mana === undefined ? 0 : costs.mana, 100000);
  if (apCost === null) errors.push('AP cost must be a whole number (0–1000).');
  if (manaCost === null) errors.push('Mana cost must be a whole number (0–100000).');

  const kind = effect.kind === 'healing' ? 'healing' : effect.kind === 'damage' ? 'damage' : null;
  if (!kind) errors.push('Select Damage or Healing.');
  const amount = parseWholeInt(effect.amount, 100000);
  if (amount === null) errors.push('Enter an explicit non-negative result amount.');

  if (apCost !== null && manaCost !== null && amount !== null && apCost === 0 && manaCost === 0 && amount === 0) {
    errors.push('Enter at least one AP/mana cost or a non-zero damage/healing result.');
  }

  const casterPools = readActorPools(casterToken);
  const targetPools = readActorPools(targetToken);
  const selfTarget = !!casterRef && !!targetRef && sameActorRef(casterRef, targetRef);

  let sufficientAp = true;
  let sufficientMana = true;
  let afterAp = casterPools?.ap || null;
  let afterMana = casterPools?.mana || null;

  if (casterPools && apCost !== null && apCost > 0) {
    if (!isValidPool(casterPools.ap)) {
      sufficientAp = false;
      afterAp = null;
      warnings.push('Caster AP pool is unavailable or invalid; server will refuse.');
    } else if (apCost > casterPools.ap.current + casterPools.ap.temp) {
      sufficientAp = false;
      afterAp = null;
      warnings.push(`Insufficient AP: requires ${apCost}, available ${casterPools.ap.current + casterPools.ap.temp} (${casterPools.ap.current} + ${casterPools.ap.temp} temp). Server will refuse and apply nothing.`);
    } else {
      afterAp = tempFirstPreview(casterPools.ap, apCost);
    }
  }

  if (casterPools && manaCost !== null && manaCost > 0) {
    if (!isValidPool(casterPools.mana)) {
      sufficientMana = false;
      afterMana = null;
      warnings.push('Caster mana pool is unavailable or invalid; server will refuse.');
    } else if (manaCost > casterPools.mana.current + casterPools.mana.temp) {
      sufficientMana = false;
      afterMana = null;
      warnings.push(`Insufficient mana: requires ${manaCost}, available ${casterPools.mana.current + casterPools.mana.temp} (${casterPools.mana.current} + ${casterPools.mana.temp} temp). Server will refuse and apply nothing.`);
    } else {
      afterMana = tempFirstPreview(casterPools.mana, manaCost);
    }
  }

  let afterHp = targetPools?.hp || null;
  let absorbed = 0;
  let hpDamage = 0;
  let actualHealing = 0;

  if (targetPools && kind && amount !== null) {
    if (!isValidPool(targetPools.hp)) {
      afterHp = null;
      warnings.push('Target HP pool is unavailable or invalid; server will refuse.');
    } else if (kind === 'damage') {
      absorbed = Math.min(targetPools.hp.temp, amount);
      hpDamage = Math.min(targetPools.hp.current, amount - absorbed);
      afterHp = {
        current: targetPools.hp.current - hpDamage,
        temp: targetPools.hp.temp - absorbed,
        max: targetPools.hp.max
      };
    } else {
      const nextCurrent = Math.min(targetPools.hp.max, targetPools.hp.current + amount);
      actualHealing = nextCurrent - targetPools.hp.current;
      afterHp = {
        current: nextCurrent,
        temp: targetPools.hp.temp,
        max: targetPools.hp.max
      };
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    selfTarget,
    costs: { ap: apCost ?? 0, mana: manaCost ?? 0 },
    effect: { kind: kind || 'damage', amount: amount ?? 0 },
    caster: {
      before: casterPools,
      after: casterPools ? { ap: afterAp, mana: afterMana } : null,
      sufficientAp,
      sufficientMana
    },
    target: {
      beforeHp: targetPools?.hp || null,
      afterHp,
      absorbed,
      hpDamage,
      actualHealing
    }
  };
}

export function rulingRefusalText(result) {
  const code = result?.code || '';
  if (result?.message && !['invalid_ruling', 'forbidden'].includes(code) && result.error && result.error !== code) {
    return result.error;
  }
  switch (code) {
    case 'insufficient_resources':
      return result?.error || 'Insufficient AP or mana for this ruling. Nothing was applied.';
    case 'actor_not_found':
      return 'Selected caster or target is no longer present in this room. Refresh and reselect an exact actor; nothing was applied.';
    case 'stale_actor_revision':
      return 'Actor state changed before confirmation. Refresh and review the preview before confirming; nothing was applied.';
    case 'actor_binding_conflict':
    case 'secondary_attachment':
    case 'binding_required':
      return 'Actor binding no longer matches the active room attachment. Refresh actors before confirming.';
    case 'ruling_already_recorded':
      return result?.error || 'A ruling has already been recorded for this manual notice.';
    case 'forbidden':
      return 'Only the GM can record a manual ruling.';
    case 'outcome_unknown':
    case 'room_connection_unavailable':
      return 'Outcome unknown — confirmation was not acknowledged. Check connection and click "Confirm same ruling" to avoid paying twice.';
    case 'retry_window_expired':
      return 'Retry window expired on the server. Refresh room state before acting again.';
    default:
      return result?.error || (code ? code.replace(/_/g, ' ') : 'Manual ruling could not be recorded.');
  }
}

export function formatManualRulingLine(result, before = {}) {
  return manualRulingChatLine(result?.receipt, before);
}

export function ensureManualRulingChatLine(result, before = {}) {
  const receipt = result?.receipt;
  if (!receipt?.roomId || !receipt?.commandId) return false;
  if (receipt.adjudication?.definitionVersionOrHash !== MANUAL_RULING_CAPABILITY) return false;
  const chat = getStore('chatStore');
  const chatState = chat?.getState?.();
  if (!chatState?.addNotification) return false;
  const noteId = `mr:${receipt.roomId}:${receipt.commandId}`;
  const existing = chatState.notifications?.combat;
  if (Array.isArray(existing) && existing.some(note => note.id === noteId)) {
    return false;
  }
  const fullLine = manualRulingChatLine(receipt, before);
  if (!fullLine) return false;
  let line = fullLine;
  try {
    line = chatLineFor(result, fullLine);
  } catch (_) {
    line = null;
  }
  if (!line) return false;
  let chosen = {};
  try { chosen = JSON.parse(receipt.adjudication.chosenResult || '{}'); } catch (_) {}
  chatState.addNotification('combat', {
    id: noteId,
    type: 'combat',
    sender: 'GM Ruling',
    receiptId: noteId,
    timestamp: Number.isFinite(receipt.acceptedAt) ? new Date(receipt.acceptedAt).toISOString() : new Date().toISOString(),
    content: line,
    manualRulingReceipt: {
      commandId: receipt.commandId,
      noticeId: chosen.noticeId || null,
      actionName: chosen.actionName || null
    }
  });
  return true;
}

export const useManualRulingStore = create((set, get) => ({
  openNotice: null,
  snapshotInfo: null,
  pendingByNoticeId: {},
  recordedByNoticeId: {},
  lastError: null,
  refreshing: false,

  openManualRuling: async (notification) => {
    const manualNotice = notification?.manualNotice || null;
    if (!manualNotice) return;
    set({
      openNotice: {
        notificationId: notification.id || manualNotice.noticeId,
        noticeKey: manualNotice.noticeId || notification.id,
        sender: typeof notification.sender === 'string' ? notification.sender : notification.sender?.name || 'Player',
        content: notification.content || '',
        ...manualNotice
      },
      lastError: null,
      refreshing: true
    });
    const snap = await refreshActorSnapshot();
    if (snap?.success) {
      set({
        snapshotInfo: {
          roomId: snap.roomId,
          actionEpoch: snap.actionEpoch,
          commitSequence: snap.commitSequence
        },
        refreshing: false
      });
    } else {
      set({ refreshing: false });
    }
  },

  refreshManualRulingSnapshot: async () => {
    set({ refreshing: true, lastError: null });
    const snap = await refreshActorSnapshot();
    if (snap?.success) {
      set({
        snapshotInfo: {
          roomId: snap.roomId,
          actionEpoch: snap.actionEpoch,
          commitSequence: snap.commitSequence
        },
        refreshing: false
      });
    } else {
      set({ refreshing: false, lastError: rulingRefusalText(snap) });
    }
    return snap;
  },

  closeManualRuling: () => set({ openNotice: null, lastError: null }),

  markManualRulingRecorded: (noticeId, receipt) => {
    if (!noticeId || !receipt?.commandId) return;
    let actionName = null;
    try { actionName = JSON.parse(receipt.adjudication?.chosenResult || '{}').actionName || null; } catch (_) {}
    set(state => {
      const nextPending = { ...state.pendingByNoticeId };
      delete nextPending[noticeId];
      return {
        pendingByNoticeId: nextPending,
        recordedByNoticeId: {
          ...state.recordedByNoticeId,
          [noticeId]: {
            commandId: receipt.commandId,
            actionName,
            acceptedAt: receipt.acceptedAt || Date.now()
          }
        }
      };
    });
  },

  retryPendingManualRuling: async (noticeKey) => {
    const existing = get().pendingByNoticeId[noticeKey];
    if (!existing?.request) {
      return { success: false, code: 'outcome_unknown', error: 'No pending ruling found to retry.' };
    }
    set(state => ({
      pendingByNoticeId: {
        ...state.pendingByNoticeId,
        [noticeKey]: { ...existing, phase: 'submitting', error: null }
      },
      lastError: null
    }));

    const frozenRequest = existing.request;
    const result = await requestActorEvent('actor_manual_ruling', frozenRequest);
    return settleManualRulingResult({ set, get, noticeKey, noticeId: frozenRequest.noticeId, actionName: frozenRequest.actionName, frozenRequest, result });
  },

  submitManualRuling: async ({ noticeKey, noticeId, actionName, casterRef, casterRevision, targetRef, targetRevision, costs, effect, note }) => {
    const currentPending = get().pendingByNoticeId[noticeKey];
    if (currentPending?.phase === 'unknown' && currentPending.request) {
      return get().retryPendingManualRuling(noticeKey);
    }

    const game = getStore('gameStore')?.getState?.() || {};
    const roomId = game.multiplayerRoom?.id;
    let info = get().snapshotInfo;
    if (!info || info.roomId !== roomId) {
      const snap = await refreshActorSnapshot();
      if (!snap?.success) {
        const msg = rulingRefusalText(snap);
        set({ lastError: msg });
        return snap || { success: false, code: 'room_connection_unavailable', error: msg };
      }
      info = { roomId: snap.roomId, actionEpoch: snap.actionEpoch, commitSequence: snap.commitSequence };
      set({ snapshotInfo: info });
    }

    const actors = listBoundRoomActors(roomId);
    const liveCaster = actors.find(a => sameActorRef(a.ref, casterRef));
    const liveTarget = actors.find(a => sameActorRef(a.ref, targetRef));
    const casterEntry = liveCaster || (casterRef && Number.isSafeInteger(casterRevision) ? { ref: casterRef, revision: casterRevision } : null);
    const targetEntry = liveTarget || (targetRef && Number.isSafeInteger(targetRevision) ? { ref: targetRef, revision: targetRevision } : null);
    if (!casterEntry || !targetEntry) {
      const msg = 'Selected caster or target is no longer present in this room. Refresh and reselect an exact actor; nothing was applied.';
      set({ lastError: msg });
      await refreshActorSnapshot();
      return { success: false, code: 'actor_not_found', error: msg };
    }

    const commandId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const request = clone({
      version: 1,
      roomId,
      commandId,
      actionEpoch: info.actionEpoch,
      baseCommitSequence: info.commitSequence,
      noticeId: noticeId || null,
      actionName: String(actionName || '').trim(),
      caster: {
        ref: casterEntry.ref,
        expectedRevision: casterEntry.revision
      },
      costs: {
        ap: Number(costs?.ap || 0),
        mana: Number(costs?.mana || 0)
      },
      target: {
        ref: targetEntry.ref,
        expectedRevision: targetEntry.revision
      },
      effect: {
        kind: effect?.kind === 'healing' ? 'healing' : 'damage',
        amount: Number(effect?.amount || 0)
      },
      ...(typeof note === 'string' && note.trim() ? { note: note.trim() } : {})
    });
    const deepFreeze = obj => {
      if (obj && typeof obj === 'object') {
        Object.values(obj).forEach(deepFreeze);
        Object.freeze(obj);
      }
      return obj;
    };
    deepFreeze(request);

    set(state => ({
      pendingByNoticeId: {
        ...state.pendingByNoticeId,
        [noticeKey]: { request, phase: 'submitting', error: null }
      },
      lastError: null
    }));

    const result = await requestActorEvent('actor_manual_ruling', request);
    return settleManualRulingResult({ set, get, noticeKey, noticeId: request.noticeId, actionName: request.actionName, frozenRequest: request, result });
  },

  resetManualRulings: () => set({
    openNotice: null,
    snapshotInfo: null,
    pendingByNoticeId: {},
    recordedByNoticeId: {},
    lastError: null,
    refreshing: false
  })
}));

async function settleManualRulingResult({ set, get, noticeKey, noticeId, actionName, frozenRequest, result }) {
  if (result?.success) {
    let before = {};
    try { before = captureBefore(result.receipt); } catch (_) { before = {}; }
    const isLive = !result.replay && typeof result.delivery === 'string';
    const applied = applyAcceptedConsequence(result, undefined, { live: isLive });
    if (!applied) {
      const snap = await refreshActorSnapshot();
      if (snap?.success) {
        set({ snapshotInfo: { roomId: snap.roomId, actionEpoch: snap.actionEpoch, commitSequence: snap.commitSequence } });
        applyAcceptedConsequence(result, undefined, { live: false });
      }
    } else if (Number.isSafeInteger(result.receipt?.commitSequence)) {
      const curInfo = get().snapshotInfo;
      if (curInfo && curInfo.roomId === result.receipt.roomId) {
        set({ snapshotInfo: { ...curInfo, commitSequence: Math.max(curInfo.commitSequence, result.receipt.commitSequence) } });
      }
    }
    ensureManualRulingChatLine(result, before);
    set(state => {
      const nextPending = { ...state.pendingByNoticeId };
      delete nextPending[noticeKey];
      const nextRecorded = {
        ...state.recordedByNoticeId,
        [noticeKey]: {
          commandId: result.receipt.commandId,
          actionName,
          replay: !!result.replay
        }
      };
      if (noticeId && noticeId !== noticeKey) {
        nextRecorded[noticeId] = nextRecorded[noticeKey];
      }
      return {
        pendingByNoticeId: nextPending,
        recordedByNoticeId: nextRecorded,
        openNotice: null,
        lastError: null
      };
    });
    return result;
  }

  if (result?.code === 'outcome_unknown' || result?.code === 'room_connection_unavailable') {
    const recorded = get().recordedByNoticeId[noticeKey] || (noticeId ? get().recordedByNoticeId[noticeId] : null);
    if (recorded) {
      set(state => {
        const nextPending = { ...state.pendingByNoticeId };
        delete nextPending[noticeKey];
        return {
          pendingByNoticeId: nextPending,
          openNotice: null,
          lastError: null
        };
      });
      return { success: true, alreadyRecorded: true };
    }
    const msg = rulingRefusalText(result);
    set(state => ({
      pendingByNoticeId: {
        ...state.pendingByNoticeId,
        [noticeKey]: { request: frozenRequest, phase: 'unknown', error: msg }
      },
      lastError: msg
    }));
    return result;
  }

  const msg = rulingRefusalText(result);
  set(state => {
    const nextPending = { ...state.pendingByNoticeId };
    delete nextPending[noticeKey];
    return {
      pendingByNoticeId: nextPending,
      lastError: msg
    };
  });
  const snap = await refreshActorSnapshot();
  if (snap?.success) {
    set({
      snapshotInfo: {
        roomId: snap.roomId,
        actionEpoch: snap.actionEpoch,
        commitSequence: snap.commitSequence
      }
    });
  }
  return result;
}

registerStore('manualRulingStore', useManualRulingStore);
