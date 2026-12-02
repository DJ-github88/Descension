import React, { useEffect, useState } from 'react';
import ClassResourceShell from './ClassResourceShell';
import useCommittedRoomResource from './useCommittedRoomResource';
import useAdmittedClassSpells from './useAdmittedClassSpells';
import { BRASS, ETCH, INK, MUTED, PAGE, PAPER, RULE, inked, washed } from './calmBarPalette';
import { OUTCOME_CAPABILITY } from '../../services/authoredAbility';
import { routeSpellCast } from '../../services/spellConsequenceService';

const WITCH_DOCTOR_ACCENT = '#15803d';
const RESOURCE_TYPES = ['witch-doctor-juju', 'juju', 'bog_tallow', 'witch-doctor-tallow'];
const COMBAT_GATE_REASON = 'Awaiting WD-JUJU-1..WD-JUJU-4';

const isStandardFairCoinSpell = (entry) => Boolean(
  entry?.descriptor?.capabilityId === OUTCOME_CAPABILITY &&
  entry?.canonicalDefinition?.outcomeTable?.mechanic === 'coin' &&
  entry?.canonicalDefinition?.outcomeTable?.spec?.coinType === 'standard'
);

const isLegacyTallowType = (raw) => {
  const t = String(raw?.type || '').trim().toLowerCase();
  return t === 'bog_tallow' || t === 'witch-doctor-tallow';
};

const extractLegacyBogTallow = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  let candidate = null;
  if (raw.legacyTallow !== undefined && raw.legacyTallow !== null) {
    candidate = Number(raw.legacyTallow);
  } else if (raw.bogTallow !== undefined && raw.bogTallow !== null) {
    candidate = Number(raw.bogTallow);
  } else if (raw.tallow !== undefined && raw.tallow !== null) {
    candidate = Number(raw.tallow);
  } else if (raw.essence !== undefined && raw.essence !== null) {
    candidate = Number(raw.essence);
  } else if (isLegacyTallowType(raw)) {
    candidate = Number(raw.current ?? raw.value);
  }
  return Number.isFinite(candidate) ? Math.max(0, Math.min(100, Math.trunc(candidate))) : null;
};

const extractPropJuju = (raw) => {
  if (raw === null || raw === undefined) return { juju: 0, hasFifthSlot: false };
  if (typeof raw === 'number') {
    const val = Number.isFinite(raw) ? Math.trunc(raw) : 0;
    if (val >= 0 && val <= 5) {
      return { juju: val, hasFifthSlot: val === 5 };
    }
    return { juju: 0, hasFifthSlot: false };
  }
  if (typeof raw !== 'object') return { juju: 0, hasFifthSlot: false };

  const typeSlug = String(raw.type || '').trim().toLowerCase();
  const isJujuType = typeSlug === 'juju' || typeSlug === 'witch-doctor-juju';
  const hasExplicitFifth = Boolean(
    raw.hasFifthSlot ||
    raw.fifthSlot ||
    ((isJujuType || raw.juju !== undefined || raw.jujuPool !== undefined) && Number(raw.maxJuju ?? raw.max) === 5)
  );
  const maxAllowed = hasExplicitFifth ? 5 : 4;

  // Never convert superseded bog_tallow / witch-doctor-tallow counts into Juju
  if (isLegacyTallowType(raw) && raw.juju === undefined && raw.jujuPool === undefined) {
    return { juju: 0, hasFifthSlot: hasExplicitFifth };
  }
  if (!isJujuType && raw.juju === undefined && raw.jujuPool === undefined && (raw.tallow !== undefined || raw.essence !== undefined)) {
    return { juju: 0, hasFifthSlot: hasExplicitFifth };
  }

  const candidate = Number(raw.juju ?? raw.jujuPool ?? raw.current ?? 0);
  const clamped = Number.isFinite(candidate) ? Math.max(0, Math.min(maxAllowed, Math.trunc(candidate))) : 0;
  return { juju: clamped, hasFifthSlot: hasExplicitFifth };
};

const normalizePreparedSpirit = (entry) => {
  if (typeof entry === 'string') {
    const name = entry.trim();
    return name ? { id: name, name, requiredJuju: null, category: null } : null;
  }
  if (!entry || typeof entry !== 'object') return null;
  const name = String(entry.name || entry.label || entry.id || '').trim();
  if (!name) return null;
  const rawReq = Number(entry.requiredJuju ?? entry.jujuCost ?? entry.commitJuju);
  const requiredJuju = Number.isInteger(rawReq) && rawReq >= 1 ? rawReq : null;
  const category = typeof entry.category === 'string' && entry.category.trim() ? entry.category.trim() : null;
  return { id: String(entry.id || name), name, requiredJuju, category };
};

const WitchDoctorAuthoredSyncEffect = ({ enabled, roomId, syncFn }) => {
  useEffect(() => {
    if (enabled && roomId) {
      syncFn();
    }
  }, [enabled, roomId, syncFn]);
  return null;
};

/**
 * Calm parchment SVG showing 4 circular carved Juju vessels (lit/unlit),
 * 1 dashed optional 5th talent vessel, and a stamped fair-coin glyph.
 */
function JujuVesselRowSvg({ juju, maxJuju, hasFifthSlot, isHidden }) {
  const accentInk = inked(WITCH_DOCTOR_ACCENT, 0.36);
  const accentWash = washed(WITCH_DOCTOR_ACCENT, 0.34);
  const brassInk = inked(BRASS, 0.34);
  const brassWash = washed(BRASS, 0.28);

  const svgTitle = isHidden
    ? 'Witch Doctor Juju Pool concealed for hidden actor'
    : `Witch Doctor Juju Pool: ${juju} of ${maxJuju} vessels lit${hasFifthSlot ? ' (5th talent slot active)' : ' (optional 5th talent slot inactive)'}, fair coin invocation`;
  const svgDesc = isHidden
    ? 'Juju vessels and spirit coin seal are withheld while this token is hidden from players.'
    : `Four base Juju vessels plus one dashed optional fifth talent vessel (${juju}/${maxJuju} active), paired with a 50/50 fair-coin stamp.`;

  return (
    <svg
      viewBox="0 0 240 36"
      preserveAspectRatio="xMidYMid meet"
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'block', width: '100%', height: 'auto' }}
      role="img"
      aria-label={svgTitle}
      data-witchdoctor-svg="true"
    >
      <title>{svgTitle}</title>
      <desc>{svgDesc}</desc>

      <rect x="1" y="1" width="238" height="34" rx="2.5" fill={PAGE} stroke={RULE} strokeWidth="0.9" />

      {[0, 1, 2, 3, 4].map((idx) => {
        const isFifth = idx === 4;
        const unlocked = !isFifth || hasFifthSlot;
        const lit = !isHidden && unlocked && idx < juju;
        const cx = 20 + idx * 29;
        const cy = 18;
        const vesselState = isHidden
          ? 'concealed'
          : !unlocked
            ? 'locked-talent'
            : lit
              ? 'lit'
              : 'unlit';

        return (
          <g
            key={idx}
            data-witchdoctor-vessel={idx + 1}
            data-vessel-state={vesselState}
          >
            {isFifth ? (
              <>
                <circle
                  cx={cx}
                  cy={cy}
                  r="10.5"
                  fill={lit ? accentWash : 'none'}
                  stroke={lit ? accentInk : unlocked ? RULE : BRASS}
                  strokeWidth="1.1"
                  strokeDasharray="2.5 2"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r="7"
                  fill={unlocked && !lit ? PAPER : 'none'}
                  stroke={lit ? accentInk : ETCH}
                  strokeWidth="0.7"
                  strokeDasharray={unlocked ? undefined : '1.5 1.5'}
                />
              </>
            ) : (
              <>
                <circle
                  cx={cx}
                  cy={cy}
                  r="10.5"
                  fill={lit ? accentWash : PAPER}
                  stroke={lit ? accentInk : RULE}
                  strokeWidth="1.2"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r="7.2"
                  fill="none"
                  stroke={lit ? accentInk : ETCH}
                  strokeWidth="0.8"
                />
              </>
            )}

            {lit ? (
              <>
                <circle cx={cx} cy={cy} r="3.2" fill={accentInk} />
                <line x1={cx} y1={cy - 9.8} x2={cx} y2={cy - 7.4} stroke={accentInk} strokeWidth="0.9" strokeLinecap="round" />
                <line x1={cx} y1={cy + 7.4} x2={cx} y2={cy + 9.8} stroke={accentInk} strokeWidth="0.9" strokeLinecap="round" />
                <line x1={cx - 9.8} y1={cy} x2={cx - 7.4} y2={cy} stroke={accentInk} strokeWidth="0.9" strokeLinecap="round" />
                <line x1={cx + 7.4} y1={cy} x2={cx + 9.8} y2={cy} stroke={accentInk} strokeWidth="0.9" strokeLinecap="round" />
              </>
            ) : isFifth && !unlocked && !isHidden ? (
              <path
                d={`M ${cx - 2.8} ${cy} H ${cx + 2.8} M ${cx} ${cy - 2.8} V ${cy + 2.8}`}
                stroke={MUTED}
                strokeWidth="0.9"
                strokeLinecap="round"
                opacity="0.7"
              />
            ) : (
              <circle cx={cx} cy={cy} r="2" fill={ETCH} />
            )}
          </g>
        );
      })}

      <line x1="156" y1="6" x2="156" y2="30" stroke={RULE} strokeWidth="0.8" />

      {/* Stamped Fair-Coin Glyph */}
      <g data-witchdoctor-coin-glyph="true">
        <circle
          cx="178"
          cy="18"
          r="10.5"
          fill={isHidden ? PAPER : brassWash}
          stroke={isHidden ? RULE : brassInk}
          strokeWidth="1.2"
        />
        <circle
          cx="178"
          cy="18"
          r="7.8"
          fill="none"
          stroke={isHidden ? ETCH : BRASS}
          strokeWidth="0.75"
          strokeDasharray="1.6 1.4"
        />
        {isHidden ? (
          <text x="178" y="21" textAnchor="middle" fontSize="9" fontWeight="700" fill={MUTED}>
            ?
          </text>
        ) : (
          <>
            <line x1="178" y1="12" x2="178" y2="24" stroke={brassInk} strokeWidth="0.9" strokeLinecap="round" />
            <circle cx="174.5" cy="18" r="1.4" fill={brassInk} />
            <circle cx="181.5" cy="18" r="1.4" fill="none" stroke={brassInk} strokeWidth="0.9" />
          </>
        )}
        <text
          x="213"
          y="16"
          textAnchor="middle"
          fontSize="7"
          fontWeight="700"
          fontFamily="serif"
          letterSpacing="0.4"
          fill={isHidden ? MUTED : INK}
        >
          {isHidden ? 'SEALED' : '50/50'}
        </text>
        <text
          x="213"
          y="25"
          textAnchor="middle"
          fontSize="6.2"
          fontWeight="600"
          letterSpacing="0.4"
          fill={MUTED}
        >
          {isHidden ? 'HIDDEN' : 'COINS'}
        </text>
      </g>
    </svg>
  );
}

/**
 * Calm canonical HUD, ClassTip tooltip, and portal menu for Witch Doctor (§30 + CP28–29).
 * Displays Juju Pool (0–4, optional 5th talent slot), sealed prepared spirits,
 * and room-admitted fair-coin spirit invocations (`authored-outcome:v1`).
 */
export default function WitchDoctorResourceDisplay({
  resource = null,
  classResource = null,
  isOwner = false,
  ownerUid = undefined,
  characterId = undefined,
  tokenId = undefined,
  instanceId = undefined,
  onClassResourceUpdate = null,
  size = 'normal',
  context = 'hud',
  showcase = false
}) {
  const room = useCommittedRoomResource({
    className: 'Witch Doctor',
    resourceTypes: RESOURCE_TYPES,
    isOwner,
    ownerUid,
    characterId,
    tokenId,
    instanceId,
    showcase
  });

  const { syncIfStale, spells: roomCoinInvocations } = useAdmittedClassSpells({
    classId: 'witch_doctor',
    isOwner,
    room,
    filterEntry: isStandardFairCoinSpell
  });

  const [commitCount, setCommitCount] = useState(1);
  const [offlineJuju, setOfflineJuju] = useState(null);
  const [offlineFifthSlot, setOfflineFifthSlot] = useState(null);

  const propResource = resource ?? classResource ?? null;
  const effectiveResource = room.isHidden
    ? null
    : (room.isInMultiplayer && !showcase && room.committedResource
      ? room.committedResource
      : (propResource ?? (isOwner ? room.storeClassResource : null)));

  const { juju: propJuju, hasFifthSlot: propHasFifthSlot } = extractPropJuju(effectiveResource);

  useEffect(() => {
    setOfflineJuju(null);
  }, [propJuju, room.isInMultiplayer]);

  useEffect(() => {
    setOfflineFifthSlot(null);
  }, [propHasFifthSlot, room.isInMultiplayer]);

  const hasFifthSlot = room.isHidden
    ? false
    : (offlineFifthSlot !== null ? offlineFifthSlot : propHasFifthSlot);
  const maxJuju = hasFifthSlot ? 5 : 4;
  const rawJuju = room.isHidden
    ? 0
    : (offlineJuju !== null ? offlineJuju : propJuju);
  const juju = Math.max(0, Math.min(maxJuju, rawJuju));
  const effectiveCommitCount = Math.max(1, Math.min(maxJuju, commitCount));

  const legacyTallow = !room.isHidden
    ? (extractLegacyBogTallow(effectiveResource) ?? extractLegacyBogTallow(propResource))
    : null;

  const rawPreparedSpirits = !room.isHidden
    ? (Array.isArray(effectiveResource?.preparedSpirits)
      ? effectiveResource.preparedSpirits
      : (Array.isArray(propResource?.preparedSpirits) ? propResource.preparedSpirits : []))
    : [];
  const preparedSpiritsList = rawPreparedSpirits.map(normalizePreparedSpirit).filter(Boolean);
  const canSeePreparedDetails = Boolean(isOwner || room.isGMMode || showcase);
  const canCalibrateOffline = Boolean(isOwner && !room.isInMultiplayer && !showcase);
  const isCompact = size === 'small' || context === 'party' || context === 'target';

  const handleAdjustJuju = (delta) => {
    if (!canCalibrateOffline) return;
    const next = Math.max(0, Math.min(maxJuju, juju + delta));
    setOfflineJuju(next);
    if (typeof onClassResourceUpdate === 'function') {
      onClassResourceUpdate('juju', next);
      const t = String(effectiveResource?.type || '').trim().toLowerCase();
      if (t === 'juju' || t === 'witch-doctor-juju') {
        onClassResourceUpdate('current', next);
      }
    }
  };

  const handleToggleFifthSlot = () => {
    if (!canCalibrateOffline) return;
    const nextFifth = !hasFifthSlot;
    const nextMax = nextFifth ? 5 : 4;
    const nextJuju = Math.min(juju, nextMax);
    setOfflineFifthSlot(nextFifth);
    if (nextJuju !== juju) {
      setOfflineJuju(nextJuju);
    }
    if (typeof onClassResourceUpdate === 'function') {
      onClassResourceUpdate('hasFifthSlot', nextFifth);
      if (nextJuju !== juju) {
        onClassResourceUpdate('juju', nextJuju);
      }
      const t = String(effectiveResource?.type || '').trim().toLowerCase();
      if (t === 'juju' || t === 'witch-doctor-juju') {
        onClassResourceUpdate('max', nextMax);
        if (nextJuju !== juju) {
          onClassResourceUpdate('current', nextJuju);
        }
      }
    }
  };

  const reliableEligibilityReason = !isOwner
    ? "Owner only — only this Witch Doctor's player can invoke."
    : juju < 1
      ? `Insufficient Juju — have ${juju}/${maxJuju}, need 1 Juju.`
      : `Juju available (${juju}/${maxJuju} for 1-Juju reliable enhancement).`;

  const commitEligibilityReason = !isOwner
    ? "Owner only — only this Witch Doctor's player can invoke."
    : juju < effectiveCommitCount
      ? `Insufficient Juju — have ${juju}/${maxJuju}, need ${effectiveCommitCount} Juju.`
      : `Juju available (${juju}/${maxJuju} for ${effectiveCommitCount} fair coin${effectiveCommitCount === 1 ? '' : 's'}).`;

  const statusLines = room.isHidden
    ? [{ text: 'Hidden actor — Juju pool is withheld.', tone: 'warn' }]
    : [
        {
          text: `Available Juju: ${juju}/${maxJuju} (${hasFifthSlot ? '5th talent vessel unlocked' : '4 base vessels; optional 5th talent locked'}).`,
          tone: juju > 0 ? 'good' : 'neutral'
        },
        preparedSpiritsList.length > 0
          ? canSeePreparedDetails
            ? {
                text: `Prepared spirits (${preparedSpiritsList.length}): ${preparedSpiritsList.map((s) => s.name).join(', ')}.`,
                tone: 'neutral'
              }
            : {
                text: `Prepared spirits: ${preparedSpiritsList.length} sealed (owner & GM only).`,
                tone: 'neutral'
              }
          : {
              text: 'Prepared spirits: None assigned (3-spirit loadout provisional · WD-JUJU-3).',
              tone: 'neutral'
            },
        {
          text: roomCoinInvocations.length > 0
            ? `${roomCoinInvocations.length} admitted fair-coin invocation${roomCoinInvocations.length === 1 ? '' : 's'} in room menu.`
            : 'No admitted fair-coin invocations in room yet.',
          tone: roomCoinInvocations.some((item) => item.eligible) ? 'good' : 'neutral'
        },
        ...(legacyTallow !== null
          ? [{
              text: `Saved legacy bog_tallow (${legacyTallow}/100) preserved read-only — superseded by Juju.`,
              tone: 'warn'
            }]
          : [])
      ];

  const pillToneClass = room.isHidden
    ? 'is-warn'
    : juju > 0
      ? 'is-good'
      : 'is-muted';

  return (
    <ClassResourceShell
      className="witch-doctor-resource-display"
      menuClassName="witchdoctor-menu-container"
      size={size}
      context={context}
      isOwner={isOwner}
      showcase={showcase}
      ariaLabel="Witch Doctor Juju Pool"
      icon="fas fa-skull"
      tint={WITCH_DOCTOR_ACCENT}
      title="Witch Doctor Juju Pool"
      subtitle={room.isHidden ? 'Hidden Actor' : hasFifthSlot ? '0–5 Juju (5th Slot)' : '0–4 Juju Pool'}
      state={room.isHidden ? 'Hidden' : `${juju}/${maxJuju}`}
      stateTone={room.isHidden ? 'warn' : juju > 0 ? 'good' : 'neutral'}
      mechanic="Juju vessels (0–4, optional 5th talent slot). Spend 1 Juju for a reliable enhancement, or commit N Juju to flip N fair 50/50 coins for a prepared spirit (all committed Juju is spent regardless of heads)."
      status={statusLines}
      usage="Click bar to open Juju & Spirit Coins menu. Press ? for pinned details."
      hint={isOwner ? 'Launch admitted fair-coin invocations or inspect Juju rules in the menu.' : 'Read-only observer view.'}
      menuEyebrow="Witch Doctor · Spirit Pact"
      menuTitle="Juju & Spirit Coins"
      menuSubtitle={room.isHidden ? 'Hidden Actor' : `${juju}/${maxJuju} Juju${hasFifthSlot ? ' (5th Slot)' : ''}`}
      menuSeal={room.isHidden ? '?' : `${juju}/${maxJuju}`}
      menuWidth={350}
      dataAttributes={{
        'data-witchdoctor-juju': String(juju),
        'data-witchdoctor-max-juju': String(maxJuju),
        'data-witchdoctor-fifth-slot': hasFifthSlot ? 'true' : 'false',
        ...(room.isHidden ? { 'data-witchdoctor-hidden': 'true' } : {}),
        ...(legacyTallow !== null ? { 'data-witchdoctor-legacy-tallow': String(legacyTallow) } : {})
      }}
      renderMenuContent={({ closeMenu }) => (
        <>
          <WitchDoctorAuthoredSyncEffect
            enabled={Boolean(isOwner && room.isInMultiplayer && !showcase)}
            roomId={room.roomId}
            syncFn={syncIfStale}
          />
          {room.isHidden ? (
            <div className="crm-status-banner is-warn" role="status">
              Token is hidden from players — Juju pool is withheld.
            </div>
          ) : (
            <>
              <div className="cm-section">
                Admitted Fair-Coin Invocations
                <span className="cm-section-aside">Effect-Only · authored-outcome:v1</span>
              </div>
              {roomCoinInvocations.length > 0 ? (
                roomCoinInvocations.map((item) => {
                  const coinCount = item.outcomeTable?.spec?.count || 1;
                  return (
                    <div key={item.id} className="crm-action-row" data-witchdoctor-admitted-invocation={item.id}>
                      <button
                        type="button"
                        className={`crm-action-btn ${item.eligible ? 'is-ready' : ''}`}
                        disabled={!item.eligible}
                        onClick={() => {
                          if (!item.eligible) return;
                          const routed = routeSpellCast({ id: item.id }, { producer: 'witch-doctor-hud' });
                          if (routed !== false && closeMenu) closeMenu();
                        }}
                      >
                        Invoke {item.name} ({coinCount} Fair Coin{coinCount === 1 ? '' : 's'})
                      </button>
                      <p className="cm-line">
                        v{item.defVersion} · {item.price.ap || 0} AP · {item.price.mana || 0} Mana · Effect-only (AP/Mana; Juju gated by WD-JUJU-1..4).
                      </p>
                      {!item.eligible && item.blocker && (
                        <span className="crm-action-reason" role="status">{item.blocker}</span>
                      )}
                    </div>
                  );
                })
              ) : (
                <p className="cm-line">
                  No Witch Doctor fair-coin invocation admitted in this room yet — author an effect-only Coins spell in the Spellcrafting Wizard and ask the GM to admit it.
                </p>
              )}

              <div className="cm-section">
                Choice 1 · Reliable Enhancement
                <span className="cm-section-aside">1 Juju · No Coin Flip</span>
              </div>
              <div className="crm-action-row">
                <button type="button" className="crm-action-btn" disabled={true}>
                  Spend 1 Juju — Reliable Enhancement (No Coin Flip)
                </button>
                <span
                  className="crm-action-reason"
                  data-witchdoctor-reliable-eligibility={juju >= 1 ? 'sufficient' : 'insufficient'}
                >
                  {reliableEligibilityReason}
                </span>
                <span className="crm-action-reason" role="status">{COMBAT_GATE_REASON}</span>
              </div>

              <div className="cm-section">
                Choice 2 · Spirit Coin Invocation
                <span className="cm-section-aside">Commit N Juju · Flip N Coins</span>
              </div>
              <div className="crm-status-banner is-muted" role="note">
                <div>
                  <strong>All committed Juju is spent regardless of heads.</strong> Tosses N fair 50/50 coins (reuses <code>random-outcome:v1</code> coin primitive) for a prepared spirit{' '}
                  <span className="crm-provisional-tag">3-spirit loadout provisional · WD-JUJU-3</span>.
                </div>
              </div>

              <div className="cm-row" style={{ '--cm-cols': maxJuju }} role="group" aria-label="Select Juju commitment">
                {Array.from({ length: maxJuju }, (_, idx) => {
                  const n = idx + 1;
                  const selected = effectiveCommitCount === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      className={`cm-btn ${selected ? 'active' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setCommitCount(n)}
                    >
                      {n} Coin{n === 1 ? '' : 's'}
                    </button>
                  );
                })}
              </div>

              {preparedSpiritsList.length > 0 ? (
                canSeePreparedDetails ? (
                  <div className="cm-line" data-witchdoctor-prepared-spirits="visible">
                    Prepared spirits:{' '}
                    {preparedSpiritsList
                      .map((spirit) => (
                        spirit.requiredJuju
                          ? `${spirit.name} (${spirit.requiredJuju} Juju)`
                          : `${spirit.name} (Commit 1–${maxJuju} Juju)`
                      ))
                      .join(', ')}
                  </div>
                ) : (
                  <div className="cm-line" data-witchdoctor-prepared-spirits="sealed">
                    Prepared spirits: {preparedSpiritsList.length} sealed (owner &amp; GM only).
                  </div>
                )
              ) : (
                <div className="cm-line" data-witchdoctor-prepared-spirits="empty">
                  Prepared spirits: None assigned (3-spirit loadout provisional · WD-JUJU-3).
                </div>
              )}

              <div className="crm-action-row">
                <button type="button" className="crm-action-btn" disabled={true}>
                  Commit {effectiveCommitCount} Juju &amp; Flip {effectiveCommitCount} Fair Coin{effectiveCommitCount === 1 ? '' : 's'}
                </button>
                <span
                  className="crm-action-reason"
                  data-witchdoctor-commit-eligibility={juju >= effectiveCommitCount ? 'sufficient' : 'insufficient'}
                >
                  {commitEligibilityReason}
                </span>
                <span className="crm-action-reason" role="status">{COMBAT_GATE_REASON}</span>
              </div>

              <div className="cm-section">
                Offline Juju Calibration
                <span className="cm-section-aside">{canCalibrateOffline ? 'Solo Sheet' : 'Disabled in Room'}</span>
              </div>
              <div className="cm-row" style={{ '--cm-cols': 3 }} role="group" aria-label="Offline Juju calibration">
                <button
                  type="button"
                  className="cm-btn spend"
                  disabled={!canCalibrateOffline || juju <= 0}
                  aria-label="Offline -1 Juju"
                  onClick={() => handleAdjustJuju(-1)}
                >
                  -1
                </button>
                <button
                  type="button"
                  className="cm-btn gain"
                  disabled={!canCalibrateOffline || juju >= maxJuju}
                  aria-label="Offline +1 Juju"
                  onClick={() => handleAdjustJuju(1)}
                >
                  +1
                </button>
                <button
                  type="button"
                  className={`cm-btn ${hasFifthSlot ? 'active' : ''}`}
                  disabled={!canCalibrateOffline}
                  aria-pressed={hasFifthSlot}
                  onClick={handleToggleFifthSlot}
                >
                  5th Slot
                </button>
              </div>
              {!canCalibrateOffline && (
                <span className="crm-action-reason" role="status">
                  {room.isInMultiplayer
                    ? 'Offline calibration is disabled in multiplayer — server Juju awaits WD-JUJU-1..WD-JUJU-4.'
                    : showcase
                      ? 'Rules showcase is read-only.'
                      : 'Owner only — calibration requires character ownership.'}
                </span>
              )}

              {legacyTallow !== null && (
                <div className="crm-status-banner is-muted" role="note" data-witchdoctor-legacy-disclosure="true">
                  Saved legacy <code>bog_tallow</code> count ({legacyTallow}/100) preserved read-only — superseded by Juju (0–4).
                </div>
              )}
            </>
          )}
        </>
      )}
    >
      <div className="crm-shell-head">
        <span className="crm-shell-title">Juju Pool</span>
        <span className={`crm-status-pill ${pillToneClass}`}>
          {room.isHidden ? 'Hidden' : `${juju}/${maxJuju} Juju`}
        </span>
      </div>
      <JujuVesselRowSvg
        juju={juju}
        maxJuju={maxJuju}
        hasFifthSlot={hasFifthSlot}
        isHidden={room.isHidden}
      />
      {!isCompact && !room.isHidden && legacyTallow !== null && (
        <div className="cm-line is-quiet" data-witchdoctor-legacy-summary="true">
          Legacy bog_tallow: {legacyTallow}/100 (read-only · superseded)
        </div>
      )}
    </ClassResourceShell>
  );
}
