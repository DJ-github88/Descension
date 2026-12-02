import React, { useEffect, useMemo, useState } from 'react';
import ClassResourceShell from './ClassResourceShell';
import useCommittedRoomResource from './useCommittedRoomResource';
import useAdmittedClassSpells from './useAdmittedClassSpells';
import { usePlacedEffectStore, refreshPlacedEffects } from '../../services/placedEffectService';
import { routeSpellCast } from '../../services/spellConsequenceService';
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
  washed,
} from './calmBarPalette';

export const INSCRIPTOR_ACCENT = '#1d4ed8';
export const INSCRIPTOR_DEFAULT_SLOTS = 4;
export const INSCRIPTOR_MIN_SLOTS = 4;
export const INSCRIPTOR_MAX_SLOTS = 6;
export const INSCRIPTOR_SLOT_STATES = Object.freeze(['available', 'gear', 'ground', 'expended']);
export const INSCRIPTOR_WITHHELD_REASON = 'Withheld — awaiting INSC-Q1..INSC-Q3';

export const SLOT_META = Object.freeze({
  available: {
    key: 'available',
    label: 'Available',
    shortLabel: 'Avail',
    code: 'A',
    description: 'Etched slate ready for an inscription.',
  },
  gear: {
    key: 'gear',
    label: 'Gear Enchantment',
    shortLabel: 'Gear',
    code: 'G',
    description: 'Bound onto equipment (manual tabletop tracking).',
  },
  ground: {
    key: 'ground',
    label: 'Ground Mark',
    shortLabel: 'Ground',
    code: 'M',
    description: 'Anchored onto terrain or map space.',
  },
  expended: {
    key: 'expended',
    label: 'Expended*',
    shortLabel: 'Exp*',
    code: 'X',
    description: 'Expended (§18:269 proposed) — awaits creator sign-off.',
  },
});

const SLOT_STATE_ALIASES = {
  available: 'available',
  free: 'available',
  open: 'available',
  empty: 'available',
  gear: 'gear',
  gear_enchantment: 'gear',
  'gear-enchantment': 'gear',
  enchantment: 'gear',
  equipment: 'gear',
  ground: 'ground',
  ground_mark: 'ground',
  'ground-mark': 'ground',
  mark: 'ground',
  rune: 'ground',
  map: 'ground',
  expended: 'expended',
  spent: 'expended',
  used: 'expended',
};

const isSlotResourceType = (value) => {
  const slug = String(value || '').trim().toLowerCase();
  return slug === 'inscriptor-slots' || slug === 'inscription-slots';
};

const isLegacyResonanceType = (value) => {
  const slug = String(value || '').trim().toLowerCase();
  return slug === 'runic_resonance' || slug === 'inscriptor-resonance';
};

const normalizeSlotState = (entry) => {
  const raw = (entry && typeof entry === 'object' && !Array.isArray(entry))
    ? (entry.state ?? entry.status ?? entry.kind ?? entry.type)
    : entry;
  const slug = String(raw || '').trim().toLowerCase();
  return SLOT_STATE_ALIASES[slug] || 'available';
};

const clampSlotCount = (value, min = 1, max = INSCRIPTOR_MAX_SLOTS) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return INSCRIPTOR_DEFAULT_SLOTS;
  return Math.max(min, Math.min(max, Math.trunc(num)));
};

/**
 * Extracts a legacy `runic_resonance` numeric value without mutating the source record.
 * Returns null when the input represents canonical `inscriptor-slots` without legacy resonance.
 */
export function extractLegacyRunicResonance(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const explicitLegacy =
    raw.legacyRunicResonance ??
    raw.legacyResonance ??
    raw.runic_resonance ??
    raw.runicResonance;
  if (explicitLegacy !== undefined && explicitLegacy !== null && explicitLegacy !== '') {
    const n = Number(explicitLegacy);
    return Number.isFinite(n) ? n : null;
  }
  if (isLegacyResonanceType(raw.type)) {
    if ('current' in raw && raw.current !== undefined) {
      if (raw.current === null || typeof raw.current === 'boolean' || raw.current === '') return null;
      const n = Number(raw.current);
      return Number.isFinite(n) ? n : null;
    }
    const fallback = raw.resonance ?? raw.value;
    if (fallback !== undefined && fallback !== null && fallback !== '') {
      const n = Number(fallback);
      return Number.isFinite(n) ? n : null;
    }
    return 0;
  }
  if (raw.resonance !== undefined && raw.resonance !== null && raw.resonance !== '') {
    const n = Number(raw.resonance);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function normalizeInscriptionSlots(raw, fallbackCount = INSCRIPTOR_DEFAULT_SLOTS) {
  const obj = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : null;
  const slotArray = Array.isArray(obj?.slots) ? obj.slots : null;
  const rawMax = obj?.maxSlots ?? obj?.slotCount ?? (isSlotResourceType(obj?.type) ? obj?.max : undefined);
  const maxSlots = rawMax !== undefined && rawMax !== null && Number.isFinite(Number(rawMax)) && Number(rawMax) >= 1
    ? clampSlotCount(rawMax, 1, INSCRIPTOR_MAX_SLOTS)
    : (slotArray && slotArray.length > 0
      ? clampSlotCount(slotArray.length, 1, INSCRIPTOR_MAX_SLOTS)
      : clampSlotCount(fallbackCount, 1, INSCRIPTOR_MAX_SLOTS));

  const slots = Array.from({ length: maxSlots }, (_, idx) => (
    slotArray && idx < slotArray.length ? normalizeSlotState(slotArray[idx]) : 'available'
  ));

  const counts = { available: 0, gear: 0, ground: 0, expended: 0 };
  for (const st of slots) {
    counts[st] = (counts[st] || 0) + 1;
  }
  return { slots, maxSlots, counts };
}

const matchesMatchedRef = (placement, matchedRef) => {
  if (!placement?.owner || !matchedRef) return false;
  if (matchedRef.tokenId && placement.owner.tokenId && placement.owner.tokenId === matchedRef.tokenId) {
    return true;
  }
  if (matchedRef.characterId && placement.owner.characterId && placement.owner.characterId === matchedRef.characterId) {
    return true;
  }
  if (matchedRef.instanceId && placement.owner.instanceId && placement.owner.instanceId === matchedRef.instanceId) {
    return true;
  }
  return false;
};

const formatResolvedEffectSummary = (placement) => {
  if (typeof placement?.effectSummary === 'string' && placement.effectSummary.trim()) {
    return placement.effectSummary.trim();
  }
  const cond = placement?.resolvedEffect?.condition;
  if (cond && typeof cond === 'object') {
    if (cond.kind === 'movement') {
      const sign = cond.feet > 0 ? '+' : '−';
      return `${cond.label || 'Movement'} (${sign}${Math.abs(cond.feet)} ft)`;
    }
    if (cond.kind === 'damageReduction') {
      return `${cond.label || 'Flat DR'} (+${cond.amount} DR)`;
    }
    if (cond.kind === 'attribute') {
      const sign = cond.amount > 0 ? '+' : '−';
      return `${cond.label || cond.attribute} (${sign}${Math.abs(cond.amount)})`;
    }
    if (cond.kind === 'stunned') {
      return 'Stunned';
    }
  }
  if (typeof placement?.displayStatus === 'string' && placement.displayStatus.trim()) {
    return placement.displayStatus.trim();
  }
  return placement?.reason || '';
};

const normalizeRoomInscription = (placement, matchedRef) => {
  const isOwnInscription = matchesMatchedRef(placement, matchedRef);
  const state = placement.state || (placement.armed === true ? 'armed' : 'placed');
  const isArmed = state === 'armed' || (placement.armed === true && state !== 'disarmed' && state !== 'consumed');
  const isDisarmed = state === 'disarmed' || Boolean(placement.disarmedReason);
  return {
    placementId: placement.placementId || `${placement.abilityName || 'inscription'}-${placement.location?.position?.x ?? 0}-${placement.location?.position?.y ?? 0}`,
    abilityName: placement.abilityName || 'Inscription',
    radiusFeet: placement.location?.radiusFeet ?? placement.radiusFeet ?? null,
    state,
    isArmed,
    isDisarmed,
    disarmedReason: placement.disarmedReason || (isDisarmed && placement.reason ? placement.reason : null),
    targetRelationship: placement.targetRelationship || placement.targetingRestriction || null,
    effectSummary: formatResolvedEffectSummary(placement),
    isOwnInscription,
    hasOwnerFilter: Boolean(matchedRef && (matchedRef.tokenId || matchedRef.characterId)),
    revealedToViewer: Boolean(placement.revealedToViewer),
  };
};

const nextSlotState = (current) => {
  const idx = INSCRIPTOR_SLOT_STATES.indexOf(current);
  return INSCRIPTOR_SLOT_STATES[(idx + 1) % INSCRIPTOR_SLOT_STATES.length];
};

const renderTabletGlyph = (state, cx, cy, isHidden) => {
  if (isHidden) {
    return (
      <g stroke={MUTED} strokeWidth="1" strokeLinecap="round" opacity="0.65">
        <line x1={cx - 8} y1={cy + 6} x2={cx + 8} y2={cy - 6} />
        <line x1={cx - 8} y1={cy - 2} x2={cx + 2} y2={cy - 9} />
        <line x1={cx - 2} y1={cy + 9} x2={cx + 8} y2={cy + 2} />
      </g>
    );
  }
  if (state === 'gear') {
    const stroke = inked(INSCRIPTOR_ACCENT, 0.35);
    return (
      <g fill="none" stroke={stroke} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        <path d={`M ${cx - 5.5} ${cy - 5} L ${cx + 5.5} ${cy - 5} L ${cx + 5.5} ${cy + 0.5} Q ${cx} ${cy + 7} ${cx} ${cy + 7} Q ${cx} ${cy + 7} ${cx - 5.5} ${cy + 0.5} Z`} />
        <line x1={cx} y1={cy - 4.5} x2={cx} y2={cy + 5.5} strokeWidth="0.9" />
        <line x1={cx - 3.5} y1={cy - 1} x2={cx + 3.5} y2={cy - 1} strokeWidth="0.9" />
      </g>
    );
  }
  if (state === 'ground') {
    const stroke = inked(INSCRIPTOR_ACCENT, 0.15);
    return (
      <g fill="none" stroke={stroke} strokeWidth="1.2" strokeLinecap="round">
        <circle cx={cx} cy={cy} r="5.5" />
        <circle cx={cx} cy={cy} r="2.2" fill={stroke} />
        <line x1={cx} y1={cy - 7.5} x2={cx} y2={cy - 4.5} />
        <line x1={cx} y1={cy + 4.5} x2={cx} y2={cy + 7.5} />
        <line x1={cx - 7.5} y1={cy} x2={cx - 4.5} y2={cy} />
        <line x1={cx + 4.5} y1={cy} x2={cx + 7.5} y2={cy} />
      </g>
    );
  }
  if (state === 'expended') {
    return (
      <g stroke={MUTED} strokeWidth="0.95" strokeLinecap="round" opacity="0.72">
        <line x1={cx - 8} y1={cy + 7} x2={cx + 8} y2={cy - 7} strokeWidth="1.3" />
        <line x1={cx - 8} y1={cy + 1} x2={cx + 2} y2={cy - 7} strokeWidth="0.8" />
        <line x1={cx - 2} y1={cy + 7} x2={cx + 8} y2={cy - 1} strokeWidth="0.8" />
      </g>
    );
  }
  return (
    <g>
      <polygon
        points={`${cx},${cy - 4.5} ${cx + 4.5},${cy} ${cx},${cy + 4.5} ${cx - 4.5},${cy}`}
        fill="none"
        stroke={ETCH}
        strokeWidth="1.1"
      />
      <circle cx={cx} cy={cy} r="1.4" fill={RULE} />
    </g>
  );
};

export default function InscriptorResourceDisplay({
  resource = null,
  classResource = null,
  size = 'normal',
  context = 'hud',
  showcase = false,
  isOwner = false,
  ownerUid = undefined,
  characterId = undefined,
  tokenId = undefined,
  instanceId = undefined,
  onClassResourceUpdate = null,
}) {
  const room = useCommittedRoomResource({
    className: 'Inscriptor',
    resourceTypes: ['inscriptor-slots', 'inscription-slots', 'runic_resonance', 'inscriptor-resonance'],
    isOwner,
    ownerUid,
    characterId,
    tokenId,
    instanceId,
    showcase,
  });

  const inMultiplayerRoom = Boolean(room.isInMultiplayer && !showcase);
  const isHidden = Boolean(inMultiplayerRoom && room.isHidden);

  const { syncIfStale, ownerActorCheck, spells } = useAdmittedClassSpells({
    classId: 'inscriptor',
    isOwner,
    room,
  });

  const placedProjection = usePlacedEffectStore((s) => s?.projection);

  const propSource = (resource && typeof resource === 'object')
    ? resource
    : (classResource && typeof classResource === 'object')
      ? classResource
      : (resource !== null && resource !== undefined ? resource : classResource);

  const effectiveSource = isHidden
    ? null
    : (inMultiplayerRoom && room.committedResource ? room.committedResource : propSource);

  const externalNormalized = useMemo(
    () => normalizeInscriptionSlots(effectiveSource, INSCRIPTOR_DEFAULT_SLOTS),
    [effectiveSource]
  );

  const [offlineOverride, setOfflineOverride] = useState(null);

  const hasExplicitSlotsProp = Boolean(
    effectiveSource &&
    typeof effectiveSource === 'object' &&
    (Array.isArray(effectiveSource.slots) ||
      effectiveSource.maxSlots !== undefined ||
      effectiveSource.slotCount !== undefined ||
      (isSlotResourceType(effectiveSource.type) && effectiveSource.max !== undefined))
  );

  useEffect(() => {
    if (inMultiplayerRoom || hasExplicitSlotsProp) {
      setOfflineOverride(null);
    }
  }, [inMultiplayerRoom, hasExplicitSlotsProp]);

  const activeSlotModel = useMemo(() => {
    if (isHidden) {
      return {
        slots: Array.from({ length: INSCRIPTOR_DEFAULT_SLOTS }, () => 'available'),
        maxSlots: INSCRIPTOR_DEFAULT_SLOTS,
        counts: { available: 0, gear: 0, ground: 0, expended: 0 },
      };
    }
    if (!inMultiplayerRoom && offlineOverride && !hasExplicitSlotsProp) {
      return normalizeInscriptionSlots(offlineOverride, offlineOverride.maxSlots);
    }
    return externalNormalized;
  }, [isHidden, inMultiplayerRoom, offlineOverride, hasExplicitSlotsProp, externalNormalized]);

  const { slots, maxSlots, counts } = activeSlotModel;
  const legacyResonance = isHidden ? null : extractLegacyRunicResonance(effectiveSource);

  const visibleInscriptions = useMemo(() => {
    if (isHidden) return [];
    const list = Array.isArray(placedProjection?.placements) ? placedProjection.placements : [];
    const matched = list
      .filter((p) => p && p.family === 'inscription')
      .map((p) => normalizeRoomInscription(p, room.matchedRef));

    if (room.matchedRef && (room.matchedRef.tokenId || room.matchedRef.characterId)) {
      matched.sort((a, b) => Number(b.isOwnInscription) - Number(a.isOwnInscription));
    }
    return matched;
  }, [isHidden, placedProjection, room.matchedRef]);

  const ownInscriptions = useMemo(
    () => visibleInscriptions.filter((item) => item.isOwnInscription),
    [visibleInscriptions]
  );

  const armedInscriptions = useMemo(() => {
    const ownArmed = ownInscriptions.filter((item) => item.isArmed);
    if (ownArmed.length > 0) return ownArmed;
    return visibleInscriptions.filter((item) => item.isArmed);
  }, [ownInscriptions, visibleInscriptions]);

  const canEditOffline = Boolean(isOwner && !isHidden && (showcase || !room.isInMultiplayer));

  const commitOfflineSlots = (nextSlots, nextMax = nextSlots.length) => {
    if (!canEditOffline) return;
    if (typeof onClassResourceUpdate === 'function') {
      if (nextMax !== maxSlots) {
        onClassResourceUpdate('max', nextMax);
      }
      onClassResourceUpdate('slots', nextSlots);
      onClassResourceUpdate('current', nextSlots.filter((s) => s === 'available').length);
    }
    if (!hasExplicitSlotsProp) {
      setOfflineOverride({ maxSlots: nextMax, slots: nextSlots });
    }
  };

  const handleCycleSlot = (idx) => {
    if (!canEditOffline) return;
    const nextSlots = slots.map((st, i) => (i === idx ? nextSlotState(st) : st));
    commitOfflineSlots(nextSlots, maxSlots);
  };

  const handleSetMaxSlots = (nextMax) => {
    if (!canEditOffline) return;
    const clamped = clampSlotCount(nextMax, INSCRIPTOR_MIN_SLOTS, INSCRIPTOR_MAX_SLOTS);
    const nextSlots = Array.from({ length: clamped }, (_, idx) => slots[idx] || 'available');
    commitOfflineSlots(nextSlots, clamped);
  };

  const svgWidth = 256;
  const svgHeight = 46;
  const frame = pageFrame(svgWidth, svgHeight);
  const innerLeft = 10;
  const innerWidth = svgWidth - 20;
  const gap = 5;
  const tabletWidth = Math.min(44, (innerWidth - gap * (slots.length - 1)) / slots.length);
  const totalRowWidth = slots.length * tabletWidth + (slots.length - 1) * gap;
  const startX = (svgWidth - totalRowWidth) / 2;

  const baseSlotSummary = `Inscription Slots: ${counts.available}/${slots.length} Available (${counts.gear} Gear Enchantment, ${counts.ground} Ground Mark, ${counts.expended} Expended*)`;
  const svgAriaLabel = isHidden
    ? 'Inscription Slots: Concealed'
    : [
        baseSlotSummary,
        armedInscriptions.length > 0 ? `${armedInscriptions.length} Armed on map` : null,
        legacyResonance !== null ? `Legacy Runic Resonance: ${legacyResonance}/10` : null,
      ]
        .filter(Boolean)
        .join(' · ');

  const svgDesc = isHidden
    ? 'Actor is hidden from players; inscription slots and room marks are concealed.'
    : `${counts.available} available, ${counts.gear} gear enchantment, ${counts.ground} ground mark, ${counts.expended} proposed expended (§18:269) across ${slots.length} etched slate tablets.`;

  const tipStatus = isHidden
    ? [
        'Hidden actor — Inscription Slots are concealed.',
        'Visible only to the owner and GM.',
      ]
    : [
        `${counts.available} Available · ${counts.gear} Gear Enchantment · ${counts.ground} Ground Mark · ${counts.expended} Expended* (§18:269)`,
        armedInscriptions.length > 0
          ? {
              text: `${armedInscriptions.length} armed room inscription${armedInscriptions.length === 1 ? '' : 's'} (placed-effect:v1).`,
              tone: 'good',
            }
          : 'No armed room inscriptions on the map.',
        ...(legacyResonance !== null
          ? [`Legacy Runic Resonance: ${legacyResonance}/10 (read-only).`]
          : []),
      ];

  const shellStateLabel = isHidden
    ? 'Concealed'
    : `${counts.available}/${slots.length} Avail`;

  const shellStateTone = isHidden
    ? 'neutral'
    : armedInscriptions.length > 0
      ? 'good'
      : counts.available === 0
        ? 'warn'
        : 'neutral';

  return (
    <ClassResourceShell
      className="inscriptor-resource-display"
      menuClassName="inscriptor-menu-container"
      tooltipClassName="inscriptor-tooltip"
      size={size}
      context={context}
      isOwner={isOwner}
      showcase={showcase}
      ariaLabel={isHidden ? 'Inscription Slots Concealed' : 'Inscriptor Inscription Slots'}
      infoAriaLabel="Inscriptor Inscription Slots info"
      icon={isHidden ? 'fas fa-eye-slash' : 'fas fa-scroll'}
      tint={INSCRIPTOR_ACCENT}
      accentDeep={inked(INSCRIPTOR_ACCENT, 0.36)}
      accentWash={washed(INSCRIPTOR_ACCENT, 0.18)}
      title="Inscription Slots"
      subtitle={isHidden ? 'Inscriptor · Concealed' : 'Inscriptor · Lithic Syntax'}
      state={shellStateLabel}
      stateTone={shellStateTone}
      mechanic={
        isHidden
          ? 'Inscription slots and room marks are hidden for concealed tokens.'
          : 'Finite etched slate slots track Available, Gear Enchantment, Ground Mark, and proposed Expended* (§18:269) states. Armed room inscriptions run under placed-effect:v1.'
      }
      status={tipStatus}
      usage={
        canEditOffline
          ? 'Click bar or Enter for menu · Cycle slots offline · ? toggles tip'
          : 'Click bar or Enter to inspect room inscriptions & admitted spells · ? toggles tip'
      }
      menuEyebrow={isHidden ? 'Inscriptor · Concealed' : 'Inscriptor · Lithic Slate'}
      menuTitle="Inscription Slots"
      menuSubtitle={
        isHidden
          ? 'Hidden from players'
          : `${counts.available}/${slots.length} Available · ${armedInscriptions.length} Armed on Map`
      }
      menuSeal={isHidden ? '?' : `${counts.available}/${slots.length}`}
      menuWidth={356}
      dataAttributes={{
        'data-inscriptor-slots': isHidden ? 'hidden' : `${counts.available}/${slots.length}`,
        'data-inscriptor-armed': isHidden ? 'hidden' : String(armedInscriptions.length),
        ...(isHidden ? { 'data-inscriptor-hidden': 'true' } : {}),
        ...(legacyResonance !== null ? { 'data-inscriptor-legacy-resonance': String(legacyResonance) } : {}),
      }}
      onToggleMenu={(open) => {
        if (open) {
          syncIfStale();
        }
      }}
      renderMenuContent={({ closeMenu }) => {
        if (isHidden) {
          return (
            <div className="crm-status-banner is-warn" role="status">
              Token is hidden from players — Inscription Slots and room inscriptions are concealed.
            </div>
          );
        }

        return (
          <>
            {legacyResonance !== null && (
              <div
                className="crm-status-banner is-muted"
                role="note"
                data-inscriptor-legacy-notice="true"
              >
                Legacy Runic Resonance ({legacyResonance}/10) preserved read-only without mutation.
              </div>
            )}

            <div className="cm-section">
              Armed Room Inscriptions
              <span className="cm-section-aside">placed-effect:v1</span>
            </div>
            <div className="crm-action-row" data-inscriptor-placed-section="true">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="cm-line">
                  {visibleInscriptions.length > 0
                    ? `${visibleInscriptions.length} visible (${armedInscriptions.length} armed)`
                    : 'No room inscriptions visible'}
                </span>
                <button
                  type="button"
                  className="crm-action-btn"
                  onClick={() => refreshPlacedEffects()}
                >
                  Refresh
                </button>
              </div>
              {visibleInscriptions.length > 0 ? (
                visibleInscriptions.map((item) => (
                  <div
                    key={item.placementId}
                    className={`crm-status-banner ${item.isArmed ? 'is-good' : 'is-muted'}`}
                    data-inscriptor-placement={item.placementId}
                  >
                    <div style={{ display: 'grid', gap: 2, width: '100%' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{item.abilityName}</strong>
                        <span className={`crm-status-pill ${item.isArmed ? 'is-good' : 'is-muted'}`}>
                          {item.isArmed ? 'Armed' : item.isDisarmed ? 'Disarmed' : item.state}
                        </span>
                      </div>
                      <div className="cm-line">
                        {item.radiusFeet !== null ? `${item.radiusFeet} ft radius` : 'Radius unset'}
                        {item.targetRelationship ? ` · Target: ${item.targetRelationship}` : ''}
                        {item.hasOwnerFilter && (
                          <span>
                            {item.isOwnInscription ? ' · Owner match' : ' · Revealed room inscription'}
                          </span>
                        )}
                      </div>
                      {item.disarmedReason && (
                        <div className="cm-line is-warn">
                          Disarmed reason: {item.disarmedReason}
                        </div>
                      )}
                      {item.effectSummary && (
                        <div className="cm-line is-quiet">{item.effectSummary}</div>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <p className="cm-line is-quiet">
                  GM map placements with family &ldquo;inscription&rdquo; appear here once placed or revealed.
                </p>
              )}
            </div>

            <div className="cm-section">
              Admitted Inscriptor Spells
              <span className="cm-section-aside">AP/Mana · Room Admitted</span>
            </div>
            <div className="crm-action-row" data-inscriptor-spells-section="true">
              {spells.length > 0 ? (
                spells.map((spell) => (
                  <div key={spell.id} className="crm-action-row" data-inscriptor-admitted-spell={spell.id}>
                    <button
                      type="button"
                      className={`crm-action-btn ${spell.eligible ? 'is-ready' : ''}`}
                      disabled={!spell.eligible}
                      onClick={() => {
                        if (!spell.eligible) return;
                        const routed = routeSpellCast({ id: spell.id }, { producer: 'inscriptor-hud' });
                        if (routed !== false) closeMenu();
                      }}
                    >
                      Cast {spell.name}
                    </button>
                    <p className="cm-line">
                      v{spell.defVersion} · {spell.price?.ap || 0} AP · {spell.price?.mana || 0} Mana
                      {spell.capabilityId ? ` · ${spell.capabilityId}` : ''}
                    </p>
                    {spell.summary && <p className="cm-line is-quiet">{spell.summary}</p>}
                    {!spell.eligible && spell.blocker && (
                      <span className="crm-action-reason" role="status">{spell.blocker}</span>
                    )}
                  </div>
                ))
              ) : (
                <p className="cm-line is-quiet">
                  {inMultiplayerRoom && isOwner && !ownerActorCheck.hasBoundSource
                    ? 'Bind token in room to cast admitted Inscriptor spells.'
                    : 'No Inscriptor spells admitted in this room yet — author an AP/Mana spell in the Spellcrafting Wizard and ask the GM to admit it.'}
                </p>
              )}
            </div>

            <div className="cm-section">
              Offline Inscription Slot Tracker
              <span className="cm-section-aside">Expended* §18:269</span>
            </div>
            <div className="crm-action-row" data-inscriptor-offline-tracker="true">
              <div className="crm-action-row is-inline" role="group" aria-label="Configure max inscription slots">
                <span className="cm-line">Max slots:</span>
                {[4, 5, 6].map((countOpt) => (
                  <button
                    key={countOpt}
                    type="button"
                    className={`crm-action-btn ${slots.length === countOpt ? 'is-primary' : ''}`}
                    disabled={!canEditOffline}
                    aria-pressed={slots.length === countOpt}
                    onClick={() => handleSetMaxSlots(countOpt)}
                  >
                    {countOpt}
                  </button>
                ))}
              </div>
              <div className="crm-slot-grid" role="group" aria-label="Cycle inscription slot states">
                {slots.map((st, idx) => {
                  const meta = SLOT_META[st] || SLOT_META.available;
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`crm-card-slot ${st === 'available' ? 'is-empty' : st === 'expended' ? 'is-spent' : 'is-active'}`}
                      disabled={!canEditOffline}
                      aria-label={`Slot ${idx + 1}: ${meta.label} — cycle state`}
                      onClick={() => handleCycleSlot(idx)}
                    >
                      <span>#{idx + 1}</span>
                      <span>{meta.label}</span>
                    </button>
                  );
                })}
              </div>
              {!canEditOffline && (
                <span className="crm-action-reason" role="status">
                  {!isOwner ? `Owner only · ${INSCRIPTOR_WITHHELD_REASON}` : INSCRIPTOR_WITHHELD_REASON}
                </span>
              )}
            </div>

            <div className="cm-section">
              Withheld Automation
              <span className="cm-section-aside">INSC-Q1..INSC-Q3</span>
            </div>
            <div className="crm-action-row" data-inscriptor-withheld-section="true">
              <button type="button" className="crm-action-btn" disabled aria-disabled="true">
                Automated Slot Payment
              </button>
              <button type="button" className="crm-action-btn" disabled aria-disabled="true">
                Free Movement-Drop Inscription
              </button>
              <button type="button" className="crm-action-btn" disabled aria-disabled="true">
                Geometric Formation Detonation
              </button>
              <span className="crm-action-reason" role="status">
                {INSCRIPTOR_WITHHELD_REASON}
              </span>
            </div>
          </>
        );
      }}
    >
      <div className="crm-shell-head">
        <span className="crm-shell-title">
          {isHidden ? 'Inscription Slots · Concealed' : 'Inscription Slots'}
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {!isHidden && armedInscriptions.length > 0 && (
            <span className="crm-status-pill is-good" data-inscriptor-armed-badge="true">
              {armedInscriptions.length} Armed
            </span>
          )}
          <span className={`crm-status-pill ${isHidden ? 'is-muted' : counts.available > 0 ? 'is-good' : 'is-warn'}`}>
            {isHidden ? 'Concealed' : `${counts.available}/${slots.length} Avail`}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        preserveAspectRatio="xMidYMid meet"
        xmlns="http://www.w3.org/2000/svg"
        style={{ display: 'block', width: '100%', height: 'auto' }}
        role="img"
        aria-label={svgAriaLabel}
      >
        <title>{svgAriaLabel}</title>
        <desc>{svgDesc}</desc>
        <rect
          x={frame.outer.x}
          y={frame.outer.y}
          width={frame.outer.width}
          height={frame.outer.height}
          rx={frame.outer.rx}
          fill={PAGE}
          stroke={!isHidden && armedInscriptions.length > 0 ? inked(INSCRIPTOR_ACCENT, 0.25) : RULE}
          strokeWidth={!isHidden && armedInscriptions.length > 0 ? '1.2' : '1'}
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
          opacity="0.55"
        />

        {slots.map((st, idx) => {
          const tx = startX + idx * (tabletWidth + gap);
          const ty = 8;
          const tw = tabletWidth;
          const th = 30;
          const cx = tx + tw / 2;
          const cy = ty + 13;
          const meta = SLOT_META[st] || SLOT_META.available;

          const fill = isHidden
            ? PAPER
            : st === 'ground'
              ? washed(INSCRIPTOR_ACCENT, 0.36)
              : st === 'gear'
                ? washed(INSCRIPTOR_ACCENT, 0.2)
                : st === 'expended'
                  ? PAGE
                  : PAPER;

          const stroke = isHidden
            ? RULE
            : st === 'ground'
              ? inked(INSCRIPTOR_ACCENT, 0.15)
              : st === 'gear'
                ? inked(INSCRIPTOR_ACCENT, 0.35)
                : st === 'expended'
                  ? ETCH
                  : RULE;

          const dashed = isHidden || st === 'expended';

          return (
            <g
              key={idx}
              className={`inscriptor-slot-tablet is-${isHidden ? 'hidden' : st}`}
              data-slot-index={idx}
              data-slot-state={isHidden ? 'hidden' : st}
            >
              <title>{isHidden ? `Slot ${idx + 1}: Concealed` : `Slot ${idx + 1}: ${meta.label}`}</title>
              <rect
                x={tx}
                y={ty}
                width={tw}
                height={th}
                rx="2.5"
                fill={fill}
                stroke={stroke}
                strokeWidth={st === 'ground' && !isHidden ? '1.3' : '1'}
                strokeDasharray={dashed ? '2.4 1.8' : undefined}
              />
              {renderTabletGlyph(st, cx, cy, isHidden)}
              <text
                x={cx}
                y={ty + th - 3.5}
                fontSize="6.5"
                fontWeight="700"
                textAnchor="middle"
                fill={isHidden ? MUTED : st === 'available' ? MUTED : st === 'expended' ? BRICK : INK}
                fontFamily="serif"
              >
                {isHidden ? `${idx + 1}?` : `${idx + 1}·${meta.code}`}
              </text>
            </g>
          );
        })}
      </svg>
    </ClassResourceShell>
  );
}
