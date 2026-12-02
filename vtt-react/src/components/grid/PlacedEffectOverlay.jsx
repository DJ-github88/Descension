import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import useGameStore from '../../store/gameStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import usePartyStore from '../../store/partyStore';
import UnifiedContextMenu from '../level-editor/UnifiedContextMenu';
import {
  usePlacedEffectStore,
  cancelMapPlacement,
  placeEffectAt,
  disarmPlacedEffect,
  revealPlacedEffect,
  removePlacedEffect
} from '../../services/placedEffectService';
import './PlacedEffectOverlay.css';

const CIRCLE_SEGMENTS = 48;

function circleScreenPoints(center, worldRadius, toScreen) {
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(worldRadius) || worldRadius <= 0) {
    return '';
  }
  const pts = [];
  for (let i = 0; i < CIRCLE_SEGMENTS; i += 1) {
    const theta = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
    const p = toScreen(center.x + Math.cos(theta) * worldRadius, center.y + Math.sin(theta) * worldRadius);
    pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  return pts.join(' ');
}

const PlacedEffectOverlay = ({ gridSystem, feetPerTile = 5, gridSize = 50, currentMapId = 'default' }) => {
  const roomId = useGameStore(s => s.multiplayerRoom?.id);
  const isGM = useGameStore(s => s.isGMMode === true);
  useGameStore(useShallow(s => [
    s.cameraX, s.cameraY, s.zoomLevel, s.playerZoom, s.viewMode, s.viewRotation, s.viewTilt,
    s.gridOffsetX, s.gridOffsetY, s.gridSize, s.feetPerTile
  ]));

  const projection = usePlacedEffectStore(s => s.projection);
  const placementDraft = usePlacedEffectStore(s => s.placementDraft);
  const characterTokens = useCharacterTokenStore(s => s.characterTokens) || [];
  const partyMembers = usePartyStore(s => s.partyMembers) || [];
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const [cursorWorld, setCursorWorld] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);

  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    setContextMenu(null);
  }, [roomId, currentMapId, isGM]);

  const activeProjection = projection && (!projection.roomId || projection.roomId === roomId)
    ? projection
    : null;

  const pickingActive = Boolean(
    isGM &&
    roomId &&
    placementDraft &&
    placementDraft.mapId === currentMapId &&
    (!placementDraft.roomId || placementDraft.roomId === roomId)
  );

  useEffect(() => {
    if (!pickingActive) {
      setCursorWorld(null);
      return undefined;
    }
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelMapPlacement();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pickingActive]);

  const toScreen = useCallback(
    (wx, wy) => gridSystem.worldToScreen(wx, wy, viewport.width, viewport.height),
    [gridSystem, viewport.width, viewport.height]
  );

  const visiblePlacements = useMemo(() => {
    const list = Array.isArray(activeProjection?.placements) ? activeProjection.placements : [];
    return list.filter(item => item && item.location?.mapId === currentMapId);
  }, [activeProjection, currentMapId]);

  const menuItem = useMemo(() => {
    if (!contextMenu?.placementId) return null;
    return visiblePlacements.find(p => p.placementId === contextMenu.placementId) || null;
  }, [contextMenu, visiblePlacements]);

  const revealablePlayers = useMemo(() => {
    if (!isGM || !menuItem) return [];
    const byUid = new Map();
    const serverPlayers = Array.isArray(activeProjection?.revealablePlayers) ? activeProjection.revealablePlayers : [];
    for (const p of serverPlayers) {
      if (!p?.uid || byUid.has(p.uid)) continue;
      byUid.set(p.uid, { uid: p.uid, label: p.label || p.characterName || p.uid });
    }
    for (const tok of characterTokens) {
      const uid = tok?.ownerUserId;
      if (!tok?.state?.actorContract?.primary || !uid || byUid.has(uid)) continue;
      const charName = tok.character?.name || tok.name;
      byUid.set(uid, { uid, label: charName || uid });
    }
    for (const member of partyMembers) {
      const uid = member?.userId;
      if (!uid || member?.isGM === true || byUid.has(uid)) continue;
      const charName = member.character?.name || member.name;
      byUid.set(uid, { uid, label: charName || uid });
    }
    return [...byUid.values()];
  }, [isGM, menuItem, activeProjection, characterTokens, partyMembers]);

  if (!gridSystem || !roomId || (!visiblePlacements.length && !pickingActive)) {
    return null;
  }

  const worldRadiusFor = radiusFeet => {
    const safeFeet = Number.isFinite(feetPerTile) && feetPerTile > 0 ? feetPerTile : 5;
    const safeGrid = Number.isFinite(gridSize) && gridSize > 0 ? gridSize : 50;
    return (radiusFeet / safeFeet) * safeGrid;
  };

  const handleMouseMove = event => {
    if (!pickingActive) return;
    setCursorWorld(gridSystem.screenToWorld(event.clientX, event.clientY, viewport.width, viewport.height));
  };

  const handleMapClick = async event => {
    if (!pickingActive) return;
    event.preventDefault();
    event.stopPropagation();
    const worldPoint = gridSystem.screenToWorld(event.clientX, event.clientY, viewport.width, viewport.height);
    if (!worldPoint || !Number.isFinite(worldPoint.x) || !Number.isFinite(worldPoint.y)) return;
    await placeEffectAt({
      owner: placementDraft.owner,
      definitionRef: placementDraft.definitionRef,
      family: placementDraft.family,
      mapId: currentMapId,
      position: worldPoint,
      radiusFeet: placementDraft.radiusFeet,
      armed: Boolean(placementDraft.armed)
    });
  };

  const handleDisarm = async placementId => {
    setBusyId(placementId);
    try {
      await disarmPlacedEffect(placementId);
    } finally {
      setBusyId(null);
    }
  };

  const handleReveal = async (placementId, targetUid) => {
    setBusyId(placementId);
    try {
      await revealPlacedEffect(placementId, targetUid);
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async placementId => {
    setBusyId(placementId);
    try {
      await removePlacedEffect(placementId);
    } finally {
      setBusyId(null);
    }
  };

  const handleContext = event => {
    if (!pickingActive) return;
    event.preventDefault();
    event.stopPropagation();
    cancelMapPlacement();
  };

  const openMarkerMenu = (event, placementId) => {
    if (!isGM) return;
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      placementId,
      x: event.clientX,
      y: event.clientY
    });
  };

  const menuItems = menuItem ? [
    {
      label: 'Reveal',
      submenu: revealablePlayers.length > 0
        ? revealablePlayers.map(player => {
            const alreadyRevealed = Array.isArray(menuItem.revealedToUids) && menuItem.revealedToUids.includes(player.uid);
            return {
              label: alreadyRevealed ? `${player.label} (Revealed)` : player.label,
              disabled: alreadyRevealed || busyId === menuItem.placementId,
              onClick: () => handleReveal(menuItem.placementId, player.uid)
            };
          })
        : [{ label: 'No other players in room', disabled: true }]
    },
    {
      label: 'Disarm',
      disabled: menuItem.state !== 'armed' || busyId === menuItem.placementId,
      onClick: () => handleDisarm(menuItem.placementId)
    },
    { type: 'separator' },
    {
      label: 'Remove',
      className: 'danger',
      disabled: busyId === menuItem.placementId,
      onClick: () => handleRemove(menuItem.placementId)
    }
  ] : [];

  const previewRadiusWorld = pickingActive ? worldRadiusFor(placementDraft.radiusFeet || 10) : 0;

  return (
    <>
      {ReactDOM.createPortal(
        <div className="peo-root" data-testid="placed-effect-overlay">
          {pickingActive && (
            <div
              className="peo-catcher"
              role="application"
              data-testid="placed-effect-map-catcher"
              aria-label={`Place ${placementDraft.abilityName} on map`}
              onMouseMove={handleMouseMove}
              onClick={handleMapClick}
              onContextMenu={handleContext}
            />
          )}

          <svg className="peo-svg" width={viewport.width} height={viewport.height} aria-hidden="true">
            {visiblePlacements.map(item => {
              const pos = item.location?.position;
              if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
              const centerScreen = toScreen(pos.x, pos.y);
              const worldR = worldRadiusFor(item.location?.radiusFeet || 10);
              const points = circleScreenPoints(pos, worldR, toScreen);
              const ringClass = item.state === 'armed'
                ? 'peo-ring peo-ring-armed'
                : (item.state === 'stale' || item.state === 'consumed' || item.state === 'disarmed')
                  ? `peo-ring peo-ring-${item.state}`
                  : 'peo-ring';

              return (
                <g key={item.placementId} data-testid={`placed-marker-${item.placementId}`}>
                  {points && <polygon className={ringClass} points={points} />}
                  <circle className="peo-center-dot" cx={centerScreen.x} cy={centerScreen.y} r={4} />
                  <text className="peo-label" x={centerScreen.x + 8} y={centerScreen.y - 8}>
                    {`${item.family}: ${item.abilityName} (${item.state})`}
                  </text>
                </g>
              );
            })}

            {pickingActive && cursorWorld && Number.isFinite(cursorWorld.x) && Number.isFinite(cursorWorld.y) && (() => {
              const c = toScreen(cursorWorld.x, cursorWorld.y);
              const pts = circleScreenPoints(cursorWorld, previewRadiusWorld, toScreen);
              return (
                <g data-testid="placed-effect-preview">
                  {pts && <polygon className="peo-ring-preview" points={pts} />}
                  <circle className="peo-center-dot" cx={c.x} cy={c.y} r={4} />
                </g>
              );
            })()}
          </svg>

          {isGM && (
            <div className="peo-actions">
              {visiblePlacements.map(item => {
                const pos = item.location?.position;
                if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
                const centerScreen = toScreen(pos.x, pos.y);
                const worldR = worldRadiusFor(item.location?.radiusFeet || 10);
                const diagScreen = toScreen(pos.x + worldR * 0.707, pos.y - worldR * 0.707);
                return (
                  <React.Fragment key={`act-${item.placementId}`}>
                    <button
                      type="button"
                      className="peo-marker-hit"
                      style={{ left: `${Math.round(centerScreen.x)}px`, top: `${Math.round(centerScreen.y)}px` }}
                      data-testid={`placed-marker-hit-${item.placementId}`}
                      aria-label={`${item.family}: ${item.abilityName} options`}
                      onContextMenu={e => openMarkerMenu(e, item.placementId)}
                      onClick={e => {
                        e.stopPropagation();
                        openMarkerMenu(e, item.placementId);
                      }}
                    />
                    <button
                      type="button"
                      className="peo-remove-btn"
                      style={{ left: `${Math.round(diagScreen.x)}px`, top: `${Math.round(diagScreen.y)}px` }}
                      data-testid={`placed-remove-map-${item.placementId}`}
                      disabled={busyId === item.placementId}
                      onContextMenu={e => openMarkerMenu(e, item.placementId)}
                      onClick={e => {
                        e.stopPropagation();
                        handleRemove(item.placementId);
                      }}
                    >
                      Remove
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>,
        document.body
      )}

      {isGM && menuItem && ReactDOM.createPortal(
        <UnifiedContextMenu
          visible={Boolean(contextMenu)}
          x={contextMenu?.x || 0}
          y={contextMenu?.y || 0}
          onClose={() => setContextMenu(null)}
          title={`${menuItem.family}: ${menuItem.abilityName}`}
          items={menuItems}
        />,
        document.body
      )}

      {pickingActive && ReactDOM.createPortal(
        <div className="peo-bar" role="region" aria-label="Map placement mode">
          <span>
            {`Click map to place ${placementDraft.family}: ${placementDraft.abilityName} (${placementDraft.radiusFeet} ft) · Esc or right-click cancels`}
          </span>
          <button type="button" onClick={cancelMapPlacement}>Cancel</button>
        </div>,
        document.body
      )}
    </>
  );
};

export default PlacedEffectOverlay;
