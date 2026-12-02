import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useGameStore from '../../store/gameStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import {
  actorRefKey,
  listBoundRoomActors,
  previewManualRuling,
  sameActorRef,
  useManualRulingStore
} from '../../services/manualRulingService';
import './ManualRulingDialog.css';

// Single-mount portal guard so mounting ManualRulingDialog inside both HUD host and CombatTab
// never renders duplicate dialogs in document.body.
let nextManualRulingHostId = 1;
const activeManualRulingHosts = [];
const manualRulingHostListeners = new Set();
const notifyManualRulingHosts = () => {
  const owner = activeManualRulingHosts[0] ?? null;
  manualRulingHostListeners.forEach(listener => listener(owner));
};

function formatPool(pool) {
  if (!pool || !Number.isFinite(pool.current)) return 'unavailable';
  const tempText = pool.temp > 0 ? ` (+${pool.temp} temp)` : '';
  const maxText = Number.isFinite(pool.max) ? ` / ${pool.max}` : '';
  return `${pool.current}${tempText}${maxText}`;
}

function formatPoolBrief(pool) {
  if (!pool || !Number.isFinite(pool.current)) return 'unavailable';
  return pool.temp > 0 ? `${pool.current} (+${pool.temp} temp)` : `${pool.current}`;
}

const actorOptionLabel = entry => {
  const ref = entry.ref;
  const kindLabel = ref.kind === 'character' ? 'PC' : 'Creature';
  return `${entry.name} (${kindLabel} · ${ref.mapId}/${ref.tokenId} · rev ${entry.revision})`;
};

export default function ManualRulingDialog() {
  const hostIdRef = useRef(null);
  if (hostIdRef.current === null) {
    hostIdRef.current = nextManualRulingHostId++;
  }
  const [primaryHostId, setPrimaryHostId] = useState(() => activeManualRulingHosts[0] ?? hostIdRef.current);

  useEffect(() => {
    const id = hostIdRef.current;
    if (!activeManualRulingHosts.includes(id)) {
      activeManualRulingHosts.push(id);
    }
    manualRulingHostListeners.add(setPrimaryHostId);
    notifyManualRulingHosts();
    return () => {
      manualRulingHostListeners.delete(setPrimaryHostId);
      const idx = activeManualRulingHosts.indexOf(id);
      if (idx >= 0) activeManualRulingHosts.splice(idx, 1);
      notifyManualRulingHosts();
    };
  }, []);

  const isGMMode = useGameStore(state => state.isGMMode === true);
  const isInMultiplayer = useGameStore(state => state.isInMultiplayer === true);
  const roomId = useGameStore(state => state.multiplayerRoom?.id || null);

  // Subscribe to actor stores so options, revisions, and pool previews react to accepted commits.
  const characterTokens = useCharacterTokenStore(state => state.characterTokens);
  const creatureTokens = useCreatureStore(state => state.creatureTokens);
  const creatures = useCreatureStore(state => state.creatures);

  const openNotice = useManualRulingStore(state => state.openNotice);
  const pendingByNoticeId = useManualRulingStore(state => state.pendingByNoticeId);
  const lastError = useManualRulingStore(state => state.lastError);
  const refreshing = useManualRulingStore(state => state.refreshing);
  const closeManualRuling = useManualRulingStore(state => state.closeManualRuling);
  const refreshManualRulingSnapshot = useManualRulingStore(state => state.refreshManualRulingSnapshot);
  const submitManualRuling = useManualRulingStore(state => state.submitManualRuling);

  const [casterKey, setCasterKey] = useState('');
  const [targetKey, setTargetKey] = useState('');
  const [apCost, setApCost] = useState('0');
  const [manaCost, setManaCost] = useState('0');
  const [effectKind, setEffectKind] = useState('damage');
  const [effectAmount, setEffectAmount] = useState('');
  const [note, setNote] = useState('');
  const [submittingLocal, setSubmittingLocal] = useState(false);

  const initializedNoticeRef = useRef(null);
  const casterTouchedRef = useRef(false);
  const retainedActorsRef = useRef(new Map());

  const liveActors = useMemo(() => {
    if (!openNotice || !isGMMode || !isInMultiplayer || !roomId) return [];
    return listBoundRoomActors(roomId);
  }, [openNotice, isGMMode, isInMultiplayer, roomId, characterTokens, creatureTokens, creatures]);

  const noticeKey = openNotice?.noticeKey || null;
  const pending = noticeKey ? pendingByNoticeId[noticeKey] : null;
  const isUnknownPending = pending?.phase === 'unknown';
  const isSubmitting = submittingLocal || pending?.phase === 'submitting';
  const fieldsLocked = isUnknownPending || isSubmitting;

  // Keep a fallback cache of the chosen caster/target entry for the active dialog session so a
  // concurrent removal doesn't silently swap or blank out the GM's explicit selection before Confirm.
  useEffect(() => {
    liveActors.forEach(entry => {
      retainedActorsRef.current.set(entry.key, entry);
    });
  }, [liveActors]);

  useEffect(() => {
    if (!openNotice) {
      initializedNoticeRef.current = null;
      casterTouchedRef.current = false;
      retainedActorsRef.current.clear();
      return;
    }

    if (initializedNoticeRef.current === openNotice.noticeKey) return;
    initializedNoticeRef.current = openNotice.noticeKey;
    casterTouchedRef.current = false;
    retainedActorsRef.current.clear();
    liveActors.forEach(entry => retainedActorsRef.current.set(entry.key, entry));

    if (pending?.request) {
      const req = pending.request;
      setCasterKey(actorRefKey(req.caster.ref));
      setTargetKey(actorRefKey(req.target.ref));
      setApCost(String(req.costs?.ap ?? 0));
      setManaCost(String(req.costs?.mana ?? 0));
      setEffectKind(req.effect?.kind === 'healing' ? 'healing' : 'damage');
      setEffectAmount(String(req.effect?.amount ?? ''));
      setNote(req.note || '');
      return;
    }

    const exactCaster = openNotice.casterRef
      ? liveActors.find(entry => sameActorRef(entry.ref, openNotice.casterRef))
      : null;
    const listedAp = openNotice.spellDraft?.listedCosts?.ap;
    const listedMana = openNotice.spellDraft?.listedCosts?.mana;
    const draftEffectKind = openNotice.spellDraft?.effectKind === 'healing' ? 'healing' : 'damage';
    setCasterKey(exactCaster ? exactCaster.key : '');
    setTargetKey('');
    setApCost(Number.isSafeInteger(listedAp) && listedAp >= 0 ? String(listedAp) : '0');
    setManaCost(Number.isSafeInteger(listedMana) && listedMana >= 0 ? String(listedMana) : '0');
    setEffectKind(draftEffectKind);
    setEffectAmount('');
    setNote('');
  }, [openNotice, pending, liveActors]);

  // If the initial open happened before snapshot refresh populated the caster token, resolve once.
  useEffect(() => {
    if (!openNotice || casterTouchedRef.current || casterKey || !openNotice.casterRef || pending?.request) return;
    const exactCaster = liveActors.find(entry => sameActorRef(entry.ref, openNotice.casterRef));
    if (exactCaster) {
      setCasterKey(exactCaster.key);
    }
  }, [openNotice, casterKey, liveActors, pending]);

  if (primaryHostId !== hostIdRef.current || !openNotice || !isGMMode || !isInMultiplayer) return null;

  const casterOptions = [...liveActors];
  if (casterKey && !casterOptions.some(e => e.key === casterKey)) {
    const retained = retainedActorsRef.current.get(casterKey);
    if (retained) casterOptions.push({ ...retained, missingLive: true });
  }
  const targetOptions = [...liveActors];
  if (targetKey && !targetOptions.some(e => e.key === targetKey)) {
    const retained = retainedActorsRef.current.get(targetKey);
    if (retained) targetOptions.push({ ...retained, missingLive: true });
  }

  const selectedCaster = casterOptions.find(e => e.key === casterKey) || null;
  const selectedTarget = targetOptions.find(e => e.key === targetKey) || null;

  const preview = previewManualRuling({
    casterToken: selectedCaster?.token || null,
    targetToken: selectedTarget?.token || null,
    costs: { ap: apCost, mana: manaCost },
    effect: { kind: effectKind, amount: effectAmount }
  });

  const handleRefresh = async () => {
    const snap = await refreshManualRulingSnapshot();
    if (snap?.success) {
      const fresh = listBoundRoomActors(roomId);
      retainedActorsRef.current.clear();
      fresh.forEach(entry => retainedActorsRef.current.set(entry.key, entry));
      if (casterKey && !fresh.some(e => e.key === casterKey)) setCasterKey('');
      if (targetKey && !fresh.some(e => e.key === targetKey)) setTargetKey('');
    }
  };

  const handleConfirm = async () => {
    if (isSubmitting) return;
    if (!isUnknownPending && !preview.valid) return;
    setSubmittingLocal(true);
    try {
      await submitManualRuling({
        noticeKey: openNotice.noticeKey,
        noticeId: openNotice.noticeId || null,
        actionName: openNotice.actionName || 'Manual action',
        casterRef: selectedCaster?.ref || pending?.request?.caster?.ref || null,
        casterRevision: selectedCaster?.revision,
        targetRef: selectedTarget?.ref || pending?.request?.target?.ref || null,
        targetRevision: selectedTarget?.revision,
        costs: { ap: preview.costs.ap, mana: preview.costs.mana },
        effect: { kind: preview.effect.kind, amount: preview.effect.amount },
        note
      });
    } finally {
      setSubmittingLocal(false);
    }
  };

  const draft = openNotice.spellDraft || null;

  const dialog = (
    <div
      className="manual-ruling-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) closeManualRuling();
      }}
    >
      <div
        className="manual-ruling-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Record GM ruling"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="manual-ruling-header">
          <div>
            <h3>Record GM ruling — {openNotice.actionName || 'Manual action'}</h3>
            <div className="manual-ruling-meta">
              Room: <code>{roomId || 'none'}</code> · Notice by {openNotice.sender || 'Player'}
            </div>
          </div>
          <button
            type="button"
            className="manual-ruling-close-x"
            aria-label="Close ruling dialog"
            disabled={isSubmitting}
            onClick={closeManualRuling}
          >
            ×
          </button>
        </div>

        <div className="manual-ruling-summary">
          <p>{openNotice.content}</p>
          {draft && (
            <div className="manual-ruling-draft-box">
              <div className="manual-ruling-draft-heading">Submitted Spell Draft (Unchanged · Editable Costs Below)</div>
              <dl className="manual-ruling-draft-dl" aria-label="Submitted spell draft">
                {draft.rangeText && (<><dt>Range</dt><dd>{draft.rangeText}</dd></>)}
                {draft.jumpsText && (<><dt>Jumps</dt><dd>{draft.jumpsText}</dd></>)}
                {draft.decayText && (<><dt>Decay</dt><dd>{draft.decayText}</dd></>)}
                {draft.diceText && (<><dt>Dice</dt><dd>{draft.diceText}</dd></>)}
                {draft.costsText && (<><dt>Listed costs</dt><dd>{draft.costsText}</dd></>)}
              </dl>
            </div>
          )}
          <p className="manual-ruling-scope-note">
            Scope: one bound caster, optional AP/mana costs, and one bound target receiving damage or healing.
            Use existing manual controls for conditions, multi-target rulings, or other adjustments.
          </p>
        </div>

        <div className="manual-ruling-grid">
          <div className="manual-ruling-field manual-ruling-field-full">
            <label htmlFor="mr-caster">Caster</label>
            <select
              id="mr-caster"
              aria-label="Caster"
              value={casterKey}
              disabled={fieldsLocked}
              onChange={(e) => {
                casterTouchedRef.current = true;
                setCasterKey(e.target.value);
              }}
            >
              <option value="">Select exact bound caster…</option>
              {casterOptions.map(entry => (
                <option key={entry.key} value={entry.key}>
                  {actorOptionLabel(entry)}{entry.missingLive ? ' [missing in room]' : ''}
                </option>
              ))}
            </select>
            {openNotice.casterRef && !selectedCaster && (
              <span className="manual-ruling-meta">
                Notice caster ref did not match a live primary attachment; select an exact caster above.
              </span>
            )}
            {selectedCaster && (
              <span className="manual-ruling-meta">
                Current pools — AP: {formatPool(selectedCaster.pools?.ap)} · Mana: {formatPool(selectedCaster.pools?.mana)}
              </span>
            )}
          </div>

          <div className="manual-ruling-field">
            <label htmlFor="mr-ap-cost">AP cost</label>
            <input
              id="mr-ap-cost"
              aria-label="AP cost"
              type="number"
              min="0"
              max="1000"
              step="1"
              value={apCost}
              disabled={fieldsLocked}
              onChange={(e) => setApCost(e.target.value)}
            />
          </div>

          <div className="manual-ruling-field">
            <label htmlFor="mr-mana-cost">Mana cost</label>
            <input
              id="mr-mana-cost"
              aria-label="Mana cost"
              type="number"
              min="0"
              max="100000"
              step="1"
              value={manaCost}
              disabled={fieldsLocked}
              onChange={(e) => setManaCost(e.target.value)}
            />
          </div>

          <div className="manual-ruling-field manual-ruling-field-full">
            <label htmlFor="mr-target">Target</label>
            <select
              id="mr-target"
              aria-label="Target"
              value={targetKey}
              disabled={fieldsLocked}
              onChange={(e) => setTargetKey(e.target.value)}
            >
              <option value="">Select exact bound target…</option>
              {targetOptions.map(entry => (
                <option key={entry.key} value={entry.key}>
                  {actorOptionLabel(entry)}{entry.missingLive ? ' [missing in room]' : ''}
                </option>
              ))}
            </select>
            {selectedTarget && (
              <span className="manual-ruling-meta">
                Current HP: {formatPool(selectedTarget.pools?.hp)}
              </span>
            )}
          </div>

          <div className="manual-ruling-field">
            <label htmlFor="mr-effect-kind">Effect type</label>
            <select
              id="mr-effect-kind"
              aria-label="Effect type"
              value={effectKind}
              disabled={fieldsLocked}
              onChange={(e) => setEffectKind(e.target.value)}
            >
              <option value="damage">Damage</option>
              <option value="healing">Healing</option>
            </select>
          </div>

          <div className="manual-ruling-field">
            <label htmlFor="mr-effect-amount">Result amount</label>
            <input
              id="mr-effect-amount"
              aria-label="Result amount"
              type="number"
              min="0"
              max="100000"
              step="1"
              placeholder="Enter explicit amount"
              value={effectAmount}
              disabled={fieldsLocked}
              onChange={(e) => setEffectAmount(e.target.value)}
            />
          </div>

          <div className="manual-ruling-field manual-ruling-field-full">
            <label htmlFor="mr-note">GM note (optional)</label>
            <input
              id="mr-note"
              aria-label="GM note"
              type="text"
              maxLength={500}
              placeholder="Optional ruling note"
              value={note}
              disabled={fieldsLocked}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>

        <section className="manual-ruling-preview" aria-label="Ruling preview">
          <h4>Ruling preview</h4>
          <dl>
            <dt>Room</dt>
            <dd><code>{roomId}</code></dd>
            <dt>Caster</dt>
            <dd>
              {selectedCaster
                ? `${selectedCaster.name} (${selectedCaster.ref.mapId}/${selectedCaster.ref.tokenId})`
                : 'Not selected'}
            </dd>
            <dt>Caster AP</dt>
            <dd>
              {selectedCaster
                ? `${formatPoolBrief(preview.caster.before?.ap)} → ${preview.caster.after?.ap ? formatPoolBrief(preview.caster.after.ap) : 'refused (insufficient)'}`
                : '—'}
            </dd>
            <dt>Caster Mana</dt>
            <dd>
              {selectedCaster
                ? `${formatPoolBrief(preview.caster.before?.mana)} → ${preview.caster.after?.mana ? formatPoolBrief(preview.caster.after.mana) : 'refused (insufficient)'}`
                : '—'}
            </dd>
            <dt>Target</dt>
            <dd>
              {selectedTarget
                ? `${selectedTarget.name} (${selectedTarget.ref.mapId}/${selectedTarget.ref.tokenId})${preview.selfTarget ? ' · Self' : ''}`
                : 'Not selected'}
            </dd>
            <dt>Target HP</dt>
            <dd>
              {selectedTarget && effectAmount !== '' && preview.target.afterHp
                ? `${formatPool(preview.target.beforeHp)} → ${formatPool(preview.target.afterHp)}${
                    preview.effect.kind === 'damage' && preview.target.absorbed > 0
                      ? ` (${preview.target.absorbed} absorbed, ${preview.target.hpDamage} HP)`
                      : preview.effect.kind === 'healing' && preview.target.actualHealing !== preview.effect.amount
                        ? ` (+${preview.target.actualHealing} HP capped at max)`
                        : ''
                  }`
                : selectedTarget
                  ? formatPool(selectedTarget.pools?.hp)
                  : '—'}
            </dd>
          </dl>
          {preview.warnings.map((warning, idx) => (
            <p key={idx} className="manual-ruling-warning">{warning}</p>
          ))}
        </section>

        {isUnknownPending && (
          <div className="manual-ruling-status" role="status">
            Outcome unknown for command <code>{pending.request.commandId}</code>.
            Click <strong>Confirm same ruling</strong> after reconnecting to complete or verify without double-charging.
          </div>
        )}

        {lastError && !isUnknownPending && (
          <div className="manual-ruling-alert" role="alert">
            {lastError}
          </div>
        )}

        <div className="manual-ruling-actions">
          <button
            type="button"
            disabled={fieldsLocked || refreshing}
            onClick={handleRefresh}
          >
            {refreshing ? 'Refreshing…' : 'Refresh room actors'}
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={closeManualRuling}
          >
            {isUnknownPending ? 'Dismiss' : 'Cancel'}
          </button>
          <button
            type="button"
            className="manual-ruling-primary"
            disabled={isSubmitting || (!isUnknownPending && !preview.valid)}
            onClick={handleConfirm}
          >
            {isSubmitting
              ? 'Recording…'
              : isUnknownPending
                ? 'Confirm same ruling'
                : 'Confirm ruling'}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}
