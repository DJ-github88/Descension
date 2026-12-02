import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useCharacterStore from '../../store/characterStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import useCombatStore from '../../store/combatStore';
import { useSharedConditionStore } from '../../services/sharedConditionService';
import {
  useSpellConsequenceStore,
  refreshSpellApprovals,
  refreshAuthoredAbilities,
  restoreOwnerStatus
} from '../../services/spellConsequenceService';
import {
  useBlockingStore,
  refreshBlockLists,
  refreshOwnBlocking,
  loadBlockingCustody
} from '../../services/blockingService';
import { useReactionWindowStore } from '../../services/reactionWindowService';
import { onRoomRejoined } from '../../services/roomRejoinBus';
import {
  derivePendingCombatDecisions,
  describeTerminalOutcome,
  openPendingCombatDecision
} from '../../services/pendingCombatDecisions';
import './PendingCombatDecisionsHUD.css';

const REFRESH_COALESCE_MS = 150;

function resolveRemovalOutcome(prevDecision, { spellState, blockingState, combatEnded }) {
  if (!prevDecision) return 'Settled or closed';
  if (prevDecision.category === 'block') {
    const closed = (blockingState?.closedOffers || []).find(c => c.commandId === prevDecision.commandId);
    if (closed?.code) {
      return describeTerminalOutcome(closed.code, 'block');
    }
    const gmPhase = prevDecision.commandId ? blockingState?.gmStatus?.[prevDecision.commandId]?.phase : null;
    if (gmPhase === 'accepted') return 'Settled';
    if (gmPhase && ['voided', 'closed', 'declined'].includes(gmPhase)) {
      return describeTerminalOutcome(gmPhase, 'block');
    }
    const ownerApprovalId = blockingState?.ownerCustody?.approval?.approvalId;
    if (prevDecision.approvalId && ownerApprovalId === prevDecision.approvalId) {
      const custPhase = blockingState.ownerCustody.phase;
      if (custPhase === 'accepted') return 'Settled';
      if (custPhase === 'closed') {
        return describeTerminalOutcome(blockingState.ownerCustody.code || 'closed', 'block');
      }
    }
    if (blockingState?.ownerStatus?.phase === 'accepted') return 'Settled';
    if (blockingState?.ownerStatus?.phase === 'closed') return 'Closed';
    if (combatEnded) return describeTerminalOutcome('combat_clock_changed', 'block');
    return 'Settled or closed';
  }

  const closedCode = prevDecision.approvalId ? spellState?.closedCodes?.[prevDecision.approvalId] : null;
  if (closedCode) {
    return describeTerminalOutcome(closedCode, 'spell');
  }
  const gmPhase = prevDecision.approvalId ? spellState?.gmStatus?.[prevDecision.approvalId]?.phase : null;
  if (gmPhase === 'accepted') return 'Settled';
  if (gmPhase && ['declined', 'closed', 'withdrawn', 'reapproval'].includes(gmPhase)) {
    return describeTerminalOutcome(gmPhase, 'spell');
  }
  const ownerLatest = spellState?.ownerStatus?.latest;
  if (prevDecision.approvalId && ownerLatest?.approval?.approvalId === prevDecision.approvalId) {
    const ownerPhase = spellState.ownerStatus.phase;
    if (ownerPhase === 'accepted') return 'Settled';
    if (ownerPhase === 'closed') {
      return describeTerminalOutcome(ownerLatest.closedCode || 'closed', 'spell');
    }
    if (['declined', 'withdrawn', 'reapproval'].includes(ownerPhase)) {
      return describeTerminalOutcome(ownerPhase, 'spell');
    }
  }
  if (combatEnded) return describeTerminalOutcome('combat_clock_changed', 'spell');
  return 'Settled or closed';
}

export default function PendingCombatDecisionsHUD() {
  const shared = useGameStore(s => s.isInMultiplayer);
  const roomId = useGameStore(s => s.multiplayerRoom?.id);
  const socket = useGameStore(s => s.multiplayerSocket);
  const isGM = useGameStore(s => s.isGMMode === true);
  const gridSize = useGameStore(s => s.gridSize) ?? 50;
  const feetPerTile = useGameStore(s => s.feetPerTile) ?? 5;
  const uid = useAuthStore(s => s.user?.uid);
  const characterId = useCharacterStore(s => s.currentCharacterId);
  const characterTokens = useCharacterTokenStore(s => s.characterTokens);
  const creatureTokens = useCreatureStore(s => s.creatureTokens);
  const creatureDefs = useCreatureStore(s => s.creatures);
  const isInCombat = useCombatStore(s => s.isInCombat);
  const combatTurnOrder = useCombatStore(s => s.turnOrder);
  const sharedCombat = useSharedConditionStore(s => s.combat);
  const reactionWindows = useReactionWindowStore(s => s.windows);

  const gmPending = useSpellConsequenceStore(s => s.gmPending);
  const gmStatus = useSpellConsequenceStore(s => s.gmStatus);
  const ownPendingSpell = useSpellConsequenceStore(s => s.ownPending);
  const ownerStatus = useSpellConsequenceStore(s => s.ownerStatus);
  const targetProposals = useSpellConsequenceStore(s => s.targetProposals);
  const spellClosedCodes = useSpellConsequenceStore(s => s.closedCodes);
  const spellListRoomId = useSpellConsequenceStore(s => s.spellListRoomId);

  const offers = useBlockingStore(s => s.offers);
  const ownPendingBlocks = useBlockingStore(s => s.ownPending);
  const blockOwnerStatus = useBlockingStore(s => s.ownerStatus);
  const gmOffers = useBlockingStore(s => s.gmOffers);
  const gmBlockPending = useBlockingStore(s => s.gmPending);
  const gmBlockStatus = useBlockingStore(s => s.gmStatus);
  const closedOffers = useBlockingStore(s => s.closedOffers);
  const blockListRoomId = useBlockingStore(s => s.blockListRoomId);

  const [recentNotices, setRecentNotices] = useState([]);
  const lastRefreshRef = useRef({ key: '', at: 0 });
  const prevDecisionsRef = useRef([]);
  const prevScopeRef = useRef('');
  const prevCombatActiveRef = useRef(false);

  const scopeKey = shared && roomId && uid ? `${roomId}:${uid}:${isGM ? 'gm' : 'player'}:${characterId || ''}` : '';

  const triggerRefresh = useCallback(
    (force = false) => {
      if (!shared || !roomId || !uid || !socket) return;
      const now = Date.now();
      if (
        !force &&
        lastRefreshRef.current.key === scopeKey &&
        now - lastRefreshRef.current.at < REFRESH_COALESCE_MS
      ) {
        return;
      }
      lastRefreshRef.current = { key: scopeKey, at: now };
      Promise.resolve(refreshSpellApprovals()).catch(() => {});
      Promise.resolve(refreshBlockLists()).catch(() => {});
      if (isGM) {
        Promise.resolve(refreshAuthoredAbilities()).catch(() => {});
      } else {
        try {
          restoreOwnerStatus();
        } catch (_) {}
        Promise.resolve(refreshOwnBlocking()).catch(() => {});
      }
    },
    [shared, roomId, uid, socket, isGM, scopeKey]
  );

  useEffect(() => {
    if (!shared || !roomId || !uid || !socket) return undefined;
    triggerRefresh(true);

    const onConnect = () => triggerRefresh(true);
    const onCombatChanged = () => triggerRefresh(true);
    const onCombatSync = data => {
      if (!data || typeof data.isActive === 'boolean' || data.combat) {
        triggerRefresh(true);
      }
    };

    if (typeof socket.on === 'function') {
      socket.on('connect', onConnect);
      socket.on('combat_started', onCombatChanged);
      socket.on('combat_ended', onCombatChanged);
      socket.on('combat_state_sync', onCombatSync);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('combat_lifecycle_changed', onCombatChanged);
    }
    const offRejoin = onRoomRejoined(event => {
      if (event?.socket === socket && event.roomId === roomId) {
        triggerRefresh(true);
      }
    });

    return () => {
      offRejoin();
      if (typeof window !== 'undefined') {
        window.removeEventListener('combat_lifecycle_changed', onCombatChanged);
      }
      if (typeof socket.off === 'function') {
        socket.off('connect', onConnect);
        socket.off('combat_started', onCombatChanged);
        socket.off('combat_ended', onCombatChanged);
        socket.off('combat_state_sync', onCombatSync);
      }
    };
  }, [shared, roomId, uid, socket, isGM, characterId, triggerRefresh]);

  const effectiveCombat = useMemo(() => {
    if (sharedCombat && typeof sharedCombat.isActive === 'boolean') {
      return sharedCombat;
    }
    if (isInCombat) {
      return { isActive: true, turnOrder: combatTurnOrder };
    }
    return null;
  }, [sharedCombat, isInCombat, combatTurnOrder]);

  const isCombatActiveNow = Boolean(effectiveCombat?.isActive);
  useEffect(() => {
    if (prevCombatActiveRef.current !== isCombatActiveNow) {
      prevCombatActiveRef.current = isCombatActiveNow;
      if (shared && roomId && uid && socket) {
        triggerRefresh(true);
      }
    }
  }, [isCombatActiveNow, shared, roomId, uid, socket, triggerRefresh]);

  const ownerCustody = useMemo(() => {
    if (!shared || !roomId || !uid || isGM) return null;
    try {
      return loadBlockingCustody()?.owner || null;
    } catch (_) {
      return null;
    }
  }, [shared, roomId, uid, isGM, blockOwnerStatus, offers, ownPendingBlocks, closedOffers]);

  const decisions = useMemo(
    () =>
      derivePendingCombatDecisions({
        roomId: shared ? roomId : null,
        isGM,
        uid,
        characterId,
        spellState: {
          gmPending,
          gmStatus,
          ownPending: ownPendingSpell,
          ownerStatus,
          targetProposals,
          closedCodes: spellClosedCodes,
          spellListRoomId
        },
        blockingState: {
          offers,
          ownPending: ownPendingBlocks,
          ownerStatus: blockOwnerStatus,
          gmOffers,
          gmPending: gmBlockPending,
          gmStatus: gmBlockStatus,
          closedOffers,
          blockListRoomId,
          ownerCustody
        },
        characterTokens,
        creatureTokens,
        creatureDefs,
        gridSize,
        feetPerTile,
        combat: effectiveCombat,
        reactionWindows
      }),
    [
      shared,
      roomId,
      isGM,
      uid,
      characterId,
      gmPending,
      gmStatus,
      ownPendingSpell,
      ownerStatus,
      targetProposals,
      spellClosedCodes,
      spellListRoomId,
      offers,
      ownPendingBlocks,
      blockOwnerStatus,
      gmOffers,
      gmBlockPending,
      gmBlockStatus,
      closedOffers,
      blockListRoomId,
      ownerCustody,
      characterTokens,
      creatureTokens,
      creatureDefs,
      gridSize,
      feetPerTile,
      effectiveCombat,
      reactionWindows
    ]
  );

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      prevDecisionsRef.current = decisions;
      setRecentNotices([]);
      return;
    }

    const previous = prevDecisionsRef.current;
    prevDecisionsRef.current = decisions;
    if (!previous.length) return;

    const disappeared = previous.filter(
      prev =>
        !decisions.some(
          curr =>
            curr.id === prev.id ||
            (prev.commandId && curr.commandId === prev.commandId) ||
            (prev.approvalId && curr.approvalId === prev.approvalId)
        )
    );

    if (!disappeared.length) return;
    const combatEnded = !isCombatActiveNow;
    const spellSnapshot = {
      gmStatus,
      ownerStatus,
      closedCodes: spellClosedCodes
    };
    const blockingSnapshot = {
      closedOffers,
      gmStatus: gmBlockStatus,
      ownerStatus: blockOwnerStatus,
      ownerCustody
    };

    setRecentNotices(curr => {
      const additions = disappeared.map(item => ({
        id: `${item.id}:${Date.now()}`,
        decisionId: item.id,
        title: item.title,
        actorsText: item.actorsText,
        outcomeText: resolveRemovalOutcome(item, {
          spellState: spellSnapshot,
          blockingState: blockingSnapshot,
          combatEnded
        })
      }));
      const filtered = curr.filter(n => !additions.some(a => a.decisionId === n.decisionId));
      return [...filtered, ...additions].slice(-4);
    });
  }, [
    scopeKey,
    decisions,
    isCombatActiveNow,
    gmStatus,
    ownerStatus,
    spellClosedCodes,
    closedOffers,
    gmBlockStatus,
    blockOwnerStatus,
    ownerCustody
  ]);

  if (!shared || !roomId || !uid || (!decisions.length && !recentNotices.length)) {
    return null;
  }

  const actionableCount = decisions.filter(d => d.needsMyResponse).length;
  const badgeText =
    actionableCount > 0
      ? `${actionableCount} need your response`
      : decisions.length > 0
        ? `${decisions.length} waiting`
        : 'Updated';

  return (
    <section
      className="pcd-root"
      aria-label="Pending combat decisions"
      data-testid="pending-combat-decisions-hud"
    >
      <header className="pcd-header">
        <span className="pcd-title">Pending decisions</span>
        <span
          className={actionableCount > 0 ? 'pcd-badge pcd-badge-action' : 'pcd-badge pcd-badge-wait'}
          data-testid="pcd-action-count"
        >
          {badgeText}
        </span>
      </header>

      {decisions.length > 0 && (
        <ul className="pcd-list">
          {decisions.map(decision => (
            <li
              key={decision.id}
              className={`pcd-item${decision.needsMyResponse ? ' pcd-item-action' : ''}${!decision.validity.valid ? ' pcd-item-invalid' : ''}`}
              data-testid="pcd-item"
              data-decision-id={decision.id}
              data-decision-category={decision.category}
              data-needs-response={decision.needsMyResponse ? 'true' : 'false'}
              data-validity={decision.validity.valid ? 'valid' : decision.validity.reasonCode || 'invalid'}
            >
              <div className="pcd-item-top">
                <strong className="pcd-item-title">{decision.title}</strong>
                <span className="pcd-who" data-testid="pcd-who-acts">
                  Action: {decision.whoActs}
                </span>
              </div>
              <div className="pcd-item-meta">
                <span>{decision.actorsText}</span>
                <span className="pcd-status" data-testid="pcd-status">
                  {decision.statusLabel}
                </span>
              </div>
              {!decision.validity.valid && (
                <p className="pcd-alert" role="alert" data-testid="pcd-validity-alert">
                  {decision.validity.detail}
                </p>
              )}
              <div className="pcd-actions">
                <button
                  type="button"
                  className={decision.needsMyResponse ? 'pcd-open-btn pcd-open-btn-primary' : 'pcd-open-btn'}
                  data-testid="pcd-open-btn"
                  onClick={() => openPendingCombatDecision(decision)}
                >
                  {decision.actionLabel}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {recentNotices.length > 0 && (
        <ul className="pcd-notices" aria-label="Recent decision updates">
          {recentNotices.map(notice => (
            <li key={notice.id} className="pcd-notice" data-testid="pcd-recent-notice" role="status">
              <span className="pcd-notice-text">
                <strong>{notice.title}</strong> ({notice.actorsText}): {notice.outcomeText}
              </span>
              <button
                type="button"
                className="pcd-dismiss-btn"
                aria-label={`Dismiss ${notice.title} update`}
                onClick={() => setRecentNotices(curr => curr.filter(item => item.id !== notice.id))}
              >
                Dismiss
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
