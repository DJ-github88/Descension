import React from 'react';
import useGameStore from '../../store/gameStore';
import useChatStore from '../../store/chatStore';
import { useManualRulingStore } from '../../services/manualRulingService';
import ManualRulingDialog from './ManualRulingDialog';
import './ManualRulingDialog.css';

/**
 * GM-only HUD surface inside ActorConsequenceLayer so incoming manual spell drafts
 * are immediately visible without opening Chat/CombatTab, while keeping the single
 * ManualRulingDialog portal shared cleanly.
 */
export default function ManualRulingHost() {
  const isGMMode = useGameStore(state => state.isGMMode === true);
  const isInMultiplayer = useGameStore(state => state.isInMultiplayer === true);
  const roomId = useGameStore(state => state.multiplayerRoom?.id || null);
  const notifications = useChatStore(state => state.notifications?.combat || []);
  const recordedByNoticeId = useManualRulingStore(state => state.recordedByNoticeId);
  const openManualRuling = useManualRulingStore(state => state.openManualRuling);

  if (!isGMMode || !isInMultiplayer || !roomId) return null;

  const pendingNotices = notifications.filter(notification => {
    const manual = notification?.manualNotice;
    if (!manual || manual.version !== 1) return false;
    if (manual.roomId && manual.roomId !== roomId) return false;
    const noticeKey = manual.noticeId || notification.id;
    return !recordedByNoticeId[noticeKey];
  });

  return (
    <>
      {pendingNotices.length > 0 && (
        <section className="mr-hud-queue" aria-label="GM manual ruling queue">
          <h4 className="mr-hud-heading">GM-Managed Manual Drafts ({pendingNotices.length})</h4>
          {pendingNotices.slice(-3).map(notification => {
            const manual = notification.manualNotice;
            const draft = manual.spellDraft || null;
            const senderName = typeof notification.sender === 'string'
              ? notification.sender.trim() || 'Player'
              : notification.sender?.name || 'Player';
            return (
              <div key={notification.id || manual.noticeId} className="mr-hud-card">
                <div className="mr-hud-card-title">
                  {manual.actionName || 'Manual action'} · from {senderName}
                </div>
                {draft?.summaryText && (
                  <div className="mr-hud-card-draft">{draft.summaryText}</div>
                )}
                <div className="manual-ruling-notice-actions">
                  <button
                    type="button"
                    className="manual-ruling-open-btn"
                    onClick={() => openManualRuling(notification)}
                  >
                    Record ruling
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}
      <ManualRulingDialog />
    </>
  );
}
