import React, { useEffect, useMemo, useState } from 'react';
import ClassResourceShell from './ClassResourceShell';
import useCommittedRoomResource from './useCommittedRoomResource';
import useAdmittedClassSpells from './useAdmittedClassSpells';
import { usePlacedEffectStore, refreshPlacedEffects } from '../../services/placedEffectService';
import { routeSpellCast } from '../../services/spellConsequenceService';
import {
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

export const TOTEMIST_ACCENT = '#d97706'; // Terracotta Amber
export const TOTEMIST_WITHHELD_REASON = 'Withheld — awaiting TOT-Q1..TOT-Q3';
export const AWAKENING_DIE_STEPS = Object.freeze(['d4', 'd6', 'd8', 'd10', 'd12']);

export const DIE_SHAPE_META = Object.freeze({
  d4: { die: 'd4', shape: 'triangle', sides: 4, label: 'd4 (Triangle)' },
  d6: { die: 'd6', shape: 'square', sides: 6, label: 'd6 (Square)' },
  d8: { die: 'd8', shape: 'diamond', sides: 8, label: 'd8 (Diamond)' },
  d10: { die: 'd10', shape: 'kite', sides: 10, label: 'd10 (Kite)' },
  d12: { die: 'd12', shape: 'pentagon', sides: 12, label: 'd12 (Pentagon)' },
});

export const DEFAULT_TOTEM_VESSELS = Object.freeze([
  Object.freeze({ id: 'hearth', name: 'Hearth', die: 'd4', state: 'dormant' }),
  Object.freeze({ id: 'earth', name: 'Earth', die: 'd4', state: 'dormant' }),
  Object.freeze({ id: 'storm', name: 'Storm', die: 'd4', state: 'dormant' }),
]);

const RESOURCE_TYPES = Object.freeze([
  'totemist-vessels',
  'totem-vessels',
  'totemic_attunement',
  'totemist-attunement',
]);

const isLegacyAttunementType = (value) => {
  const slug = String(value || '').trim().toLowerCase();
  return slug === 'totemic_attunement' || slug === 'totemist-attunement';
};

const isVesselResourceType = (value) => {
  const slug = String(value || '').trim().toLowerCase();
  return slug === 'totemist-vessels' || slug === 'totem-vessels';
};

const normalizeDieSize = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const candidate = `d${Math.trunc(value)}`;
    return AWAKENING_DIE_STEPS.includes(candidate) ? candidate : 'd4';
  }
  const slug = String(value || '').trim().toLowerCase();
  if (AWAKENING_DIE_STEPS.includes(slug)) return slug;
  const numeric = Number(slug.replace(/^d/, ''));
  if (Number.isFinite(numeric)) {
    const candidate = `d${Math.trunc(numeric)}`;
    if (AWAKENING_DIE_STEPS.includes(candidate)) return candidate;
  }
  return 'd4';
};

const normalizeVesselState = (entry) => {
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const rawState = String(entry.state ?? entry.status ?? '').trim().toLowerCase();
    if (rawState === 'awake' || rawState === 'awakened' || rawState === 'active') return 'awake';
    if (rawState === 'dormant' || rawState === 'inactive' || rawState === 'unawakened') return 'dormant';
    if (typeof entry.awake === 'boolean') return entry.awake ? 'awake' : 'dormant';
    if (typeof entry.active === 'boolean') return entry.active ? 'awake' : 'dormant';
    return 'dormant';
  }
  const raw = String(entry || '').trim().toLowerCase();
  return raw === 'awake' || raw === 'awakened' || raw === 'active' ? 'awake' : 'dormant';
};

const cloneDefaultVessels = () =>
  DEFAULT_TOTEM_VESSELS.map((vessel) => ({
    id: vessel.id,
    name: vessel.name,
    die: vessel.die,
    state: vessel.state,
  }));

/**
 * Extracts legacy `totemic_attunement` / `attunement` / `activePylons` metadata read-only
 * without converting or mutating the source record.
 */
export function extractLegacyTotemicAttunement(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return {
      attunement: Math.max(0, Math.trunc(raw)),
      maxAttunement: 10,
      activePylons: null,
      maxPylons: 3,
    };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  if (raw.legacyTotemicAttunement && typeof raw.legacyTotemicAttunement === 'object') {
    const nested = extractLegacyTotemicAttunement({
      type: 'totemic_attunement',
      ...raw.legacyTotemicAttunement,
    });
    if (nested) return nested;
  }

  const isLegacyType = isLegacyAttunementType(raw.type);
  const rawAttunement =
    raw.legacyAttunement ??
    raw.totemic_attunement ??
    raw.totemicAttunement ??
    raw.attunement ??
    (isLegacyType ? (raw.current ?? raw.value) : undefined);
  const rawPylons = raw.legacyPylons ?? raw.activePylons ?? raw.pylons;

  const hasAttunement =
    rawAttunement !== undefined &&
    rawAttunement !== null &&
    typeof rawAttunement !== 'boolean' &&
    rawAttunement !== '' &&
    Number.isFinite(Number(rawAttunement));
  const hasPylons =
    rawPylons !== undefined &&
    rawPylons !== null &&
    typeof rawPylons !== 'boolean' &&
    rawPylons !== '' &&
    Number.isFinite(Number(rawPylons));

  if (!isLegacyType && !hasAttunement && !hasPylons) {
    return null;
  }

  const maxAttunement =
    Number.isFinite(Number(raw.maxAttunement)) && Number(raw.maxAttunement) > 0
      ? Math.trunc(Number(raw.maxAttunement))
      : (isLegacyType && Number.isFinite(Number(raw.max)) && Number(raw.max) > 0
        ? Math.trunc(Number(raw.max))
        : 10);
  const maxPylons =
    Number.isFinite(Number(raw.maxPylons)) && Number(raw.maxPylons) > 0
      ? Math.trunc(Number(raw.maxPylons))
      : 3;

  return {
    attunement: hasAttunement ? Math.max(0, Math.trunc(Number(rawAttunement))) : 0,
    maxAttunement,
    activePylons: hasPylons ? Math.max(0, Math.trunc(Number(rawPylons))) : (isLegacyType ? 0 : null),
    maxPylons,
  };
}

/**
 * Normalizes canonical Totem Vessels (`d4 -> d6 -> d8 -> d10 -> d12`, Dormant vs Awake).
 * Legacy `totemic_attunement` inputs without explicit `vessels` always render canonical
 * default vessels (`Hearth`, `Earth`, `Storm` at `d4` Dormant) without converting legacy numbers.
 */
export function normalizeTotemVessels(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const rawVessels = obj?.vessels;

  let entries = null;
  if (Array.isArray(rawVessels) && rawVessels.length > 0) {
    entries = rawVessels.slice(0, 4);
  } else if (rawVessels && typeof rawVessels === 'object' && !Array.isArray(rawVessels)) {
    const mapped = DEFAULT_TOTEM_VESSELS.map((def) => {
      const match = rawVessels[def.id] || rawVessels[def.name] || rawVessels[def.name.toLowerCase()];
      return match && typeof match === 'object'
        ? { id: def.id, name: def.name, ...match }
        : { ...def };
    });
    entries = mapped;
  }

  const vessels = (entries || cloneDefaultVessels()).map((entry, idx) => {
    const fallback = DEFAULT_TOTEM_VESSELS[idx] || {
      id: `vessel-${idx + 1}`,
      name: `Vessel ${idx + 1}`,
      die: 'd4',
      state: 'dormant',
    };
    if (!entry || typeof entry !== 'object') {
      return {
        id: fallback.id,
        name: fallback.name,
        die: normalizeDieSize(entry),
        state: normalizeVesselState(entry),
      };
    }
    const rawId = String(entry.id ?? entry.key ?? entry.slug ?? fallback.id).trim();
    const rawName = String(entry.name ?? entry.label ?? fallback.name).trim();
    return {
      id: rawId || fallback.id,
      name: rawName || fallback.name,
      die: normalizeDieSize(entry.die ?? entry.awakeningDie ?? entry.dieSize ?? entry.size ?? entry.sides ?? fallback.die),
      state: normalizeVesselState(entry),
    };
  });

  const awakeCount = vessels.filter((v) => v.state === 'awake').length;
  return {
    vessels,
    awakeCount,
    dormantCount: vessels.length - awakeCount,
  };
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
    if (cond.kind === 'damageReduction') {
      return `${cond.label || 'Flat DR'} (+${cond.amount} DR)`;
    }
    if (cond.kind === 'movement') {
      const sign = cond.feet > 0 ? '+' : '−';
      return `${cond.label || 'Movement'} (${sign}${Math.abs(cond.feet)} ft)`;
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

const normalizeRoomTotem = (placement, matchedRef) => {
  const isOwnTotem = matchesMatchedRef(placement, matchedRef);
  const state = placement.state || (placement.armed === true ? 'armed' : 'placed');
  const isArmed = state === 'armed' || (placement.armed === true && state !== 'disarmed' && state !== 'consumed');
  const isDisarmed = state === 'disarmed' || Boolean(placement.disarmedReason);
  return {
    placementId: placement.placementId || `${placement.abilityName || 'totem'}-${placement.location?.position?.x ?? 0}-${placement.location?.position?.y ?? 0}`,
    abilityName: placement.abilityName || 'Totem',
    radiusFeet: placement.location?.radiusFeet ?? placement.radiusFeet ?? null,
    state,
    isArmed,
    isDisarmed,
    disarmedReason: placement.disarmedReason || (isDisarmed && placement.reason ? placement.reason : null),
    targetRelationship: placement.targetRelationship || placement.targetingRestriction || null,
    effectSummary: formatResolvedEffectSummary(placement),
    isOwnTotem,
    hasOwnerFilter: Boolean(matchedRef && (matchedRef.tokenId || matchedRef.characterId || matchedRef.instanceId)),
    revealedToViewer: Boolean(placement.revealedToViewer),
  };
};

const formatLegacyText = (legacy) => {
  if (!legacy) return '';
  if (legacy.activePylons !== null) {
    return `${legacy.attunement}/${legacy.maxAttunement} Attunement · ${legacy.activePylons}/${legacy.maxPylons} Pylons`;
  }
  return `${legacy.attunement}/${legacy.maxAttunement} Attunement`;
};

const diePolygonPoints = (die, cx, cy) => {
  switch (die) {
    case 'd4':
      return `${cx},${cy - 7} ${cx + 6.5},${cy + 5.5} ${cx - 6.5},${cy + 5.5}`;
    case 'd6':
      return `${cx - 5.5},${cy - 5.5} ${cx + 5.5},${cy - 5.5} ${cx + 5.5},${cy + 5.5} ${cx - 5.5},${cy + 5.5}`;
    case 'd8':
      return `${cx},${cy - 7.5} ${cx + 6.5},${cy} ${cx},${cy + 7.5} ${cx - 6.5},${cy}`;
    case 'd10':
      return `${cx},${cy - 8} ${cx + 6.5},${cy - 2} ${cx},${cy + 8} ${cx - 6.5},${cy - 2}`;
    case 'd12':
      return `${cx},${cy - 7} ${cx + 6.7},${cy - 2.2} ${cx + 4.1},${cy + 5.7} ${cx - 4.1},${cy + 5.7} ${cx - 6.7},${cy - 2.2}`;
    default:
      return `${cx},${cy - 7} ${cx + 6.5},${cy + 5.5} ${cx - 6.5},${cy + 5.5}`;
  }
};

const TotemistAuthoredSyncEffect = ({ enabled, roomId, syncFn }) => {
  useEffect(() => {
    if (enabled && roomId) {
      syncFn();
    }
  }, [enabled, roomId, syncFn]);
  return null;
};

/**
 * Calm non-geometric HUD, ClassTip tooltip, and portal menu for Totemist Totem Vessels.
 * Renders independent vessel monoliths paired with polyhedral die silhouettes (d4..d12),
 * live placed-effect:v1 room totems (`family === 'totem'`), room-admitted Totemist spells,
 * and read-only legacy `totemic_attunement` preservation.
 */
export default function TotemistResourceDisplay({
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
    className: 'Totemist',
    resourceTypes: RESOURCE_TYPES,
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
    classId: 'totemist',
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
    : (inMultiplayerRoom && room.committedResource
      ? room.committedResource
      : (propSource ?? (isOwner ? room.storeClassResource : null)));

  const externalNormalized = useMemo(
    () => normalizeTotemVessels(effectiveSource),
    [effectiveSource]
  );

  const externalVesselsSignature = useMemo(
    () => externalNormalized.vessels.map((v) => `${v.id}:${v.name}:${v.die}:${v.state}`).join('|'),
    [externalNormalized]
  );

  const [offlineVessels, setOfflineVessels] = useState(null);
  const [selectedVesselIdx, setSelectedVesselIdx] = useState(0);

  useEffect(() => {
    setOfflineVessels(null);
  }, [externalVesselsSignature, inMultiplayerRoom]);

  const activeModel = useMemo(() => {
    if (isHidden) {
      return {
        vessels: cloneDefaultVessels(),
        awakeCount: 0,
        dormantCount: DEFAULT_TOTEM_VESSELS.length,
      };
    }
    if (!inMultiplayerRoom && offlineVessels) {
      return normalizeTotemVessels({ vessels: offlineVessels });
    }
    return externalNormalized;
  }, [isHidden, inMultiplayerRoom, offlineVessels, externalNormalized]);

  const { vessels, awakeCount } = activeModel;
  const clampedIdx = Math.max(0, Math.min(vessels.length - 1, selectedVesselIdx));
  const selectedVessel = vessels[clampedIdx] || vessels[0];

  const legacyAttunement = useMemo(() => {
    if (isHidden) return null;
    return extractLegacyTotemicAttunement(effectiveSource) ?? extractLegacyTotemicAttunement(propSource);
  }, [isHidden, effectiveSource, propSource]);

  const visibleTotems = useMemo(() => {
    if (isHidden) return [];
    const list = Array.isArray(placedProjection?.placements) ? placedProjection.placements : [];
    const matched = list
      .filter((p) => p && p.family === 'totem')
      .map((p) => normalizeRoomTotem(p, room.matchedRef));

    if (room.matchedRef && (room.matchedRef.tokenId || room.matchedRef.characterId || room.matchedRef.instanceId)) {
      matched.sort((a, b) => Number(b.isOwnTotem) - Number(a.isOwnTotem));
    }
    return matched;
  }, [isHidden, placedProjection, room.matchedRef]);

  const ownTotems = useMemo(
    () => visibleTotems.filter((item) => item.isOwnTotem),
    [visibleTotems]
  );

  const armedTotems = useMemo(() => {
    const ownArmed = ownTotems.filter((item) => item.isArmed);
    if (ownArmed.length > 0) return ownArmed;
    return visibleTotems.filter((item) => item.isArmed);
  }, [ownTotems, visibleTotems]);

  const canEditOffline = Boolean(isOwner && !isHidden && (showcase || !room.isInMultiplayer));

  const commitOfflineVessels = (nextVessels) => {
    if (!canEditOffline) return;
    setOfflineVessels(nextVessels);
    if (typeof onClassResourceUpdate === 'function') {
      onClassResourceUpdate('vessels', nextVessels);
      if (isVesselResourceType(effectiveSource?.type)) {
        onClassResourceUpdate('current', nextVessels.filter((v) => v.state === 'awake').length);
      }
    }
  };

  const handleStepVesselDie = (idx, delta) => {
    if (!canEditOffline) return;
    setSelectedVesselIdx(idx);
    const nextVessels = vessels.map((vessel, i) => {
      if (i !== idx) return vessel;
      const curIdx = AWAKENING_DIE_STEPS.indexOf(vessel.die);
      const nextIdx = Math.max(0, Math.min(AWAKENING_DIE_STEPS.length - 1, (curIdx >= 0 ? curIdx : 0) + delta));
      return { ...vessel, die: AWAKENING_DIE_STEPS[nextIdx] };
    });
    commitOfflineVessels(nextVessels);
  };

  const handleToggleVesselState = (idx) => {
    if (!canEditOffline) return;
    const nextVessels = vessels.map((vessel, i) => {
      if (i !== idx) return vessel;
      return { ...vessel, state: vessel.state === 'awake' ? 'dormant' : 'awake' };
    });
    commitOfflineVessels(nextVessels);
  };

  const svgWidth = 264;
  const svgHeight = 54;
  const frame = pageFrame(svgWidth, svgHeight);
  const innerLeft = 10;
  const innerWidth = svgWidth - 20;
  const gap = 8;
  const slotWidth = (innerWidth - gap * (vessels.length - 1)) / vessels.length;

  const vesselsSummary = vessels
    .map((v) => `${v.name} ${v.die} ${v.state === 'awake' ? 'Awake' : 'Dormant'}`)
    .join(', ');
  const legacySummaryText = formatLegacyText(legacyAttunement);

  const svgAriaLabel = isHidden
    ? 'Totem Vessels: Concealed'
    : [
        `Totem Vessels: ${vesselsSummary}`,
        armedTotems.length > 0 ? `${armedTotems.length} Armed on map` : null,
        legacyAttunement ? `Legacy Totemic Attunement: ${legacySummaryText} (read-only)` : null,
      ]
        .filter(Boolean)
        .join(' · ');

  const svgDesc = isHidden
    ? 'Actor is hidden from players; Totem Vessels and placed room totems are concealed.'
    : `Independent non-geometric Totem Vessels (${vesselsSummary}) with Awakening Die progression d4 to d12.`;

  const tipStatus = isHidden
    ? [
        'Hidden actor — Totem Vessels are concealed.',
        'Visible only to the owner and GM.',
      ]
    : [
        vessels.map((v) => `${v.name}: ${v.die} (${v.state === 'awake' ? 'Awake' : 'Dormant'})`).join(' · '),
        armedTotems.length > 0
          ? {
              text: `${armedTotems.length} armed room totem${armedTotems.length === 1 ? '' : 's'} (placed-effect:v1).`,
              tone: 'good',
            }
          : 'No armed room totems on the map.',
        ...(legacyAttunement
          ? [`Legacy Totemic Attunement: ${legacySummaryText} (read-only).`]
          : []),
      ];

  const shellStateLabel = isHidden
    ? 'Concealed'
    : `${awakeCount}/${vessels.length} Awake`;

  const shellStateTone = isHidden
    ? 'neutral'
    : armedTotems.length > 0 || awakeCount > 0
      ? 'good'
      : 'neutral';

  return (
    <ClassResourceShell
      className="totemist-resource-display"
      menuClassName="totemist-menu-container"
      tooltipClassName="totemist-tooltip"
      size={size}
      context={context}
      isOwner={isOwner}
      showcase={showcase}
      ariaLabel={isHidden ? 'Totem Vessels Concealed' : 'Totemist Totem Vessels'}
      infoAriaLabel="Totemist Totem Vessels info"
      icon={isHidden ? 'fas fa-eye-slash' : 'fas fa-monument'}
      tint={TOTEMIST_ACCENT}
      accentDeep={inked(TOTEMIST_ACCENT, 0.36)}
      accentWash={washed(TOTEMIST_ACCENT, 0.18)}
      title="Totem Vessels"
      subtitle={isHidden ? 'Totemist · Concealed' : 'Totemist · Non-Geometric Monoliths'}
      state={shellStateLabel}
      stateTone={shellStateTone}
      mechanic={
        isHidden
          ? 'Totem Vessels and room totems are hidden for concealed tokens.'
          : 'Independent non-geometric Totem Vessels advance an Awakening Die (d4 -> d6 -> d8 -> d10 -> d12) between Dormant and Awake states. Armed room totems run under placed-effect:v1.'
      }
      status={tipStatus}
      usage={
        canEditOffline
          ? 'Click bar or Enter for menu · Adjust Awakening Dice offline · ? toggles tip'
          : 'Click bar or Enter to inspect room totems & admitted spells · ? toggles tip'
      }
      menuEyebrow={isHidden ? 'Totemist · Concealed' : 'Totemist · Awakening Monoliths'}
      menuTitle="Totem Vessels"
      menuSubtitle={
        isHidden
          ? 'Hidden from players'
          : `${awakeCount}/${vessels.length} Awake · ${armedTotems.length} Armed on Map`
      }
      menuSeal={isHidden ? '?' : `${awakeCount}/${vessels.length}`}
      menuWidth={356}
      dataAttributes={{
        'data-non-geometric': 'true',
        'data-totemist-vessels': isHidden ? 'hidden' : `${awakeCount}/${vessels.length}`,
        'data-totemist-armed': isHidden ? 'hidden' : String(armedTotems.length),
        ...(isHidden ? { 'data-totemist-hidden': 'true' } : {}),
        ...(legacyAttunement !== null ? { 'data-totemist-legacy-attunement': String(legacyAttunement.attunement) } : {}),
      }}
      renderMenuContent={({ closeMenu }) => (
        <>
          <TotemistAuthoredSyncEffect
            enabled={Boolean(isOwner && inMultiplayerRoom && !isHidden)}
            roomId={room.roomId}
            syncFn={syncIfStale}
          />
          {isHidden ? (
            <div className="crm-status-banner is-warn" role="status">
              Token is hidden from players — Totem Vessels and room totems are concealed.
            </div>
          ) : (
            <>
              {legacyAttunement !== null && (
                <div
                  className="crm-status-banner is-muted"
                  role="note"
                  data-totemist-legacy-notice="true"
                >
                  Legacy Totemic Attunement ({legacySummaryText}) preserved read-only without mutation.
                </div>
              )}

              <div className="cm-section">
                Armed Room Totems
                <span className="cm-section-aside">placed-effect:v1</span>
              </div>
              <div className="crm-action-row" data-totemist-placed-section="true">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="cm-line">
                    {visibleTotems.length > 0
                      ? `${visibleTotems.length} visible (${armedTotems.length} armed)`
                      : 'No room totems visible'}
                  </span>
                  <button
                    type="button"
                    className="crm-action-btn"
                    onClick={() => refreshPlacedEffects()}
                  >
                    Refresh
                  </button>
                </div>
                {visibleTotems.length > 0 ? (
                  visibleTotems.map((item) => (
                    <div
                      key={item.placementId}
                      className={`crm-status-banner ${item.isArmed ? 'is-good' : 'is-muted'}`}
                      data-totemist-placement={item.placementId}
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
                              {item.isOwnTotem ? ' · Owner match' : ' · Revealed room totem'}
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
                    GM map placements with family &ldquo;totem&rdquo; appear here once placed or revealed.
                  </p>
                )}
              </div>

              <div className="cm-section">
                Admitted Totemist Spells
                <span className="cm-section-aside">AP/Mana · Room Admitted</span>
              </div>
              <div className="crm-action-row" data-totemist-spells-section="true">
                {spells.length > 0 ? (
                  spells.map((spell) => (
                    <div key={spell.id} className="crm-action-row" data-totemist-admitted-spell={spell.id}>
                      <button
                        type="button"
                        className={`crm-action-btn ${spell.eligible ? 'is-ready' : ''}`}
                        disabled={!spell.eligible}
                        onClick={() => {
                          if (!spell.eligible) return;
                          const routed = routeSpellCast({ id: spell.id }, { producer: 'totemist-hud' });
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
                      ? 'Bind token in room to cast admitted Totemist spells.'
                      : 'No Totemist spells admitted in this room yet — author an AP/Mana spell in the Spellcrafting Wizard and ask the GM to admit it.'}
                  </p>
                )}
              </div>

              <div className="cm-section">
                Offline Awakening Die Tracker
                <span className="cm-section-aside">{canEditOffline ? 'd4 -> d12 · Solo Sheet' : 'TOT-Q1..TOT-Q3'}</span>
              </div>
              <div className="crm-action-row" data-totemist-offline-tracker="true">
                <div className="crm-slot-grid" role="group" aria-label="Select totem vessel">
                  {vessels.map((vessel, idx) => {
                    const isSelected = idx === clampedIdx;
                    const isAwake = vessel.state === 'awake';
                    return (
                      <button
                        key={vessel.id}
                        type="button"
                        className={`crm-card-slot ${isAwake ? 'is-active' : 'is-empty'}`}
                        disabled={!canEditOffline}
                        aria-pressed={isSelected}
                        aria-label={`Select ${vessel.name} (${vessel.die}, ${isAwake ? 'Awake' : 'Dormant'})`}
                        onClick={() => setSelectedVesselIdx(idx)}
                      >
                        <span>{vessel.name}</span>
                        <span>{vessel.die} · {isAwake ? 'Awake' : 'Dormant'}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="crm-action-row is-inline" role="group" aria-label="Advance vessel Awakening Die">
                  {vessels.map((vessel, idx) => (
                    <button
                      key={`step-${vessel.id}`}
                      type="button"
                      className="crm-action-btn"
                      disabled={!canEditOffline || vessel.die === 'd12'}
                      onClick={() => handleStepVesselDie(idx, 1)}
                    >
                      +{vessel.name} ({vessel.die})
                    </button>
                  ))}
                </div>

                <div className="crm-action-row is-inline" role="group" aria-label="Adjust selected vessel">
                  <button
                    type="button"
                    className="crm-action-btn"
                    disabled={!canEditOffline || selectedVessel?.die === 'd4'}
                    onClick={() => handleStepVesselDie(clampedIdx, -1)}
                  >
                    -Die
                  </button>
                  <button
                    type="button"
                    className="crm-action-btn"
                    disabled={!canEditOffline || selectedVessel?.die === 'd12'}
                    onClick={() => handleStepVesselDie(clampedIdx, 1)}
                  >
                    +Die
                  </button>
                  <button
                    type="button"
                    className={`crm-action-btn ${selectedVessel?.state === 'awake' ? 'is-primary' : ''}`}
                    disabled={!canEditOffline}
                    aria-pressed={selectedVessel?.state === 'awake'}
                    onClick={() => handleToggleVesselState(clampedIdx)}
                  >
                    Toggle Awake/Dormant
                  </button>
                </div>

                {!canEditOffline && (
                  <span className="crm-action-reason" role="status">
                    {!isOwner ? `Owner only · ${TOTEMIST_WITHHELD_REASON}` : TOTEMIST_WITHHELD_REASON}
                  </span>
                )}
              </div>

              <div className="cm-section">
                Withheld Automation
                <span className="cm-section-aside">TOT-Q1..TOT-Q3</span>
              </div>
              <div className="crm-action-row" data-totemist-withheld-section="true">
                <button type="button" className="crm-action-btn" disabled aria-disabled="true">
                  Automated Category-Cast Awakening
                </button>
                <span className="crm-action-reason" role="status">
                  {TOTEMIST_WITHHELD_REASON}
                </span>
              </div>
            </>
          )}
        </>
      )}
    >
      <div className="crm-shell-head">
        <span className="crm-shell-title">
          {isHidden ? 'Totem Vessels · Concealed' : 'Totem Vessels'}
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {!isHidden && armedTotems.length > 0 && (
            <span className="crm-status-pill is-good" data-totemist-armed-badge="true">
              {armedTotems.length} Armed
            </span>
          )}
          <span
            className={`crm-status-pill ${
              isHidden ? 'is-muted' : awakeCount > 0 ? 'is-good' : 'is-muted'
            }`}
          >
            {isHidden ? 'Concealed' : `${awakeCount}/${vessels.length} Awake`}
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
        data-non-geometric="true"
        data-totemist-svg="true"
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
          stroke={!isHidden && armedTotems.length > 0 ? inked(TOTEMIST_ACCENT, 0.25) : RULE}
          strokeWidth={!isHidden && armedTotems.length > 0 ? '1.2' : '1'}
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

        {vessels.map((vessel, idx) => {
          const tx = innerLeft + idx * (slotWidth + gap);
          const ty = 7;
          const th = 40;
          const isAwake = !isHidden && vessel.state === 'awake';
          const dieMeta = DIE_SHAPE_META[vessel.die] || DIE_SHAPE_META.d4;
          const monolithX = tx + 5;
          const monolithY = ty + 6;
          const dieCenterX = tx + slotWidth - 14;
          const dieCenterY = ty + 23;

          const cardFill = isHidden
            ? PAPER
            : isAwake
              ? washed(TOTEMIST_ACCENT, 0.16)
              : PAPER;
          const cardStroke = isHidden
            ? RULE
            : isAwake
              ? inked(TOTEMIST_ACCENT, 0.25)
              : RULE;
          const stoneFill = isHidden
            ? PAGE
            : isAwake
              ? washed(TOTEMIST_ACCENT, 0.42)
              : PAGE;
          const stoneStroke = isHidden
            ? ETCH
            : isAwake
              ? inked(TOTEMIST_ACCENT, 0.32)
              : RULE;

          return (
            <g
              key={vessel.id}
              className={`totemist-vessel-monolith is-${isHidden ? 'hidden' : vessel.state}`}
              data-totem-vessel={isHidden ? `hidden-${idx + 1}` : vessel.id}
              data-vessel-die={isHidden ? 'hidden' : vessel.die}
              data-vessel-state={isHidden ? 'hidden' : vessel.state}
            >
              <title>
                {isHidden
                  ? `Vessel ${idx + 1}: Concealed`
                  : `${vessel.name}: ${vessel.die} (${isAwake ? 'Awake' : 'Dormant'})`}
              </title>

              <rect
                x={tx}
                y={ty}
                width={slotWidth}
                height={th}
                rx="3"
                fill={cardFill}
                stroke={cardStroke}
                strokeWidth={isAwake ? '1.2' : '0.9'}
                strokeDasharray={isHidden || !isAwake ? '2.2 1.6' : undefined}
              />

              {/* Independent carved standing monolith stele */}
              <rect
                x={monolithX + 2}
                y={monolithY}
                width="9"
                height="3.2"
                rx="1"
                fill={stoneFill}
                stroke={stoneStroke}
                strokeWidth="0.8"
              />
              <rect
                x={monolithX}
                y={monolithY + 2.5}
                width="13"
                height="25.5"
                rx="2"
                fill={stoneFill}
                stroke={stoneStroke}
                strokeWidth="1"
              />
              <rect
                x={monolithX + 4}
                y={monolithY + 8.5}
                width="5"
                height="9.5"
                rx="1"
                fill={isAwake ? inked(TOTEMIST_ACCENT, 0.28) : ETCH}
                opacity={isAwake ? '0.85' : '0.6'}
              />

              <text
                x={tx + 22}
                y={ty + 11.5}
                fontSize="7.4"
                fontWeight="700"
                fontFamily="serif"
                fill={isHidden ? MUTED : INK}
              >
                {isHidden ? `Vessel ${idx + 1}` : vessel.name}
              </text>

              <text
                x={tx + 22}
                y={ty + 21.5}
                fontSize="6.4"
                fontWeight="600"
                fill={isHidden ? MUTED : isAwake ? inked(TOTEMIST_ACCENT, 0.38) : MUTED}
              >
                {isHidden ? 'Sealed' : isAwake ? 'Awake' : 'Dormant'}
              </text>

              <text
                x={tx + 22}
                y={ty + 33}
                fontSize="8.5"
                fontWeight="700"
                fill={isHidden ? MUTED : isAwake ? INK : MUTED}
              >
                {isHidden ? '?' : vessel.die}
              </text>

              {isHidden ? (
                <rect
                  x={dieCenterX - 6}
                  y={dieCenterY - 6}
                  width="12"
                  height="12"
                  rx="2"
                  fill={PAGE}
                  stroke={ETCH}
                  strokeWidth="0.9"
                  strokeDasharray="1.8 1.5"
                />
              ) : (
                <polygon
                  points={diePolygonPoints(vessel.die, dieCenterX, dieCenterY)}
                  fill={isAwake ? washed(TOTEMIST_ACCENT, 0.38) : PAGE}
                  stroke={isAwake ? inked(TOTEMIST_ACCENT, 0.35) : MUTED}
                  strokeWidth={isAwake ? '1.25' : '1'}
                  strokeLinejoin="round"
                  data-die-silhouette={vessel.die}
                  data-die-shape={dieMeta.shape}
                />
              )}
            </g>
          );
        })}
      </svg>
    </ClassResourceShell>
  );
}
