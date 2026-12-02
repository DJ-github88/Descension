import React, { useState, useRef, useEffect, useSyncExternalStore, useCallback } from 'react';
import { createPortal } from 'react-dom';
import useGameStore from '../../store/gameStore';
import useCreatureStore from '../../store/creatureStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useMapStore from '../../store/mapStore';
import useChatStore from '../../store/chatStore';
import { getBootstrapGateState, subscribeBootstrapGate } from '../../persistence/bootstrapPrivacyGate';
import CreatureAbilityConfirmDialog from './CreatureAbilityConfirmDialog';
import { refOf, inSharedRoom, refreshActorSnapshot, prepareActorCommand, submitPreparedActorCommand, applyAcceptedConsequence } from '../../services/actorConsequenceService';
import { canonical, supportsFeatherSlash, exactActor, sameExactRef, planFeatherSlash, digitalFaces, recordedFaces, rangeDiagnostic, featherReceipt, depleteTempFirst } from '../../services/featherSlash';
import { featherContext, loadLatestFeather, retainLatestFeather, consumeFeatherReceipt, unsentFeatherRoll } from '../../services/featherSlashCustody';
import useTargetingStore from '../../store/targetingStore';
import { withDiscarded, planarFeet, formatFeet } from '../../services/targetPick';
import { isTokenHidden } from '../../services/targetResolver';
import { DAMAGE_TYPES } from '../../services/equipmentBlocking';
import { gmOfferBlock } from '../../services/blockingService';
import { classifyTypedDefenses, calculateDamageBreakdown, formatDamageBreakdownText, tierDisplayLabel } from '../../services/damageSettlement';
import { chatLineFor } from '../../services/acceptedResultFeed';
import { useWeaponStrikeStore, loadStrikeData } from '../../services/weaponStrikeService';
import { normalizeDamageType } from '../spellcrafting-wizard/core/data/damageTypes';
import './CreatureAbilityQuickUse.css';

const storeState = hook => (typeof hook?.getState === 'function' ? hook.getState() : null) || {};
const isSharedRoom = () => (typeof useGameStore.getState === 'function' ? storeState(useGameStore).isInMultiplayer === true : inSharedRoom());
const allTokens = () => {
  const creatureTokens = storeState(useCreatureStore).creatureTokens || storeState(useCreatureStore).tokens || [];
  const characterTokens = storeState(useCharacterTokenStore).characterTokens || [];
  const gameTokens = storeState(useGameStore).tokens || [];
  const combined = [...creatureTokens, ...characterTokens, ...gameTokens];
  const seen = new Set();
  const out = [];
  for (const item of combined) {
    if (!item || !item.id) continue;
    const ref = refOf(item);
    const kind = ref?.kind || (item.character ? 'character' : 'creature');
    const resolvedMapId = item.mapId || ref?.mapId || '';
    const key = `${kind}:${resolvedMapId}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item.mapId ? item : (resolvedMapId ? { ...item, mapId: resolvedMapId } : item));
  }
  return out;
};
const numericInput = value => typeof value === 'string' && value.trim() && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
const identity = ref => ref ? `${ref.kind} · ${ref.roomId}/${ref.mapId}/${ref.tokenId} · incarnation ${ref.instanceId}${ref.ownerUid ? ` · owner ${ref.ownerUid} / character ${ref.characterId}` : ''}` : 'Unbound — use Actor attachment controls to bind explicitly.';
const receiptKey = result => result?.receipt && JSON.stringify([featherContext().uid, result.receipt.roomId, result.receipt.submitterUid, result.receipt.commandId]);
const tokenLabel = item => item?.state?.customName || item?.character?.name || item?.name || item?.creature?.name || item?.id || 'Unknown';
const hiddenToken = item => isTokenHidden(item) || item?.visible === false || item?.state?.visible === false;

function parseDiceFormula(formula) {
  if (!formula || typeof formula !== 'string') return null;
  const match = formula.replace(/\s+/g, '').match(/^(\d*)d(\d+)([+-]\d+)?$/i);
  if (!match) return null;
  const count = Math.min(Math.max(parseInt(match[1] || '1', 10) || 1, 1), 20);
  const sides = parseInt(match[2], 10);
  const modifier = match[3] ? parseInt(match[3], 10) : 0;
  if (!Number.isSafeInteger(sides) || sides < 1 || sides > 1000) return null;
  const modText = modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : '';
  return { count, sides, modifier, normalized: `${count}d${sides}${modText}` };
}

function parseFacesList(text) {
  const parts = String(text ?? '').split(/[\s,]+/).filter(Boolean);
  if (!parts.length || parts.length > 20) return null;
  const faces = parts.map(Number);
  if (faces.some(face => !Number.isSafeInteger(face) || face < 1 || face > 1000)) return null;
  return faces;
}

export function extractPrintedAttackSpec(raw, mapped) {
  const source = raw || mapped || {};
  const legacyDamage = source.damage && typeof source.damage === 'object' && source.damage.diceCount
    ? `${source.damage.diceCount}d${source.damage.diceType || 6}${source.damage.bonus ? (source.damage.bonus > 0 ? `+${source.damage.bonus}` : `${source.damage.bonus}`) : ''}`
    : (typeof source.damage === 'string' ? source.damage : null);
  const formula = String(
    source.damageConfig?.formula
    || source.formula
    || legacyDamage
    || mapped?.formula
    || ''
  ).trim();
  const effectTypes = Array.isArray(source.effectTypes) ? source.effectTypes : [];
  const isHealingOnly = effectTypes.length > 0 && effectTypes.every(t => t === 'healing') && !formula;
  const isAttack = !isHealingOnly && (
    effectTypes.includes('damage')
    || Boolean(source.damageConfig?.formula || source.damage || mapped?.formula || mapped?.damageType)
  );
  const rawDamageType = source.damageConfig?.elementType
    || source.damage?.damageType
    || (source.damageType && source.damageType !== 'direct' ? source.damageType : null)
    || mapped?.damageType
    || source.typeConfig?.school
    || 'smashing';
  const normalizedType = normalizeDamageType(rawDamageType);
  const damageType = DAMAGE_TYPES.includes(normalizedType) ? normalizedType : 'smashing';
  const rawAp = source.resourceCost?.actionPoints
    ?? source.castingConfig?.actionPointCost
    ?? source.actionPointCost
    ?? source.apCost
    ?? mapped?.apCost
    ?? 0;
  const rawMana = source.resourceCost?.mana
    ?? source.resourceCost?.resourceValues?.mana
    ?? source.manaCost
    ?? mapped?.manaCost
    ?? 0;
  const rawRange = source.targetingConfig?.rangeDistance ?? source.rangeFeet ?? source.range ?? mapped?.range;
  const parsedRange = Number(rawRange);
  const rangeFeet = Number.isFinite(parsedRange) && parsedRange > 0 ? Math.min(300, Math.round(parsedRange)) : null;
  return {
    id: source.id || mapped?.id || null,
    name: String(source.name || mapped?.name || source.title || 'Creature Attack').trim() || 'Creature Attack',
    description: source.description || mapped?.description || source.desc || '',
    formula,
    damageType,
    apCost: Number.isFinite(Number(rawAp)) ? Math.max(0, Math.min(20, Math.trunc(Number(rawAp)))) : 0,
    manaCost: Number.isFinite(Number(rawMana)) ? Math.max(0, Math.min(1000, Math.trunc(Number(rawMana)))) : 0,
    rangeFeet,
    isAttack
  };
}

function buildDefensePreview({ targetToken, targetKind, proposed, damageType, strikeData, creaturesList }) {
  if (!targetToken || !Number.isSafeInteger(proposed) || proposed < 0) return null;
  const loaded = targetToken.creatureId
    ? ((creaturesList || []).find(c => c.id === targetToken.creatureId) || targetToken.creature || null)
    : (targetToken.creature || null);
  const bundled = targetToken.creatureId
    ? (strikeData?.creatures?.find(c => c.id === targetToken.creatureId) || null)
    : null;
  const abilities = targetToken.creatureId
    ? (strikeData?.abilities?.[targetToken.creatureId] || [])
    : [];
  return classifyTypedDefenses({
    proposed,
    damageTypes: [damageType],
    rollOutcome: 'hit',
    target: targetToken,
    loaded,
    bundled,
    abilities,
    bundledDataLoaded: targetKind === 'creature' ? true : Boolean(bundled)
  });
}

function consumePrintedAttackReceipt({ result, spec, sourceToken, targetToken, breakdown }) {
  if (!result?.success || !result.receipt) return;
  const currentReceiptId = storeState(useGameStore).actorConsequenceStatus?.receipt?.commandId;
  if (currentReceiptId !== result.receipt.commandId) {
    applyAcceptedConsequence(result, undefined, { live: typeof result.delivery === 'string' });
  }
  const receipt = result.receipt;
  const id = `p14pa:${receipt.roomId}:${receipt.submitterUid || 'gm'}:${receipt.commandId}`;
  const chat = storeState(useChatStore);
  const sourceName = tokenLabel(sourceToken);
  const targetName = tokenLabel(targetToken);
  const detailText = breakdown ? formatDamageBreakdownText(breakdown) : `${spec.name}`;
  const fullLine = `${sourceName} → ${targetName}: ${spec.name} · ${detailText}. Accepted receipt ${receipt.commandId}.`;
  let line = fullLine;
  try { line = chatLineFor(result, fullLine); } catch (_) { line = null; }
  const existing = chat?.notifications?.combat;
  if (line && chat?.addNotification && !(Array.isArray(existing) && existing.some(note => note.id === id))) {
    chat.addNotification('combat', {
      id,
      type: 'combat',
      receiptId: id,
      timestamp: Number.isFinite(receipt.acceptedAt) ? new Date(receipt.acceptedAt).toISOString() : new Date().toISOString(),
      content: line
    });
  }
}

export function FeatherSlashResult({ result }) {
  const view = featherReceipt(result);
  if (!view) return null;
  return <section className="feather-result" aria-label="Accepted Feather Slash result">
    <h4>Feather Slash — accepted receipt</h4>
    <p>{view.recorded.sourceName} → {view.recorded.targetName}</p>
    <p>{view.recorded.mode} dice: [{view.recorded.faces.join(', ')}] + 5 = {view.recorded.total}. GM final: {view.receipt.adjudication.finalAmount} slicing.</p>
    <p>{view.receipt.adjudication.adjustmentReason || 'GM confirmed the recorded total.'}</p>
    <p>Source AP {view.source.finalResources.ap.current} + temp {view.source.finalResources.ap.temp}; target HP {view.target.finalResources.hp.current} + temp {view.target.finalResources.hp.temp}.</p>
    <p>{identity(view.receipt.source)}<br />{identity(view.receipt.target)}</p>
    <p role="status">{view.status}{view.receipt.checkpointRevision !== null ? ` · checkpoint revision ${view.receipt.checkpointRevision}` : ' · no checkpoint / no crash durability'}</p>
    <small>Already resolved · {view.receipt.commandId}. Checking this receipt is not another attack.</small>
  </section>;
}

/** Only quick-use control extracted from CreatureToken. Manual resource controls
 * stay with the token; unsupported quick-use is explicitly notice-only. */
export default function useCreatureAbilityQuickUse({ tokenId, creature, token, overlayZIndex = null, showAcceptedToast = true }) {
  const [draft, setDraft] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const draftRef = useRef(null), flight = useRef(null), origin = useRef(null);
  const pickingFeather = useTargetingStore(state => state?.pickSession?.id === 'p8-feather');
  const pickingPrinted = useTargetingStore(state => state?.pickSession?.id === 'p14-printed-attack');
  const startTargetPick = useTargetingStore(state => state?.startTargetPick);
  const panelRef = useRef(null);
  const displayContext = useRef(null);
  const dismissedReceipt = useRef(null);
  const gate = useSyncExternalStore(subscribeBootstrapGate, getBootstrapGateState);
  const outcome = useGameStore(state => state?.actorConsequenceStatus);
  const game = useGameStore() || {};
  const creatures = useCreatureStore(state => state?.creatureTokens || state?.tokens) || [];
  const characters = useCharacterTokenStore(state => state?.characterTokens) || [];
  const mapId = useMapStore(state => state?.currentMapId) || token?.mapId || null;
  const strikeData = useWeaponStrikeStore(state => state?.data);
  const creatureDefs = useCreatureStore(state => state?.creatures) || [];
  const [displayed, setDisplayed] = useState(null);
  const update = useCallback(next => { draftRef.current = next; setDraft(next); }, []);
  const originIsCurrent = useCallback(() => {
    if (!origin.current) return false;
    const currentMap = storeState(useMapStore).currentMapId || origin.current.mapId;
    const rawCurrentRoom = storeState(useGameStore).multiplayerRoom?.id;
    const currentGen = getBootstrapGateState().accountGeneration;
    if (origin.current.kind === 'printed-attack') {
      return isSharedRoom()
        && origin.current.mapId === currentMap
        && origin.current.generation === currentGen
        && (origin.current.roomId ?? null) === (rawCurrentRoom ?? null);
    }
    if (origin.current.kind === 'notice') {
      return origin.current.mapId === currentMap
        && origin.current.generation === currentGen
        && (origin.current.roomId ?? null) === (rawCurrentRoom ?? null);
    }
    return origin.current.mapId === currentMap
      && origin.current.generation === currentGen
      && origin.current.context?.uid === featherContext().uid
      && origin.current.context?.roomId === rawCurrentRoom;
  }, []);
  const current = useCallback(() => {
    if (!originIsCurrent()) return false;
    if (origin.current?.kind === 'printed-attack') return isSharedRoom();
    if (origin.current?.kind === 'notice') return true;
    return Boolean(origin.current?.context?.current());
  }, [originIsCurrent]);
  const close = useCallback(() => {
    if (flight.current) return;
    // P12C-B1 §2: closing never discards an unsent recorded roll; reopening restores it.
    if (draftRef.current?.kind !== 'printed-attack' && draftRef.current?.roll && !draftRef.current.command && current()) {
      try { retainLatestFeather(origin.current.context, { ...draftRef.current, phase: 'draft' }); } catch (_) { /* retained memory copy stays authoritative */ }
    }
    const targeting = storeState(useTargetingStore);
    targeting.cancelTargetPickFor?.('p8-feather');
    targeting.cancelTargetPickFor?.('p14-printed-attack');
    update(null); setError('');
  }, [current, update]);
  useEffect(() => {
    if (origin.current && !originIsCurrent()) {
      update(null); setError(''); setBusy(false); origin.current = null;
    }
    if (displayContext.current && !displayContext.current.current()) setDisplayed(null);
    if (!isSharedRoom()) return;
    try {
      const view = consumeFeatherReceipt(outcome);
      const pendingDraft = draftRef.current;
      if (pendingDraft?.kind !== 'printed-attack' && view && current() && pendingDraft?.command?.commandId === view.receipt.commandId && canonical(pendingDraft.result) !== canonical(outcome)) {
        update({ ...pendingDraft, phase: 'accepted', result: outcome });
      }
      if (view && sameExactRef(view.receipt.source, refOf(token)) && dismissedReceipt.current !== receiptKey(outcome)) { displayContext.current = featherContext(); setDisplayed(outcome); }
      if (!view) {
        const retained = loadLatestFeather();
        if (sameExactRef(featherReceipt(retained?.result)?.receipt.source, refOf(token)) && dismissedReceipt.current !== receiptKey(retained.result)) { displayContext.current = featherContext(); setDisplayed(retained.result); }
      }
    } catch (_) { /* no feather context available */ }
  }, [outcome, tokenId, token, mapId, gate, game.multiplayerRoom?.id, game.isInMultiplayer, current, originIsCurrent, update]);
  useEffect(() => {
    if (draft?.kind === 'printed-attack' && game.isGMMode && !strikeData) {
      loadStrikeData();
    }
  }, [draft?.kind, game.isGMMode, strikeData]);
  const dialogOpen = !!draft?.supported && originIsCurrent();
  useEffect(() => {
    // While picking on the map the dialog is not rendered; Esc belongs to the pick overlay.
    if (!dialogOpen || pickingFeather || pickingPrinted) return undefined;
    const previous = document.activeElement;
    panelRef.current?.querySelector('button')?.focus();
    const keys = event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
      if (event.key !== 'Tab') return;
      if (!panelRef.current) return;
      const controls = [...panelRef.current.querySelectorAll('button, input, select, textarea')].filter(element => !element.disabled);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', keys, true);
    return () => { window.removeEventListener('keydown', keys, true); if (previous?.isConnected) previous.focus(); };
  }, [dialogOpen, pickingFeather, pickingPrinted, close]);
  const open = (mapped, _rollText, rawArg) => {
    if (flight.current) return;
    setError('');
    const raw = rawArg || mapped;
    const sourceRef = refOf(token);
    const activeMap = storeState(useMapStore).currentMapId || token?.mapId || sourceRef?.mapId || null;
    if (supportsFeatherSlash(raw, token?.creatureId)) {
      const context = featherContext();
      origin.current = { kind: 'feather', context, mapId: activeMap, generation: gate.accountGeneration, rawIdentity: canonical(raw), sourceRef };
      const retained = loadLatestFeather(context);
      if (retained?.command && ['prepared', 'unknown'].includes(retained.phase) && !sameExactRef(retained.command.source, sourceRef)) {
        update({ ...retained, kind: 'feather', raw, supported: true, sourceRef: retained.command.source, targetRef: retained.command.target });
        setError('An unresolved Feather Slash is retained for the displayed source. Only check that same command; no new action or UUID.'); return;
      }
      if (retained?.command && retained.command.source?.tokenId === tokenId && (['prepared', 'unknown'].includes(retained.phase) ||
        (retained.phase === 'accepted' && supportsFeatherSlash(raw, token?.creatureId)))) {
        update({ ...retained, kind: 'feather', raw, supported: true, sourceRef: retained.command.source, targetRef: retained.command.target }); return;
      }
      // P12C-B1 §2: an unsent recorded roll (a draft, one closed before this slice, or a refused command) is restored
      // for the same source and authored ability; it never moves to another source or ability.
      const unsent = unsentFeatherRoll(retained);
      if (unsent && sameExactRef(unsent.sourceRef, sourceRef) && canonical(unsent.raw) === origin.current.rawIdentity &&
        supportsFeatherSlash(raw, token?.creatureId)) { update({ ...unsent, kind: 'feather', supported: true }); return; }
      update({ kind: 'feather', raw: raw && JSON.parse(JSON.stringify(raw)), mapped, supported: supportsFeatherSlash(raw, token?.creatureId) && context.current(), sourceRef, targetRef: null, roll: null, faces: ['', ''], adjudicated: false, finalInput: '', reason: '', phase: 'draft', elsewhere: unsent || null });
      return;
    }

    const spec = extractPrintedAttackSpec(raw, mapped);
    const shared = isSharedRoom();
    if (shared && spec.isAttack) {
      const roomId = storeState(useGameStore).multiplayerRoom?.id || sourceRef?.roomId || null;
      origin.current = { kind: 'printed-attack', mapId: activeMap, roomId, generation: gate.accountGeneration, sourceRef };
      update({
        kind: 'printed-attack',
        supported: true,
        raw: raw && JSON.parse(JSON.stringify(raw)),
        mapped,
        spec,
        sourceRef,
        targetKey: '',
        targetRef: null,
        routeMode: 'auto',
        outcome: 'hit',
        dice: spec.formula || '',
        facesInput: '',
        totalInput: '',
        totalManual: false,
        roll: null,
        verdict: '',
        verdictNote: '',
        finalInput: '',
        reason: '',
        command: null,
        phase: 'draft',
        offerResult: null,
        result: null,
        breakdown: null
      });
      return;
    }

    origin.current = { kind: 'notice', mapId: activeMap, roomId: storeState(useGameStore).multiplayerRoom?.id || null, generation: gate.accountGeneration, sourceRef };
    update({ kind: 'notice', raw: raw && JSON.parse(JSON.stringify(raw)), mapped, supported: false, sourceRef });
  };
  const select = value => {
    if (!draftRef.current) return;
    if (draftRef.current.kind === 'printed-attack') {
      const activeMap = origin.current?.mapId || mapId;
      const candidate = allTokens().find(item => `${refOf(item)?.kind || (item.character ? 'character' : 'creature')}:${item.id}` === value && (!activeMap || item.mapId === activeMap));
      const targetRef = refOf(candidate);
      update({
        ...draftRef.current,
        targetKey: value,
        targetRef,
        routeMode: 'auto',
        verdict: '',
        verdictNote: '',
        finalInput: '',
        reason: '',
        command: null,
        phase: 'draft',
        offerResult: null,
        result: null,
        breakdown: null
      });
      setError('');
      return;
    }
    const candidate = [...creatures, ...characters].find(item => `${refOf(item)?.kind || (item.character ? 'character' : 'creature')}:${item.id}` === value && item.mapId === mapId);
    const targetRef = refOf(candidate);
    // P12C-B1 §2: a recorded roll is never cleared by a target change; the new target's revision is recorded.
    const kept = draftRef.current.roll ? { targetRevision: candidate?.state?.actorContract?.revision ?? null } : { roll: null, faces: ['', ''] };
    const next = { ...draftRef.current, targetKey: value, targetRef, ...kept, adjudicated: false, finalInput: '', reason: '', command: null, phase: 'draft' };
    try { update(draftRef.current.roll ? retainLatestFeather(origin.current.context, next) : next); setError(''); }
    catch (err) { setError(err.message); }
  };
  const record = physical => {
    try {
      if (!current()) throw Error('Owner/room/map changed; open a current action.');
      const d = draftRef.current, tokens = allTokens();
      const source = exactActor(tokens, d.sourceRef, game.multiplayerRoom?.id, mapId), target = exactActor(tokens, d.targetRef, game.multiplayerRoom?.id, mapId);
      if (sameExactRef(d.sourceRef, d.targetRef)) throw Error('Choose a distinct target.');
      if (d.roll) return;
      if (d.elsewhere) throw Error('A recorded roll for another source or ability is retained. Discard it explicitly first.');
      const roll = physical ? recordedFaces('physical', d.faces.map(numericInput)) : digitalFaces();
      update(retainLatestFeather(origin.current.context, { ...d, roll, sourceRevision: source.state.actorContract.revision, targetRevision: target.state.actorContract.revision, finalInput: '', adjudicated: false })); setError('');
    } catch (err) { setError(err.message); }
  };
  /** Explicit discard: the faces stay listed on this device (last five). */
  const discard = () => {
    try {
      if (!current()) throw Error('Owner/room/map changed; open a current action.');
      const d = draftRef.current, gone = d?.elsewhere || d;
      if (!gone?.roll || gone.command) return;
      const prior = loadLatestFeather(origin.current.context);
      const entry = { context: { kind: 'feather' }, label: `Feather Slash · ${gone.sourceRef?.tokenId || 'source'}`, roll: gone.roll };
      retainLatestFeather(origin.current.context, { phase: 'discarded', discardedRolls: withDiscarded(prior?.discardedRolls, entry) });
      update({ ...d, elsewhere: null, ...(d.elsewhere ? {} : { roll: null, faces: ['', ''], sourceRevision: undefined, targetRevision: undefined, adjudicated: false, finalInput: '', reason: '' }) }); setError('');
    } catch (err) { setError(err.message); }
  };
  /** GM ruling after an actor changed: the recorded roll still stands against the current revisions. */
  const restand = () => {
    try {
      if (!current()) throw Error('Owner/room/map changed; open a current action.');
      const d = draftRef.current, tokens = allTokens();
      const source = exactActor(tokens, d.sourceRef, game.multiplayerRoom?.id, mapId), target = exactActor(tokens, d.targetRef, game.multiplayerRoom?.id, mapId);
      update(retainLatestFeather(origin.current.context, { ...d, sourceRevision: source.state.actorContract.revision, targetRevision: target.state.actorContract.revision, adjudicated: false })); setError('');
    } catch (err) { setError(err.message); }
  };
  const rollPrintedDigital = () => {
    try {
      const d = draftRef.current;
      if (!d || d.kind !== 'printed-attack') return;
      const parsed = parseDiceFormula(d.dice);
      if (!parsed) throw Error('Enter a dice formula (for example 1d8+2) before rolling digitally.');
      const faces = Array.from({ length: parsed.count }, () => Math.floor(Math.random() * parsed.sides) + 1);
      const total = Math.max(0, faces.reduce((sum, face) => sum + face, 0) + parsed.modifier);
      update({
        ...d,
        dice: parsed.normalized,
        facesInput: faces.join(', '),
        totalInput: String(total),
        totalManual: false,
        roll: { mode: 'digital', dice: parsed.normalized, faces, total },
        finalInput: '',
        command: null,
        phase: 'draft',
        offerResult: null,
        result: null,
        breakdown: null
      });
      setError('');
    } catch (err) { setError(err.message); }
  };
  const resolvePrintedRoll = d => {
    if (!d || d.kind !== 'printed-attack') return null;
    if (d.roll) return d.roll;
    const dice = String(d.dice || '').trim();
    if (!/^[0-9dD+\- ]{1,40}$/.test(dice)) return null;
    const faces = parseFacesList(d.facesInput);
    const total = numericInput(d.totalInput);
    if (!faces || !Number.isSafeInteger(total) || total < 0 || total > 100000) return null;
    return { mode: 'physical', dice, faces, total };
  };
  const recordPrintedPhysical = () => {
    try {
      const d = draftRef.current;
      if (!d || d.kind !== 'printed-attack') return;
      const dice = String(d.dice || '').trim();
      if (!/^[0-9dD+\- ]{1,40}$/.test(dice)) throw Error('Enter valid attack dice (for example 1d8+2).');
      const faces = parseFacesList(d.facesInput);
      if (!faces) throw Error('Enter 1–20 whole die faces (1–1000).');
      const total = numericInput(d.totalInput);
      if (!Number.isSafeInteger(total) || total < 0 || total > 100000) throw Error('Enter a whole nonnegative roll total.');
      update({
        ...d,
        roll: { mode: 'physical', dice, faces, total },
        finalInput: '',
        command: null,
        phase: 'draft',
        offerResult: null,
        result: null,
        breakdown: null
      });
      setError('');
    } catch (err) { setError(err.message); }
  };
  const confirmPrintedAttack = () => {
    if (flight.current) return flight.current;
    flight.current = Promise.resolve().then(async () => {
      setBusy(true); setError('');
      try {
        if (!current()) throw Error('Owner/room/map changed; open a current action.');
        if (!storeState(useGameStore).isGMMode) throw Error('Current GM adjudication required.');
        let d = draftRef.current;
        if (!d || d.kind !== 'printed-attack') return;
        if (!d.sourceRef || d.sourceRef.kind !== 'creature') throw Error('Bound source creature token required.');
        if (!d.targetRef) throw Error('Select an exact bound target token.');
        if (sameExactRef(d.sourceRef, d.targetRef)) throw Error('Choose a distinct target.');
        const roll = resolvePrintedRoll(d);
        if (!roll) throw Error('Roll digitally or enter physical dice faces and total first.');

        const targetKind = d.targetRef.kind;
        const effectiveRoute = targetKind === 'character' && d.routeMode !== 'direct' ? 'block-offer' : 'direct';

        if (effectiveRoute === 'block-offer') {
          const offerRes = await gmOfferBlock({
            source: d.sourceRef,
            target: d.targetRef,
            ability: { id: d.spec.id, name: d.spec.name },
            roll: { mode: roll.mode, dice: roll.dice, faces: roll.faces.join(', ') },
            outcome: d.outcome,
            damageType: d.spec.damageType,
            proposedDamage: roll.total,
            apCost: d.spec.apCost,
            ...(d.spec.rangeFeet ? { rangeFeet: d.spec.rangeFeet } : {})
          });
          if (!current()) return;
          if (offerRes?.missed) {
            update({ ...d, roll, phase: 'missed', offerResult: offerRes });
          } else if (offerRes?.closed) {
            update({ ...d, roll, phase: 'refused', offerResult: offerRes });
            setError(offerRes.message || 'Offer is already closed.');
          } else {
            update({ ...d, roll, phase: 'offered', offerResult: offerRes });
          }
          return;
        }

        const roomId = origin.current.roomId || d.sourceRef.roomId;
        const activeMap = origin.current.mapId || d.sourceRef.mapId;
        if (d.command) {
          const snapshot = await refreshActorSnapshot();
          if (!current()) return;
          if (!snapshot.success) throw Error(`${snapshot.code || snapshot.error} — check the same command after resolving actor snapshot.`);
        } else {
          const preTokens = allTokens();
          const preTarget = exactActor(preTokens, d.targetRef, roomId, activeMap);
          const preDefense = buildDefensePreview({
            targetToken: preTarget,
            targetKind,
            proposed: roll.total,
            damageType: d.spec.damageType,
            strikeData,
            creaturesList: creatureDefs
          });
          const preManualSources = [...new Set((preDefense?.manual || []).map(item => item.source))];
          if (preManualSources.length > 0 && !['not-applicable', 'applied-in-final'].includes(d.verdict)) {
            throw Error('Choose a verdict for the listed manual defenses before applying.');
          }
          const preFinal = d.finalInput === '' ? preDefense.afterDefense : numericInput(d.finalInput);
          if (!Number.isSafeInteger(preFinal) || preFinal < 0 || preFinal > 100000) {
            throw Error('GM final damage must be a whole number.');
          }
          if (preFinal !== preDefense.afterDefense && !String(d.reason || '').trim()) {
            throw Error(`Explain the adjustment from ${preDefense.afterDefense}.`);
          }

          const snapshot = await refreshActorSnapshot();
          if (!current()) return;
          if (!snapshot.success) throw Error(snapshot.code || snapshot.error || 'Actor snapshot unavailable.');

          const freshTokens = allTokens();
          const sourceToken = exactActor(freshTokens, d.sourceRef, roomId, activeMap);
          const targetToken = exactActor(freshTokens, d.targetRef, roomId, activeMap);
          const freshCreatureDefs = storeState(useCreatureStore).creatures || creatureDefs;
          const freshStrikeData = storeState(useWeaponStrikeStore).data || strikeData;
          const classified = buildDefensePreview({
            targetToken,
            targetKind,
            proposed: roll.total,
            damageType: d.spec.damageType,
            strikeData: freshStrikeData,
            creaturesList: freshCreatureDefs
          });
          const manualSources = [...new Set((classified?.manual || []).map(item => item.source))];
          if (manualSources.length > 0 && !['not-applicable', 'applied-in-final'].includes(d.verdict)) {
            throw Error('Choose a verdict for the listed manual defenses before applying.');
          }
          const defenseRecord = {
            damageType: d.spec.damageType,
            automated: classified.automated || null,
            afterDefense: classified.afterDefense,
            manual: manualSources,
            ruling: manualSources.length
              ? { verdict: d.verdict, note: String(d.verdictNote || '').trim().slice(0, 300) }
              : null
          };
          const gmFinalAmount = d.finalInput === '' ? classified.afterDefense : numericInput(d.finalInput);
          if (!Number.isSafeInteger(gmFinalAmount) || gmFinalAmount < 0 || gmFinalAmount > 100000) {
            throw Error('GM final damage must be a whole number.');
          }
          const adjustmentReason = String(d.reason || '').trim();
          if (gmFinalAmount !== classified.afterDefense && !adjustmentReason) {
            throw Error(`Explain the adjustment from ${classified.afterDefense}.`);
          }
          const beforeHp = targetKind === 'character'
            ? { current: targetToken.character?.health?.current ?? 0, temp: targetToken.character?.tempHealth || 0 }
            : { current: targetToken.state?.currentHp ?? 0, temp: targetToken.state?.tempHealth || 0 };
          const breakdown = calculateDamageBreakdown({
            route: 'damage',
            damageTypes: [d.spec.damageType],
            rollOutcome: 'hit',
            proposed: roll.total,
            defense: defenseRecord,
            gmFinalAmount,
            adjustmentReason,
            beforeHp
          });
          const finalResources = {
            ap: depleteTempFirst(sourceToken.state?.currentActionPoints ?? 0, sourceToken.state?.tempActionPoints || 0, d.spec.apCost, true)
          };
          if (d.spec.manaCost > 0) {
            finalResources.mana = depleteTempFirst(sourceToken.state?.currentMana ?? 0, sourceToken.state?.tempMana || 0, d.spec.manaCost, true);
          }
          const chosenResult = {
            capability: 'creature-printed-attack:v1',
            sourceRevision: sourceToken.state.actorContract.revision,
            ability: { id: d.spec.id || null, name: d.spec.name },
            damageTypes: [d.spec.damageType],
            ...(d.spec.rangeFeet ? { rangeFeet: d.spec.rangeFeet } : {}),
            apCost: d.spec.apCost,
            manaCost: d.spec.manaCost,
            roll: { mode: roll.mode, dice: roll.dice, faces: roll.faces, total: roll.total },
            proposed: roll.total,
            defense: defenseRecord,
            settlement: breakdown.settlement
          };
          const command = prepareActorCommand(
            [
              {
                ref: d.sourceRef,
                expectedRevision: sourceToken.state.actorContract.revision,
                finalResources
              },
              {
                ref: d.targetRef,
                expectedRevision: targetToken.state.actorContract.revision,
                finalResources: { hp: breakdown.finalHp }
              }
            ],
            {
              source: d.sourceRef,
              target: d.targetRef,
              adjudication: {
                definitionId: d.spec.id || d.spec.name,
                definitionVersionOrHash: 'creature-printed-attack:v1',
                chosenResult: JSON.stringify(chosenResult),
                finalAmount: breakdown.appliedAmount,
                adjustmentReason
              }
            }
          );
          d = { ...d, roll, command, breakdown, phase: 'unknown' };
          update(d);
        }

        const result = await submitPreparedActorCommand(d.command);
        if (!current()) return;
        const phase = result?.success
          ? 'accepted'
          : ['outcome_unknown', 'room_connection_unavailable', 'snapshot_required', 'retired_principal'].includes(result?.code)
            ? 'unknown'
            : 'refused';
        if (result?.success) {
          const freshTokens = allTokens();
          const sourceToken = freshTokens.find(item => sameExactRef(refOf(item), d.sourceRef)) || token;
          const targetToken = freshTokens.find(item => sameExactRef(refOf(item), d.targetRef));
          consumePrintedAttackReceipt({ result, spec: d.spec, sourceToken, targetToken, breakdown: d.breakdown });
          update({ ...d, phase: 'accepted', result });
        } else {
          update({ ...d, ...(phase === 'refused' ? { command: null } : {}), phase, result });
          setError(`${result?.code || result?.error || 'Refused'}${phase === 'unknown' ? ' — check the same command; no automatic replay.' : ''}`);
        }
      } catch (err) {
        if (current()) setError(err.message);
      } finally {
        setBusy(false);
        flight.current = null;
      }
    });
    return flight.current;
  };
  const confirm = () => {
    if (draftRef.current?.kind === 'printed-attack') return confirmPrintedAttack();
    if (flight.current) return flight.current;
    const context = origin.current?.context;
    flight.current = Promise.resolve().then(async() => {
      setBusy(true); setError('');
      try {
        if (!current()) throw Error('Owner/room/map changed; open a current action.');
        if (!useGameStore.getState().isGMMode) throw Error('Current GM adjudication required.');
        let d = draftRef.current;
        if (d.command) {
          // A current correlated read restores projection admission after rejoin
          // or principal-generation changes. It never rebases the retained command.
          const snapshot = await refreshActorSnapshot();
          if (!current()) return;
          if (!snapshot.success) throw Error(`${snapshot.code || snapshot.error} — use the existing attachment/reconciliation controls, then check the same command.`);
        }
        if (!d.command) {
          const snapshot = await refreshActorSnapshot();
          if (!current()) return;
          if (!snapshot.success) throw Error(snapshot.code || snapshot.error);
          d = draftRef.current;
          const tokens = allTokens(), source = exactActor(tokens, d.sourceRef, context.roomId, mapId), target = exactActor(tokens, d.targetRef, context.roomId, mapId);
          if (source.state.actorContract.revision !== d.sourceRevision || target.state.actorContract.revision !== d.targetRevision) throw Error('Actor changed after recording. Nothing submitted. Review, then confirm the recorded roll still stands, or discard it explicitly.');
          const liveRaw = useCreatureStore.getState().creatures.find(c => c.id === source.creatureId)?.abilities?.find(a => a.id === d.raw.id);
          if (canonical(liveRaw) !== origin.current.rawIdentity) throw Error('Authored source changed; explicitly start a new preparation.');
          const plan = planFeatherSlash({ raw: d.raw, sourceRef: d.sourceRef, targetRef: d.targetRef, tokens, roomId: context.roomId, mapId, roll: d.roll, adjudicated: d.adjudicated, finalAmount: numericInput(d.finalInput), reason: d.reason, geometry: rangeDiagnostic(source, target, game.gridSize, game.feetPerTile) });
          d = retainLatestFeather(context, { ...d, command: prepareActorCommand(plan.entries, plan.extra), phase: 'prepared' }); update(d);
        }
        // Persist submission intent before emitting. After this point, Close is
        // never an undo, and reload/rejoin only checks these exact command bytes.
        d = retainLatestFeather(context, { ...d, phase: 'unknown' }); update(d);
        const result = await submitPreparedActorCommand(d.command);
        if (!current()) return;
        // A retired socket delivery says nothing about server acceptance. The
        // current owner/room must check these same bytes, never replace them.
        const phase = result.success ? 'accepted' : ['outcome_unknown', 'room_connection_unavailable', 'snapshot_required', 'retired_principal'].includes(result.code) ? 'unknown' : 'refused';
        const settled = retainLatestFeather(context, { ...d, phase, result }); update(settled);
        if (result.success) { consumeFeatherReceipt(result); displayContext.current = context; setDisplayed(result); }
        else setError(`${result.code || result.error}${phase === 'unknown' ? ' — check the same command; no undo or automatic replay. Unknown lost runtime work needs manual reconciliation.' : ' — nothing accepted; explicitly start a new preparation.'}`);
      } catch (err) { if (current()) setError(err.message); }
      finally { if (context?.current()) setBusy(false); flight.current = null; }
    });
    return flight.current;
  };
  let geometry = 'Geometry/calibration unavailable — GM adjudication required.';
  if (draft?.targetRef && draft?.kind !== 'printed-attack') {
    try { geometry = rangeDiagnostic(exactActor(allTokens(), draft.sourceRef, game.multiplayerRoom?.id, mapId), exactActor(allTokens(), draft.targetRef, game.multiplayerRoom?.id, mapId), game.gridSize, game.feetPerTile); } catch (_) { /* visible binding identity remains diagnostic */ }
  }
  const candidates = [...creatures, ...characters].filter(item => item.mapId === mapId);
  const printedMapId = origin.current?.mapId || mapId;
  const printedRoomId = origin.current?.roomId || game.multiplayerRoom?.id;
  const printedCandidates = draft?.kind === 'printed-attack'
    ? allTokens().filter(item => {
        const ref = refOf(item);
        if (!ref) return false;
        if (printedMapId && (item.mapId || ref.mapId) !== printedMapId) return false;
        if (printedRoomId && ref.roomId !== printedRoomId) return false;
        if (hiddenToken(item)) return false;
        if (sameExactRef(ref, draft.sourceRef)) return false;
        return true;
      })
    : [];
  const picking = pickingFeather || pickingPrinted;
  const pick = () => startTargetPick?.({ id: 'p8-feather', label: 'Feather Slash', sourceRef: draft.sourceRef, candidates: candidates.map(item => refOf(item)).filter(Boolean).filter(value => !sameExactRef(value, draft.sourceRef)),
    rangeFeet: 10, rangeLabel: 'card range melee 10 ft (authored)', reasonFor: value => sameExactRef(value, draft.sourceRef) ? 'Choose a distinct target.' : 'Not an exact bound token on this map.',
    onPick: value => select(`${value.kind}:${value.tokenId}`), onCancel: () => {} });
  const pickPrintedTarget = () => startTargetPick?.({
    id: 'p14-printed-attack',
    label: draft?.spec?.name || 'Printed Attack',
    sourceRef: draft?.sourceRef,
    candidates: printedCandidates.map(item => refOf(item)).filter(Boolean),
    rangeFeet: draft?.spec?.rangeFeet || undefined,
    rangeLabel: draft?.spec?.rangeFeet ? `printed attack range ${draft.spec.rangeFeet} ft` : undefined,
    reasonFor: value => sameExactRef(value, draft?.sourceRef) ? 'Choose a distinct target.' : 'Not an exact bound visible token on this map.',
    onPick: value => select(`${value.kind}:${value.tokenId}`),
    onCancel: () => {}
  });
  const accepted = draft?.kind !== 'printed-attack' && draft?.result?.success && current() ? draft.result : displayContext.current?.current() ? displayed : null;

  let printedDialog = null;
  if (draft && draft.kind === 'printed-attack' && originIsCurrent() && !picking) {
    const d = draft;
    const spec = d.spec;
    const sourceTok = allTokens().find(item => sameExactRef(refOf(item), d.sourceRef)) || token;
    const targetTok = d.targetRef ? allTokens().find(item => sameExactRef(refOf(item), d.targetRef)) : null;
    const targetKind = d.targetRef?.kind || null;
    const effectiveRoute = targetKind === 'character' && d.routeMode !== 'direct' ? 'block-offer' : 'direct';
    const activeRoll = resolvePrintedRoll(d);
    const targetDist = targetTok ? planarFeet(sourceTok?.position, targetTok?.position, game.gridSize, game.feetPerTile) : null;
    let previewDefense = null;
    let previewBreakdown = null;
    let previewManualSources = [];
    if (effectiveRoute === 'direct' && targetTok && activeRoll) {
      try {
        previewDefense = buildDefensePreview({
          targetToken: targetTok,
          targetKind,
          proposed: activeRoll.total,
          damageType: spec.damageType,
          strikeData,
          creaturesList: creatureDefs
        });
        previewManualSources = [...new Set((previewDefense?.manual || []).map(item => item.source))];
        const parsedFinal = d.finalInput === '' ? previewDefense.afterDefense : numericInput(d.finalInput);
        if (Number.isSafeInteger(parsedFinal) && parsedFinal >= 0) {
          const beforeHp = targetKind === 'character'
            ? { current: targetTok.character?.health?.current ?? 0, temp: targetTok.character?.tempHealth || 0 }
            : { current: targetTok.state?.currentHp ?? 0, temp: targetTok.state?.tempHealth || 0 };
          previewBreakdown = calculateDamageBreakdown({
            route: 'damage',
            damageTypes: [spec.damageType],
            rollOutcome: 'hit',
            proposed: activeRoll.total,
            defense: {
              damageType: spec.damageType,
              automated: previewDefense.automated || null,
              afterDefense: previewDefense.afterDefense,
              manual: previewManualSources,
              ruling: previewManualSources.length
                ? { verdict: d.verdict || 'not-applicable', note: String(d.verdictNote || '').trim().slice(0, 300) }
                : null
            },
            gmFinalAmount: parsedFinal,
            adjustmentReason: String(d.reason || '').trim(),
            beforeHp
          });
        }
      } catch (_) {
        previewBreakdown = null;
      }
    }
    const costSummary = `${spec.apCost} AP${spec.manaCost > 0 ? ` / ${spec.manaCost} mana` : ' / 0 mana'}`;
    const rangeSummary = spec.rangeFeet ? `${spec.rangeFeet} ft` : 'unlisted range';
    const isResolved = d.phase === 'accepted' || d.phase === 'offered' || d.phase === 'missed';

    printedDialog = createPortal(
      <div
        className="creature-ability-confirm-overlay"
        style={overlayZIndex ? { zIndex: overlayZIndex } : undefined}
        onMouseDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
      >
        <div ref={panelRef} className="creature-ability-confirm-dialog feather-dialog" role="dialog" aria-modal="true" aria-label={`${spec.name} adjudication`}>
          <div className="ability-confirm-header">
            <h3>{spec.name}</h3>
            <button type="button" className="ability-confirm-close" disabled={busy} onClick={close} aria-label={`Close ${spec.name}`}>Close</button>
          </div>
          <div className="ability-confirm-content">
            <p>
              <strong>{tokenLabel(sourceTok)}</strong> · {spec.formula || 'custom roll'} {spec.damageType} · {rangeSummary} · {costSummary}
            </p>
            <p>Source: {identity(d.sourceRef)}</p>
            {!game.isGMMode && <p role="alert">Current GM adjudication required to execute creature attacks.</p>}

            {!d.command && !isResolved && <>
              <label>
                Target actor
                <select aria-label="Printed attack target" value={d.targetKey || ''} disabled={busy} onChange={event => select(event.target.value)}>
                  <option value="">Select one bound target</option>
                  {printedCandidates.map(item => {
                    const ref = refOf(item);
                    const dist = planarFeet(sourceTok?.position, item?.position, game.gridSize, game.feetPerTile);
                    const distLabel = dist !== null
                      ? (spec.rangeFeet
                        ? `${formatFeet(dist)} ft${dist > spec.rangeFeet + 1e-6 ? ` (out of ${spec.rangeFeet} ft)` : ` (within ${spec.rangeFeet} ft)`}`
                        : `${formatFeet(dist)} ft`)
                      : (spec.rangeFeet ? `range ${spec.rangeFeet} ft` : '');
                    const val = `${ref.kind}:${item.id}`;
                    return (
                      <option key={val} value={val}>
                        {tokenLabel(item)} ({ref.kind === 'character' ? 'PC' : 'Creature'}){distLabel ? ` · ${distLabel}` : ''}
                      </option>
                    );
                  })}
                </select>
              </label>
              {startTargetPick && (
                <button type="button" className="ability-confirm-btn" disabled={busy || !d.sourceRef} onClick={pickPrintedTarget}>
                  Pick on map
                </button>
              )}
              {d.targetRef && (
                <p>
                  Target: {identity(d.targetRef)}
                  <br />
                  {targetDist !== null
                    ? `Planar distance: ${formatFeet(targetDist)} ft${spec.rangeFeet ? ` / range ${spec.rangeFeet} ft${targetDist > spec.rangeFeet + 1e-6 ? ' (out of range)' : ' (in range)'}` : ''}`
                    : `Planar distance unavailable${spec.rangeFeet ? ` (range ${spec.rangeFeet} ft)` : ''}`}
                </p>
              )}

              {targetKind === 'character' && (
                <label>
                  PC resolution route
                  <select
                    aria-label="PC resolution route"
                    value={d.routeMode === 'direct' ? 'direct' : 'block-offer'}
                    disabled={busy}
                    onChange={event => update({ ...d, routeMode: event.target.value, verdict: '', finalInput: '', reason: '' })}
                  >
                    <option value="block-offer">Offer block roll to PC owner (BlockingPanel)</option>
                    <option value="direct">Settle directly without block roll (creature-printed-attack:v1)</option>
                  </select>
                </label>
              )}

              <label>
                Attack outcome
                <select aria-label="Attack outcome" value={d.outcome} disabled={busy} onChange={event => update({ ...d, outcome: event.target.value })}>
                  <option value="hit">Hit</option>
                  <option value="critical">Critical</option>
                </select>
              </label>

              <fieldset disabled={busy}>
                <legend>Attack roll</legend>
                <label>
                  Attack dice
                  <input
                    type="text"
                    aria-label="Attack dice"
                    value={d.dice}
                    placeholder="e.g. 1d8+2"
                    onChange={event => update({ ...d, dice: event.target.value, roll: null })}
                  />
                </label>
                <button type="button" className="ability-confirm-btn" onClick={rollPrintedDigital}>
                  Roll digitally{d.dice ? ` (${d.dice})` : ''}
                </button>
                <div className="feather-faces">
                  <label>
                    Physical faces
                    <input
                      type="text"
                      aria-label="Physical faces"
                      placeholder="e.g. 6"
                      value={d.facesInput}
                      onChange={event => {
                        const facesInput = event.target.value;
                        const parsed = parseDiceFormula(d.dice);
                        const faces = parseFacesList(facesInput);
                        const nextTotalInput = (!d.totalManual && parsed && faces)
                          ? String(Math.max(0, faces.reduce((s, v) => s + v, 0) + parsed.modifier))
                          : d.totalInput;
                        update({ ...d, facesInput, totalInput: nextTotalInput, roll: null });
                      }}
                    />
                  </label>
                  <label>
                    Roll total
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Roll total"
                      placeholder="Proposed total"
                      value={d.totalInput}
                      onChange={event => update({ ...d, totalInput: event.target.value, totalManual: true, roll: null })}
                    />
                  </label>
                </div>
                <button type="button" className="ability-confirm-btn" onClick={recordPrintedPhysical}>
                  Record physical roll
                </button>
                {activeRoll && (
                  <p role="status">
                    Recorded {activeRoll.mode} roll: {activeRoll.dice} [{activeRoll.faces.join(', ')}] = {activeRoll.total} {spec.damageType} ({d.outcome}).
                  </p>
                )}
              </fieldset>

              {effectiveRoute === 'direct' && previewDefense && (
                <section aria-label="Target defense classification">
                  <p>
                    Automated defenses: {previewDefense.automated ? `${tierDisplayLabel(previewDefense.automated)} (${activeRoll.total} → ${previewDefense.afterDefense})` : `None (after defense ${previewDefense.afterDefense})`}
                  </p>
                  {previewDefense.manual.length > 0 && (
                    <div role="note">
                      <p>Manual defense review required:</p>
                      <ul>
                        {previewDefense.manual.map((item, idx) => (
                          <li key={`${item.source}:${idx}`}>{item.name}: {item.text}</li>
                        ))}
                      </ul>
                      <label>
                        Manual defense verdict
                        <select
                          aria-label="Manual defense verdict"
                          value={d.verdict}
                          disabled={busy}
                          onChange={event => update({ ...d, verdict: event.target.value })}
                        >
                          <option value="">Choose defense verdict</option>
                          <option value="not-applicable">Not applicable</option>
                          <option value="applied-in-final">Applied in final</option>
                        </select>
                      </label>
                      <label>
                        Defense ruling note
                        <input
                          type="text"
                          aria-label="Defense ruling note"
                          maxLength={300}
                          value={d.verdictNote}
                          disabled={busy}
                          onChange={event => update({ ...d, verdictNote: event.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  <label>
                    GM final damage
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="GM final damage"
                      placeholder={`Defaults to ${previewDefense.afterDefense}`}
                      value={d.finalInput}
                      disabled={busy}
                      onChange={event => update({ ...d, finalInput: event.target.value })}
                    />
                  </label>
                  <label>
                    Adjustment / ruling reason
                    <textarea
                      aria-label="Adjustment reason"
                      maxLength={2000}
                      value={d.reason}
                      disabled={busy}
                      onChange={event => update({ ...d, reason: event.target.value })}
                    />
                  </label>
                  {previewBreakdown && (
                    <p role="status">Preview: {formatDamageBreakdownText(previewBreakdown)}</p>
                  )}
                </section>
              )}
            </>}

            {d.command && (
              <p>Retained command {d.command.commandId}. {d.phase === 'unknown' ? 'Outcome unknown — check this same command.' : d.phase}</p>
            )}
            {d.phase === 'offered' && d.offerResult && (
              <p role="status">Block roll offered to PC owner (offer {d.offerResult.commandId}). Complete adjudication in Blocking &amp; Wear.</p>
            )}
            {d.phase === 'missed' && d.offerResult && (
              <p role="status">{d.offerResult.message}</p>
            )}
            {d.phase === 'accepted' && d.result?.success && (
              <section className="feather-result" aria-label="Accepted printed attack result">
                <h4>{spec.name} — accepted receipt</h4>
                {d.breakdown && <p>{formatDamageBreakdownText(d.breakdown)}</p>}
                <small>Receipt {d.result.receipt?.commandId}</small>
              </section>
            )}
            {error && (
              <div role="alert">
                <p>{error}</p>
                {targetKind === 'character' && effectiveRoute === 'block-offer' && (
                  <button
                    type="button"
                    className="ability-confirm-btn"
                    disabled={busy}
                    onClick={() => { update({ ...d, routeMode: 'direct' }); setError(''); }}
                  >
                    Switch to direct settlement (no block)
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="ability-confirm-actions">
            <button type="button" className="ability-confirm-btn cancel" disabled={busy} onClick={close}>
              {d.command || isResolved ? 'Close' : 'Cancel — no spend'}
            </button>
            {!isResolved && (
              <button
                type="button"
                className="ability-confirm-btn confirm"
                disabled={
                  busy
                  || !game.isGMMode
                  || (!d.command && (!d.targetRef || !activeRoll || (effectiveRoute === 'direct' && previewManualSources.length > 0 && !['not-applicable', 'applied-in-final'].includes(d.verdict))))
                }
                onClick={confirmPrintedAttack}
              >
                {busy
                  ? 'Pending acceptance…'
                  : d.command
                    ? 'Check same printed attack command'
                    : effectiveRoute === 'block-offer'
                      ? 'Offer block roll to PC'
                      : 'Confirm printed attack'}
              </button>
            )}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  const dialog = printedDialog || (draft && originIsCurrent() && !picking ? draft.supported ? createPortal(<div className="creature-ability-confirm-overlay" style={overlayZIndex ? { zIndex: overlayZIndex } : undefined} onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <div ref={panelRef} className="creature-ability-confirm-dialog feather-dialog" role="dialog" aria-modal="true" aria-label="Feather Slash adjudication">
      <div className="ability-confirm-header"><h3>Feather Slash</h3><button className="ability-confirm-close" disabled={busy} onClick={close} aria-label="Close Feather Slash">Close</button></div>
      <div className="ability-confirm-content">
        <p>Branvig · grimmstalk_feather_slash · {draft.raw?.spellType} / {draft.raw?.typeConfig?.castTimeType}<br />Single enemy · melee 10 ft · somatic · 1 AP / 0 mana · 2d8 + 5 slicing · DICE · cooldown 0</p>
        <p>Source: {identity(draft.sourceRef)}</p>
        {!draft.command && <>
          <label>Feather Slash target <select aria-label="Feather Slash target" value={draft.targetKey || ''} disabled={busy} onChange={event => select(event.target.value)}><option value="">Select one explicit target</option>{candidates.map(item => <option key={`${item.character ? 'character' : 'creature'}:${item.id}`} value={`${refOf(item)?.kind || (item.character ? 'character' : 'creature')}:${item.id}`}>{item.state?.customName || item.character?.name || item.name || item.id} · {item.id}{!refOf(item) ? ' · unbound' : ''}</option>)}</select></label>
          <button type="button" className="ability-confirm-btn" disabled={busy || !draft.sourceRef} onClick={pick}>Pick on map</button>
          <p>Target: {identity(draft.targetRef)}</p><p>{geometry}</p>
          {draft.elsewhere && <section role="alert"><p>An unsent recorded roll [{draft.elsewhere.roll.faces.join(', ')}] is retained for {identity(draft.elsewhere.sourceRef)}. It never moves to another source or ability: open that Feather Slash to use it, or discard it explicitly.</p><button type="button" className="ability-confirm-btn" disabled={busy} onClick={discard}>Discard recorded roll</button></section>}
          {draft.elsewhere ? null : !draft.roll ? <fieldset disabled={busy}><legend>Record one result after selecting the target</legend><button onClick={() => record(false)}>Roll two d8 once</button><div className="feather-faces">{draft.faces.map((value, index) => <label key={index}>Physical d8 face {index + 1}<input type="text" inputMode="numeric" value={value} onChange={event => update({ ...draft, faces: draft.faces.map((face, i) => i === index ? event.target.value : face) })} /></label>)}</div><button onClick={() => record(true)}>Record physical faces</button></fieldset> : <p>{draft.roll.mode} recorded faces [{draft.roll.faces.join(', ')}] + 5 = {draft.roll.total}. This result is retained, also through target changes.</p>}
          {draft.roll && <p role="status">{draft.custody} · recorded draft, no accepted cost or damage.</p>}
          {draft.roll && <div className="feather-roll-actions"><button type="button" className="ability-confirm-btn" disabled={busy || !draft.targetRef} onClick={restand}>Actors changed — recorded roll still stands</button><button type="button" className="ability-confirm-btn" disabled={busy} onClick={discard}>Discard recorded roll</button></div>}
          {!!loadLatestFeather()?.discardedRolls?.length && <details><summary>Discarded unsent rolls on this device ({loadLatestFeather().discardedRolls.length})</summary><ul>{loadLatestFeather().discardedRolls.map((d, i) => <li key={i}>{d.label}: [{d.roll.faces.join(', ')}]</li>)}</ul></details>}
          <label><input type="checkbox" checked={draft.adjudicated} disabled={busy} onChange={event => update({ ...draft, adjudicated: event.target.checked })} /> I adjudicate enemy, range, legality, defense and mitigation as GM.</label>
          <label>GM final damage <input type="text" inputMode="decimal" value={draft.finalInput} disabled={busy} onChange={event => update({ ...draft, finalInput: event.target.value })} /></label>
          <label>Adjustment / ruling reason <textarea maxLength={2000} value={draft.reason} disabled={busy} onChange={event => update({ ...draft, reason: event.target.value })} /></label>
        </>}
        {draft.command && <p>Retained command {draft.command.commandId} · {draft.custody}. {draft.phase === 'unknown' ? 'Outcome unknown — no undo. Check this same command.' : draft.phase}</p>}
        {error && <p role="alert">{error}</p>}
        {draft.result?.success && <FeatherSlashResult result={draft.result} />}
      </div>
      <div className="ability-confirm-actions">
        <button className="ability-confirm-btn cancel" disabled={busy} onClick={close}>{draft.command ? 'Close (no undo)' : 'Cancel — no spend'}</button>
        {['refused', 'accepted'].includes(draft.phase) && <button className="ability-confirm-btn confirm" disabled={busy} onClick={() => {
          // P12C-B1 §2: a refused command's recorded roll is kept for the new preparation (no reroll); after acceptance it is a new action.
          const keepRoll = draft.phase === 'refused' && draft.roll ? { roll: draft.roll, targetRef: draft.targetRef, targetKey: draft.targetKey, sourceRevision: draft.sourceRevision, targetRevision: draft.targetRevision } : { targetRef: null, roll: null };
          const next = { raw: draft.raw, mapped: draft.mapped, supported: true, sourceRef: refOf(allTokens().find(item => item.id === tokenId && item.mapId === mapId)), faces: ['', ''], adjudicated: false, finalInput: '', reason: '', phase: 'draft', ...keepRoll };
          try { update(keepRoll.roll ? retainLatestFeather(origin.current.context, next) : next); setError(''); } catch (err) { setError(err.message); } }}>{draft.phase === 'refused' && draft.roll ? 'Prepare again with the recorded roll' : 'Start new preparation'}</button>}
        {draft.phase !== 'refused' && <button className="ability-confirm-btn confirm" disabled={busy || (!draft.command && !draft.roll)} onClick={confirm}>{busy ? 'Pending acceptance…' : draft.command ? 'Check same Feather Slash command' : 'Confirm adjudicated Feather Slash'}</button>}
      </div>
    </div></div>, document.body) : <CreatureAbilityConfirmDialog isOpen creatureName={token?.state?.customName || creature?.name} ability={draft.mapped} noticeOnly onCancel={close} onConfirm={() => {
      const chat = storeState(useChatStore);
      chat.addNotification?.('combat', { type: 'combat', content: `${token?.state?.customName || creature?.name}: ${draft.mapped?.name} — manual notice only / no target consequence. Use manual resource controls for adjudicated costs and outcomes.` }); close();
    }} /> : null);
  return { open, dialog: <>{dialog}{showAcceptedToast && !draft && accepted && createPortal(<aside className="feather-result-toast"><FeatherSlashResult result={accepted} /><button onClick={() => { dismissedReceipt.current = receiptKey(accepted); setDisplayed(null); }}>Dismiss result</button></aside>, document.body)}</> };
}
