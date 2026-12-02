import { useEffect, useMemo, useRef, useState } from 'react';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useCharacterStore from '../../store/characterStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import { requestActorEvent } from '../../services/actorConsequenceService';

const ACTOR_REF_KEYS = ['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId'];

export const isHiddenToken = (token) => Boolean(
    token?.state?.hiddenFromPlayers ||
    token?.hiddenFromPlayers ||
    token?.state?.isHidden ||
    token?.isHidden
);

const normalizeClassSlug = (value) => String(value || '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

export const CANONICAL_CLASS_KEYS = new Set([
    'animist',
    'arcanoneer',
    'berserker',
    'bladedancer',
    'chaos weaver',
    'chronarch',
    'covenbane',
    'crusader',
    'deathcaller',
    'doomsayer',
    'dreadnaught',
    'druid',
    'exorcist',
    'false prophet',
    'fate weaver',
    'gambler',
    'hunter',
    'inscriptor',
    'lichborne',
    'lunarch',
    'martyr',
    'minstrel',
    'oracle',
    'plaguebringer',
    'pyrofiend',
    'spellguard',
    'totemist',
    'toxicologist',
    'warden',
    'witch doctor',
    'witchdoctor',
]);

export const isCanonicalClassName = (className) => CANONICAL_CLASS_KEYS.has(normalizeClassSlug(className));

export const CANONICAL_VISUAL_TYPES = new Set([
    'elemental-spheres',
    'fervor-gauge',
    'celestial-devotion',
    'hunter-evidence',
    'hunter-flow',
    'hunter_flow',
    'musical-notes-combo',
    'inferno-veil',
    'dual-dice',
    'time-shards-strain',
    'lunar-phases',
    'lunar_cycle',
    'devotion-gauge',
    'arcane-absorption',
    'ancestral-resonance',
    'momentum',
    'bladedancer-momentum',
    'furnace_pressure',
    'dreadnaught-pressure',
    'druid-body',
    'vengeance-points',
    'chaos-weaver-tiles',
    'chaos-weaver-mayhem',
    'mayhem-modifiers',
    'madness-gauge',
    'fate-links',
    'gambler-hand',
    'gambler-wager',
    'oracle-forecasts',
    'covenbane-charges',
    'doom-calamities',
    'purification_sanctity',
    'exorcist-sanctity',
    'virulence-bar',
    'alchemical-arsenal',
    'dead_muster',
    'runic_resonance',
    'inscriptor-resonance',
    'inscriptor-slots',
    'inscription-slots',
    'lich_anchor',
    'totemic_attunement',
    'totemist-attunement',
    'totemist-vessels',
    'totem-vessels',
    'bog_tallow',
    'witch-doctor-tallow',
    'witch-doctor-juju',
    'juju',
]);

const normalizeTypeKey = (value) => String(value || '').trim().toLowerCase();

const toFiniteOrNull = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
};

const extractVitalPool = (primaryObj, currentFallback, maxFallback, tempValue, includeAvailable = false) => {
    const rawCur = toFiniteOrNull(primaryObj?.current ?? currentFallback);
    const rawMax = toFiniteOrNull(primaryObj?.max ?? maxFallback);
    if (rawCur === null && rawMax === null) return null;
    const current = rawCur ?? 0;
    const max = rawMax ?? 0;
    const temp = toFiniteOrNull(tempValue) ?? 0;
    if (!includeAvailable) {
        return { current, max, temp };
    }
    return {
        current,
        max,
        temp,
        available: Math.max(0, Math.trunc(current + temp)),
    };
};

/**
 * Subscribe to the committed primary room token & optional owner recovery for a class resource bar.
 *
 * Enforces primary actorContract matching, hidden-token privacy, and loop-guarded
 * `actor_recovery` hydration keyed by `(roomId, tokenId, revision)`.
 */
export function useCommittedRoomResource({
    className = '',
    resourceTypes = [],
    isOwner = false,
    ownerUid = undefined,
    characterId = undefined,
    tokenId = undefined,
    instanceId = undefined,
    expectedRoomId = undefined,
    hydrateViaRecovery = false,
    showcase = false,
} = {}) {
    const isInMultiplayer = useGameStore((s) => s?.isInMultiplayer === true);
    const roomId = useGameStore((s) => s?.multiplayerRoom?.id || null);
    const isGMMode = useGameStore((s) => s?.isGMMode === true);
    const viewerUid = useAuthStore((s) => s?.user?.uid || null);
    const currentCharacterId = useCharacterStore((s) => s?.currentCharacterId || null);
    const storeClassResource = useCharacterStore((s) => s?.classResource || null);
    const characterTokens = useCharacterTokenStore((s) => s?.characterTokens);

    const resolvedOwnerUid = isOwner ? (ownerUid || viewerUid) : ownerUid;
    const resolvedCharacterId = isOwner ? (characterId || currentCharacterId) : characterId;

    const targetClassSlug = normalizeClassSlug(className);
    const normalizedTypes = useMemo(() => (
        (Array.isArray(resourceTypes) ? resourceTypes : [resourceTypes])
            .filter(Boolean)
            .map(normalizeTypeKey)
    ), [resourceTypes]);
    const typesKey = normalizedTypes.join('|');

    const { matchedToken, isHidden } = useMemo(() => {
        if (!isInMultiplayer || !roomId || (expectedRoomId && expectedRoomId !== roomId)) {
            return { matchedToken: null, isHidden: false };
        }
        if (!Array.isArray(characterTokens) || characterTokens.length === 0) {
            return { matchedToken: null, isHidden: false };
        }
        if (
            isOwner
                ? (!resolvedOwnerUid || (!resolvedCharacterId && !tokenId && !instanceId))
                : (!resolvedOwnerUid && !tokenId && !instanceId && !resolvedCharacterId)
        ) {
            return { matchedToken: null, isHidden: false };
        }

        const matches = characterTokens.filter((token) => {
            const ref = token?.state?.actorContract;
            if (!ref || ref.primary !== true || ref.kind !== 'character' || ref.roomId !== roomId) return false;
            if (!ref.instanceId || ref.tokenId !== token.id) return false;
            if (!ref.ownerUid || token.ownerUserId !== ref.ownerUid) return false;
            if (resolvedOwnerUid && (ref.ownerUid !== resolvedOwnerUid || token.ownerUserId !== resolvedOwnerUid)) return false;
            if (resolvedCharacterId && (ref.characterId !== resolvedCharacterId || token.character?.id !== resolvedCharacterId)) return false;
            if (tokenId && token.id !== tokenId) return false;
            if (instanceId && ref.instanceId !== instanceId) return false;

            const tokenClassSlug = normalizeClassSlug(token.character?.class);
            const classMatches = targetClassSlug
                ? (tokenClassSlug === targetClassSlug ||
                    tokenClassSlug.replace(/\s+/g, '') === targetClassSlug.replace(/\s+/g, ''))
                : false;

            const tokenResType = normalizeTypeKey(token.character?.classResource?.type);
            const typeMatches = normalizedTypes.length > 0 && tokenResType
                ? normalizedTypes.includes(tokenResType)
                : false;

            if (targetClassSlug && normalizedTypes.length > 0) {
                return classMatches || typeMatches;
            }
            if (targetClassSlug) return classMatches;
            if (normalizedTypes.length > 0) return typeMatches;
            return true;
        });

        if (matches.length !== 1) {
            return { matchedToken: null, isHidden: false };
        }

        const candidate = matches[0];
        if (isHiddenToken(candidate) && !isGMMode && viewerUid !== candidate.ownerUserId) {
            return { matchedToken: null, isHidden: true };
        }

        return { matchedToken: candidate, isHidden: false };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        isInMultiplayer,
        roomId,
        expectedRoomId,
        characterTokens,
        isOwner,
        resolvedOwnerUid,
        resolvedCharacterId,
        tokenId,
        instanceId,
        targetClassSlug,
        typesKey,
        isGMMode,
        viewerUid,
    ]);

    const matchedRef = useMemo(() => {
        const contract = matchedToken?.state?.actorContract;
        if (!contract) return null;
        const ref = {};
        for (const key of ACTOR_REF_KEYS) {
            if (contract[key] !== undefined) ref[key] = contract[key];
        }
        if (ref.mapId === undefined && matchedToken.mapId !== undefined) {
            ref.mapId = matchedToken.mapId;
        }
        return ref;
    }, [matchedToken]);

    const committedResource = useMemo(() => {
        const res = matchedToken?.character?.classResource;
        if (!res) return null;
        if (normalizedTypes.length === 0) return res;
        const resType = normalizeTypeKey(res.type);
        if (!resType || normalizedTypes.includes(resType)) return res;
        return null;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [matchedToken, typesKey]);

    const tokenHealth = useMemo(() => {
        if (!matchedToken) return null;
        return extractVitalPool(
            matchedToken.character?.health,
            matchedToken.state?.currentHp,
            matchedToken.state?.maxHp,
            matchedToken.character?.tempHealth ?? matchedToken.state?.tempHealth,
            false
        );
    }, [matchedToken]);

    const tokenAp = useMemo(() => {
        if (!matchedToken) return null;
        return extractVitalPool(
            matchedToken.character?.actionPoints,
            matchedToken.state?.currentActionPoints,
            matchedToken.state?.maxActionPoints,
            matchedToken.character?.tempActionPoints ?? matchedToken.state?.tempActionPoints,
            true
        );
    }, [matchedToken]);

    const tokenMana = useMemo(() => {
        if (!matchedToken) return null;
        return extractVitalPool(
            matchedToken.character?.mana,
            matchedToken.state?.currentMana,
            matchedToken.state?.maxMana,
            matchedToken.character?.tempMana ?? matchedToken.state?.tempMana,
            true
        );
    }, [matchedToken]);

    const [recoveryState, setRecoveryState] = useState({
        status: 'idle',
        key: null,
        payment: null,
        recovery: null,
        error: null,
    });

    const mountedRef = useRef(true);
    const hydratedRecoveryKeyRef = useRef(null);
    const inFlightRecoveryKeyRef = useRef(null);
    const latestRecoveryKeyRef = useRef(null);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const matchedTokenId = matchedToken?.id || null;
    const matchedRevision = matchedToken?.state?.actorContract?.revision ?? null;
    const recoveryKey = (
        hydrateViaRecovery &&
        isOwner &&
        !showcase &&
        isInMultiplayer &&
        roomId &&
        matchedTokenId &&
        matchedRef
    )
        ? `${roomId}:${matchedTokenId}:${matchedRevision}`
        : null;
    latestRecoveryKeyRef.current = recoveryKey;

    useEffect(() => {
        if (!isInMultiplayer || !roomId) {
            hydratedRecoveryKeyRef.current = null;
            inFlightRecoveryKeyRef.current = null;
            setRecoveryState((prev) => (
                prev.status === 'idle' && prev.key === null
                    ? prev
                    : { status: 'idle', key: null, payment: null, recovery: null, error: null }
            ));
            return;
        }
        if (!recoveryKey || typeof requestActorEvent !== 'function') return;
        if (hydratedRecoveryKeyRef.current === recoveryKey || inFlightRecoveryKeyRef.current === recoveryKey) return;

        inFlightRecoveryKeyRef.current = recoveryKey;
        const activeKey = recoveryKey;
        const activeRoomId = roomId;
        const activeRef = matchedRef;

        setRecoveryState((prev) => ({
            status: 'loading',
            key: activeKey,
            payment: prev.payment,
            recovery: prev.recovery,
            error: null,
        }));

        Promise.resolve()
            .then(() => requestActorEvent('actor_recovery', { roomId: activeRoomId, ref: activeRef }))
            .then((res) => {
                if (inFlightRecoveryKeyRef.current === activeKey) {
                    inFlightRecoveryKeyRef.current = null;
                }
                if (!mountedRef.current || latestRecoveryKeyRef.current !== activeKey) return;
                const gameNow = useGameStore.getState();
                if (!gameNow?.isInMultiplayer || gameNow?.multiplayerRoom?.id !== activeRoomId) return;

                hydratedRecoveryKeyRef.current = activeKey;
                const payment = res?.success ? (res.recovery?.rawToken?.state?.classPayment || null) : null;
                setRecoveryState({
                    status: res?.success ? 'hydrated' : 'error',
                    key: activeKey,
                    payment,
                    recovery: res?.success ? (res.recovery || null) : null,
                    error: res?.success ? null : (res?.error || res?.code || 'actor_recovery_failed'),
                });
            })
            .catch((err) => {
                if (inFlightRecoveryKeyRef.current === activeKey) {
                    inFlightRecoveryKeyRef.current = null;
                }
                if (mountedRef.current && latestRecoveryKeyRef.current === activeKey) {
                    hydratedRecoveryKeyRef.current = activeKey;
                    setRecoveryState({
                        status: 'error',
                        key: activeKey,
                        payment: null,
                        recovery: null,
                        error: err?.message || 'actor_recovery_failed',
                    });
                }
            });
    }, [recoveryKey, isInMultiplayer, roomId, matchedRef]);

    return {
        isInMultiplayer,
        roomId,
        viewerUid,
        isGMMode,
        matchedToken,
        matchedRef,
        committedResource,
        tokenHealth,
        tokenAp,
        tokenMana,
        isHidden,
        recoveryState,
        storeClassResource,
    };
}

export default useCommittedRoomResource;
