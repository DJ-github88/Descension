import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useCharacterStore from '../../store/characterStore';
import useCreatureStore from '../../store/creatureStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useSpellAoEStore from '../../store/spellAoEStore';
import { useCombatFeedStore, actorKey } from '../../services/acceptedResultFeed';
import { ownerSource } from '../../services/spellConsequenceService';
import { currentActorDelivery } from '../../services/actorProjectionOrder';
import { subscribeBootstrapGate, isPrivateProjectionIsolated } from '../../persistence/bootstrapPrivacyGate';
import { radiantPreviewProfile } from '../../services/areaPreview';
import { sameRef, planarFeet, formatFeet, refOfToken, pickKey } from '../../services/targetPick';
import { createCirclePolygon, createLinePolygon, createConePolygon } from '../../utils/AoETemplates';
import './ActionAreaPreview.css';

/** B2 is a mode of the existing AoE mount/store. It never invokes the legacy affected/chat path. */
export default function ActionAreaPreview({ gridSystem, gridSize, feetPerTile, gridOffsetX, gridOffsetY, currentMapId }) {
  const session = useSpellAoEStore(s => s.actionPreview);
  const update = useSpellAoEStore(s => s.updateActionPreview), end = useSpellAoEStore(s => s.endActionPreview);
  const game = useGameStore(); // Camera/scope changes must reproject or invalidate immediately.
  const uid = useAuthStore(s => s.user?.uid);
  const characterId = useCharacterStore(s => s.currentCharacterId);
  useCombatFeedStore(s => s.rendered);
  const catcher = useRef(null);
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const source = ownerSource();
  const profile = radiantPreviewProfile(session?.action, session?.profile.effect);
  const isCone = profile?.aoeShape === 'cone';
  const isLine = profile?.aoeShape === 'line';
  const isDirectional = isLine || isCone;
  const gridType = gridSystem?.getGridState().gridType;
  const visible = (ref, token) => (!profile.isAreaCast && game.isGMMode === true) ||
    (!token?.state?.hiddenFromPlayers && !token?.hiddenFromPlayers && !token?.state?.isHidden && !token?.isHidden && (useCombatFeedStore.getState().rendered[actorKey(ref)] || 0) > 0);
  const valid = !!session && currentActorDelivery(session.context, session.context.roomId) && game.multiplayerSocket?.connected === true &&
    !isPrivateProjectionIsolated() && !game.actorRecoverySnapshot && uid === session.context.uid && characterId === session.sourceRef.characterId &&
    [source.token?.position?.x, source.token?.position?.y].every(Number.isFinite) &&
    currentMapId === session.sourceRef.mapId && sameRef(source.ref, session.sourceRef) && visible(source.ref, source.token) &&
    !profile.error && profile.fingerprint === session.profile.fingerprint;
  const scale = [gridSize, feetPerTile].every(n => Number.isFinite(n) && n > 0) &&
    [gridOffsetX, gridOffsetY].every(Number.isFinite) && gridType === 'square';
  const gridKey = JSON.stringify([gridType, gridSize, feetPerTile, gridOffsetX, gridOffsetY]);
  const initialGrid = useRef(gridKey);
  useEffect(() => { if (!valid || initialGrid.current !== gridKey) end(); }, [valid, gridKey, end]);
  useEffect(() => {
    if (!valid || !isDirectional) return;
    const patch = {};
    // X04 / D-LINE-1: directional areas start at the caster; only the direction is chosen.
    if (!session.origin || session.origin.x !== source.token.position.x || session.origin.y !== source.token.position.y) patch.origin = source.token.position;
    if (!session.target && session.initialTarget) patch.target = session.initialTarget;
    if (Object.keys(patch).length) update(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, isDirectional, session?.action?.id, session?.profile?.fingerprint]);
  useEffect(() => subscribeBootstrapGate(() => end()), [end]);
  useEffect(() => {
    const socket = session?.context.socket;
    socket?.on?.('disconnect', end);
    return () => socket?.off?.('disconnect', end);
  }, [session?.context.socket, end]);
  useLayoutEffect(() => {
    // A confirmation is a latch, not a saved list of actors/names. Compare only current/previous
    // entitled facts supplied by each store notification; retain nothing about recipients afterward.
    const invalidate = () => {
      if (useSpellAoEStore.getState().actionPreview?.confirmed) update({ confirmed: false });
    };
    const facts = (state, field) => (state[field] || []).filter(token => {
      const ref = refOfToken(token);
      return ref?.mapId === currentMapId && visible(ref, token);
    }).map(token => [pickKey(refOfToken(token)), token.position, token.size, token.footprint, token.character?.name,
      token.creatureId, (state.creatures || []).find(c => c.id === token.creatureId)?.size,
      (state.creatures || []).find(c => c.id === token.creatureId)?.name]);
    const off = [
      useCombatFeedStore.subscribe((next, prev) => { if (next.rendered !== prev.rendered) invalidate(); }),
      useCreatureStore.subscribe((next, prev) => { if (JSON.stringify(facts(next, 'creatureTokens')) !== JSON.stringify(facts(prev, 'creatureTokens'))) invalidate(); }),
      useCharacterTokenStore.subscribe((next, prev) => { if (JSON.stringify(facts(next, 'characterTokens')) !== JSON.stringify(facts(prev, 'characterTokens'))) invalidate(); })
    ];
    return () => off.forEach(unsubscribe => unsubscribe());
    // The callbacks read the live visibility registry; only viewer/map changes replace subscriptions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.isGMMode, currentMapId, update]);
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const returnFocusRef = useRef(null);
  useEffect(() => {
    if (!valid) return undefined;
    if (!returnFocusRef.current || !returnFocusRef.current.isConnected) {
      returnFocusRef.current = document.activeElement;
    }
    return () => {
      const entry = returnFocusRef.current;
      returnFocusRef.current = null;
      if (entry?.isConnected) entry.focus?.();
    };
  }, [valid, session?.action?.id, session?.profile?.fingerprint]);
  useEffect(() => {
    if (valid && session?.placing) {
      if (!returnFocusRef.current || !returnFocusRef.current.isConnected) {
        returnFocusRef.current = document.activeElement;
      }
      catcher.current?.focus();
    }
  }, [valid, session?.placing]);
  useEffect(() => {
    const key = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopImmediatePropagation(); end();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [end]);
  if (!valid || initialGrid.current !== gridKey) return null;
  const toScreen = p => gridSystem.worldToScreen(p.x, p.y, viewport.width, viewport.height);
  const origin = isDirectional ? source.token.position : session.origin;
  const target = session.target;
  const distance = isDirectional ? 0 : (scale && origin ? planarFeet(source.token.position, origin, gridSize, feetPerTile) : null);
  const inRange = isDirectional ? true : (distance !== null && distance <= profile.rangeFeet + 1e-8);
  const dx = isDirectional && origin && target ? target.x - origin.x : 0;
  const dy = isDirectional && origin && target ? target.y - origin.y : 0;
  const aimDist = Math.hypot(dx, dy);
  const hasDirection = !isDirectional || (scale && !!origin && !!target && aimDist > gridSize * 1e-8);
  const canConfirm = scale && inRange && !!origin && hasDirection;
  const polygon = (centre, feet) => createCirclePolygon(centre.x, centre.y, feet / feetPerTile * gridSize, 96)
    .map(p => { const s = toScreen(p); return `${s.x},${s.y}`; }).join(' ');
  const directionalPolygonPoints = () => {
    if (!scale || !origin || !hasDirection) return '';
    const direction = Math.atan2(dy, dx);
    if (isCone) {
      const rangeWorld = profile.rangeFeet / feetPerTile * gridSize;
      return createConePolygon(origin.x, origin.y, rangeWorld, direction, profile.angleDegrees || 90)
        .map(p => { const s = toScreen(p); return `${s.x},${s.y}`; }).join(' ');
    }
    const lengthWorld = profile.lengthFeet / feetPerTile * gridSize;
    const widthWorld = profile.widthFeet / feetPerTile * gridSize;
    return createLinePolygon(origin.x, origin.y, lengthWorld, widthWorld, direction)
      .map(p => { const s = toScreen(p); return `${s.x},${s.y}`; }).join(' ');
  };
  const move = event => {
    if (!session.placing) return;
    const world = gridSystem.screenToWorld(event.clientX, event.clientY, viewport.width, viewport.height);
    if (!isDirectional) {
      update({ origin: world });
      return;
    }
    update({ origin: source.token.position, target: world });
  };
  const confirmPayload = () => (isDirectional ? { origin, target, distance: 0 } : { origin, distance });
  const keep = () => {
    if (!canConfirm) return;
    update({ placing: false, confirmed: true });
    session.onConfirmArea?.(confirmPayload());
    session.onReturn?.();
  };
  const applyToCastPanel = () => {
    if (!canConfirm) return;
    const cb = session.onConfirmArea;
    const payload = confirmPayload();
    end();
    cb?.(payload);
    session.onReturn?.();
  };
  const keyboard = event => {
    if (!session.placing) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return;
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = directions[event.key];
    if (!d) return;
    event.preventDefault(); event.stopPropagation();
    const step = gridSize / (event.shiftKey ? 100 : 10);
    if (isDirectional) {
      const base = target || source.token.position;
      update({ target: { x: base.x + d[0] * step, y: base.y + d[1] * step } });
      return;
    }
    const p = origin || source.token.position;
    update({ origin: { x: p.x + d[0] * step, y: p.y + d[1] * step } });
  };
  return createPortal(<div className="b2-preview" onKeyDown={keyboard}>
    {session.placing && <div ref={catcher} className="b2-catcher" role="application" tabIndex={0}
      aria-label={isDirectional ? `Aim the ${isCone ? 'cone' : 'line'} direction. It starts at the caster; arrow keys nudge the aim point.` : 'Place Radiant Burst origin. Arrow keys move by half a foot at standard scale; Shift moves more finely. Tab to Keep preview or Cancel.'}
      onPointerMove={e => e.pointerType !== 'touch' && move(e)} onPointerDown={move}
      onContextMenu={e => { e.preventDefault(); end(); }} />}
    {scale && <svg className="b2-svg" width={viewport.width} height={viewport.height} aria-hidden="true">
      {!isDirectional && <polygon className="b2-range" points={polygon(source.token.position, profile.rangeFeet)} />}
      <circle className="b2-source" cx={toScreen(source.token.position).x} cy={toScreen(source.token.position).y} r="16" />
      {origin && <>
        <line className="b2-origin" x1={toScreen(source.token.position).x} y1={toScreen(source.token.position).y}
          x2={toScreen(origin).x} y2={toScreen(origin).y} />
        {isDirectional
          ? (hasDirection && <>
              <line className="b2-origin" strokeDasharray="4 4" x1={toScreen(origin).x} y1={toScreen(origin).y}
                x2={toScreen(target).x} y2={toScreen(target).y} />
              <polygon className={`b2-area ${inRange ? '' : 'b2-outside'}`} points={directionalPolygonPoints()} />
            </>)
          : <polygon className={`b2-area ${inRange ? '' : 'b2-outside'}`} points={polygon(origin, profile.radiusFeet)} />}
        <path className="b2-origin" d={`M${toScreen(origin).x - 10},${toScreen(origin).y}h20 M${toScreen(origin).x},${toScreen(origin).y - 10}v20`} />
      </>}
    </svg>}
    <section className="b2-panel" aria-label={profile.isAreaCast ? `${profile.name} area placement` : 'Radiant Burst area preview'}>
      <strong>{profile.isAreaCast ? `${profile.name} · ${profile.effect} · area placement` : `Radiant Burst · ${profile.effect} channel · geometry only`}</strong>
      <span>{isCone
        ? `90° cone · ${profile.rangeFeet}-ft reach from the caster’s centre${profile.isAreaCast ? ` · technical cap ${profile.maxTargets} creature targets (9 actors max)` : ''}`
        : isLine
          ? `${profile.lengthFeet}-ft × ${profile.widthFeet}-ft line · starts at the caster${profile.isAreaCast ? ` · technical cap ${profile.maxTargets} creature targets (9 actors max)` : ''}`
          : `${profile.radiusFeet}-ft radius · ${profile.rangeFeet}-ft origin range · free point${profile.isAreaCast ? ` · technical cap ${profile.maxTargets} creature targets (9 actors max)` : ''}`}</span>
      <p role="status">{!scale ? 'Manual geometry — square grid and a known positive map scale required.' :
        !origin ? 'Choose an origin on the map, or use the arrow keys.' :
        isDirectional && !hasDirection ? `The ${isCone ? 'cone' : 'line'} starts at the caster — move the pointer or press an arrow key to aim its direction.` :
        isDirectional ? `Starts at the caster · aim ${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(0)}°.` :
        `${formatFeet(distance)} ft to origin — ${inRange ? 'within' : 'outside'} ${profile.rangeFeet}-ft placement range.`}
        {!session.placing && (session.confirmed ? ' Preview kept locally.' : ' Changed since confirmation — review and keep again.')}</p>
      <p>{isCone ? 'Target centres inside or exactly on the 90° boundary are geometrically included. ' : 'Overlap is not recipient eligibility or an applied effect. '}Walls, line of effect and elevation: GM decides.</p>
      {!profile.isAreaCast && <details><summary>Recipient conflict — GM decides</summary>
        <p>Card prose: damages undead and heals the living. Authored {profile.effect} channel: {profile.effect === 'damage' ? 'enemies' : 'allies'}. No eligibility is inferred.</p>
      </details>}
      <p>Visible map tokens carry geometric-only markers. Unknown footprints stay GM-decided. No affected count.</p>
      <p>{profile.isAreaCast ? 'Confirm placement to inspect and select eligible creature targets in the cast panel.' : 'Nothing rolled, reserved, spent, posted or applied.'}</p>
      <div className="b2-controls">
        {session.placing ? <button type="button" disabled={!canConfirm} onClick={keep}>{profile.isAreaCast ? 'Keep area placement' : 'Keep preview — GM decides effects'}</button> :
          <button type="button" onClick={() => update({ placing: true })}>Review placement</button>}
        {profile.isAreaCast && canConfirm && <button type="button" onClick={applyToCastPanel}>Use placed area in cast panel</button>}
        <button type="button" onClick={end}>{session.placing ? 'Cancel area preview' : 'Clear area preview'}</button>
      </div>
    </section>
  </div>, document.body);
}
