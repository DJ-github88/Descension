import React, { useEffect, useMemo } from 'react';
import ClassResourceShell from './ClassResourceShell';
import useCommittedRoomResource from './useCommittedRoomResource';
import useAdmittedClassSpells from './useAdmittedClassSpells';
import { routeSpellCast } from '../../services/spellConsequenceService';
import { OUTCOME_CAPABILITY } from '../../services/authoredAbility';
import { projectGamblerResource, GAMBLER_MANUAL_NOTICE } from '../../data/classes/gamblerData';
import {
  INK,
  MUTED,
  PAGE,
  PAPER,
  PANEL,
  RULE,
  ETCH,
  BRICK,
  BRASS,
  WARN,
  inked,
  washed,
} from './calmBarPalette';

const WITHHELD_AUTOMATION_REASON = 'Withheld — awaiting D-GM1..D-GM10 & N6-CARDS';
const TOTAL_COIN_SLOTS = 7;

const filterFairOutcomeSpell = (entry) => {
  if (entry?.descriptor?.capabilityId !== OUTCOME_CAPABILITY) return false;
  const table = entry?.canonicalDefinition?.outcomeTable;
  if (!table) return false;
  if (table.mechanic === 'dice') return true;
  return table.mechanic === 'coin' && table.spec?.coinType === 'standard';
};

function formatCost(price) {
  const parts = [];
  if (Number(price?.ap) > 0) parts.push(`${Number(price.ap)} AP`);
  if (Number(price?.mana) > 0) parts.push(`${Number(price.mana)} Mana`);
  return parts.length ? parts.join(' · ') : '0 AP';
}

function GamblerMeterSvg({ view, hidden = false }) {
  const ready = Boolean(!hidden && view?.initialized && view?.valid);
  const fortuneCount = ready ? Math.max(0, Math.min(TOTAL_COIN_SLOTS, Number(view.fortune) || 0)) : 0;
  const escrowCount = ready
    ? Math.max(0, Math.min(TOTAL_COIN_SLOTS - fortuneCount, Number(view.escrow) || 0))
    : 0;
  const stakeLocked = Boolean(ready && (view.pending || view.escrow > 0));
  const compactPending = Boolean(ready && view.pending?.kind === 'house-compact');

  const meterLabel = hidden
    ? 'Gambler meter: Hidden'
    : !view?.initialized
      ? 'Gambler meter: Coins and stake uninitialized'
      : !view?.valid
        ? 'Gambler meter: State requires review'
        : `Gambler meter: ${fortuneCount} Fortune coins, ${escrowCount} Escrow coins, Stake ${stakeLocked ? 'locked' : 'clear'}, Mael-Zhul Debt ${stakeLocked ? 'committed' : 'clear'}`;

  return (
    <svg
      className="gambler-meter-svg"
      viewBox="0 0 248 44"
      width="100%"
      height="44"
      role="img"
      aria-label={meterLabel}
      data-gambler-lock={hidden ? 'hidden' : stakeLocked ? 'locked' : 'open'}
      data-gambler-debt-pip={hidden ? 'hidden' : stakeLocked ? 'active' : 'clear'}
      style={{ display: 'block', marginBottom: 6 }}
    >
      <rect
        x="0.5"
        y="0.5"
        width="247"
        height="43"
        rx="4"
        fill={PAGE}
        stroke={RULE}
      />
      <text x="8" y="11" fill={MUTED} fontSize="7.5" fontWeight="700" letterSpacing="0.8">
        COINS
      </text>
      <g aria-hidden="true">
        {Array.from({ length: TOTAL_COIN_SLOTS }, (_, idx) => {
          const cx = 16 + idx * 17;
          const isFortune = ready && idx < fortuneCount;
          const isEscrow = ready && idx >= fortuneCount && idx < fortuneCount + escrowCount;
          const cy = isEscrow ? 24 : 27;
          const fill = isFortune
            ? BRASS
            : isEscrow
              ? washed(WARN, 0.34)
              : PAPER;
          const stroke = isFortune
            ? INK
            : isEscrow
              ? WARN
              : ETCH;
          return (
            <g key={idx} data-coin-state={isFortune ? 'fortune' : isEscrow ? 'escrow' : 'empty'}>
              <ellipse
                cx={cx}
                cy={cy + 3.5}
                rx="6.2"
                ry="2.2"
                fill={isFortune ? inked(BRASS, 0.25) : PAGE}
                stroke={stroke}
                strokeWidth="1"
              />
              <ellipse
                cx={cx}
                cy={cy}
                rx="6.2"
                ry="3.6"
                fill={fill}
                stroke={stroke}
                strokeWidth="1.1"
                strokeDasharray={!isFortune && !isEscrow ? '2 1.5' : isEscrow ? '3 1' : undefined}
              />
              {(isFortune || isEscrow) && (
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx="3.2"
                  ry="1.7"
                  fill="none"
                  stroke={isFortune ? washed(PAPER, 0.65) : inked(WARN, 0.2)}
                  strokeWidth="0.9"
                />
              )}
            </g>
          );
        })}
      </g>

      <line x1="136" y1="7" x2="136" y2="37" stroke={ETCH} strokeWidth="1" />

      <text x="145" y="11" fill={MUTED} fontSize="7.5" fontWeight="700" letterSpacing="0.8">
        STAKE
      </text>
      <g
        transform="translate(149, 15)"
        aria-hidden="true"
        data-padlock-state={stakeLocked ? 'locked' : 'open'}
      >
        {stakeLocked ? (
          <path
            d="M 4 8 V 4.5 A 4.5 4.5 0 0 1 13 4.5 V 8"
            fill="none"
            stroke={WARN}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M 4 8 V 4 A 4.5 4.5 0 0 1 13 4"
            fill="none"
            stroke={ETCH}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        )}
        <rect
          x="1.5"
          y="8"
          width="14"
          height="11"
          rx="2"
          fill={stakeLocked ? washed(WARN, 0.35) : PAPER}
          stroke={stakeLocked ? WARN : ETCH}
          strokeWidth="1.2"
        />
        <circle
          cx="8.5"
          cy="13"
          r="1.5"
          fill={stakeLocked ? INK : MUTED}
        />
      </g>
      <text
        x="170"
        y="29"
        fill={stakeLocked ? WARN : MUTED}
        fontSize="8.5"
        fontWeight="700"
      >
        {hidden ? 'Hidden' : stakeLocked ? 'Locked' : 'Open'}
      </text>

      <line x1="201" y1="7" x2="201" y2="37" stroke={ETCH} strokeWidth="1" />

      <text x="208" y="11" fill={MUTED} fontSize="7.5" fontWeight="700" letterSpacing="0.8">
        DEBT
      </text>
      <g transform="translate(212, 16)" aria-hidden="true">
        <rect
          x="0.5"
          y="0.5"
          width="24"
          height="18"
          rx="2.5"
          fill={stakeLocked ? washed(BRICK, 0.16) : PAPER}
          stroke={stakeLocked ? BRICK : ETCH}
          strokeWidth="1.1"
        />
        <circle
          cx="12.5"
          cy="9.5"
          r={compactPending ? '4.5' : '3.5'}
          fill={hidden ? PAGE : stakeLocked ? BRICK : 'none'}
          stroke={hidden ? ETCH : stakeLocked ? INK : MUTED}
          strokeWidth="1.1"
        />
        {compactPending && (
          <line x1="8" y1="9.5" x2="17" y2="9.5" stroke={PAPER} strokeWidth="1.1" />
        )}
      </g>
    </svg>
  );
}

function GamblerMenuContent({
  closeMenu,
  syncIfStale,
  spells,
  ownerActorCheck,
  inMultiplayerRoom,
  isOwner,
  isHidden,
  view,
}) {
  useEffect(() => {
    syncIfStale();
  }, [syncIfStale]);

  if (isHidden) {
    return (
      <div className="cm">
        <div className="crm-status-banner">
          <strong>Hidden Actor</strong> — Hand, coin stake, Mael-Zhul Debt ledger, and admitted spells are concealed for non-controlling viewers.
        </div>
      </div>
    );
  }

  return (
    <div className="cm">
      <div className="cm-section">
        <div className="cm-section-head">Read-Only Table Ledger</div>
        {!view.initialized ? (
          <div className="crm-action-reason">
            Table deck not initialized yet. Opening this menu never deals cards or refills Fortune.
          </div>
        ) : !view.valid ? (
          <div className="crm-action-reason" style={{ color: BRICK }}>
            {view.error} No automated repair was applied.
          </div>
        ) : (
          <div className="cm-line" style={{ display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
              <span>Fortune Coins: <strong>{view.fortune}/7</strong></span>
              <span>Escrow: <strong>{view.escrow}</strong></span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
              <span>Hand: <strong>{view.handCount}/5</strong></span>
              {' · '}
              <span>Deck {view.deckCount} · Discard {view.discardCount}</span>
            </div>
            <div>
              {isOwner
                ? `Sockets: ${view.hand.length ? view.hand.join(', ') : 'empty'}`
                : 'Observer privacy active: hand faces, deck order, and pending choices are withheld.'}
            </div>
            <div>
              {view.pending
                ? `Mael-Zhul Debt / Stake: Locked (${view.pending.outstandingCards} committed card(s)${view.pending.kind === 'house-compact' ? `, ${view.pending.outstandingLegs} Compact leg(s) pending` : ''}).`
                : 'Mael-Zhul Debt / Stake: Clear.'}
            </div>
          </div>
        )}
      </div>

      <div className="cm-section">
        <div className="cm-section-head">Admitted Fair-Coin &amp; Fair-Die Spells</div>
        {!spells.length ? (
          <div className="crm-action-reason">
            {inMultiplayerRoom
              ? 'No fair-coin or fair-die outcome spells are currently admitted for Gambler in this room.'
              : 'Join a multiplayer room with admitted fair-coin or fair-die spells to cast from this bar.'}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {inMultiplayerRoom && isOwner && !ownerActorCheck?.hasBoundSource && (
              <div className="crm-action-reason">
                Waiting for a bound Gambler token with committed AP/Mana before casting.
              </div>
            )}
            {spells.map((spell) => (
              <div key={spell.id} className="crm-action-row" style={{ display: 'grid', gap: 3 }}>
                <button
                  type="button"
                  className={`crm-action-btn ${spell.eligible ? 'is-ready' : ''}`}
                  disabled={!spell.eligible}
                  onClick={() => {
                    if (!spell.eligible) return;
                    routeSpellCast({ id: spell.id }, { producer: 'gambler-hud' });
                    closeMenu();
                  }}
                >
                  <span>{spell.name}</span>
                  <span>{formatCost(spell.price)}</span>
                </button>
                {spell.summary && (
                  <div style={{ fontSize: '0.75rem', color: MUTED }}>{spell.summary}</div>
                )}
                {!spell.eligible && spell.blocker && (
                  <div className="crm-action-reason">{spell.blocker}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="cm-section">
        <div className="cm-section-head">Withheld Card &amp; Wager Automation</div>
        <div style={{ display: 'grid', gap: 6 }}>
          {['Recut / Draw Card Sockets', 'Lock Fortune Wager in Escrow', 'Settle Mael-Zhul Debt'].map((label) => (
            <div key={label} className="crm-action-row" style={{ display: 'grid', gap: 2 }}>
              <button
                type="button"
                className="crm-action-btn"
                disabled
                aria-disabled="true"
              >
                <span>{label}</span>
                <span>Locked</span>
              </button>
              <div className="crm-action-reason">{WITHHELD_AUTOMATION_REASON}</div>
            </div>
          ))}
          <div style={{ fontSize: '0.75rem', color: MUTED }}>{GAMBLER_MANUAL_NOTICE}</div>
        </div>
      </div>
    </div>
  );
}

// All text/attributes come from the allow-listed view, never raw pending choices.
export default function GamblerResourceDisplay({
  resource = null,
  classResource = null,
  character = null,
  isOwner = false,
  size = 'normal',
  context = 'hud',
  showcase = false,
  ownerUid = undefined,
  characterId = undefined,
  tokenId = undefined,
  instanceId = undefined,
}) {
  const room = useCommittedRoomResource({
    className: 'Gambler',
    resourceTypes: ['gambler-hand', 'gambler_hand', 'gambler-wager'],
    isOwner,
    ownerUid,
    characterId: characterId ?? character?.id,
    tokenId,
    instanceId,
    showcase,
  });

  const propResource = resource ?? classResource ?? null;
  const inMultiplayerRoom = Boolean(room.isInMultiplayer && !showcase);
  const isHidden = Boolean(inMultiplayerRoom && room.isHidden);

  const effectiveResource = useMemo(() => {
    if (isHidden) return null;
    if (!inMultiplayerRoom) return propResource;
    if (room.committedResource) {
      if (room.committedResource.state !== undefined) {
        return room.committedResource;
      }
      if (isOwner) {
        const recovered = room.recoveryState?.recovery?.rawToken?.character?.classResource;
        if (recovered?.state !== undefined) return recovered;
        if (propResource?.state !== undefined) return propResource;
        if (room.storeClassResource?.state !== undefined) return room.storeClassResource;
      }
      return room.committedResource;
    }
    return room.matchedToken ? null : propResource;
  }, [
    inMultiplayerRoom,
    isHidden,
    isOwner,
    propResource,
    room.committedResource,
    room.matchedToken,
    room.recoveryState,
    room.storeClassResource,
  ]);

  const normalizedResource = useMemo(() => {
    if (!effectiveResource) return null;
    if (effectiveResource.type === 'gambler_hand' && effectiveResource.state?.type === 'gambler-hand') {
      return { ...effectiveResource, type: 'gambler-hand' };
    }
    return effectiveResource;
  }, [effectiveResource]);

  const view = useMemo(
    () => (isHidden ? { initialized: false, hidden: true } : projectGamblerResource(normalizedResource, isOwner)),
    [isHidden, isOwner, normalizedResource]
  );

  const blockedReason = useMemo(() => {
    if (isHidden) return 'Hidden actor cannot launch spells from this display.';
    if (!isOwner) return 'Only the character owner can cast Gambler outcome spells.';
    return null;
  }, [isHidden, isOwner]);

  const { syncIfStale, ownerActorCheck, spells } = useAdmittedClassSpells({
    classId: 'gambler',
    isOwner,
    room,
    filterEntry: filterFairOutcomeSpell,
    blockedReason,
  });

  const frameStyle = {
    color: INK,
    background: PAPER,
    border: `1px solid ${RULE}`,
    borderRadius: 4,
    padding: 8,
    width: '100%',
    maxWidth: 360,
    boxSizing: 'border-box',
    overflowWrap: 'anywhere',
    fontSize: '0.85rem',
  };

  const ready = Boolean(!isHidden && view.initialized && view.valid);
  const tipState = isHidden
    ? 'Hidden'
    : !view.initialized
      ? 'Not initialized'
      : !view.valid
        ? 'Review'
        : view.pending
          ? 'Locked'
          : `${view.fortune}/7`;
  const tipTone = isHidden
    ? 'neutral'
    : !view.initialized
      ? 'neutral'
      : !view.valid
        ? 'bad'
        : view.pending
          ? 'warn'
          : 'good';

  const tipStatus = isHidden
    ? [{ label: 'Visibility', value: 'Hidden', tone: 'neutral' }]
    : ready
      ? [
          { label: 'Fortune', value: `${view.fortune}/7`, tone: view.fortune > 0 ? 'good' : 'warn' },
          { label: 'Escrow', value: String(view.escrow), tone: view.escrow > 0 ? 'warn' : 'neutral' },
          { label: 'Hand', value: `${view.handCount}/5`, tone: 'neutral' },
          {
            label: 'Stake',
            value: view.pending ? 'Locked' : 'Clear',
            tone: view.pending ? 'warn' : 'good',
          },
        ]
      : [{ label: 'Table State', value: view.initialized ? 'Review needed' : 'Unset', tone: tipTone }];

  return (
    <ClassResourceShell
      className="gambler-resource-shell"
      size={size}
      context={context}
      isOwner={isOwner}
      showcase={showcase}
      ariaLabel="Gambler hand and wager"
      title="Hand & Fortune"
      subtitle={isHidden ? 'Concealed actor' : 'Coins · Escrow Padlock · Mael-Zhul Debt'}
      state={tipState}
      stateTone={tipTone}
      mechanic="Admitted fair-coin and fair-die spells run via server custody; manual card sockets stay at the table."
      status={tipStatus}
      usage="Click bar to cast admitted fair-coin or fair-die outcome spells and inspect read-only Fortune ledger."
      menuTitle="Hand & Fortune"
      menuSubtitle="Fair outcome spells & manual table ledger"
      menuEyebrow="Gambler"
      menuSeal={ready ? `${view.fortune}/7` : '—'}
      menuWidth={340}
      tint={BRASS}
      accentDeep={inked(BRICK, 0.2)}
      accentWash={washed(BRASS, 0.14)}
      renderMenuContent={({ closeMenu }) => (
        <GamblerMenuContent
          closeMenu={closeMenu}
          syncIfStale={syncIfStale}
          spells={spells}
          ownerActorCheck={ownerActorCheck}
          inMultiplayerRoom={inMultiplayerRoom}
          isOwner={isOwner}
          isHidden={isHidden}
          view={view}
        />
      )}
    >
      {isHidden ? (
        <div style={frameStyle}>
          <GamblerMeterSvg hidden />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
            <strong>Hand &amp; Fortune</strong>
            <span style={{ color: MUTED }}>Hidden</span>
          </div>
          <p role="note" style={{ margin: '4px 0 0', color: MUTED, fontSize: '0.78rem' }}>
            Hidden actor — Gambler hand, stake, and ledger values are concealed.
          </p>
        </div>
      ) : !view.initialized ? (
        <div data-gambler-uninitialized="true" role="note" style={frameStyle}>
          <GamblerMeterSvg view={view} />
          <strong>Hand &amp; Fortune</strong> — not initialized. Record the actual table state; opening this display never deals cards or refills Fortune.
        </div>
      ) : !view.valid ? (
        <div role="note" style={{ ...frameStyle, color: BRICK }}>
          <GamblerMeterSvg view={view} />
          <strong>Gambler state needs review.</strong> {view.error} No repair or refill was applied.
        </div>
      ) : (
        <div style={{ ...frameStyle, background: PANEL }}>
          <GamblerMeterSvg view={view} />
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontVariantNumeric: 'tabular-nums' }}>
            <strong>Fortune {view.fortune}/7</strong><span>Escrow {view.escrow}</span>
          </div>
          <div
            aria-label={`Hand: ${view.handCount} cards, maximum five`}
            style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 4, margin: '8px 0' }}
          >
            {Array.from({ length: 5 }, (_, index) => {
              const occupied = index < view.handCount;
              const label = occupied ? (isOwner ? view.hand[index] : 'Hidden card') : 'Empty socket';
              return (
                <div
                  key={index}
                  aria-label={`Socket ${index + 1}: ${label}`}
                  title={label}
                  style={{
                    minHeight: 44,
                    border: `1px solid ${RULE}`,
                    borderRadius: 3,
                    background: PAPER,
                    display: 'grid',
                    placeItems: 'center',
                    color: occupied ? INK : MUTED,
                  }}
                >
                  {occupied ? (isOwner ? view.hand[index] : 'Card back') : 'Empty'}
                </div>
              );
            })}
          </div>
          <p style={{ margin: '4px 0' }}>Deck {view.deckCount} · Discard {view.discardCount}</p>
          <p role="status" style={{ margin: '4px 0', color: view.pending ? BRICK : INK }}>
            {view.pending
              ? `Wager locked — ${view.pending.outstandingCards} committed card(s)${view.pending.kind === 'house-compact' ? `, ${view.pending.outstandingLegs} Compact leg(s) pending` : ''}. No new wager or Recut.`
              : 'No unresolved wager.'}
          </p>
          <details data-crm-no-toggle="true">
            <summary style={{ minHeight: 44, padding: '12px 4px', cursor: 'pointer', boxSizing: 'border-box' }}>
              Inspect hand and rules
            </summary>
            <p>{isOwner ? `Actual hand: ${view.hand.length ? view.hand.join(', ') : 'empty'}.` : 'Private hand, deck order and choices are not included in this view.'}</p>
            <p>Twenty actual cards. Five-card hand. Available Fortune plus escrow never exceeds seven. One parent wager; House Compact has exactly two fixed legs.</p>
            <p>Recut: 1 AP, discard 0–2 actual cards, shuffle discard only if deck is empty, draw up to two empty sockets. At Fortune zero, recover one only if a card was actually discarded.</p>
            <p>{GAMBLER_MANUAL_NOTICE}</p>
          </details>
        </div>
      )}
    </ClassResourceShell>
  );
}
