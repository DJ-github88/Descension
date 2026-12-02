import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellguardResourceBar from '../components/SpellguardResourceBar';
import ClassResourceBar from '../../../../components/hud/ClassResourceBar';
import SpellConsequenceHost from '../../../../components/hud/SpellConsequencePanel';
import { updateManagedClassResource } from '../../../classResourceContracts';
import { recordSpellguardIntake } from '../../../spellguardResourceContract';
import useGameStore from '../../../../store/gameStore';
import useAuthStore from '../../../../store/authStore';
import useCharacterStore from '../../../../store/characterStore';
import useCharacterTokenStore from '../../../../store/characterTokenStore';
import useCreatureStore from '../../../../store/creatureStore';
import useInventoryStore from '../../../../store/inventoryStore';
import useChatStore from '../../../../store/chatStore';
import useConditionStore from '../../../../store/conditionStore';
import usePartyStore from '../../../../store/partyStore';
import { getStore, registerStore } from '../../../../store/storeRegistry';
import { selectOwnerAttachment } from '../../../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../../../services/authoredAbilityRegistry';
import {
    useSpellConsequenceStore,
    consumeSpellReceipt
} from '../../../../services/spellConsequenceService';
import { actionId, definitionFromWizard, EFFECT_CAPABILITY } from '../../../../services/authoredAbility';
import * as spellConsequence from '../../../../services/spellConsequence';
import { canonical } from '../../../../services/featherSlash';
import { activatePrivateScope, clearToSignedOut } from '../../../../persistence/bootstrapPrivacyGate';
import { createUserScope } from '../../../../persistence/scopeModel';
import { loadLatestSpell, retainLatestSpell, spellContext } from '../../../../services/spellConsequenceCustody';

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
            projection: { roomId: 'room-sg', viewerRole: 'player', revision: 1, obligations: [], listeners: [] },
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
            projection: { success: true, roomId: 'room-sg', viewerRole: 'player', revision: 1, activations: [] },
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
            projection: { success: true, roomId: 'room-sg', viewerRole: 'player', revision: 1, effects: [] },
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

describe('SpellguardResourceBar Component (Damon Alchemical Tower Shield Apparatus)', () => {
    it('renders the pure SVG alchemical tower shield apparatus with 10 capacitor chambers and central AEP numeral', () => {
        const { container } = render(
            <SpellguardResourceBar
                classResource={{ current: 60, max: 100 }}
                isOwner={true}
            />
        );

        // Check SVG existence and 296x60 viewBox
        const svgElement = container.querySelector('.spellguard-apparatus-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 296 60');

        // Check Damon keystone exists
        const keystone = container.querySelector('.sg-keystone-module');
        expect(keystone).toBeInTheDocument();

        // 10 capacitor chambers total (5 left, 5 right)
        const chambers = container.querySelectorAll('.sg-chamber');
        expect(chambers).toHaveLength(10);

        // Siphon and Vent valves exist
        expect(container.querySelector('.sg-siphon-module')).toBeInTheDocument();
        expect(container.querySelector('.sg-vent-module')).toBeInTheDocument();
        expect(container.querySelector('.sg-tender-key')).toBeInTheDocument();

        // Only ONE text element on the SVG: the central AEP numeral
        const textElements = container.querySelectorAll('svg text');
        expect(textElements).toHaveLength(1);
        expect(textElements[0].textContent).toBe('60');
    });

    it('handles direct capacitor chamber clicks to set AEP', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <SpellguardResourceBar
                classResource={{ current: 20, max: 100 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const chambers = container.querySelectorAll('.sg-chamber');
        // Click 5th chamber (val 50)
        fireEvent.click(chambers[4]);
        expect(onUpdate).toHaveBeenCalledWith('current', 50);
    });

    it('handles Siphon (+10) and Vent (-10) valve clicks', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <SpellguardResourceBar
                classResource={{ current: 40, max: 100 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const siphon = container.querySelector('.sg-siphon-module');
        fireEvent.click(siphon);
        expect(onUpdate).toHaveBeenCalledWith('current', 50);

        const vent = container.querySelector('.sg-vent-module');
        fireEvent.click(vent);
        // Venting from 50 drops by 10 back to 40
        expect(onUpdate).toHaveBeenLastCalledWith('current', 40);
    });

    it('opens the portalled Forge-Tender popover on keystone click and executes quick calibration', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <SpellguardResourceBar
                classResource={{ current: 30, max: 100 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const keystone = container.querySelector('.sg-keystone-module');
        fireEvent.click(keystone);

        // Popover should be rendered in portal (document.body)
        expect(screen.getByText(/The Damon Forge-Tender/i)).toBeInTheDocument();

        // Click 75 Overcharge preset
        const preset75 = screen.getByText(/Overcharge \(75\)/i);
        fireEvent.click(preset75);
        expect(onUpdate).toHaveBeenCalledWith('current', 75);
    });

    it('renders correctly through ClassResourceBar router for Spellguard', () => {
        const { container } = render(
            <ClassResourceBar
                characterClass="Spellguard"
                classResource={{ current: 95, max: 100 }}
                isOwner={true}
            />
        );

        const svgElement = container.querySelector('.spellguard-apparatus-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 296 60');

        const textElements = container.querySelectorAll('svg text');
        expect(textElements).toHaveLength(1);
        expect(textElements[0].textContent).toBe('95');
    });

    it('controlled annulment and deflection reports bank residual once and retain the routed remainder', () => {
        let resource;
        const Bank = () => {
            const [value, setValue] = useState({ current: 0, max: 9, resonance: 0 });
            resource = value;
            return <SpellguardResourceBar classResource={value} isOwner={true}
                onClassResourceUpdate={(field, amount) => setValue(previous => updateManagedClassResource(previous, 'Spellguard', field, amount))} />;
        };
        const { container } = render(<Bank />);
        fireEvent.click(container.querySelector('.sg-keystone-module'));
        // Annulled 20 energy, 18 faded: only the remainder is banked.
        fireEvent.change(screen.getByLabelText('Intake interface'), { target: { value: 'annulment' } });
        fireEvent.change(screen.getByLabelText('Incoming energy'), { target: { value: '20' } });
        fireEvent.change(screen.getByLabelText('Dissipated energy'), { target: { value: '18' } });
        fireEvent.click(screen.getByRole('button', { name: 'Bank +2 AEP' }));
        expect(resource).toMatchObject({ current: 2, max: 100, aep: 2, resonance: 2, spellguardIntake: { totals: { captured: 2, dissipated: 18 } } });
        expect(resource.spellguardIntake.receipts).toHaveLength(1);
        expect(screen.getByRole('status')).toHaveTextContent('Banked +2 AEP');
        // The split resets after a catch, so the next catch defaults to keeping everything.
        expect(screen.getByLabelText('Dissipated energy')).toHaveValue(0);

        // Deflected 20, sent 19 away.
        fireEvent.change(screen.getByLabelText('Intake interface'), { target: { value: 'deflection' } });
        fireEvent.change(screen.getByLabelText('Redirected energy'), { target: { value: '19' } });
        fireEvent.click(screen.getByRole('button', { name: 'Bank +1 AEP' }));
        expect(resource).toMatchObject({ current: 3, spellguardIntake: { totals: { incoming: 40, captured: 3, redirected: 19, dissipated: 18 } } });
        expect(resource.spellguardIntake.receipts).toHaveLength(2);

        // Nothing kept: the bank button refuses.
        fireEvent.change(screen.getByLabelText('Redirected energy'), { target: { value: '20' } });
        expect(screen.getByRole('button', { name: 'Keep at least 1 to bank' })).toBeDisabled();
    });

    it('banks a whole catch in one step and logs overflow past 100', () => {
        let resource;
        const Bank = () => {
            const [value, setValue] = useState({ current: 90, max: 100 });
            resource = value;
            return <SpellguardResourceBar classResource={value} isOwner={true}
                onClassResourceUpdate={(field, amount) => setValue(previous => updateManagedClassResource(previous, 'Spellguard', field, amount))} />;
        };
        const { container } = render(<Bank />);
        fireEvent.click(container.querySelector('.sg-keystone-module'));
        fireEvent.change(screen.getByLabelText('Incoming energy'), { target: { value: '15' } });
        expect(screen.getByText(/5 won't fit/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Bank +10 AEP' }));
        expect(resource).toMatchObject({ current: 100, spellguardIntake: { totals: { captured: 15, banked: 10, overflow: 5 } } });
    });
});

function makeAegisWardAdmittedEntry(roomId = 'room-sg') {
    const draft = {
        name: 'Aegis Ward',
        description: 'Spellguard protective ward granting +3 Flat DR.',
        level: 1,
        spellType: 'ACTION',
        typeConfig: { school: 'arcane', castTimeType: 'IMMEDIATE' },
        effectTypes: ['control'],
        controlConfig: {
            authoredCondition: {
                profile: EFFECT_CAPABILITY,
                effect: 'damageReduction',
                drAmount: 3,
                label: 'Aegis Ward',
                expiryPolicy: 'gm-manual',
                durationText: 'Until the ward fades',
                gmNote: 'GM resolves eligibility, range and line of effect before confirming.'
            }
        },
        effectResolutions: { control: 'MANUAL' },
        targetingConfig: {
            targetingType: 'single',
            rangeType: 'ranged',
            rangeDistance: 30,
            maxTargets: 1,
            targetRestrictions: ['any']
        },
        resourceCost: { actionPoints: 1, mana: 2 }
    };
    const record = {
        ...JSON.parse(JSON.stringify(draft)),
        authoredDefinitionId: '33333333-3333-4333-8333-333333333333',
        authoredDraft: JSON.parse(JSON.stringify(draft))
    };
    const compiled = definitionFromWizard(record, { roomId, definitionVersion: 1, classId: 'spellguard' });
    expect(compiled.ok).toBe(true);
    const definitionHash = spellConsequence.sha256Hex(`mythrill:authored-effect:v1\n${canonical(compiled.definition)}`);
    const definitionRef = {
        roomId,
        definitionId: compiled.definition.definitionId,
        definitionVersion: 1,
        definitionHash
    };
    return {
        definitionRef,
        canonicalDefinition: compiled.definition,
        compilerVersion: 'p14-a10-effect-1',
        descriptor: {
            schemaVersion: 3,
            capabilityId: EFFECT_CAPABILITY,
            compilerVersion: 'p14-a10-effect-1',
            definitionRef,
            binding: compiled.definition.binding,
            price: { ap: 1, mana: 2 },
            targeting: compiled.definition.targeting,
            effects: compiled.definition.effects,
            timing: compiled.definition.timing,
            executionEnabled: false
        },
        revoked: false,
        creatureOnly: false
    };
}

describe('SpellguardResourceBar multiplayer room projection, concealment, admitted Flat DR loop & rest guards', () => {
    const pcRef = {
        kind: 'character',
        roomId: 'room-sg',
        mapId: 'default',
        tokenId: 'tok-sg',
        instanceId: 'inst-sg',
        ownerUid: 'uid-sg',
        characterId: 'char-sg'
    };
    const foeRef = {
        kind: 'creature',
        roomId: 'room-sg',
        mapId: 'default',
        tokenId: 'foe-sg',
        instanceId: 'inst-foe-sg'
    };

    const makeSpellguardToken = ({
        current = 65,
        ap = 4,
        mana = 10,
        hidden = false,
        bound = true
    } = {}) => ({
        id: 'tok-sg',
        name: 'Damon',
        ownerUserId: 'uid-sg',
        mapId: 'default',
        isPlayerToken: true,
        ...(hidden ? { hiddenFromPlayers: true } : {}),
        character: {
            id: 'char-sg',
            name: 'Damon',
            class: 'Spellguard',
            health: { current: 24, max: 30 },
            actionPoints: { current: ap, max: 4 },
            mana: { current: mana, max: 10 },
            tempHealth: 0,
            tempActionPoints: 0,
            tempMana: 0,
            classResource: {
                type: 'arcaneEnergyPoints',
                current,
                max: 100
            }
        },
        state: {
            ...(hidden ? { hiddenFromPlayers: true } : {}),
            conditions: [],
            ...(bound ? { actorContract: { version: 1, primary: true, ...pcRef, revision: 1 } } : {})
        }
    });

    let savedStores;
    let savedGame;
    let savedAuth;
    let savedChar;
    let savedTokens;
    let savedCreatures;
    let savedConseq;

    beforeEach(() => {
        localStorage.clear();
        clearToSignedOut();
        jest.restoreAllMocks();

        savedStores = [
            ['gameStore', getStore('gameStore')],
            ['authStore', getStore('authStore')],
            ['characterStore', getStore('characterStore')],
            ['characterTokenStore', getStore('characterTokenStore')],
            ['creatureStore', getStore('creatureStore')],
            ['inventoryStore', getStore('inventoryStore')],
            ['chatStore', getStore('chatStore')],
            ['conditionStore', getStore('conditionStore')],
            ['partyStore', getStore('partyStore')]
        ];
        registerStore('gameStore', useGameStore);
        registerStore('authStore', useAuthStore);
        registerStore('characterStore', useCharacterStore);
        registerStore('characterTokenStore', useCharacterTokenStore);
        registerStore('creatureStore', useCreatureStore);
        registerStore('inventoryStore', useInventoryStore);
        registerStore('chatStore', useChatStore);
        registerStore('conditionStore', useConditionStore);
        registerStore('partyStore', usePartyStore);

        const g = useGameStore.getState();
        savedGame = {
            isInMultiplayer: g.isInMultiplayer,
            multiplayerRoom: g.multiplayerRoom,
            isGMMode: g.isGMMode,
            tokens: g.tokens,
            currentMapId: g.currentMapId,
            multiplayerSocket: g.multiplayerSocket,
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
            classResource: c.classResource
        };
        savedTokens = { characterTokens: useCharacterTokenStore.getState().characterTokens };
        savedCreatures = { creatureTokens: useCreatureStore.getState().creatureTokens };
        const cq = useSpellConsequenceStore.getState();
        savedConseq = {
            owner: cq.owner,
            ownerStatus: cq.ownerStatus,
            gmPending: cq.gmPending,
            gmStatus: cq.gmStatus,
            authoredEntries: cq.authoredEntries,
            authoredRoomId: cq.authoredRoomId,
            registryRevision: cq.registryRevision
        };

        const acs = jest.requireMock('../../../../services/actorConsequenceService');
        acs.refreshActorSnapshot.mockResolvedValue({
            success: true,
            roomId: 'room-sg',
            actionEpoch: 'epoch-sg',
            commitSequence: 1
        });
        acs.requestActorEvent.mockResolvedValue({ success: true, entries: [], revision: 1 });
    });

    afterEach(() => {
        try {
            if (loadLatestSpell()) retainLatestSpell(spellContext(), { phase: 'reconciled', draft: null, supersedes: true });
        } catch (_) { /* noop */ }
        cleanup();
        clearToSignedOut();
        replaceAuthoredRegistry(null, []);
        act(() => {
            useGameStore.setState(savedGame);
            useAuthStore.setState(savedAuth);
            useCharacterStore.setState(savedChar);
            useCharacterTokenStore.setState(savedTokens);
            useCreatureStore.setState(savedCreatures);
            useSpellConsequenceStore.setState(savedConseq);
        });
        savedStores.forEach(([k, prev]) => {
            if (prev) registerStore(k, prev);
        });
    });

    it('reads committed room arcaneEnergyPoints over stale props and conceals hidden tokens (? / Concealed) with zero AEP leak', async () => {
        const tok = makeSpellguardToken({ current: 65 });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-sg' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-sg' },
                isGMMode: false,
                tokens: [tok],
                currentMapId: 'default'
            });
            useCharacterTokenStore.setState({ characterTokens: [tok] });
        });

        const { container, rerender } = render(
            <SpellguardResourceBar
                classResource={{ current: 10, max: 100 }}
                isOwner={true}
                ownerUid="uid-sg"
                characterId="char-sg"
                tokenId="tok-sg"
            />
        );

        const bar = container.querySelector('.spellguard-resource-bar');
        expect(bar).toHaveAttribute('data-spellguard-aep', '65');
        expect(bar).toHaveAttribute('aria-valuenow', '65');
        const svgTexts = container.querySelectorAll('svg text');
        expect(svgTexts).toHaveLength(1);
        expect(svgTexts[0].textContent).toBe('65');

        // Hidden token from unrelated observer (!isOwner && !isGMMode): zero AEP leak across SVG, tooltip, and popover
        const hiddenTok = makeSpellguardToken({ current: 85, hidden: true });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-observer' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-sg' },
                isGMMode: false,
                tokens: [hiddenTok]
            });
            useCharacterTokenStore.setState({ characterTokens: [hiddenTok] });
        });

        rerender(
            <SpellguardResourceBar
                classResource={{ current: 85, max: 100 }}
                isOwner={false}
                ownerUid="uid-sg"
                characterId="char-sg"
                tokenId="tok-sg"
            />
        );

        expect(bar).toHaveAttribute('data-spellguard-hidden', 'true');
        expect(bar).toHaveAttribute('data-spellguard-aep', 'concealed');
        expect(bar).toHaveAttribute('aria-label', 'Spellguard Aegis: Concealed');
        expect(container.querySelectorAll('svg text')).toHaveLength(1);
        expect(container.querySelector('svg text').textContent).toBe('?');
        expect(container.querySelectorAll('.sg-chamber.filled')).toHaveLength(0);

        fireEvent.mouseEnter(bar);
        const tooltip = screen.getByRole('tooltip');
        expect(tooltip).toHaveTextContent('Concealed');
        expect(tooltip).toHaveTextContent(/Hidden actor/i);
        expect(tooltip.textContent).not.toMatch(/85|Critical Resonance/);

        await act(async () => {
            fireEvent.click(container.querySelector('.sg-keystone-module'));
            await Promise.resolve();
            await Promise.resolve();
        });
        const menu = screen.getByRole('dialog', { name: 'Spellguard Forge-Tender Menu' });
        expect(within(menu).getByText('?')).toBeInTheDocument();
        expect(within(menu).getByText('Concealed')).toBeInTheDocument();
        expect(within(menu).getByText(/Token is hidden from players — AEP is withheld/i)).toBeInTheDocument();
        expect(within(menu).queryByText(/Admitted Spellguard Wards & Spells/i)).not.toBeInTheDocument();
        expect(menu.textContent).not.toMatch(/85|Critical Resonance/);

        // GM still sees committed AEP on a hidden token
        act(() => {
            useGameStore.setState({ isGMMode: true });
        });
        rerender(
            <SpellguardResourceBar
                classResource={{ current: 85, max: 100 }}
                isOwner={false}
                ownerUid="uid-sg"
                characterId="char-sg"
                tokenId="tok-sg"
            />
        );
        expect(container.querySelector('svg text').textContent).toBe('85');
        expect(bar).not.toHaveAttribute('data-spellguard-hidden');
    });

    it('gates offline AEP intake, calibration buttons, and SVG chamber/valve mutations in multiplayer (awaiting SPELLGUARD-Q1..SPELLGUARD-Q4)', async () => {
        const tok = makeSpellguardToken({ current: 40 });
        const onUpdate = jest.fn();
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-sg' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-sg' },
                isGMMode: false,
                tokens: [tok],
                currentMapId: 'default'
            });
            useCharacterTokenStore.setState({ characterTokens: [tok] });
        });

        const { container } = render(
            <SpellguardResourceBar
                classResource={{ current: 40, max: 100 }}
                isOwner={true}
                ownerUid="uid-sg"
                characterId="char-sg"
                tokenId="tok-sg"
                onClassResourceUpdate={onUpdate}
            />
        );

        const bar = container.querySelector('.spellguard-resource-bar');
        fireEvent.click(container.querySelector('.sg-siphon-module'));
        fireEvent.click(container.querySelectorAll('.sg-chamber')[7]);
        fireEvent.click(container.querySelector('.sg-vent-module'));
        fireEvent.keyDown(bar, { key: 'ArrowRight' });
        expect(onUpdate).not.toHaveBeenCalled();
        expect(container.querySelector('svg text').textContent).toBe('40');

        await act(async () => {
            fireEvent.click(container.querySelector('.sg-keystone-module'));
            await Promise.resolve();
            await Promise.resolve();
        });
        const menu = screen.getByRole('dialog', { name: 'Spellguard Forge-Tender Menu' });
        expect(within(menu).getByText('Offline tracker only — awaiting SPELLGUARD-Q1..SPELLGUARD-Q4')).toHaveClass('crm-action-reason');
        expect(within(menu).getByLabelText('Incoming energy')).toBeDisabled();
        expect(within(menu).getByRole('button', { name: /Bank \+20 AEP/i })).toBeDisabled();
        expect(within(menu).getByRole('button', { name: '-10' })).toBeDisabled();
        expect(within(menu).getByRole('button', { name: '+10' })).toBeDisabled();
        expect(within(menu).getByRole('button', { name: 'Vent to 0' })).toBeDisabled();
        expect(within(menu).getByRole('button', { name: /Overcharge \(75\)/i })).toBeDisabled();
    });

    it('discovers admitted Flat DR +3 ward, routes Cast via routeSpellCast into real SpellConsequenceHost (OwnerPanel), and approves with zero local pre-spend', async () => {
        activatePrivateScope(createUserScope('uid-sg'));
        const admittedWard = makeAegisWardAdmittedEntry('room-sg');
        const wardId = actionId(admittedWard.definitionRef);

        const acs = jest.requireMock('../../../../services/actorConsequenceService');
        const sentApprovals = [];
        acs.requestActorEvent.mockImplementation(async (event, payload) => {
            if (event === 'actor_authored_list') {
                return { success: true, entries: [admittedWard], creatureSources: [], revision: 1 };
            }
            if (event === 'actor_spell_approve') {
                sentApprovals.push(payload);
                return { success: false, code: 'awaiting_gm', contentHash: 'h-sg-aegis-ward' };
            }
            return { success: true };
        });

        const tok = makeSpellguardToken({ current: 30, ap: 4, mana: 10 });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-sg' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-sg' },
                isGMMode: false,
                multiplayerSocket: { connected: true, emit: jest.fn(), on: jest.fn(), off: jest.fn() },
                tokens: [tok],
                currentMapId: 'default',
                gridSize: 50,
                feetPerTile: 5
            });
            useCharacterStore.setState({
                currentCharacterId: 'char-sg',
                class: 'Spellguard',
                actionPoints: { current: 4, max: 4 },
                mana: { current: 10, max: 10 },
                tempActionPoints: 0,
                tempMana: 0,
                classResource: { type: 'arcaneEnergyPoints', current: 30, max: 100 }
            });
            useCharacterTokenStore.setState({ characterTokens: [tok] });
            useCreatureStore.setState({
                creatureTokens: [{
                    id: 'foe-sg',
                    mapId: 'default',
                    name: 'Arcane Sentinel',
                    state: {
                        currentHp: 40,
                        maxHp: 60,
                        tempHealth: 0,
                        conditions: [],
                        actorContract: { version: 1, ...foeRef, revision: 1 }
                    }
                }]
            });
            replaceAuthoredRegistry('room-sg', [admittedWard]);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [admittedWard],
                authoredRoomId: 'room-sg',
                registryRevision: 1
            });
            selectOwnerAttachment(tok.state.actorContract);
        });

        const { container, rerender } = render(
            <>
                <SpellguardResourceBar
                    isOwner={true}
                    ownerUid="uid-sg"
                    characterId="char-sg"
                    tokenId="tok-sg"
                />
                <SpellConsequenceHost />
            </>
        );

        fireEvent.click(container.querySelector('.sg-keystone-module'));
        let menu = screen.getByRole('dialog', { name: 'Spellguard Forge-Tender Menu' });
        expect(within(menu).getByText('Admitted Spellguard Wards & Spells')).toBeInTheDocument();
        expect(within(menu).getByText('Aegis Ward')).toBeInTheDocument();
        expect(within(menu).getByText('Flat DR +3')).toHaveAttribute('data-spellguard-flat-dr-badge', 'true');
        expect(within(menu).getByText('1 AP · 2 Mana')).toBeInTheDocument();

        const castBtn = within(menu).getByRole('button', { name: 'Cast Aegis Ward' });
        expect(castBtn).toBeEnabled();
        fireEvent.click(castBtn);

        // Popover closes; routeSpellCast opens SpellConsequenceHost with zero local pre-spend
        expect(screen.queryByRole('dialog', { name: 'Spellguard Forge-Tender Menu' })).not.toBeInTheDocument();
        expect(useSpellConsequenceStore.getState().owner).toEqual(
            expect.objectContaining({
                spellId: wardId,
                origin: { producer: 'spellguard-hud', slotIndex: null }
            })
        );
        expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(4);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.classResource.current).toBe(30);

        const panel = screen.getByRole('dialog', { name: 'Supported spell cast' });
        fireEvent.change(within(panel).getByLabelText(/^Target/), { target: { value: JSON.stringify(foeRef) } });
        expect(within(panel).getByText(/Adds Aegis Ward: Flat DR \+3/i)).toBeInTheDocument();

        await act(async () => {
            fireEvent.click(within(panel).getByRole('button', { name: /Approve exact price, target, effects and duration/i }));
        });

        expect(sentApprovals).toHaveLength(1);
        expect(sentApprovals[0].target).toEqual(foeRef);
        expect(sentApprovals[0].price).toEqual({ ap: 1, mana: 2 });
        expect(sentApprovals[0].classPayment).toBeNull();
        expect(sentApprovals[0].effectTerms.condition).toEqual({ kind: 'damageReduction', amount: 3, label: 'Aegis Ward' });
        expect(within(panel).getByText(/Awaiting consent \/ adjudication — not yet paid/i)).toBeInTheDocument();
        // Zero local pre-spend after owner approval
        expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(4);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.classResource.current).toBe(30);

        // GM acceptance receipt settles cleanly
        await act(async () => {
            consumeSpellReceipt({
                success: true,
                status: 'checkpoint-confirmed',
                receipt: {
                    version: 1,
                    roomId: 'room-sg',
                    submitterUid: 'gm-1',
                    commandId: 'cmd-sg-aegis-1',
                    commitSequence: 2,
                    acceptedAt: Date.now(),
                    checkpointRevision: 1,
                    source: pcRef,
                    target: foeRef,
                    authorization: { kind: 'owner-approval-gm', proposalId: sentApprovals[0].approvalId },
                    actors: [
                        { ref: pcRef, finalResources: { ap: { current: 3, temp: 0 }, mana: { current: 8, temp: 0 } } },
                        { ref: foeRef, conditions: [{ op: 'add', recordId: sentApprovals[0].approvalId, record: { id: sentApprovals[0].approvalId, recordId: sentApprovals[0].approvalId, name: 'Aegis Ward', effects: { damageReduction: 3 } } }] }
                    ],
                    adjudication: {
                        definitionId: sentApprovals[0].spell.definitionId,
                        definitionVersionOrHash: sentApprovals[0].spell.definitionHash,
                        finalAmount: 0,
                        adjustmentReason: '',
                        chosenResult: JSON.stringify({
                            capability: EFFECT_CAPABILITY,
                            approvalId: sentApprovals[0].approvalId,
                            kind: 'effect',
                            gmConfirmed: true,
                            roll: null,
                            direct: null,
                            condition: { kind: 'damageReduction', amount: 3, label: 'Aegis Ward' },
                            conditionInstanceId: sentApprovals[0].approvalId,
                            expiryPolicy: 'gm-manual',
                            spellName: 'Aegis Ward',
                            resolution: { gmConfirmed: true, timing: sentApprovals[0].effectTerms.timing, timingNote: 'OK', evidence: 'OK' }
                        })
                    }
                }
            });
        });
        expect(within(panel).getByText(/Accepted and paid/i)).toBeInTheDocument();
        fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));

        // Actionable blockers: low AP, low Mana, unbound token, observer
        const lowApTok = makeSpellguardToken({ ap: 0, mana: 10 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowApTok] });
            useCharacterStore.setState({ actionPoints: { current: 0, max: 4 } });
        });
        rerender(<><SpellguardResourceBar isOwner={true} ownerUid="uid-sg" characterId="char-sg" tokenId="tok-sg" /><SpellConsequenceHost /></>);
        fireEvent.click(container.querySelector('.sg-keystone-module'));
        menu = screen.getByRole('dialog', { name: 'Spellguard Forge-Tender Menu' });
        expect(within(menu).getByRole('button', { name: 'Cast Aegis Ward' })).toBeDisabled();
        expect(within(menu).getByText('Need 1 AP (have 0).')).toBeInTheDocument();

        const lowManaTok = makeSpellguardToken({ ap: 4, mana: 1 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowManaTok] });
            useCharacterStore.setState({ actionPoints: { current: 4, max: 4 }, mana: { current: 1, max: 10 } });
        });
        rerender(<><SpellguardResourceBar isOwner={true} ownerUid="uid-sg" characterId="char-sg" tokenId="tok-sg" /><SpellConsequenceHost /></>);
        expect(within(menu).getByRole('button', { name: 'Cast Aegis Ward' })).toBeDisabled();
        expect(within(menu).getByText('Need 2 Mana (have 1).')).toBeInTheDocument();

        const unboundTok = makeSpellguardToken({ ap: 4, mana: 10, bound: false });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [unboundTok] });
            useCharacterStore.setState({ actionPoints: { current: 4, max: 4 }, mana: { current: 10, max: 10 } });
            selectOwnerAttachment(null);
        });
        rerender(<><SpellguardResourceBar isOwner={true} ownerUid="uid-sg" characterId="char-sg" tokenId="tok-sg" /><SpellConsequenceHost /></>);
        expect(within(menu).getByRole('button', { name: 'Cast Aegis Ward' })).toBeDisabled();
        expect(within(menu).getByText('Bind token in room first.')).toBeInTheDocument();

        const reboundTok = makeSpellguardToken({ ap: 4, mana: 10, bound: true });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-observer' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-sg' },
                isGMMode: false,
                tokens: [reboundTok],
                currentMapId: 'default'
            });
            useCharacterTokenStore.setState({ characterTokens: [reboundTok] });
            replaceAuthoredRegistry('room-sg', [admittedWard]);
            useSpellConsequenceStore.setState({ authoredEntries: [admittedWard], authoredRoomId: 'room-sg', registryRevision: 1 });
        });
        rerender(<><SpellguardResourceBar isOwner={false} ownerUid="uid-sg" characterId="char-sg" tokenId="tok-sg" /><SpellConsequenceHost /></>);
        await act(async () => {
            await Promise.resolve();
        });
        expect(within(menu).getByRole('button', { name: 'Cast Aegis Ward' })).toBeDisabled();
        expect(within(menu).getByText(/Owner only — only this character's player can cast/i)).toBeInTheDocument();
    });

    it('excludes arcaneEnergyPoints on Short Rest (takeShortRest) and zeros AEP on Long Rest (resetClassResource)', () => {
        const intake = recordSpellguardIntake(
            { type: 'arcaneEnergyPoints', current: 0, max: 100 },
            { id: 'catch-short-rest', mode: 'containment', incoming: 45, captured: 45 }
        );
        expect(intake.accepted).toBe(true);

        const syncResourcesSpy = jest.fn();
        act(() => {
            useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null });
            usePartyStore.setState({ partyMembers: [] });
            useConditionStore.setState({ clearAllConditions: jest.fn() });
            useCharacterStore.setState({
                currentCharacterId: 'char-sg-rest',
                class: 'Spellguard',
                stats: { spirit: 14, intelligence: 16 },
                health: { current: 20, max: 30 },
                mana: { current: 6, max: 10 },
                actionPoints: { current: 2, max: 4 },
                classResource: { ...intake.resource, activeEffects: ['Aegis Ward'] },
                syncWithMultiplayer: jest.fn(),
                syncResourcesWithMultiplayer: syncResourcesSpy
            });
        });

        // Short Rest excludes arcaneEnergyPoints and preserves 45 AEP & receipts
        act(() => {
            useGameStore.getState().takeShortRest();
        });
        expect(useCharacterStore.getState().classResource.current).toBe(45);
        expect(useCharacterStore.getState().classResource.aep).toBe(45);
        expect(useCharacterStore.getState().classResource.spellguardIntake.receipts).toHaveLength(1);

        // Long Rest resetClassResource() grounds AEP to 0 while keeping intake receipts
        act(() => {
            useCharacterStore.getState().resetClassResource();
        });
        expect(useCharacterStore.getState().classResource).toMatchObject({
            type: 'arcaneEnergyPoints',
            current: 0,
            aep: 0,
            activeEffects: [],
            spellguardIntake: { totals: { captured: 45 } }
        });
        expect(syncResourcesSpy).toHaveBeenCalledWith({ classResource: 0 });
    });
});
