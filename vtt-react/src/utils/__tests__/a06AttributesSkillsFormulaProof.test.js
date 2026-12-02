import React from 'react';
import { render, fireEvent, cleanup } from '@testing-library/react';
import useCharacterStore from '../../store/characterStore';
import useConditionStore from '../../store/conditionStore';
import useDiceStore from '../../store/diceStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import { registerStore } from '../../store/storeRegistry';
import { assembleCharacterWorkingData } from '../../store/characterHelpers';
import { getAttributeBreakdown } from '../statCalculationBreakdown';
import { STATS_MODEL } from '../attributeProfile';
import {
    CANONICAL_STAT_CHECK_VERSION,
    resolveCanonicalAttribute,
    resolveCanonicalAttributes,
    resolveSkillRankForCheck,
    resolveSkillCheck,
    evaluateSkillRoll,
    resolveStatCheckSnapshot
} from '../canonicalStatCheck';
import { combatAttributes, combatAttributeProfile } from '../../services/combatAttributes';
import {
    definitionFromWizard,
    actionId as toActionId
} from '../../services/authoredAbility';
import {
    replaceAuthoredRegistry,
    authoredSupport
} from '../../services/authoredAbilityRegistry';
import {
    makeAttributeRecord
} from '../../services/sharedConditionProfile';
import {
    hydrateActorConditions,
    selectOwnerAttachment
} from '../../services/actorConsequenceService';
import StatTooltip from '../../components/tooltips/StatTooltip';
import Skills from '../../components/character-sheet/Skills';

const ROOM_ID = 'room-a06-proof';
const OWNER_UID = 'user-a06-1';
const CHAR_ID = 'char-tallyn-a06';
const TOKEN_ID = 'tok-tallyn-a06';
const SPIRIT_FLARE_ID = '20000000-0000-4000-8000-0000000000a6';
const EFFECT_HASH = 'a'.repeat(64);
const EFFECT_DEF_ID = `authored:30000000-0000-4000-8000-0000000000a6:1:${EFFECT_HASH}`;

const TARGET_REF = {
    kind: 'character',
    roomId: ROOM_ID,
    mapId: 'm1',
    tokenId: TOKEN_ID,
    instanceId: 'inst-tallyn',
    ownerUid: OWNER_UID,
    characterId: CHAR_ID
};

const SOURCE_REF = {
    kind: 'character',
    roomId: ROOM_ID,
    mapId: 'm1',
    tokenId: 'tok-ally',
    instanceId: 'inst-ally',
    ownerUid: 'user-ally',
    characterId: 'char-ally'
};

const BASE_STATS = {
    strength: 10,
    agility: 12,
    constitution: 12,
    intelligence: 13,
    spirit: 10,
    charisma: 10
};

const TALLYN_ANCESTRY = {
    heritageId: 'thalren_human',
    core: 'desperate_will_human',
    catalogVersion: 1,
    finalizedAt: '2026-11-26T00:00:00.000Z',
    picks: {
        mind: 'lineage_recall_thalren',
        fog: 'fog_sense_thalren',
        quill: 'thalren_ink_stained_hand'
    }
};

const SPIRIT_RING = {
    id: 'eq-spirit-ring',
    name: 'Ring of Quiet Spirit',
    type: 'accessory',
    subtype: 'ring',
    slot: 'ring1',
    baseStats: {
        spirit: { value: 1 }
    },
    effects: {
        skills: {
            perception: 1
        }
    }
};

function makeTallynCharacter(overrides = {}) {
    const baseStats = { ...BASE_STATS, ...(overrides.baseStats || {}) };
    const stats = {
        strength: 10,
        agility: 12,
        constitution: 12,
        intelligence: 13,
        spirit: 11,
        charisma: 10,
        ...(overrides.stats || {})
    };
    return {
        id: CHAR_ID,
        name: 'Tallyn',
        baseName: 'Tallyn',
        race: 'human',
        subrace: 'thalren_human',
        background: 'emberspirePilgrim',
        class: 'Spellguard',
        level: 3,
        statsModel: STATS_MODEL,
        baseStats,
        stats,
        equipment: { ring1: SPIRIT_RING, ...(overrides.equipment || {}) },
        ancestry: overrides.ancestry !== undefined ? overrides.ancestry : TALLYN_ANCESTRY,
        levelUpHistory: overrides.levelUpHistory || {
            2: { attributes: ['spirit'] }
        },
        talents: overrides.talents || [],
        skillRanks: {
            perception: 'TRAINED',
            investigation: 'TRAINED',
            ...(overrides.skillRanks || {})
        },
        skillProgress: overrides.skillProgress || {},
        exhaustionLevel: overrides.exhaustionLevel || 0,
        activeBuffs: [],
        activeDebuffs: [],
        conditions: [],
        health: { current: 30, max: 30 },
        mana: { current: 24, max: 24 },
        actionPoints: { current: 3, max: 3 },
        ...overrides
    };
}

function makeRoomToken(characterId = CHAR_ID, conditions = [], activeTransformation = null) {
    return {
        id: TOKEN_ID,
        ownerUserId: OWNER_UID,
        character: {
            id: characterId
        },
        state: {
            conditions,
            actorContract: {
                version: 1,
                ...TARGET_REF,
                revision: 1,
                primary: true
            },
            ...(activeTransformation ? { activeTransformation } : {})
        }
    };
}

function makeSpiritFlareCondition(amount = 2) {
    const full = makeAttributeRecord(TARGET_REF, SPIRIT_FLARE_ID, {
        sourceOccurrence: `authored-effect:${SPIRIT_FLARE_ID}`,
        timing: 'manual',
        authoredDuration: '10 minutes',
        attribute: 'spirit',
        amount,
        label: 'Spirit Flare',
        sourceActor: SOURCE_REF,
        effectDefinition: EFFECT_DEF_ID
    });
    const { sourceActor, effectDefinition, ...publicRecord } = full;
    return publicRecord;
}

function registerAuthoredSpell({ defId, name, formula }) {
    const { compileDefinition } = require('../../../../server/services/installedDefinitionRegistry');
    const draft = {
        name,
        description: 'Direct healing',
        spellType: 'ACTION',
        typeConfig: { castTimeType: 'IMMEDIATE' },
        effectTypes: ['healing'],
        targetingConfig: {
            targetingType: 'single',
            rangeType: 'ranged',
            rangeDistance: 30,
            maxTargets: 1,
            targetRestrictions: ['any']
        },
        resourceCost: {
            actionPoints: 1,
            resourceTypes: ['mana'],
            resourceValues: { mana: 2 }
        },
        healingConfig: {
            healingType: 'direct',
            resolution: 'DICE',
            formula
        }
    };
    const record = {
        ...JSON.parse(JSON.stringify(draft)),
        authoredDefinitionId: defId,
        authoredDraft: draft
    };
    const mapped = definitionFromWizard(record, {
        roomId: ROOM_ID,
        definitionVersion: 1,
        classId: 'spellguard'
    });
    expect(mapped.ok).toBe(true);
    const compiled = compileDefinition(mapped.definition);
    expect(compiled.ok).toBe(true);
    return compiled;
}

function registerAllStores() {
    [
        ['characterStore', useCharacterStore],
        ['conditionStore', useConditionStore],
        ['characterTokenStore', useCharacterTokenStore],
        ['creatureStore', useCreatureStore],
        ['gameStore', useGameStore],
        ['authStore', useAuthStore]
    ].forEach(([name, store]) => registerStore(name, store));
}

function resetStores() {
    cleanup();
    registerAllStores();
    replaceAuthoredRegistry(ROOM_ID, []);
    selectOwnerAttachment(null);
    useAuthStore.setState({
        user: { uid: OWNER_UID },
        isAuthenticated: true
    });
    useGameStore.setState({
        isInMultiplayer: true,
        multiplayerRoom: { id: ROOM_ID }
    });
    useCreatureStore.setState({
        creatureTokens: [],
        tokens: []
    });
    useConditionStore.setState({
        activeBuffs: [],
        activeDebuffs: [],
        buffTimers: {},
        debuffTimers: {}
    });
    useCharacterTokenStore.setState({
        characterTokens: []
    });
    useDiceStore.setState({
        isRolling: false,
        rollContext: null,
        selectedDice: [],
        rollHistory: []
    });
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
        localStorage.clear();
    }
}

describe('MYTHRILL A06 — Attributes, Skills, Proficiency & Formula Proof', () => {
    beforeAll(async () => {
        for (const store of [
            useCharacterStore,
            useConditionStore,
            useCharacterTokenStore,
            useCreatureStore,
            useGameStore,
            useAuthStore
        ]) {
            await store.persist?.rehydrate?.();
        }
        await new Promise((r) => setTimeout(r, 0));
    });

    beforeEach(() => {
        resetStores();
    });

    afterEach(() => {
        resetStores();
    });

    test('closes sheet vs ordinary skill check vs combat drift including Desperate Will (+2 Spirit), origin, earned gain, ring, and room condition', () => {
        const tallyn = makeTallynCharacter();
        const spiritFlare = makeSpiritFlareCondition(2);

        useCharacterStore.setState({
            ...tallyn,
            currentCharacterId: CHAR_ID,
            characters: [tallyn]
        });
        useCharacterTokenStore.setState({
            characterTokens: [makeRoomToken(CHAR_ID, [spiritFlare])]
        });
        expect(selectOwnerAttachment(TARGET_REF).success).toBe(true);
        hydrateActorConditions();

        // Spirit = 11 (10 base + 1 earned) + 1 thalren_human + 2 Desperate Will + 3 emberspirePilgrim + 1 ring + 2 Spirit Flare = 20 (+5)
        // Intelligence = 13 base + 3 thalren_human - 1 emberspirePilgrim = 15 (+2)
        // Constitution = 12 base - 1 thalren_human = 11 (+0)
        // Agility = 12 base = 12 (+1)
        const stateAfterHydrate = useCharacterStore.getState();
        const spiritBreakdown = getAttributeBreakdown('spirit', {
            stats: stateAfterHydrate.stats,
            baseStats: stateAfterHydrate.baseStats,
            statsModel: stateAfterHydrate.statsModel,
            race: stateAfterHydrate.race,
            subrace: stateAfterHydrate.subrace,
            ancestry: stateAfterHydrate.ancestry,
            background: stateAfterHydrate.background,
            levelUpHistory: stateAfterHydrate.levelUpHistory,
            talents: stateAfterHydrate.talents,
            equipment: stateAfterHydrate.equipment,
            buffEffects: useConditionStore.getState().getActiveEffects('buff'),
            debuffEffects: useConditionStore.getState().getActiveEffects('debuff'),
            encumbranceState: 'normal',
            includeEncumbrance: false
        });
        expect(spiritBreakdown.base).toBe(10);
        expect(spiritBreakdown.levelUp).toBe(1);
        expect(spiritBreakdown.racial).toBe(1);
        expect(spiritBreakdown.racialPassiveBonus).toBe(2);
        expect(spiritBreakdown.origin).toBe(3);
        expect(spiritBreakdown.equipment).toBe(1);
        expect(spiritBreakdown.buffs).toBe(2);
        expect(spiritBreakdown.finalValue).toBe(20);
        expect(spiritBreakdown.modifier).toBe(5);
        expect(spiritBreakdown.conditionSources).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ name: 'Spirit Flare', value: 2, polarity: 'buff' })
            ])
        );

        // Render StatTooltip and verify exact visible breakdown labels
        const { container: tooltipContainer } = render(
            <StatTooltip
                stat="Spirit"
                value={spiritBreakdown.finalValue}
                components={spiritBreakdown}
            />
        );
        expect(tooltipContainer.textContent).toContain('Desperate Will');
        expect(tooltipContainer.textContent).toContain('(origin)');
        expect(tooltipContainer.textContent).toContain('Spirit Flare');

        // Render Skills UI on Perception (SPI +5 & INT +2 => +3, Ring perception +1, Trained d8 +1 = +5 totalMod)
        const { container: skillsContainer } = render(
            <Skills selectedSkill="perception" setSelectedSkill={() => {}} />
        );
        const primaryPill = skillsContainer.querySelector('.skill-attr-badge.primary');
        expect(primaryPill).toBeTruthy();
        expect(primaryPill.textContent).toContain('+5');
        expect(primaryPill.getAttribute('title')).toContain('20');
        expect(primaryPill.getAttribute('title')).toContain('Desperate Will');
        expect(primaryPill.getAttribute('title')).toContain('Spirit Flare');

        const rollBtn = skillsContainer.querySelector('.skill-hero-roll-btn');
        expect(rollBtn).toBeTruthy();
        fireEvent.click(rollBtn);

        const diceRollContext = useDiceStore.getState().rollContext;
        expect(diceRollContext).toBeTruthy();
        expect(diceRollContext.modifier).toBe(5);
        expect(diceRollContext.modifierBreakdown.primaryStatVal).toBe(20);
        expect(diceRollContext.modifierBreakdown.breakdownSummary).toContain('SPI +5');
        expect(diceRollContext.modifierBreakdown.breakdownSummary).toContain('INT +2');

        // Combat attributes & combatAttributeProfile must agree identically with sheet & skill check
        const combatAttrs = combatAttributes(stateAfterHydrate);
        const combatProfile = combatAttributeProfile(stateAfterHydrate);
        expect(combatAttrs.spirit).toBe(20);
        expect(combatAttrs.intelligence).toBe(15);
        expect(combatAttrs.constitution).toBe(11);
        expect(combatAttrs.agility).toBe(12);
        expect(combatProfile.scores.spirit).toBe(20);
        expect(combatProfile.modifiers.spirit).toBe(5);
        expect(combatProfile.resolveSkillCheck('perception').totalMod).toBe(5);
    });

    test('resolves single/dual-stat checks, per-weapon mastery ignoring legacy scalar, and exhaustion disadvantage', () => {
        const fighter = makeTallynCharacter({
            skillRanks: {
                perception: 'TRAINED',
                investigation: 'TRAINED',
                weaponMastery: 'MASTER',
                weaponMastery_sword: 'EXPERT',
                weaponMastery_axe: 'UNTRAINED'
            },
            skillProgress: {
                weaponMastery_sword: { completedQuests: ['q1'] }
            },
            exhaustionLevel: 2
        });

        // Weapon mastery: sword is EXPERT (d20), axe falls back to UNTRAINED (d4), ignoring legacy scalar
        const swordCheck = resolveSkillCheck({
            skillId: 'weaponMastery',
            weaponType: 'sword',
            character: fighter
        });
        const axeCheck = resolveSkillCheck({
            skillId: 'weaponMastery',
            weaponType: 'axe',
            character: fighter
        });
        expect(swordCheck.dieType).toBe('d20');
        expect(swordCheck.rank.key).toBe('EXPERT');
        expect(axeCheck.dieType).toBe('d4');
        expect(axeCheck.rank.key).toBe('UNTRAINED');
        expect(resolveSkillRankForCheck({
            skillId: 'weaponMastery',
            weaponType: 'axe',
            skillRanks: fighter.skillRanks
        }).key).toBe('UNTRAINED');

        // Exhaustion forced disadvantage cancels requested advantage to normal, and forces disadvantage on normal
        const cancelledAdv = resolveSkillCheck({
            skillId: 'investigation',
            character: fighter,
            rollMode: 'advantage'
        });
        expect(cancelledAdv.rollMode.mode).toBe('normal');
        expect(cancelledAdv.rollMode.altered).toBe(true);
        expect(cancelledAdv.rollMode.forcedByExhaustion).toBe(false);

        const forcedDisadv = resolveSkillCheck({
            skillId: 'investigation',
            character: fighter,
            rollMode: 'normal'
        });
        expect(forcedDisadv.rollMode.mode).toBe('disadvantage');
        expect(forcedDisadv.rollMode.altered).toBe(true);
        expect(forcedDisadv.rollMode.forcedByExhaustion).toBe(true);

        // Investigation: primary INT 15 (+2), secondary SPI 18 (+4 => statMod floor((2+4)/2) = 3), TRAINED (+1) = +4
        expect(cancelledAdv.primaryStat).toBe('intelligence');
        expect(cancelledAdv.primaryMod).toBe(2);
        expect(cancelledAdv.secondaryMod).toBe(4);
        expect(cancelledAdv.statMod).toBe(3);
        expect(cancelledAdv.rankBonus).toBe(1);
        expect(cancelledAdv.totalMod).toBe(4);

        const rolled = evaluateSkillRoll({
            check: cancelledAdv,
            rawRolls: [6],
            explode: false
        });
        expect(rolled.total).toBe(10);
        expect(rolled.breakdownSummary).toBe(cancelledAdv.breakdownSummary);
        expect(rolled.message).toContain('Rolled 10');
        expect(rolled.message).toContain(cancelledAdv.breakdownSummary);
    });

    test('changed canonical Spirit and Intelligence drive authored-immediate:v2 formulas without corrupting A08 stored pools', () => {
        const compiledScoreSpell = registerAuthoredSpell({
            defId: '30000000-0000-4000-8000-0000000000b1',
            name: 'Spirit Mend',
            formula: '1d8 + spirit'
        });
        const compiledModSpell = registerAuthoredSpell({
            defId: '30000000-0000-4000-8000-0000000000b2',
            name: 'Spirit Spark',
            formula: '1d6 + spirit_modifier'
        });
        const compiledIntHalfSpell = registerAuthoredSpell({
            defId: '30000000-0000-4000-8000-0000000000b3',
            name: 'Arcane Surge',
            formula: '1d8 + intelligence / 2'
        });

        replaceAuthoredRegistry(ROOM_ID, [
            compiledScoreSpell,
            compiledModSpell,
            compiledIntHalfSpell
        ].map((c) => ({
            definitionRef: c.descriptor.definitionRef,
            canonicalDefinition: c.canonicalDefinition,
            descriptor: c.descriptor
        })));

        const tallyn = makeTallynCharacter();
        useCharacterStore.setState({
            ...tallyn,
            currentCharacterId: CHAR_ID,
            characters: [tallyn]
        });

        // Baseline: Spirit = 18 (+4), Intelligence = 15 (floor(15/2) = 7)
        const baseAttrs = combatAttributes(useCharacterStore.getState());
        expect(
            authoredSupport(toActionId(compiledScoreSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', baseAttrs).reading
        ).toMatchObject({ supported: true, constant: 18 });
        expect(
            authoredSupport(toActionId(compiledModSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', baseAttrs).reading
        ).toMatchObject({ supported: true, constant: 4 });
        expect(
            authoredSupport(toActionId(compiledIntHalfSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', baseAttrs).reading
        ).toMatchObject({ supported: true, constant: 7 });

        // Apply Spirit Flare (+2 Spirit) via room actor conditions and prove A08 stored pools ignore it
        const beforeHydratePools = {
            hp: useCharacterStore.getState().health.max,
            mana: useCharacterStore.getState().mana.max,
            ap: useCharacterStore.getState().actionPoints.max
        };
        useCharacterTokenStore.setState({
            characterTokens: [makeRoomToken(CHAR_ID, [makeSpiritFlareCondition(2)])]
        });
        expect(selectOwnerAttachment(TARGET_REF).success).toBe(true);
        hydrateActorConditions();
        expect(useCharacterStore.getState().health.max).toBe(beforeHydratePools.hp);
        expect(useCharacterStore.getState().mana.max).toBe(beforeHydratePools.mana);
        expect(useCharacterStore.getState().actionPoints.max).toBe(beforeHydratePools.ap);

        // Equip +2 INT ring with Spirit Flare active, then remove Spirit Flare: A08 stored pools stay invariant
        useCharacterStore.getState().updateEquipment('ring2', {
            id: 'eq-intellect-loop',
            name: 'Ring of Focus',
            type: 'accessory',
            subtype: 'ring',
            slot: 'ring2',
            baseStats: { intelligence: { value: 2 } }
        });
        const afterStore = useCharacterStore.getState();
        const poolsWithFlare = {
            hp: afterStore.health.max,
            mana: afterStore.mana.max,
            ap: afterStore.actionPoints.max
        };

        // Now Spirit = 20 (+5), Intelligence = 17 (floor(17/2) = 8)
        const updatedAttrs = combatAttributes(afterStore);
        expect(
            authoredSupport(toActionId(compiledScoreSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', updatedAttrs).reading
        ).toMatchObject({ supported: true, constant: 20 });
        expect(
            authoredSupport(toActionId(compiledModSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', updatedAttrs).reading
        ).toMatchObject({ supported: true, constant: 5 });
        expect(
            authoredSupport(toActionId(compiledIntHalfSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', updatedAttrs).reading
        ).toMatchObject({ supported: true, constant: 8 });

        // Exact removal restores original Spirit formula constants without changing A08 stored pools
        useCharacterTokenStore.setState({
            characterTokens: [makeRoomToken(CHAR_ID, [])]
        });
        hydrateActorConditions();
        expect(useCharacterStore.getState().health.max).toBe(poolsWithFlare.hp);
        expect(useCharacterStore.getState().mana.max).toBe(poolsWithFlare.mana);
        expect(useCharacterStore.getState().actionPoints.max).toBe(poolsWithFlare.ap);
        const removedAttrs = combatAttributes(useCharacterStore.getState());
        expect(
            authoredSupport(toActionId(compiledScoreSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', removedAttrs).reading
        ).toMatchObject({ supported: true, constant: 18 });
        expect(
            authoredSupport(toActionId(compiledModSpell.descriptor.definitionRef), ROOM_ID, 'Spellguard', removedAttrs).reading
        ).toMatchObject({ supported: true, constant: 4 });
    });

    test('preserves exact sheet, skill check, combat attributes, and spell formula across save & rejoin hydration', () => {
        const compiledScoreSpell = registerAuthoredSpell({
            defId: '30000000-0000-4000-8000-0000000000b1',
            name: 'Spirit Mend',
            formula: '1d8 + spirit'
        });
        replaceAuthoredRegistry(ROOM_ID, [{
            definitionRef: compiledScoreSpell.descriptor.definitionRef,
            canonicalDefinition: compiledScoreSpell.canonicalDefinition,
            descriptor: compiledScoreSpell.descriptor
        }]);

        const tallyn = makeTallynCharacter();
        const spiritFlare = makeSpiritFlareCondition(2);

        useCharacterStore.setState({
            ...tallyn,
            currentCharacterId: CHAR_ID,
            characters: [tallyn]
        });
        useCharacterTokenStore.setState({
            characterTokens: [makeRoomToken(CHAR_ID, [spiritFlare])]
        });
        expect(selectOwnerAttachment(TARGET_REF).success).toBe(true);
        hydrateActorConditions();

        const beforeState = useCharacterStore.getState();
        const beforeBreakdown = getAttributeBreakdown('spirit', {
            stats: beforeState.stats,
            baseStats: beforeState.baseStats,
            statsModel: beforeState.statsModel,
            race: beforeState.race,
            subrace: beforeState.subrace,
            ancestry: beforeState.ancestry,
            background: beforeState.background,
            levelUpHistory: beforeState.levelUpHistory,
            talents: beforeState.talents,
            equipment: beforeState.equipment,
            buffEffects: useConditionStore.getState().getActiveEffects('buff'),
            debuffEffects: useConditionStore.getState().getActiveEffects('debuff'),
            encumbranceState: 'normal',
            includeEncumbrance: false
        });
        const beforeCheck = resolveSkillCheck({
            skillId: 'perception',
            character: beforeState
        });
        const beforeCombat = combatAttributes(beforeState);
        const beforeSpell = authoredSupport(
            toActionId(compiledScoreSpell.descriptor.definitionRef),
            ROOM_ID,
            'Spellguard',
            beforeCombat
        );

        // Save working draft, clear transient client state to simulate disconnect/rejoin
        const savedWorkingData = assembleCharacterWorkingData(beforeState, {
            items: [],
            containers: [],
            currency: { platinum: 0, gold: 0, silver: 0, copper: 0 },
            encumbranceState: 'normal'
        });

        useConditionStore.setState({ activeBuffs: [], activeDebuffs: [], buffTimers: {}, debuffTimers: {} });
        useCharacterTokenStore.setState({ characterTokens: [] });
        selectOwnerAttachment(null);

        // Rejoin: reload character into store, restore room token & owner attachment, hydrate twice (idempotency check)
        useCharacterStore.setState({
            characters: [savedWorkingData],
            currentCharacterId: null
        });
        useCharacterStore.getState().loadCharacter(CHAR_ID);
        useCharacterTokenStore.setState({
            characterTokens: [makeRoomToken(CHAR_ID, [spiritFlare])]
        });
        expect(selectOwnerAttachment(TARGET_REF).success).toBe(true);
        hydrateActorConditions();
        hydrateActorConditions();

        expect(
            useConditionStore.getState().activeBuffs.filter((r) => r.recordId === SPIRIT_FLARE_ID)
        ).toHaveLength(1);

        const afterState = useCharacterStore.getState();
        const afterBreakdown = getAttributeBreakdown('spirit', {
            stats: afterState.stats,
            baseStats: afterState.baseStats,
            statsModel: afterState.statsModel,
            race: afterState.race,
            subrace: afterState.subrace,
            ancestry: afterState.ancestry,
            background: afterState.background,
            levelUpHistory: afterState.levelUpHistory,
            talents: afterState.talents,
            equipment: afterState.equipment,
            buffEffects: useConditionStore.getState().getActiveEffects('buff'),
            debuffEffects: useConditionStore.getState().getActiveEffects('debuff'),
            encumbranceState: 'normal',
            includeEncumbrance: false
        });
        const afterCheck = resolveSkillCheck({
            skillId: 'perception',
            character: afterState
        });
        const afterCombat = combatAttributes(afterState);
        const afterSpell = authoredSupport(
            toActionId(compiledScoreSpell.descriptor.definitionRef),
            ROOM_ID,
            'Spellguard',
            afterCombat
        );

        expect(afterBreakdown.finalValue).toBe(beforeBreakdown.finalValue);
        expect(afterCheck.primaryStatVal).toBe(beforeCheck.primaryStatVal);
        expect(afterCheck.totalMod).toBe(beforeCheck.totalMod);
        expect(afterCheck.breakdownSummary).toBe(beforeCheck.breakdownSummary);
        expect(afterCombat).toEqual(beforeCombat);
        expect(afterSpell.reading.constant).toBe(beforeSpell.reading.constant);
    });

    test('heritage control (Desperate Will vs Groven Vat Hangover) and B06 activeTransformation form control do not leak or corrupt attributes', () => {
        const tallyn = makeTallynCharacter();
        const grovenControl = {
            id: 'char-groven-ctrl',
            name: 'Vorn',
            race: 'groven',
            subrace: 'ithran_groven',
            background: 'emberspirePilgrim',
            statsModel: STATS_MODEL,
            baseStats: { ...BASE_STATS },
            stats: { ...BASE_STATS },
            equipment: {},
            ancestry: {
                heritageId: 'ithran_groven',
                core: 'ithran_vat_knit_flesh',
                catalogVersion: 1,
                picks: {}
            },
            skillRanks: { perception: 'TRAINED' }
        };

        const humanSpirit = resolveCanonicalAttribute('spirit', tallyn);
        const grovenSpirit = resolveCanonicalAttribute('spirit', grovenControl);
        expect(humanSpirit.breakdown.racialPassiveBonus).toBe(2);
        expect(humanSpirit.breakdown.racialPassiveLabel).toBe('Desperate Will');
        // Groven must not receive Desperate Will and must not treat vat_hangover_groven disadvantage as -99
        expect(grovenSpirit.breakdown.racialPassiveBonus).toBe(0);
        expect(grovenSpirit.score).toBe(12);
        expect(combatAttributes(grovenControl).spirit).toBe(grovenSpirit.score);
        expect(combatAttributeProfile(grovenControl).scores.spirit).toBe(grovenSpirit.score);

        // B06 activeTransformation read-only metadata control (form_zephyr_aspect)
        const activeForm = {
            active: true,
            formId: 'form_zephyr_aspect',
            formName: 'Zephyr Aspect',
            formCategory: 'air',
            maintainEquipment: true,
            retainsAbilities: true,
            statOverlay: { damageReduction: 0, movementBonusFeet: 15 }
        };
        const withoutForm = resolveStatCheckSnapshot(tallyn);
        const withForm = resolveStatCheckSnapshot({
            ...tallyn,
            activeTransformation: activeForm
        });

        expect(withForm.version).toBe(CANONICAL_STAT_CHECK_VERSION);
        expect(withForm.scores).toEqual(withoutForm.scores);
        expect(withForm.modifiers).toEqual(withoutForm.modifiers);
        expect(withForm.form).toEqual(expect.objectContaining({
            active: true,
            formId: 'form_zephyr_aspect',
            formCategory: 'air',
            primaryAttributeOverride: null
        }));
    });

    test('exposes identical reusable stat/check snapshot API to B06 and B07 formula consumers', () => {
        const tallyn = makeTallynCharacter();
        const snapshot = resolveStatCheckSnapshot(tallyn);
        const canonical = resolveCanonicalAttributes(tallyn);
        const combatProfile = combatAttributeProfile(tallyn);

        expect(snapshot.version).toBe(CANONICAL_STAT_CHECK_VERSION);
        expect(snapshot.scores).toEqual(canonical.scores);
        expect(snapshot.modifiers).toEqual(canonical.modifiers);
        expect(combatProfile.scores).toEqual(snapshot.scores);
        expect(combatProfile.modifiers).toEqual(snapshot.modifiers);

        const spellEval = snapshot.evaluateFormula('1d8 + spirit_modifier');
        expect(spellEval).toMatchObject({
            supported: true,
            constant: 4,
            dice: [{ count: 1, sides: 8 }]
        });

        const scaledEval = snapshot.evaluateFormula('1d8 + intelligence * 2', { integerScaling: true });
        expect(scaledEval).toMatchObject({
            supported: true,
            constant: 30,
            dice: [{ count: 1, sides: 8 }]
        });

        const skillEval = snapshot.resolveSkillCheck('perception');
        expect(skillEval.totalMod).toBe(5);
        expect(skillEval.dieType).toBe('d8');
    });
});
