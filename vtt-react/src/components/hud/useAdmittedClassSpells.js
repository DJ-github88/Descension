import { useCallback, useMemo } from 'react';
import useGameStore from '../../store/gameStore';
import useCharacterStore from '../../store/characterStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import { actionId, definitionSummary } from '../../services/authoredAbility';
import { normalizeClassId } from '../../services/classResourceRuntime';
import {
    useSpellConsequenceStore,
    spellSupport,
    ownerSource,
    refreshAuthoredAbilities,
} from '../../services/spellConsequenceService';

const readAvailablePool = (pool, tempValue = 0) => {
    if (!pool || typeof pool !== 'object') return null;
    if (Number.isFinite(Number(pool.available))) {
        return Math.max(0, Math.trunc(Number(pool.available)));
    }
    const rawCurrent = Number(pool.current);
    if (!Number.isFinite(rawCurrent)) return null;
    const rawTemp = Number(pool.temp ?? tempValue ?? 0);
    return Math.max(0, Math.trunc(rawCurrent + (Number.isFinite(rawTemp) ? rawTemp : 0)));
};

const formatUnsupportedReason = (support) => {
    const raw = String(support?.reason || '').trim();
    if (!raw || /refresh admitted abilities|missing|revoked|unavailable/i.test(raw)) {
        return 'Not admitted in room — ask GM to admit this spell.';
    }
    return raw;
};

/**
 * Shared room-admitted spell discovery and AP/Mana/bound-token eligibility hook for class HUDs.
 * Never pre-spends resources locally; launches exclusively via `routeSpellCast`.
 */
export function useAdmittedClassSpells({
    classId = '',
    isOwner = false,
    room = {},
    filterEntry = null,
    blockedReason = null,
} = {}) {
    useGameStore((s) => s?.actorConsequenceStatus);
    const charActionPoints = useCharacterStore((s) => (isOwner ? s?.actionPoints : null));
    const charTempActionPoints = useCharacterStore((s) => (isOwner ? s?.tempActionPoints : 0));
    const charMana = useCharacterStore((s) => (isOwner ? s?.mana : null));
    const charTempMana = useCharacterStore((s) => (isOwner ? s?.tempMana : 0));
    useCharacterTokenStore((s) => s?.characterTokens);

    const storeAuthoredEntries = useSpellConsequenceStore((s) => s?.authoredEntries);
    const storeAuthoredRoomId = useSpellConsequenceStore((s) => s?.authoredRoomId);
    const registryRevision = useSpellConsequenceStore((s) => s?.registryRevision);

    const canonicalTargetClass = normalizeClassId(classId);
    const inMultiplayerRoom = Boolean(room?.isInMultiplayer && room?.roomId);

    const syncIfStale = useCallback(() => {
        if (!isOwner || !inMultiplayerRoom) return;
        if (useSpellConsequenceStore.getState()?.authoredRoomId !== room.roomId) {
            Promise.resolve(refreshAuthoredAbilities()).catch(() => {});
        }
    }, [isOwner, inMultiplayerRoom, room?.roomId]);

    const ownerActorCheck = useMemo(() => {
        if (!isOwner || !inMultiplayerRoom) {
            return {
                hasBoundSource: false,
                sourceAp: readAvailablePool(charActionPoints, charTempActionPoints) ?? 0,
                sourceMana: readAvailablePool(charMana, charTempMana) ?? 0,
            };
        }
        let source = null;
        try {
            source = ownerSource();
        } catch {
            source = { error: 'Bind token in room first.' };
        }
        const hasBoundSource = Boolean(
            source &&
            !source.error &&
            source.token &&
            (!room.matchedToken || !source.token.id || source.token.id === room.matchedToken.id)
        );
        const apFromSource = readAvailablePool(source?.token?.character?.actionPoints, source?.token?.character?.tempActionPoints);
        const manaFromSource = readAvailablePool(source?.token?.character?.mana, source?.token?.character?.tempMana);
        return {
            hasBoundSource,
            sourceAp: apFromSource ?? room.tokenAp?.available ?? readAvailablePool(charActionPoints, charTempActionPoints) ?? 0,
            sourceMana: manaFromSource ?? room.tokenMana?.available ?? readAvailablePool(charMana, charTempMana) ?? 0,
        };
    }, [
        isOwner,
        inMultiplayerRoom,
        room?.matchedToken,
        room?.tokenAp?.available,
        room?.tokenMana?.available,
        charActionPoints,
        charTempActionPoints,
        charMana,
        charTempMana,
    ]);

    const roomEntries = useMemo(() => (
        inMultiplayerRoom &&
        storeAuthoredRoomId === room.roomId &&
        Array.isArray(storeAuthoredEntries)
            ? storeAuthoredEntries
            : []
    ), [inMultiplayerRoom, storeAuthoredRoomId, room?.roomId, storeAuthoredEntries]);

    const spells = useMemo(() => (
        roomEntries
            .filter((entry) => {
                if (!entry || entry.revoked || entry.creatureOnly) return false;
                const rawClassId = entry.classId ?? entry.canonicalDefinition?.binding?.classId;
                if (canonicalTargetClass) {
                    if (!rawClassId || normalizeClassId(rawClassId) !== canonicalTargetClass) return false;
                }
                if (typeof filterEntry === 'function' && !filterEntry(entry)) return false;
                return true;
            })
            .map((entry) => {
                const def = entry.canonicalDefinition || {};
                const id = actionId(entry.definitionRef);
                const capabilityId = entry.descriptor?.capabilityId || def.capability || null;
                const defVersion = entry.definitionRef?.definitionVersion ?? def.definitionVersion ?? 1;
                const price = entry.descriptor?.price || {
                    ap: def.resourceCost?.actionPoints || 0,
                    mana: def.resourceCost?.mana || 0,
                };
                const outcomeTable = def.outcomeTable || entry.descriptor?.outcomeTable || null;
                const effectTerms = entry.descriptor?.effects || def.effects || null;
                let summary = '';
                try {
                    summary = definitionSummary(def) || '';
                } catch {
                    summary = '';
                }

                let support = null;
                if (isOwner && inMultiplayerRoom && ownerActorCheck.hasBoundSource) {
                    try {
                        support = spellSupport({ id });
                    } catch {
                        support = { supported: false, reason: 'Not admitted in room — ask GM to admit this spell.' };
                    }
                }

                let blocker = null;
                if (!isOwner) {
                    blocker = 'Owner only — only this character\'s player can cast.';
                } else if (!inMultiplayerRoom) {
                    blocker = 'Multiplayer combat only — cast in a shared room.';
                } else if (!ownerActorCheck.hasBoundSource) {
                    blocker = 'Bind token in room first.';
                } else if (blockedReason) {
                    blocker = blockedReason;
                } else if (!support?.supported) {
                    blocker = formatUnsupportedReason(support);
                } else if (ownerActorCheck.sourceAp < (price.ap || 0)) {
                    blocker = `Need ${price.ap} AP (have ${ownerActorCheck.sourceAp}).`;
                } else if (ownerActorCheck.sourceMana < (price.mana || 0)) {
                    blocker = `Need ${price.mana} Mana (have ${ownerActorCheck.sourceMana}).`;
                }

                return {
                    id,
                    name: def.name || 'Admitted Ability',
                    capabilityId,
                    defVersion,
                    price,
                    outcomeTable,
                    effectTerms,
                    summary,
                    eligible: !blocker,
                    blocker,
                    entry,
                };
            })
    ), [roomEntries, canonicalTargetClass, filterEntry, isOwner, inMultiplayerRoom, ownerActorCheck, blockedReason, registryRevision]);

    return {
        syncIfStale,
        ownerActorCheck,
        spells,
    };
}

export default useAdmittedClassSpells;
