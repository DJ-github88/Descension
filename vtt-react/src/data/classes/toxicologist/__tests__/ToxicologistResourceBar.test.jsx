import React from 'react';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ToxicologistResourceBar from '../components/ToxicologistResourceBar';
import ClassResourceBar from '../../../../components/hud/ClassResourceBar';
import SpellConsequenceHost from '../../../../components/hud/SpellConsequencePanel';
import useGameStore from '../../../../store/gameStore';
import useAuthStore from '../../../../store/authStore';
import useCharacterStore from '../../../../store/characterStore';
import useCharacterTokenStore from '../../../../store/characterTokenStore';
import useCreatureStore from '../../../../store/creatureStore';
import useInventoryStore from '../../../../store/inventoryStore';
import usePartyStore from '../../../../store/partyStore';
import useConditionStore from '../../../../store/conditionStore';
import { getStore, registerStore } from '../../../../store/storeRegistry';
import { selectOwnerAttachment } from '../../../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../../../services/authoredAbilityRegistry';
import { useSpellConsequenceStore } from '../../../../services/spellConsequenceService';
import { actionId, definitionFromWizard, EFFECT_CAPABILITY } from '../../../../services/authoredAbility';
import { activatePrivateScope, clearToSignedOut } from '../../../../persistence/bootstrapPrivacyGate';
import { createUserScope } from '../../../../persistence/scopeModel';

if (typeof global.crypto === 'undefined' || !global.crypto.randomUUID) {
    Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
}

jest.mock('../../../../services/actorConsequenceService', () => {
    const actual = jest.requireActual('../../../../services/actorConsequenceService');
    return {
        ...actual,
        refreshActorSnapshot: jest.fn(),
        requestActorEvent: jest.fn()
    };
});

jest.mock('../../../../services/triggerOfferService', () => {
    const { create } = require('zustand');
    return {
        useTriggerOfferStore: create(() => ({
            projection: { roomId: 'room-tox', viewerRole: 'player', revision: 1, obligations: [], listeners: [] },
            loading: false,
            error: null,
            message: '',
            declined: [],
            setupRequest: null
        })),
        refreshTriggerLedger: jest.fn(),
        registerTriggerOfferHandlers: jest.fn(() => () => {}),
        registerFollowUp: jest.fn(),
        registerComponentWatch: jest.fn(),
        revokeTriggerListener: jest.fn(),
        dismissTriggerOffer: jest.fn(),
        declineTriggerOffer: jest.fn(),
        clearTriggerRegistrationSetup: jest.fn(),
        primaryPcSources: jest.fn(() => []),
        FOLLOWUP_PREDICATE: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' },
        HEALING_FOLLOWUP_PREDICATE: { occurrence: 'immediate-healing', role: 'source', evidence: 'hpRestored' }
    };
});

jest.mock('../../../../services/passiveActivationService', () => {
    const { create } = require('zustand');
    return {
        usePassiveActivationStore: create(() => ({
            projection: { success: true, roomId: 'room-tox', viewerRole: 'player', revision: 1, activations: [] },
            loading: false,
            error: null,
            message: ''
        })),
        refreshPassiveLedger: jest.fn(),
        registerPassiveHandlers: jest.fn(() => () => {}),
        activatePassive: jest.fn(),
        revokePassive: jest.fn(),
        primaryPcTargets: jest.fn(() => [])
    };
});

jest.mock('../../../../services/placedEffectService', () => {
    const { create } = require('zustand');
    return {
        FAMILIES: ['placed', 'trap', 'inscription', 'totem'],
        usePlacedEffectStore: create(() => ({
            projection: { success: true, roomId: 'room-tox', viewerRole: 'player', revision: 1, effects: [] },
            loading: false,
            error: null,
            message: '',
            placementDraft: null
        })),
        refreshPlacedEffects: jest.fn(),
        registerPlacedEffectHandlers: jest.fn(() => () => {}),
        resetPlacedEffects: jest.fn(),
        startMapPlacement: jest.fn(),
        cancelMapPlacement: jest.fn(),
        disarmPlacedEffect: jest.fn(),
        removePlacedEffect: jest.fn(),
        primaryPcOwners: jest.fn(() => [])
    };
});

describe('ToxicologistResourceBar Component (The Canopy Syringe-Alembic & Needle-Clockwork Rig)', () => {
    it('renders the 360px wide pure SVG alchemical manifold with 6 phials and 5 cogs without text clutter on the bar', () => {
        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 4, contraptionParts: 3, toxinVialsMax: 6, contraptionPartsMax: 5 }}
                isOwner={true}
            />
        );

        // Check SVG existence and wide 360x56 viewBox
        const svgElement = container.querySelector('.toxicologist-manifold-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 360 56');

        // Check 6 phials & 4 filled
        const phials = container.querySelectorAll('.toxi-phial');
        expect(phials.length).toBe(6);
        const filledPhials = container.querySelectorAll('.toxi-phial.filled');
        expect(filledPhials.length).toBe(4);

        // Check 5 cogs & 3 stocked
        const cogs = container.querySelectorAll('.toxi-cog');
        expect(cogs.length).toBe(5);
        const stockedCogs = container.querySelectorAll('.toxi-cog.stocked');
        expect(stockedCogs.length).toBe(3);

        // Check central manometer manifold exists
        const centerManifold = container.querySelector('.toxi-center-manifold');
        expect(centerManifold).toBeInTheDocument();

        // Check flank triggers exist
        expect(container.querySelector('.toxi-flank-left')).toBeInTheDocument();
        expect(container.querySelector('.toxi-flank-right')).toBeInTheDocument();

        // Zero text on the SVG bar itself
        expect(container.querySelector('text')).toBeNull();
    });

    it('calibrates toxin vials when directly clicking a phial', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 2, contraptionParts: 3 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const phials = container.querySelectorAll('.toxi-phial');
        // Click 5th phial (index 4 in 0-based, id=5)
        fireEvent.click(phials[4]);
        expect(onUpdate).toHaveBeenCalledWith('toxinVials', 5);
    });

    it('calibrates contraption parts when directly clicking a cog', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 4, contraptionParts: 1 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const cogs = container.querySelectorAll('.toxi-cog');
        // Click 4th cog (index 3 in 0-based, id=4)
        fireEvent.click(cogs[3]);
        expect(onUpdate).toHaveBeenCalledWith('contraptionParts', 4);
    });

    it('handles left flank trigger (+1 Toxin Vial) and Shift-click (Max)', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 2, contraptionParts: 3, toxinVialsMax: 6 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const leftTrigger = container.querySelector('.toxi-flank-left');

        // Normal click -> +1
        fireEvent.click(leftTrigger);
        expect(onUpdate).toHaveBeenCalledWith('toxinVials', 3);

        // Shift click -> Max (6)
        fireEvent.click(leftTrigger, { shiftKey: true });
        expect(onUpdate).toHaveBeenCalledWith('toxinVials', 6);
    });

    it('handles right flank trigger (+1 Contraption Part) and Shift-click (Max)', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 4, contraptionParts: 2, contraptionPartsMax: 5 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const rightTrigger = container.querySelector('.toxi-flank-right');

        // Normal click -> +1
        fireEvent.click(rightTrigger);
        expect(onUpdate).toHaveBeenCalledWith('contraptionParts', 3);

        // Shift click -> Max (5)
        fireEvent.click(rightTrigger, { shiftKey: true });
        expect(onUpdate).toHaveBeenCalledWith('contraptionParts', 5);
    });

    it('opens unified context menu on bar click and handles supplies adjustments', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 3, contraptionParts: 2 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const bar = container.querySelector('.toxicologist-resource-bar');
        fireEvent.click(bar);

        // Menu should be rendered in portal
        expect(screen.getByText('Alchemical Bench')).toBeInTheDocument();
        expect(screen.getByText(/Toxin Vials \(3\/6\)/)).toBeInTheDocument();
        expect(screen.getByText(/Contraption Parts \(2\/5\)/)).toBeInTheDocument();

        // Click +1 on Toxin Vials (the first +1 button)
        const plusButtons = screen.getAllByText('+1');
        fireEvent.click(plusButtons[0]);
        expect(onUpdate).toHaveBeenCalledWith('toxinVials', 4);
    });

    it('renders correctly through ClassResourceBar router for Toxicologist without text clutter', () => {
        const { container } = render(
            <ClassResourceBar
                characterClass="Toxicologist"
                classResource={{ toxinVials: 6, contraptionParts: 5, max: 6 }}
                isOwner={true}
            />
        );

        const svgElement = container.querySelector('.toxicologist-manifold-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 360 56');

        expect(container.querySelector('text')).toBeNull();
    });
});

describe('ToxicologistResourceBar Potency Die, multiplayer authority, concealment, composed Blight cast & rest rules', () => {
    const defRef = {
        definitionId: '55555555-5555-4555-8555-555555555555',
        definitionVersion: 1,
        definitionHash: 'e'.repeat(64)
    };
    const pcRef = {
        kind: 'character',
        roomId: 'room-tox',
        mapId: 'default',
        tokenId: 'tok-tox',
        instanceId: 'inst-tox',
        ownerUid: 'uid-tox',
        characterId: 'char-tox'
    };
    const foeRef = {
        kind: 'creature',
        roomId: 'room-tox',
        mapId: 'default',
        tokenId: 'foe-tox',
        instanceId: 'inst-foe-tox'
    };

    function makeComposedVenomEntry(roomId = 'room-tox') {
        const draft = {
            name: 'Viperheart Venom',
            description: 'Toxicologist composed direct + periodic blight venom.',
            spellType: 'ACTION',
            typeConfig: { castTimeType: 'IMMEDIATE' },
            effectTypes: ['damage', 'control'],
            damageConfig: { damageType: 'direct', elementType: 'blight', formula: '1d4', resolution: 'DICE' },
            controlConfig: {
                authoredCondition: {
                    profile: EFFECT_CAPABILITY,
                    effect: 'periodic',
                    periodicKind: 'damage',
                    periodicFormula: '1d4',
                    periodicDamageType: 'blight',
                    tickRoll: 'each-tick',
                    label: 'Viperheart Venom',
                    expiryPolicy: 'target-start-count',
                    occurrences: 2,
                    durationText: '2 target turns',
                    gmNote: 'GM confirms eligibility and range.'
                }
            },
            targetingConfig: {
                targetingType: 'single',
                rangeType: 'ranged',
                rangeDistance: 30,
                maxTargets: 1,
                targetRestrictions: ['enemy']
            },
            resourceCost: { actionPoints: 1, mana: 2 }
        };
        const mapped = definitionFromWizard({
            ...draft,
            authoredDraft: draft,
            authoredDefinitionId: defRef.definitionId
        }, { roomId, definitionVersion: 1, classId: 'toxicologist' });
        if (!mapped.ok) {
            throw new Error(`Failed to compile test Toxicologist spell: ${mapped.reason}`);
        }
        const canonicalDefinition = {
            ...mapped.definition,
            definitionId: defRef.definitionId
        };
        return {
            definitionRef: defRef,
            revoked: false,
            creatureOnly: false,
            classId: 'toxicologist',
            descriptor: {
                schemaVersion: 1,
                capabilityId: EFFECT_CAPABILITY,
                compilerVersion: 'p14-m5-composition-1',
                definitionRef: defRef,
                binding: canonicalDefinition.binding,
                price: { ap: 1, mana: 2 },
                targeting: canonicalDefinition.targeting,
                effects: canonicalDefinition.effects,
                timing: canonicalDefinition.timing
            },
            canonicalDefinition
        };
    }

    function makeToxToken({
        toxinVials = 3,
        toxinVialsMax = 6,
        contraptionParts = 2,
        contraptionPartsMax = 5,
        potencyDie = 'd6',
        ap = 4,
        mana = 10,
        hidden = false,
        bound = true
    } = {}) {
        return {
            id: 'tok-tox',
            name: 'Vesper',
            ownerUserId: 'uid-tox',
            mapId: 'default',
            isPlayerToken: true,
            ...(hidden ? { hiddenFromPlayers: true } : {}),
            character: {
                id: 'char-tox',
                name: 'Vesper',
                class: 'Toxicologist',
                actionPoints: { current: ap, max: 4 },
                mana: { current: mana, max: 10 },
                tempActionPoints: 0,
                tempMana: 0,
                classResource: {
                    type: 'toxinVialsContraptions',
                    current: toxinVials,
                    max: toxinVialsMax,
                    toxinVials,
                    toxinVialsMax,
                    contraptionParts,
                    contraptionPartsMax,
                    potencyDie
                }
            },
            state: {
                ...(hidden ? { hiddenFromPlayers: true } : {}),
                ...(bound ? {
                    actorContract: {
                        version: 1,
                        primary: true,
                        kind: 'character',
                        roomId: 'room-tox',
                        mapId: 'default',
                        tokenId: 'tok-tox',
                        instanceId: 'inst-tox',
                        ownerUid: 'uid-tox',
                        characterId: 'char-tox',
                        revision: 1
                    }
                } : {})
            }
        };
    }

    let savedStores;
    let savedGame;
    let savedAuth;
    let savedChar;
    let savedTokens;
    let savedCreatures;
    let savedConseq;

    beforeEach(() => {
        savedStores = [
            ['gameStore', getStore('gameStore')],
            ['authStore', getStore('authStore')],
            ['characterStore', getStore('characterStore')],
            ['characterTokenStore', getStore('characterTokenStore')],
            ['creatureStore', getStore('creatureStore')],
            ['inventoryStore', getStore('inventoryStore')],
            ['partyStore', getStore('partyStore')],
            ['conditionStore', getStore('conditionStore')]
        ];
        registerStore('gameStore', useGameStore);
        registerStore('authStore', useAuthStore);
        registerStore('characterStore', useCharacterStore);
        registerStore('characterTokenStore', useCharacterTokenStore);
        registerStore('creatureStore', useCreatureStore);
        registerStore('inventoryStore', useInventoryStore);
        registerStore('partyStore', usePartyStore);
        registerStore('conditionStore', useConditionStore);

        const g = useGameStore.getState();
        savedGame = {
            isInMultiplayer: g.isInMultiplayer,
            multiplayerRoom: g.multiplayerRoom,
            isGMMode: g.isGMMode,
            multiplayerSocket: g.multiplayerSocket,
            tokens: g.tokens,
            currentMapId: g.currentMapId,
            gridSize: g.gridSize,
            feetPerTile: g.feetPerTile
        };
        savedAuth = { user: useAuthStore.getState().user };
        const c = useCharacterStore.getState();
        savedChar = {
            class: c.class,
            currentCharacterId: c.currentCharacterId,
            stats: c.stats,
            health: c.health,
            actionPoints: c.actionPoints,
            mana: c.mana,
            tempActionPoints: c.tempActionPoints,
            tempMana: c.tempMana,
            classResource: c.classResource,
            syncWithMultiplayer: c.syncWithMultiplayer,
            syncResourcesWithMultiplayer: c.syncResourcesWithMultiplayer
        };
        savedTokens = { characterTokens: useCharacterTokenStore.getState().characterTokens };
        savedCreatures = { creatureTokens: useCreatureStore.getState().creatureTokens };
        const cq = useSpellConsequenceStore.getState();
        savedConseq = {
            owner: cq.owner,
            authoredEntries: cq.authoredEntries,
            authoredRoomId: cq.authoredRoomId,
            registryRevision: cq.registryRevision
        };
    });

    afterEach(() => {
        cleanup();
        jest.restoreAllMocks();
        replaceAuthoredRegistry(null, []);
        act(() => {
            selectOwnerAttachment(null);
            clearToSignedOut();
            useGameStore.setState(savedGame);
            useAuthStore.setState(savedAuth);
            useCharacterStore.setState(savedChar);
            useCharacterTokenStore.setState(savedTokens);
            useCreatureStore.setState(savedCreatures);
            useSpellConsequenceStore.setState(savedConseq);
            savedStores.forEach(([name, store]) => {
                if (store) registerStore(name, store);
            });
        });
    });

    it('renders calm Potency Die SVG emblem only in portal tooltip & popover while keeping main bar DOM free of <text>', () => {
        act(() => {
            useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null });
        });

        const { container, rerender } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 3, toxinVialsMax: 6, contraptionParts: 2, contraptionPartsMax: 5, potencyDie: 'd8' }}
                isOwner={true}
            />
        );

        expect(container.querySelector('text')).toBeNull();
        expect(container.querySelector('.toxi-potency-die-svg')).toBeNull();

        const bar = container.querySelector('.toxicologist-resource-bar');
        fireEvent.mouseEnter(bar);

        expect(container.querySelector('text')).toBeNull();
        const tooltip = document.querySelector('.toxicologist-tooltip');
        expect(tooltip).toBeInTheDocument();
        const tipDieSvg = tooltip.querySelector('.toxi-potency-die-svg[data-die="d8"]');
        expect(tipDieSvg).toBeInTheDocument();
        expect(tipDieSvg.querySelector('polygon')).toBeInTheDocument();
        expect(tipDieSvg.querySelector('text').textContent).toBe('d8');
        expect(within(tooltip).getByText('Potency Die: d8')).toBeInTheDocument();
        expect(within(tooltip).getByText(/Refine \(max face upgrades\) vs Apply \(non-depleting\)/)).toBeInTheDocument();

        fireEvent.mouseLeave(bar);
        fireEvent.click(bar);

        expect(container.querySelector('text')).toBeNull();
        const menu = document.querySelector('.toxicologist-menu-container');
        expect(menu).toBeInTheDocument();
        const menuDieSvg = menu.querySelector('.toxi-potency-die-svg[data-die="d8"]');
        expect(menuDieSvg).toBeInTheDocument();
        expect(menuDieSvg.querySelector('text').textContent).toBe('d8');
        expect(within(menu).getByText('d4 -> d6 -> d8 -> d10 -> d12 -> d20')).toBeInTheDocument();
        const d8Points = menuDieSvg.querySelector('polygon').getAttribute('points');

        rerender(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 3, toxinVialsMax: 6, contraptionParts: 2, contraptionPartsMax: 5, potencyDie: 'd20' }}
                isOwner={true}
            />
        );
        const updatedDieSvg = document.querySelector('.toxicologist-menu-container .toxi-potency-die-svg[data-die="d20"]');
        expect(updatedDieSvg).toBeInTheDocument();
        expect(updatedDieSvg.querySelector('polygon').getAttribute('points')).not.toBe(d8Points);
    });

    it('conceals Vials, Contraption Parts, and Potency Die across SVG, tooltip, and popover for hidden actors in multiplayer', () => {
        const hiddenTok = makeToxToken({
            toxinVials: 5,
            contraptionParts: 4,
            potencyDie: 'd12',
            hidden: true
        });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-observer' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-tox' },
                isGMMode: false,
                tokens: [hiddenTok],
                currentMapId: 'default'
            });
            useCharacterTokenStore.setState({ characterTokens: [hiddenTok] });
            replaceAuthoredRegistry('room-tox', []);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [],
                authoredRoomId: null,
                registryRevision: 0
            });
        });

        const { container } = render(
            <ToxicologistResourceBar
                classResource={{ toxinVials: 5, contraptionParts: 4, potencyDie: 'd12' }}
                isOwner={false}
                ownerUid="uid-tox"
                characterId="char-tox"
                tokenId="tok-tox"
            />
        );

        expect(container.querySelector('text')).toBeNull();
        expect(container.querySelectorAll('.toxi-phial.filled')).toHaveLength(0);
        expect(container.querySelectorAll('.toxi-cog.stocked')).toHaveLength(0);

        const bar = container.querySelector('.toxicologist-resource-bar');
        fireEvent.mouseEnter(bar);
        const tooltip = document.querySelector('.toxicologist-tooltip');
        expect(tooltip).toBeInTheDocument();
        expect(tooltip.textContent).toContain('Concealed');
        expect(tooltip.textContent).not.toContain('5/6');
        expect(tooltip.textContent).not.toContain('4/5');
        expect(tooltip.textContent).not.toContain('d12');
        expect(tooltip.querySelector('.toxi-potency-die-svg[data-die="concealed"] text').textContent).toBe('?');

        fireEvent.mouseLeave(bar);
        fireEvent.click(bar);
        const menu = document.querySelector('.toxicologist-menu-container');
        expect(menu).toBeInTheDocument();
        expect(within(menu).getByText(/Toxin Vials \(Concealed\)/)).toBeInTheDocument();
        expect(within(menu).getByText(/Contraption Parts \(Concealed\)/)).toBeInTheDocument();
        expect(within(menu).getByText('Potency Die: Concealed')).toBeInTheDocument();
        expect(menu.textContent).not.toContain('5/6');
        expect(menu.textContent).not.toContain('4/5');
        expect(menu.textContent).not.toContain('d12');
        expect(within(menu).getByRole('button', { name: 'Reset' })).toBeDisabled();
        expect(within(menu).getByRole('button', { name: 'Full Stock' })).toBeDisabled();
    });

    it('gates offline Vial/Part edits in multiplayer with TOX-Q1..TOX-Q4 notice and refreshes admitted spells on open', async () => {
        const acs = jest.requireMock('../../../../services/actorConsequenceService');
        acs.requestActorEvent.mockResolvedValue({ success: true, entries: [], creatureSources: [], revision: 1 });

        const tok = makeToxToken({ toxinVials: 3, contraptionParts: 2, potencyDie: 'd6' });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-tox' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-tox' },
                isGMMode: false,
                tokens: [tok],
                currentMapId: 'default'
            });
            useCharacterTokenStore.setState({ characterTokens: [tok] });
            useCharacterStore.setState({
                class: 'Toxicologist',
                currentCharacterId: 'char-tox',
                actionPoints: { current: 4, max: 4 },
                mana: { current: 10, max: 10 },
                classResource: tok.character.classResource
            });
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [],
                authoredRoomId: null,
                registryRevision: 0
            });
        });

        const onUpdate = jest.fn();
        const { container } = render(
            <ToxicologistResourceBar
                isOwner={true}
                ownerUid="uid-tox"
                characterId="char-tox"
                tokenId="tok-tox"
                onClassResourceUpdate={onUpdate}
            />
        );

        fireEvent.click(container.querySelector('.toxi-flank-left'));
        fireEvent.click(container.querySelector('.toxi-flank-right'));
        fireEvent.click(container.querySelectorAll('.toxi-phial')[4]);
        fireEvent.click(container.querySelectorAll('.toxi-cog')[3]);
        expect(onUpdate).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(container.querySelector('.toxicologist-resource-bar'));
        });
        const menu = document.querySelector('.toxicologist-menu-container');
        expect(menu).toBeInTheDocument();
        expect(within(menu).getByText('Offline tracker only — awaiting TOX-Q1..TOX-Q4')).toBeInTheDocument();

        const plusButtons = within(menu).getAllByRole('button', { name: '+1' });
        const minusButtons = within(menu).getAllByRole('button', { name: '-1' });
        const maxButtons = within(menu).getAllByRole('button', { name: 'Max' });
        plusButtons.forEach((btn) => expect(btn).toBeDisabled());
        minusButtons.forEach((btn) => expect(btn).toBeDisabled());
        maxButtons.forEach((btn) => expect(btn).toBeDisabled());
        expect(within(menu).getByRole('button', { name: 'Reset' })).toBeDisabled();
        expect(within(menu).getByRole('button', { name: 'Full Stock' })).toBeDisabled();
        expect(acs.requestActorEvent).toHaveBeenCalledWith('actor_authored_list', { roomId: 'room-tox' });
    });

    it('routes admitted composed Blight poison through SpellConsequenceHost with zero local pre-spend and enforces blockers', async () => {
        activatePrivateScope(createUserScope('uid-tox'));
        const admittedVenom = makeComposedVenomEntry('room-tox');
        const venomId = actionId(admittedVenom.definitionRef);

        const acs = jest.requireMock('../../../../services/actorConsequenceService');
        const sentApprovals = [];
        acs.requestActorEvent.mockImplementation(async (event, payload) => {
            if (event === 'actor_authored_list') {
                return { success: true, entries: [admittedVenom], creatureSources: [], revision: 1 };
            }
            if (event === 'actor_relationship_list') {
                return { success: true, value: 'enemy', revision: 1 };
            }
            if (event === 'actor_spell_approve') {
                sentApprovals.push(payload);
                return { success: false, code: 'awaiting_gm', contentHash: 'h-tox-venom' };
            }
            return { success: true };
        });
        acs.refreshActorSnapshot.mockResolvedValue({
            success: true,
            roomId: 'room-tox',
            actionEpoch: 1,
            commitSequence: 1
        });

        const tok = makeToxToken({ toxinVials: 3, contraptionParts: 2, potencyDie: 'd8', ap: 4, mana: 10 });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-tox' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-tox' },
                isGMMode: false,
                multiplayerSocket: { connected: true, emit: jest.fn(), on: jest.fn(), off: jest.fn() },
                tokens: [tok],
                currentMapId: 'default',
                gridSize: 50,
                feetPerTile: 5
            });
            useCharacterStore.setState({
                class: 'Toxicologist',
                currentCharacterId: 'char-tox',
                actionPoints: { current: 4, max: 4 },
                mana: { current: 10, max: 10 },
                tempActionPoints: 0,
                tempMana: 0,
                classResource: tok.character.classResource
            });
            useCharacterTokenStore.setState({ characterTokens: [tok] });
            useCreatureStore.setState({
                creatureTokens: [{
                    id: 'foe-tox',
                    mapId: 'default',
                    name: 'Bog Lurker',
                    state: {
                        currentHp: 24,
                        maxHp: 30,
                        tempHealth: 0,
                        conditions: [],
                        actorContract: { version: 1, ...foeRef, revision: 1 }
                    }
                }]
            });
            replaceAuthoredRegistry('room-tox', [admittedVenom]);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [admittedVenom],
                authoredRoomId: 'room-tox',
                registryRevision: 1
            });
            selectOwnerAttachment(tok.state.actorContract);
        });

        const { container, rerender } = render(
            <>
                <ToxicologistResourceBar
                    isOwner={true}
                    ownerUid="uid-tox"
                    characterId="char-tox"
                    tokenId="tok-tox"
                />
                <SpellConsequenceHost />
            </>
        );

        await act(async () => {
            fireEvent.click(container.querySelector('.toxicologist-resource-bar'));
        });
        let menu = document.querySelector('.toxicologist-menu-container');
        expect(within(menu).getByText('Admitted Toxicologist Poisons & Spells')).toBeInTheDocument();
        expect(within(menu).getByText('1 AP · 2 Mana')).toBeInTheDocument();

        const castBtn = within(menu).getByRole('button', { name: /Cast Viperheart Venom/i });
        expect(castBtn).toBeEnabled();
        await act(async () => {
            fireEvent.click(castBtn);
        });

        expect(document.querySelector('.toxicologist-menu-container')).not.toBeInTheDocument();
        expect(useSpellConsequenceStore.getState().owner).toEqual(
            expect.objectContaining({
                spellId: venomId,
                origin: { producer: 'toxicologist-hud', slotIndex: null }
            })
        );
        expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(4);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);

        const panel = screen.getByRole('dialog', { name: 'Supported spell cast' });
        await act(async () => {
            fireEvent.change(within(panel).getByLabelText(/^Target/), { target: { value: JSON.stringify(foeRef) } });
        });
        expect(within(panel).getByRole('heading', { name: /Viperheart Venom/i })).toBeInTheDocument();

        await act(async () => {
            fireEvent.change(within(panel).getByLabelText('d4 face 1'), { target: { value: '3' } });
        });
        await act(async () => {
            fireEvent.click(within(panel).getByRole('button', { name: 'Record physical roll' }));
        });

        const approveBtn = within(panel).getByRole('button', { name: /Approve exact price, target, effects and duration/i });
        expect(approveBtn).toBeEnabled();
        await act(async () => {
            fireEvent.click(approveBtn);
        });

        expect(sentApprovals).toHaveLength(1);
        expect(sentApprovals[0].price).toEqual({ ap: 1, mana: 2 });
        expect(sentApprovals[0].classPayment).toBeNull();
        expect(sentApprovals[0].effectTerms.direct).toEqual({ kind: 'damage', formula: '1d4', damageTypes: ['blight'] });
        expect(sentApprovals[0].effectTerms.condition.kind).toBe('periodic');
        expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(4);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);
        fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));

        // Low AP blocker
        const lowApTok = makeToxToken({ ap: 0, mana: 10 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowApTok] });
            useCharacterStore.setState({ actionPoints: { current: 0, max: 4 }, mana: { current: 10, max: 10 } });
        });
        rerender(
            <>
                <ToxicologistResourceBar isOwner={true} ownerUid="uid-tox" characterId="char-tox" tokenId="tok-tox" />
                <SpellConsequenceHost />
            </>
        );
        fireEvent.click(container.querySelector('.toxicologist-resource-bar'));
        menu = document.querySelector('.toxicologist-menu-container');
        expect(within(menu).getByRole('button', { name: /Cast Viperheart Venom/i })).toBeDisabled();
        expect(within(menu).getByText('Need 1 AP (have 0).')).toBeInTheDocument();

        // Low Mana blocker
        const lowManaTok = makeToxToken({ ap: 4, mana: 1 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowManaTok] });
            useCharacterStore.setState({ actionPoints: { current: 4, max: 4 }, mana: { current: 1, max: 10 } });
        });
        rerender(
            <>
                <ToxicologistResourceBar isOwner={true} ownerUid="uid-tox" characterId="char-tox" tokenId="tok-tox" />
                <SpellConsequenceHost />
            </>
        );
        expect(within(menu).getByText('Need 2 Mana (have 1).')).toBeInTheDocument();

        // Non-owner blocker
        const validTok = makeToxToken({ ap: 4, mana: 10 });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-observer' } });
            useCharacterTokenStore.setState({ characterTokens: [validTok] });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-tox' },
                isGMMode: false,
                tokens: [validTok],
                currentMapId: 'default'
            });
            replaceAuthoredRegistry('room-tox', [admittedVenom]);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [admittedVenom],
                authoredRoomId: 'room-tox',
                registryRevision: 1
            });
        });
        rerender(
            <>
                <ToxicologistResourceBar isOwner={false} ownerUid="uid-tox" characterId="char-tox" tokenId="tok-tox" />
                <SpellConsequenceHost />
            </>
        );
        expect(within(menu).getByRole('button', { name: /Cast Viperheart Venom/i })).toBeDisabled();
        expect(within(menu).getByText(/Owner only/i)).toBeInTheDocument();
    });

    it('recovers +1 contraptionParts (capped at max) without altering toxinVials on Short Rest, and refills both on Long Rest', () => {
        const syncResourcesSpy = jest.fn();
        act(() => {
            useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null });
            usePartyStore.setState({ partyMembers: [] });
            useConditionStore.setState({ clearAllConditions: jest.fn() });
            useCharacterStore.setState({
                currentCharacterId: 'char-tox-rest',
                class: 'Toxicologist',
                stats: { intelligence: 16, spirit: 12 },
                health: { current: 18, max: 24 },
                mana: { current: 6, max: 10 },
                actionPoints: { current: 2, max: 4 },
                classResource: {
                    type: 'toxinVialsContraptions',
                    current: 2,
                    max: 6,
                    toxinVials: 2,
                    toxinVialsMax: 6,
                    contraptionParts: 3,
                    contraptionPartsMax: 5
                },
                syncWithMultiplayer: jest.fn(),
                syncResourcesWithMultiplayer: syncResourcesSpy
            });
        });

        act(() => {
            useGameStore.getState().takeShortRest();
        });
        expect(useCharacterStore.getState().classResource.contraptionParts).toBe(4);
        expect(useCharacterStore.getState().classResource.toxinVials).toBe(2);

        act(() => {
            useGameStore.getState().takeShortRest();
        });
        expect(useCharacterStore.getState().classResource.contraptionParts).toBe(5);
        expect(useCharacterStore.getState().classResource.toxinVials).toBe(2);

        act(() => {
            useGameStore.getState().takeShortRest();
        });
        expect(useCharacterStore.getState().classResource.contraptionParts).toBe(5);
        expect(useCharacterStore.getState().classResource.toxinVials).toBe(2);

        act(() => {
            useGameStore.getState().takeLongRest();
        });
        expect(useCharacterStore.getState().classResource.toxinVials).toBe(6);
        expect(useCharacterStore.getState().classResource.contraptionParts).toBe(5);
        expect(syncResourcesSpy).toHaveBeenCalledWith({ classResource: 0 });
    });
});
