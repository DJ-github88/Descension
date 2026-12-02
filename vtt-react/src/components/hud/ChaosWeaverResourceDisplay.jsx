import React, { useEffect, useState } from 'react';
import ClassResourceShell from './ClassResourceShell';
import useCommittedRoomResource from './useCommittedRoomResource';
import useAdmittedClassSpells from './useAdmittedClassSpells';
import { routeSpellCast } from '../../services/spellConsequenceService';
import { OUTCOME_CAPABILITY } from '../../services/authoredAbility';
import {
  describeBranchEffect,
  describeMatcher
} from '../../services/randomOutcome';
import {
  BRICK,
  ETCH,
  INK,
  MUTED,
  PAGE,
  PAPER,
  RULE,
  inked,
  pageFrame,
  washed
} from './calmBarPalette';
import {
  CHAOS_WEAVER_TILE_IDS,
  CHAOS_WEAVER_TILE_SYMBOLS
} from '../../data/classes/chaosWeaverData';
import {
  countZones,
  resourceSummaryText,
  validateTileState,
  zoneOfTile
} from '../../data/classes/chaosWeaverRules';

const WYRD = '#5f4b8b';
const RESOURCE_TYPES = ['chaos-weaver-tiles', 'chaos-weaver-mayhem', 'mayhem-modifiers', 'mayhem'];
const WITHHELD_NOTE = 'Withheld — awaiting D-CW1..D-CW9';

const SYMBOL_NAMES = { S: 'Surge', F: 'Fracture', M: 'Shift' };

const ZONE_LANES = [
  { zone: 'available', label: 'Available', accent: RULE },
  { zone: 'committed', label: 'Committed', accent: inked(WYRD, 0.25) },
  { zone: 'bound', label: 'Bound', accent: inked(WYRD) },
  { zone: 'spent', label: 'Spent', accent: ETCH }
];

const ZONE_VISUALS = {
  available: {
    socketFill: PAPER,
    socketStroke: RULE,
    glyphStroke: INK,
    locked: false,
    hatch: false,
    slash: false,
    labelFill: MUTED
  },
  committed: {
    socketFill: washed(WYRD, 0.34),
    socketStroke: inked(WYRD, 0.25),
    glyphStroke: inked(WYRD, 0.45),
    locked: true,
    hatch: false,
    slash: false,
    labelFill: inked(WYRD, 0.2)
  },
  bound: {
    socketFill: washed(WYRD, 0.58),
    socketStroke: inked(WYRD),
    glyphStroke: INK,
    locked: false,
    hatch: true,
    slash: false,
    labelFill: inked(WYRD, 0.2)
  },
  spent: {
    socketFill: PAGE,
    socketStroke: ETCH,
    glyphStroke: ETCH,
    locked: false,
    hatch: false,
    slash: true,
    labelFill: ETCH
  }
};

// Non-monotone #1..#6 post-reveal shift table for offline rehearsal:
// #1 deals burst + backlash, #2 wards with 0 damage, #3 spikes damage,
// #4 trades damage for mobility, #5 heals instead of damaging, #6 hits with a speed penalty.
const NON_MONOTONE_SHIFT_TABLE = [
  { face: 1, name: 'Backlash Surge', effect: '2d6 wyrd damage; 1d4 wyrd self backlash' },
  { face: 2, name: 'Stabilizer Ward', effect: 'Ward 6 vs next wyrd damage (0 damage)' },
  { face: 3, name: 'Wyrd Lance', effect: '2d8 wyrd damage (peak single-target spike)' },
  { face: 4, name: 'Flux Step', effect: '1d6 wyrd damage + optional 10 ft step' },
  { face: 5, name: 'Mending Rift', effect: '1d8 + 2 healing (recovery branch)' },
  { face: 6, name: 'Fracture Detonation', effect: '2d6 wyrd damage; caster -5 ft speed' }
];

const OUTCOME_SPELL_FILTER = (entry) =>
  entry?.descriptor?.capabilityId === OUTCOME_CAPABILITY &&
  (entry?.canonicalDefinition?.outcomeTable?.mechanic === 'dice' ||
    (entry?.canonicalDefinition?.outcomeTable?.mechanic === 'coin' &&
      entry?.canonicalDefinition?.outcomeTable?.spec?.coinType === 'standard'));

const TOKEN_SLOT_X = CHAOS_WEAVER_TILE_IDS.map((_, index) => 27 + index * 37.2);
const TOKEN_CY = 25;

const surgePath = (cx, cy) => `M ${cx},${cy - 7.2} L ${cx + 6.6},${cy + 4.8} L ${cx - 6.6},${cy + 4.8} Z`;
const shiftPath = (cx, cy) =>
  `M ${cx - 6.4},${cy + 4.6} L ${cx - 1.6},${cy - 3.2} L ${cx + 1.8},${cy + 2.4} L ${cx + 6.2},${cy - 5}`;
const fracturePath = (cx, cy) =>
  `M ${cx},${cy - 7.4} L ${cx + 6.2},${cy} L ${cx},${cy + 7.4} L ${cx - 6.2},${cy} Z`;
const fractureSplit = (cx, cy) => `M ${cx},${cy - 7.4} L ${cx},${cy + 7.4}`;

const pendingText = (pending) => {
  if (pending === null || pending === undefined) return 'No unresolved draw.';
  const mapped = Array.isArray(pending.primaryTileIds) ? pending.primaryTileIds.join('+') : '';
  const faces = Array.isArray(pending.recordedFaces) ? pending.recordedFaces : [];
  if (pending.phase === 'continuation-pending') {
    if (faces.length === 0) {
      return `Recorded result \u2192 ${pending.selectedTileId || mapped}; ${pending.continuationTileId} reserved \u2014 accept or decline.`;
    }
    return `Face ${faces[0]} \u2192 ${pending.selectedTileId} recorded; ${pending.continuationTileId} reserved \u2014 accept or decline.`;
  }
  if (pending.phase === 'face-recorded') {
    if (faces.length > 0) {
      return `Face ${faces[0]} \u2192 ${pending.selectedTileId} recorded \u2014 settle to finish.`;
    }
    // Deterministic authored outcomes settle without a physical face; do not
    // invent a face value or read from a missing recordedFaces record.
    if (pending.mapping?.dice === null || pending.mapping?.dice === undefined) {
      return `Deterministic result ${mapped} recorded \u2014 no physical face; settle to finish.`;
    }
    return `Recorded result \u2192 ${pending.selectedTileId || mapped} \u2014 settle to finish.`;
  }
  return `Draw locked: ${mapped} \u00b7 ${pending.mapping?.dice} mapping fixed \u2014 enter the physical face.`;
};

const anomalyText = (anomaly) => {
  if (anomaly === null || anomaly === undefined) return 'No anomaly.';
  return `Anomaly: ${anomaly.tileIds.join('+')} bound \u00b7 ${anomaly.radiusFeet}ft \u00b7 expires own turn ${anomaly.expiresEndOwnTurn}.`;
};

const buttonStyle = {
  minWidth: 44,
  minHeight: 44,
  padding: '6px 12px',
  font: 'inherit',
  fontSize: '0.78rem',
  letterSpacing: '0.02em',
  color: INK,
  background: PAPER,
  border: `1px solid ${RULE}`,
  borderRadius: 4,
  cursor: 'pointer'
};

const disabledButtonStyle = {
  ...buttonStyle,
  color: MUTED,
  border: `1px solid ${ETCH}`,
  cursor: 'not-allowed',
  opacity: 0.7
};

const clampOutcomeFace = (value) => Math.max(1, Math.min(6, Math.trunc(value)));

const readMayhemCount = (res) => {
  if (!res || typeof res !== 'object') return 0;
  if (res.mayhem !== undefined && res.mayhem !== null) {
    const raw = typeof res.mayhem === 'object' ? res.mayhem.current : res.mayhem;
    if (Number.isFinite(Number(raw))) return Math.max(0, Math.trunc(Number(raw)));
  }
  if (['chaos-weaver-mayhem', 'mayhem-modifiers', 'mayhem'].includes(res.type) && Number.isFinite(Number(res.current))) {
    return Math.max(0, Math.trunc(Number(res.current)));
  }
  return 0;
};

const readDieFaceOrNull = (val) => {
  const num = Number(val);
  return Number.isInteger(num) && num >= 1 && num <= 6 ? num : null;
};

const mechanicBadgeText = (outcomeTable) => {
  if (!outcomeTable) return 'Outcome';
  if (outcomeTable.mechanic === 'dice') {
    return `1d${outcomeTable.spec?.sides || 6}`;
  }
  if (outcomeTable.mechanic === 'coin') {
    const count = outcomeTable.spec?.count || 1;
    return `${count} Fair Coin${count === 1 ? '' : 's'}`;
  }
  return 'Outcome';
};

const SyncAdmittedSpellsOnOpen = ({ syncIfStale, isInMultiplayer }) => {
  useEffect(() => {
    if (isInMultiplayer && typeof syncIfStale === 'function') {
      syncIfStale();
    }
  }, [isInMultiplayer, syncIfStale]);
  return null;
};

const LegacyChaosWeaverTileDisplay = ({
  tiles,
  pending = null,
  anomaly = null,
  disabledReason = null,
  onInspect = null
}) => {
  const tileCheck = validateTileState(tiles);

  if (!tileCheck.ok) {
    return (
      <div
        className="chaos-weaver-resource-display chaos-weaver-resource-invalid"
        data-cw-invalid="true"
        role="note"
        style={{
          border: `1px solid ${BRICK}`,
          borderRadius: 4,
          padding: '8px 10px',
          background: PAPER,
          color: BRICK,
          fontSize: '0.78rem',
          maxWidth: '360px'
        }}
      >
        <strong>Tile state invalid.</strong> {tileCheck.errors[0]}
      </div>
    );
  }

  const counts = countZones(tiles);
  const summary = resourceSummaryText(tiles, pending, anomaly);
  const frame = pageFrame(240, 52);
  const pendingLine = pendingText(pending);
  const anomalyLine = anomalyText(anomaly);
  const zoneLine = [
    `${counts.available} available`,
    `${counts.committed} committed`,
    `${counts.bound} bound`,
    `${counts.spent} spent`
  ].join(' \u00b7 ');

  const inspect = (target) => {
    if (onInspect) onInspect(target);
  };

  const handleRootKeyDown = (event) => {
    if (event.key === 'Escape' && onInspect) {
      onInspect(null);
    }
  };

  return (
    <div
      className="chaos-weaver-resource-display"
      data-cw-resource-display="true"
      role="group"
      aria-label={`Chaos Weaver tiles. ${summary}`}
      onKeyDown={handleRootKeyDown}
      style={{ display: 'inline-flex', flexDirection: 'column', gap: 6, width: '100%', maxWidth: '360px' }}
    >
      <svg
        className="cw-resource-svg"
        viewBox="0 0 240 52"
        preserveAspectRatio="xMidYMid meet"
        xmlns="http://www.w3.org/2000/svg"
        style={{ display: 'block', width: '100%', height: 'auto' }}
      >
        <style>{`
          .cw-resource-svg .cw-token:focus { outline: none; }
          .cw-resource-svg .cw-token:focus-visible .cw-focus-ring { opacity: 0.85; }
          .cw-resource-svg .cw-token:hover .cw-focus-ring { opacity: 0.5; }
        `}</style>
        <title>{summary}</title>
        <rect
          x={frame.outer.x}
          y={frame.outer.y}
          width={frame.outer.width}
          height={frame.outer.height}
          rx={frame.outer.rx}
          fill={PAGE}
          stroke={RULE}
          strokeWidth="1"
        />
        <rect
          x={frame.inner.x}
          y={frame.inner.y}
          width={frame.inner.width}
          height={frame.inner.height}
          rx={frame.inner.rx}
          fill="none"
          stroke={RULE}
          strokeWidth="0.6"
          opacity="0.5"
        />

        {ZONE_LANES.map((lane, index) => {
          const lx = 8 + index * 56;
          return (
            <g className={`cw-lane cw-lane-${lane.zone}`} key={lane.zone}>
              <text x={lx} y="11" fontSize="8" fill={lane.zone === 'spent' ? MUTED : INK} letterSpacing="0.2">
                {lane.label}
              </text>
              <line x1={lx} y1="13.5" x2={lx + 50} y2="13.5" stroke={lane.accent} strokeWidth="0.8" />
              <text
                x={lx + 50}
                y="11"
                fontSize="9"
                fontWeight="700"
                textAnchor="end"
                fill={counts[lane.zone] > 0 ? INK : MUTED}
              >
                {counts[lane.zone]}
              </text>
            </g>
          );
        })}

        {CHAOS_WEAVER_TILE_IDS.map((tileId, index) => {
          const cx = TOKEN_SLOT_X[index];
          const zone = zoneOfTile(tiles, tileId);
          const visuals = ZONE_VISUALS[zone] || ZONE_VISUALS.available;
          const symbol = CHAOS_WEAVER_TILE_SYMBOLS[tileId];
          const symbolName = SYMBOL_NAMES[symbol];
          const tokenLabel = `${tileId} \u2014 ${symbolName} \u00b7 ${zone}`;
          const interactive = Boolean(onInspect);
          return (
            <g
              key={tileId}
              className={`cw-token cw-token-${zone}`}
              data-tile-id={tileId}
              data-zone={zone}
              data-symbol={symbol}
              role={interactive ? 'button' : 'img'}
              tabIndex={interactive ? 0 : undefined}
              aria-label={tokenLabel}
              onClick={interactive ? () => inspect(tileId) : undefined}
              onKeyDown={
                interactive
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        inspect(tileId);
                      }
                    }
                  : undefined
              }
              style={{ cursor: interactive ? 'pointer' : 'default' }}
            >
              <title>{tokenLabel}</title>
              <circle className="cw-focus-ring" cx={cx} cy={TOKEN_CY} r="12" fill="none" stroke={INK} strokeWidth="1" opacity="0" />
              <circle cx={cx} cy={TOKEN_CY} r="9.2" fill={visuals.socketFill} stroke={visuals.socketStroke} strokeWidth="1" />
              {visuals.locked && (
                <circle
                  cx={cx}
                  cy={TOKEN_CY}
                  r="11.2"
                  fill="none"
                  stroke={inked(WYRD, 0.2)}
                  strokeWidth="0.9"
                  strokeDasharray="2.4 2"
                />
              )}
              {visuals.hatch && (
                <g stroke={inked(WYRD)} strokeWidth="0.8" strokeLinecap="round" opacity="0.85">
                  <line x1={cx - 6} y1={TOKEN_CY + 4} x2={cx + 4} y2={TOKEN_CY - 6} />
                  <line x1={cx - 2} y1={TOKEN_CY + 7} x2={cx + 7} y2={TOKEN_CY - 2} />
                </g>
              )}
              {symbol === 'S' && (
                <path d={surgePath(cx, TOKEN_CY)} fill="none" stroke={visuals.glyphStroke} strokeWidth="1.4" strokeLinejoin="round" />
              )}
              {symbol === 'M' && (
                <path
                  d={shiftPath(cx, TOKEN_CY)}
                  fill="none"
                  stroke={visuals.glyphStroke}
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {symbol === 'F' && (
                <g fill="none" stroke={visuals.glyphStroke} strokeWidth="1.3" strokeLinejoin="round">
                  <path d={fracturePath(cx, TOKEN_CY)} />
                  <path d={fractureSplit(cx, TOKEN_CY)} strokeWidth="0.9" />
                </g>
              )}
              {visuals.slash && (
                <line
                  x1={cx - 6}
                  y1={TOKEN_CY + 6}
                  x2={cx + 6}
                  y2={TOKEN_CY - 6}
                  stroke={ETCH}
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              )}
              <text x={cx} y="43" fontSize="8" textAnchor="middle" fill={visuals.labelFill}>
                {tileId}
              </text>
            </g>
          );
        })}
      </svg>

      <p
        className="cw-zone-line"
        aria-hidden="true"
        style={{ margin: 0, fontSize: '0.85rem', color: INK }}
      >
        {zoneLine}
      </p>
      <p
        className="cw-pending-line"
        aria-hidden="true"
        style={{ margin: 0, fontSize: '0.85rem', color: pending ? INK : MUTED }}
      >
        {pendingLine}
      </p>
      <p
        className="cw-anomaly-line"
        aria-hidden="true"
        style={{ margin: 0, fontSize: '0.85rem', color: anomaly ? BRICK : MUTED }}
      >
        {anomalyLine}
      </p>

      {disabledReason && (
        <p className="cw-disabled-reason" role="status" style={{ margin: 0, color: BRICK, fontSize: '0.8rem' }}>
          {disabledReason}
        </p>
      )}

      <div
        className="cw-inspect-actions"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        <button
          type="button"
          style={onInspect ? buttonStyle : disabledButtonStyle}
          disabled={!onInspect}
          onClick={() => inspect('tiles')}
        >
          Inspect tiles
        </button>
        <button
          type="button"
          style={onInspect && pending ? buttonStyle : disabledButtonStyle}
          disabled={!onInspect || !pending}
          onClick={() => inspect('pending')}
        >
          Inspect draw
        </button>
        <button
          type="button"
          style={onInspect && anomaly ? buttonStyle : disabledButtonStyle}
          disabled={!onInspect || !anomaly}
          onClick={() => inspect('anomaly')}
        >
          Inspect anomaly
        </button>
      </div>
    </div>
  );
};

const ChaosWeaverCalmBarSvg = ({
  hidden = false,
  effectiveRoll = null,
  naturalRoll = null,
  mayhem = 0,
  shiftDelta = 0
}) => {
  const frame = pageFrame(240, 44);
  if (hidden) {
    return (
      <svg
        className="cw-calm-bar-svg"
        viewBox="0 0 240 44"
        preserveAspectRatio="xMidYMid meet"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="Chaos Weaver: Hidden"
        style={{ display: 'block', width: '100%', height: 'auto' }}
      >
        <title>Chaos Weaver: Hidden</title>
        <rect x={frame.outer.x} y={frame.outer.y} width={frame.outer.width} height={frame.outer.height} rx={frame.outer.rx} fill={PAGE} stroke={RULE} strokeWidth="1" />
        <rect x={frame.inner.x} y={frame.inner.y} width={frame.inner.width} height={frame.inner.height} rx={frame.inner.rx} fill="none" stroke={RULE} strokeWidth="0.6" opacity="0.5" />
        <polygon points="24,10 35,16 35,28 24,34 13,28 13,16" fill={PAPER} stroke={RULE} strokeWidth="1" />
        <circle cx="54" cy="22" r="10" fill={PAPER} stroke={RULE} strokeWidth="1" strokeDasharray="2 2" />
        <text x="145" y="25" textAnchor="middle" fontSize="9.5" fontWeight="700" fill={MUTED} fontFamily="serif" letterSpacing="0.8">
          HIDDEN
        </text>
      </svg>
    );
  }

  const dieLabel = effectiveRoll !== null ? `#${effectiveRoll}` : 'd?';
  const shiftNote = shiftDelta !== 0
    ? `\u00b11 (${shiftDelta > 0 ? `+${shiftDelta}` : shiftDelta} from #${naturalRoll})`
    : '\u00b11 (1\u20136)';
  const ariaLabel = `Chaos Weaver: die ${dieLabel}, 50/50 fair coin, Mayhem ${mayhem}, shift ${shiftNote}`;

  return (
    <svg
      className="cw-calm-bar-svg"
      viewBox="0 0 240 44"
      preserveAspectRatio="xMidYMid meet"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={ariaLabel}
      style={{ display: 'block', width: '100%', height: 'auto' }}
    >
      <title>{ariaLabel}</title>
      <rect x={frame.outer.x} y={frame.outer.y} width={frame.outer.width} height={frame.outer.height} rx={frame.outer.rx} fill={PAGE} stroke={RULE} strokeWidth="1" />
      <rect x={frame.inner.x} y={frame.inner.y} width={frame.inner.width} height={frame.inner.height} rx={frame.inner.rx} fill="none" stroke={RULE} strokeWidth="0.6" opacity="0.5" />

      {/* Faceted 6-sided die silhouette */}
      <g className="cw-svg-die">
        <polygon
          points="24,8.5 36,15 36,29 24,35.5 12,29 12,15"
          fill={effectiveRoll !== null ? washed(WYRD, 0.28) : PAPER}
          stroke={inked(WYRD)}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M 12,15 L 24,21.5 L 36,15 M 24,21.5 L 24,35.5"
          fill="none"
          stroke={inked(WYRD, 0.2)}
          strokeWidth="0.7"
          opacity="0.45"
        />
        <text
          x="24"
          y="25.5"
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="700"
          fill={INK}
          fontFamily="serif"
        >
          {dieLabel}
        </text>
      </g>

      {/* Stamped 50/50 fair coin glyph */}
      <g className="cw-svg-coin">
        <circle cx="57" cy="22" r="11.5" fill={washed(WYRD, 0.12)} stroke={inked(WYRD, 0.35)} strokeWidth="1.1" />
        <circle cx="57" cy="22" r="8.8" fill="none" stroke={RULE} strokeWidth="0.7" strokeDasharray="2 1.6" />
        <text x="57" y="20.2" textAnchor="middle" fontSize="5.8" fontWeight="700" fill={INK} fontFamily="serif">
          50/50
        </text>
        <text x="57" y="27.2" textAnchor="middle" fontSize="5.5" fontWeight="600" fill={MUTED} letterSpacing="0.4">
          H | T
        </text>
      </g>

      {/* Non-wrapping ±1 shift indicator */}
      <g className="cw-svg-shift">
        <rect x="78" y="10" width="66" height="24" rx="2.5" fill={PAPER} stroke={shiftDelta !== 0 ? inked(WYRD) : RULE} strokeWidth="0.9" />
        <text x="111" y="19.5" textAnchor="middle" fontSize="6.4" fontWeight="700" fill={MUTED} letterSpacing="0.4">
          SHIFT #1&#x2013;#6
        </text>
        <text x="111" y="29.5" textAnchor="middle" fontSize="8.2" fontWeight="700" fill={shiftDelta !== 0 ? inked(WYRD) : INK} fontFamily="serif">
          {shiftNote}
        </text>
      </g>

      {/* Live Mayhem pill */}
      <g className="cw-svg-mayhem">
        <rect
          x="152"
          y="10"
          width="78"
          height="24"
          rx="2.5"
          fill={mayhem > 0 ? washed(WYRD, 0.25) : PAPER}
          stroke={mayhem > 0 ? inked(WYRD) : RULE}
          strokeWidth="1"
        />
        <text x="191" y="19.5" textAnchor="middle" fontSize="6.4" fontWeight="700" fill={MUTED} letterSpacing="0.5">
          MAYHEM
        </text>
        <text x="191" y="29.8" textAnchor="middle" fontSize="9.2" fontWeight="700" fill={mayhem > 0 ? inked(WYRD) : INK} fontFamily="serif">
          {mayhem}
        </text>
      </g>
    </svg>
  );
};

const ChaosWeaverResourceDisplay = ({
  resource = undefined,
  classResource = undefined,
  tiles = undefined,
  pending = undefined,
  anomaly = undefined,
  disabledReason = null,
  onInspect = null,
  size = 'normal',
  context = 'hud',
  showcase = false,
  isOwner = false,
  ownerUid = undefined,
  characterId = undefined,
  tokenId = undefined,
  instanceId = undefined
}) => {
  const room = useCommittedRoomResource({
    className: 'Chaos Weaver',
    resourceTypes: RESOURCE_TYPES,
    isOwner,
    ownerUid,
    characterId,
    tokenId,
    instanceId,
    showcase
  });

  const { syncIfStale, spells } = useAdmittedClassSpells({
    classId: 'chaos_weaver',
    isOwner,
    room,
    filterEntry: OUTCOME_SPELL_FILTER
  });

  const [simState, setSimState] = useState({
    touchedMayhem: false,
    mayhem: 0,
    naturalRoll: null,
    effectiveRoll: null
  });

  const isStandaloneLegacy =
    resource === undefined &&
    classResource === undefined &&
    (tiles !== undefined || pending !== undefined || anomaly !== undefined || onInspect !== undefined);

  if (isStandaloneLegacy) {
    return (
      <LegacyChaosWeaverTileDisplay
        tiles={tiles}
        pending={pending}
        anomaly={anomaly}
        disabledReason={disabledReason}
        onInspect={onInspect}
      />
    );
  }

  if (room.isHidden) {
    return (
      <ClassResourceShell
        className="cw-calm-shell"
        menuClassName="chaosweaver-menu-container cw-calm-menu"
        size={size}
        context={context}
        isOwner={isOwner}
        ariaLabel="Chaos Weaver — Hidden"
        icon={<span aria-hidden="true">?</span>}
        tint={WYRD}
        title="Chaos Weaver"
        subtitle="Concealed"
        state="Hidden"
        stateTone="neutral"
        mechanic="Actor outcome and Mayhem state are concealed while this actor is hidden."
        status={['Concealed from unrelated viewers.']}
        usage="Concealed while hidden."
        interactive={false}
        showcase={showcase}
      >
        <div className="crm-shell-head">
          <span className="crm-shell-title">Chaos Weaver</span>
          <span className="crm-status-pill is-muted">Hidden</span>
        </div>
        <ChaosWeaverCalmBarSvg hidden />
      </ClassResourceShell>
    );
  }

  const sourceResource = room.committedResource ?? resource ?? classResource ?? room.storeClassResource ?? {};
  const propMayhem = readMayhemCount(sourceResource);
  const propNatural = readDieFaceOrNull(sourceResource?.naturalRoll);
  const propEffective = readDieFaceOrNull(sourceResource?.effectiveRoll ?? propNatural);

  const displayMayhem = room.isInMultiplayer
    ? propMayhem
    : (simState.touchedMayhem ? simState.mayhem : propMayhem);
  const displayNatural = room.isInMultiplayer ? propNatural : simState.naturalRoll;
  const effectiveRoll = room.isInMultiplayer ? propEffective : simState.effectiveRoll;
  const shiftDelta = displayNatural !== null && effectiveRoll !== null ? effectiveRoll - displayNatural : 0;

  const legacyTiles = sourceResource?.tiles ?? tiles ?? null;
  const legacyPending = sourceResource?.pending ?? pending ?? null;
  const legacyAnomaly = sourceResource?.anomaly ?? anomaly ?? null;

  const rollOfflineOutcome = () => {
    if (room.isInMultiplayer) return;
    const face = Math.floor(Math.random() * 6) + 1;
    setSimState((prev) => ({
      ...prev,
      naturalRoll: face,
      effectiveRoll: face
    }));
  };

  const shiftOfflineOutcome = (delta) => {
    if (room.isInMultiplayer) return;
    setSimState((prev) => {
      const currentMayhem = prev.touchedMayhem ? prev.mayhem : propMayhem;
      if (prev.effectiveRoll === null || currentMayhem < 1) return prev;
      const nextFace = clampOutcomeFace(prev.effectiveRoll + delta);
      if (nextFace === prev.effectiveRoll) return prev;
      return {
        ...prev,
        touchedMayhem: true,
        mayhem: currentMayhem - 1,
        effectiveRoll: nextFace
      };
    });
  };

  const adjustOfflineMayhem = (delta) => {
    if (room.isInMultiplayer) return;
    setSimState((prev) => {
      const currentMayhem = prev.touchedMayhem ? prev.mayhem : propMayhem;
      return {
        ...prev,
        touchedMayhem: true,
        mayhem: Math.max(0, currentMayhem + delta)
      };
    });
  };

  const zeroOfflineMayhem = () => {
    if (room.isInMultiplayer) return;
    setSimState((prev) => ({
      ...prev,
      touchedMayhem: true,
      mayhem: 0
    }));
  };

  const barStatePill = effectiveRoll !== null ? `#${effectiveRoll}` : 'd?';
  const shiftBadge = shiftDelta !== 0
    ? `\u00b11 (${shiftDelta > 0 ? `+${shiftDelta}` : shiftDelta})`
    : '\u00b11';

  const statusLines = [
    `Outcome: ${effectiveRoll !== null ? `#${effectiveRoll}` : 'd? (unrolled)'} \u00b7 non-wrapping \u00b11 shift (#1..#6)`,
    `Mayhem: ${displayMayhem}`,
    room.isInMultiplayer
      ? `Admitted spells in room: ${spells.length}`
      : 'Offline mode: post-reveal shift simulator active'
  ];
  if (legacyTiles && validateTileState(legacyTiles).ok) {
    const counts = countZones(legacyTiles);
    statusLines.push(
      `Legacy tiles: ${counts.available} available, ${counts.committed} committed, ${counts.bound} bound, ${counts.spent} spent`
    );
  }

  return (
    <ClassResourceShell
      className="cw-calm-shell"
      menuClassName="chaosweaver-menu-container cw-calm-menu"
      size={size}
      context={context}
      isOwner={isOwner}
      ariaLabel={`Chaos Weaver — Outcome ${barStatePill}, Mayhem ${displayMayhem}`}
      icon={<span aria-hidden="true">d6</span>}
      tint={WYRD}
      title="Chaos Weaver"
      subtitle="Fair die & coin outcomes · Mayhem"
      state={`Mayhem ${displayMayhem}`}
      stateTone={displayMayhem > 0 ? 'warn' : 'neutral'}
      mechanic="Room-admitted 1d6 and fair 50/50 coin spells resolve with GM confirmation. Mayhem fuels ±1 non-wrapping shifts (#1..#6) in offline simulation; live shift settlement awaits D-CW1..D-CW9."
      status={statusLines}
      usage="Click bar to cast admitted outcome spells, test the offline shift table, or inspect legacy tiles; press ? for details."
      hint={isOwner ? 'Owner controls active; live casts route through Spell Consequence.' : 'Observer read-only view.'}
      menuTitle="Chaos Weaver"
      menuSubtitle="Outcome Table · Fair Coins · Mayhem"
      menuEyebrow="Wyrd Containment"
      menuSeal={barStatePill}
      menuWidth={352}
      showcase={showcase}
      renderMenuContent={({ closeMenu }) => (
        <>
          <SyncAdmittedSpellsOnOpen syncIfStale={syncIfStale} isInMultiplayer={room.isInMultiplayer} />

          <div className="cm-section">
            Admitted Fair-Die &amp; Fair-Coin Spells
            <span className="cm-section-aside">{spells.length}</span>
          </div>
          {!room.isInMultiplayer ? (
            <p className="cm-line is-quiet">
              Join a shared multiplayer room to cast GM-admitted 1d6 or fair 50/50 coin spells.
            </p>
          ) : spells.length === 0 ? (
            <p className="cm-line is-quiet">
              No room-admitted Chaos Weaver fair-die or fair-coin spells found yet. Ask the GM to admit an authored-outcome:v1 spell.
            </p>
          ) : (
            <div className="crm-action-row" data-cw-admitted-spells="true">
              {spells.map((spell) => {
                const badge = mechanicBadgeText(spell.outcomeTable);
                const coinCount = spell.outcomeTable?.spec?.count;
                const branches = Array.isArray(spell.outcomeTable?.branches) ? spell.outcomeTable.branches : [];
                return (
                  <div
                    key={spell.id}
                    className="cm-burden"
                    data-cw-spell-id={spell.id}
                    style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>{spell.name}</strong>
                      <span className="crm-status-pill is-muted">{badge}</span>
                      <span className="crm-status-pill is-muted">
                        {spell.price?.ap ?? 0} AP · {spell.price?.mana ?? 0} Mana
                      </span>
                    </div>
                    {branches.length > 0 && (
                      <ul style={{ margin: '2px 0', paddingLeft: 16, fontSize: '0.78rem' }}>
                        {branches.map((branch) => (
                          <li key={branch.branchId}>
                            <strong>{describeMatcher(branch.matcher, spell.outcomeTable.mechanic, coinCount)}</strong>
                            {' '}({branch.label}): {describeBranchEffect(branch.effect)}
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      className={`crm-action-btn ${spell.eligible ? 'is-ready' : ''}`}
                      disabled={!spell.eligible}
                      onClick={() => {
                        routeSpellCast({ id: spell.id }, { producer: 'chaos-weaver-hud' });
                        closeMenu();
                      }}
                    >
                      Cast {spell.name}
                    </button>
                    {!spell.eligible && spell.blocker && (
                      <span className="crm-action-reason">{spell.blocker}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="cm-section">
            Offline Post-Reveal Shift Simulator
            <span className="cm-section-aside">{effectiveRoll !== null ? `#${effectiveRoll}` : 'd?'}</span>
          </div>
          {room.isInMultiplayer && (
            <div className="crm-status-banner is-warn" role="status">
              {WITHHELD_NOTE} — all offline simulator mutations are disabled in multiplayer rooms.
            </div>
          )}
          <div className="cm-stats" style={{ '--cm-cols': 3 }}>
            <div className="cm-stat">
              <span className="cm-stat-label">Natural</span>
              <span className="cm-stat-value">{displayNatural !== null ? `#${displayNatural}` : 'd?'}</span>
            </div>
            <div className="cm-stat">
              <span className="cm-stat-label">Effective</span>
              <span className="cm-stat-value">{effectiveRoll !== null ? `#${effectiveRoll}` : 'd?'}</span>
            </div>
            <div className="cm-stat">
              <span className="cm-stat-label">Mayhem</span>
              <span className="cm-stat-value">{displayMayhem}</span>
            </div>
          </div>

          <ul className="cm-ladder" aria-label="Non-monotone outcome shift table">
            {NON_MONOTONE_SHIFT_TABLE.map((row) => {
              const isCurrent = effectiveRoll === row.face;
              const isNatural = displayNatural === row.face;
              return (
                <li
                  key={row.face}
                  className={`cm-rung ${isCurrent ? 'reached current' : ''}`}
                  data-cw-sim-face={row.face}
                >
                  <span className="cm-rung-mark">#{row.face}</span>
                  <span className="cm-rung-name">
                    {row.name}
                    {isNatural && !isCurrent ? ' (natural)' : ''}
                    {isCurrent ? ' (active)' : ''}
                  </span>
                  <span className="cm-rung-note">{row.effect}</span>
                </li>
              );
            })}
          </ul>

          <div className="cm-row" style={{ '--cm-cols': 3 }}>
            <button
              type="button"
              className="crm-action-btn"
              disabled={room.isInMultiplayer}
              onClick={rollOfflineOutcome}
            >
              Roll Outcome (1d6)
            </button>
            <button
              type="button"
              className="crm-action-btn"
              disabled={room.isInMultiplayer || effectiveRoll === null || effectiveRoll <= 1 || displayMayhem < 1}
              onClick={() => shiftOfflineOutcome(-1)}
            >
              Shift -1 (1 Mayhem)
            </button>
            <button
              type="button"
              className="crm-action-btn"
              disabled={room.isInMultiplayer || effectiveRoll === null || effectiveRoll >= 6 || displayMayhem < 1}
              onClick={() => shiftOfflineOutcome(1)}
            >
              Shift +1 (1 Mayhem)
            </button>
          </div>

          <div className="cm-row" style={{ '--cm-cols': 3 }}>
            <button
              type="button"
              className="crm-action-btn"
              disabled={room.isInMultiplayer}
              onClick={() => adjustOfflineMayhem(1)}
            >
              +1 Mayhem
            </button>
            <button
              type="button"
              className="crm-action-btn"
              disabled={room.isInMultiplayer || displayMayhem <= 0}
              onClick={() => adjustOfflineMayhem(-1)}
            >
              -1 Mayhem
            </button>
            <button
              type="button"
              className="crm-action-btn"
              disabled={room.isInMultiplayer || displayMayhem === 0}
              onClick={zeroOfflineMayhem}
            >
              Zero Mayhem
            </button>
          </div>

          <div className="cm-section">Live Combat Automation</div>
          <div className="crm-action-row">
            <button type="button" className="crm-action-btn" disabled>
              Settle Post-Reveal Shift (Combat)
            </button>
            <span className="crm-action-reason">{WITHHELD_NOTE}</span>
          </div>

          <div className="cm-section">Saved Legacy 6-Tile Rehearsal</div>
          {legacyTiles ? (
            <LegacyChaosWeaverTileDisplay
              tiles={legacyTiles}
              pending={legacyPending}
              anomaly={legacyAnomaly}
              disabledReason={disabledReason || 'Manual tabletop only — tile moves are not automated in the HUD.'}
              onInspect={null}
            />
          ) : (
            <p className="cm-line is-quiet">
              No saved 6-tile rehearsal session — manual tabletop rehearsal only (zero mutation).
            </p>
          )}
        </>
      )}
    >
      <div className="crm-shell-head">
        <span className="crm-shell-title">Chaos Weaver</span>
        <span className={`crm-die-chip ${effectiveRoll !== null ? 'is-active' : ''}`}>
          {barStatePill} · {shiftBadge}
        </span>
        <span className={`crm-status-pill ${displayMayhem > 0 ? 'is-warn' : 'is-muted'}`}>
          Mayhem {displayMayhem}
        </span>
      </div>
      <ChaosWeaverCalmBarSvg
        effectiveRoll={effectiveRoll}
        naturalRoll={displayNatural}
        mayhem={displayMayhem}
        shiftDelta={shiftDelta}
      />
    </ClassResourceShell>
  );
};

export default ChaosWeaverResourceDisplay;
