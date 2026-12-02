import React from 'react';
import { render, screen, fireEvent, within, act, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import PlaguebringerResourceBar from '../components/PlaguebringerResourceBar';
import ClassResourceBar from '../../../../components/hud/ClassResourceBar';
import SpellConsequenceHost from '../../../../components/hud/SpellConsequencePanel';
import { initStoreRegistry } from '../../../../store/initStoreRegistry';
import { getStore, registerStore } from '../../../../store/storeRegistry';
import useGameStore from '../../../../store/gameStore';
import useAuthStore from '../../../../store/authStore';
import useCharacterStore from '../../../../store/characterStore';
import useCharacterTokenStore from '../../../../store/characterTokenStore';
import useCreatureStore from '../../../../store/creatureStore';
import usePartyStore from '../../../../store/partyStore';
import useConditionStore from '../../../../store/conditionStore';
import { selectOwnerAttachment } from '../../../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../../../services/authoredAbilityRegistry';
import { useSpellConsequenceStore, closeOwnerPanel } from '../../../../services/spellConsequenceService';
import { actionId, definitionFromWizard, EFFECT_CAPABILITY } from '../../../../services/authoredAbility';
import { termsFor } from '../../../../services/authoredEffect';
import { sha256Hex } from '../../../../services/spellConsequence';
import { canonical } from '../../../../services/featherSlash';
import { whenHandoffIdle } from '../../../../persistence/authBootstrapGateBinding';

describe('PlaguebringerResourceBar Component (Cultivar Vat Apparatus)', () => {
    it('renders the pure SVG cultivar vat with 10 spore pods and no text clutter on the bar', () => {
        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 65, afflictions: 4, current: 65, max: 100 }}
                isOwner={true}
            />
        );

        // Check SVG existence and full-bleed 300x64 viewBox
        const svgElement = container.querySelector('.plaguebringer-vat-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 300 64');

        // Check center tri-spore heart exists
        expect(container.querySelector('.plague-center-emblem')).toBeInTheDocument();

        // Check 10 pods
        const nodules = container.querySelectorAll('.affliction-nodule');
        expect(nodules.length).toBe(10);

        // Check 4 active pods
        const activeNodules = container.querySelectorAll('.affliction-nodule.active');
        expect(activeNodules.length).toBe(4);

        // Zero text on the SVG bar itself
        expect(container.querySelector('text')).toBeNull();
    });

    it('offers a visible config cog that opens the setup menu', () => {
        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 50, afflictions: 3 }}
                isOwner={true}
            />
        );

        const cog = container.querySelector('.plague-cog');
        expect(cog).toBeInTheDocument();
        fireEvent.click(cog);
        expect(screen.getByText(/Virulence: 50\/100/)).toBeInTheDocument();
    });

    it('clicking a pod cultivates straight to that count without opening the menu', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 50, afflictions: 3 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        fireEvent.click(container.querySelector('.affliction-nodule.nodule-7'));
        expect(onUpdate).toHaveBeenCalledWith('afflictions', 7);
        expect(screen.queryByText(/Virulence: 50\/100/)).toBeNull();

        // Clicking the lit count withers one back
        onUpdate.mockClear();
        fireEvent.click(container.querySelector('.affliction-nodule.nodule-7'));
        expect(onUpdate).toHaveBeenCalledWith('afflictions', 6);
        expect(screen.queryByText(/Virulence: 50\/100/)).toBeNull();
    });

    it('arrow keys pour virulence', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 50, afflictions: 3 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );
        const bar = container.querySelector('.plaguebringer-resource-bar');
        fireEvent.keyDown(bar, { key: 'ArrowUp' });
        expect(onUpdate).toHaveBeenCalledWith('virulence', 55);
    });

    it('opens unified context menu on click and handles virulence/affliction adjustments', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 50, afflictions: 3 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const bar = container.querySelector('.plaguebringer-resource-bar');
        fireEvent.click(bar);

        // Menu should be rendered in portal
        expect(screen.getByText(/Virulence: 50\/100/)).toBeInTheDocument();

        // Click +10 Virulence
        const plus10Btn = screen.getByText('+10');
        fireEvent.click(plus10Btn);
        expect(onUpdate).toHaveBeenCalledWith('virulence', 60);

        // Click +1 Stack
        const plusStackBtn = screen.getByText(/\+1 Stack/);
        fireEvent.click(plusStackBtn);
        expect(onUpdate).toHaveBeenCalledWith('afflictions', 4);
    });

    it('renders correctly through ClassResourceBar router for Plaguebringer without text clutter', () => {
        const { container } = render(
            <ClassResourceBar
                characterClass="Plaguebringer"
                classResource={{ virulence: 80, afflictions: 6, current: 80, max: 100 }}
                isOwner={true}
            />
        );

        const svgElement = container.querySelector('.plaguebringer-vat-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 300 64');

        const activeNodules = container.querySelectorAll('.affliction-nodule.active');
        expect(activeNodules.length).toBe(6);

        expect(container.querySelector('text')).toBeNull();
    });
});

describe('Plaguebringer signed class loop slice: Wildcard slots, concealment, multiplayer gate, admitted Blight cast & Short Rest guard', () => {
    const ROOM_ID = 'room-pb-jest-1';
    const MAP_ID = 'default';
    const OWNER_UID = 'uid-pb-owner';
    const OBSERVER_UID = 'uid-pb-observer';
    const CHAR_ID = 'char-pb-jest';
    const OWNER_TOKEN_ID = 'tok-pb-jest';
    const FOE_TOKEN_ID = 'tok-pb-foe-jest';
    const DEF_ID = '33333333-3333-4333-8333-333333333333';

    let savedAuthState;
    let savedGameState;
    let savedCharState;
    let savedCharTokenState;
    let savedCreatureState;
    let savedSpellState;
    let origRandomUUID;

    const buildAdmittedBlightEntry = () => {
        const draft = {
            name: 'Blighted Wasting Curse',
            description: 'Immediate intelligence-scaled blight plus each-tick periodic blight.',
            spellType: 'ACTION',
            typeConfig: { castTimeType: 'IMMEDIATE' },
            effectTypes: ['damage', 'control'],
            damageConfig: {
                damageType: 'direct',
                elementType: 'blight',
                formula: '1d6 + intelligence',
                resolution: 'DICE',
            },
            controlConfig: {
                authoredCondition: {
                    profile: EFFECT_CAPABILITY,
                    effect: 'periodic',
                    periodicKind: 'damage',
                    periodicFormula: '1d6',
                    periodicDamageType: 'blight',
                    tickRoll: 'each-tick',
                    label: 'Wasting Blight',
                    expiryPolicy: 'target-start-count',
                    occurrences: 2,
                    durationText: '2 target turn starts',
                    gmNote: 'GM resolves eligibility, range and any save before confirming success.',
                },
            },
            targetingConfig: {
                targetingType: 'single',
                rangeType: 'ranged',
                rangeDistance: 30,
                maxTargets: 1,
                targetRestrictions: ['enemy'],
            },
            resourceCost: { actionPoints: 1, mana: 2 },
        };
        const record = {
            ...JSON.parse(JSON.stringify(draft)),
            authoredDraft: draft,
            authoredDefinitionId: DEF_ID,
        };
        const compiled = definitionFromWizard(record, {
            roomId: ROOM_ID,
            definitionVersion: 1,
            classId: 'plaguebringer',
        });
        expect(compiled.ok).toBe(true);
        const def = compiled.definition;
        const definitionHash = sha256Hex('mythrill:authored-effect:v1\n' + canonical(def));
        const definitionRef = {
            roomId: ROOM_ID,
            definitionId: DEF_ID,
            definitionVersion: 1,
            definitionHash,
        };
        return {
            definitionRef,
            canonicalDefinition: def,
            compilerVersion: 'p14-m5-composition-formula-1',
            revoked: false,
            creatureOnly: false,
            itemGranted: false,
            classId: 'plaguebringer',
            descriptor: {
                schemaVersion: 3,
                capabilityId: EFFECT_CAPABILITY,
                compilerVersion: 'p14-m5-composition-formula-1',
                definitionRef,
                binding: def.binding,
                price: { ap: 1, mana: 2 },
                targeting: def.targeting,
                effects: termsFor(def),
                executionEnabled: false,
            },
        };
    };

    const makePlaguebringerToken = ({
        virulence = 60,
        afflictions = 4,
        ap = 4,
        mana = 10,
        hidden = false,
        bound = true,
    } = {}) => ({
        id: OWNER_TOKEN_ID,
        name: 'Vespera',
        ownerUserId: OWNER_UID,
        mapId: MAP_ID,
        isPlayerToken: true,
        ...(hidden ? { hiddenFromPlayers: true } : {}),
        character: {
            id: CHAR_ID,
            name: 'Vespera',
            class: 'Plaguebringer',
            stats: { strength: 10, agility: 10, constitution: 10, intelligence: 14, spirit: 11, charisma: 10 },
            health: { current: 24, max: 30 },
            actionPoints: { current: ap, max: 4 },
            mana: { current: mana, max: 10 },
            tempHealth: 0,
            tempActionPoints: 0,
            tempMana: 0,
            classResource: {
                type: 'virulenceCultivation',
                virulence,
                current: virulence,
                max: 100,
                afflictions,
            },
        },
        state: bound ? {
            ...(hidden ? { hiddenFromPlayers: true } : {}),
            conditions: [],
            actorContract: {
                version: 1,
                primary: true,
                kind: 'character',
                roomId: ROOM_ID,
                mapId: MAP_ID,
                tokenId: OWNER_TOKEN_ID,
                instanceId: 'inst-pb-1',
                ownerUid: OWNER_UID,
                characterId: CHAR_ID,
                revision: 2,
            },
        } : {},
    });

    const makeEnemyToken = () => ({
        id: FOE_TOKEN_ID,
        name: 'Blighted Raider',
        creatureId: 'cre-raider',
        mapId: MAP_ID,
        position: { x: 150, y: 50 },
        state: {
            actorContract: {
                version: 1,
                kind: 'creature',
                roomId: ROOM_ID,
                mapId: MAP_ID,
                tokenId: FOE_TOKEN_ID,
                instanceId: 'inst-pb-foe-1',
                revision: 1,
            },
            currentHp: 40,
            maxHp: 40,
            currentMana: 10,
            maxMana: 10,
            currentActionPoints: 6,
            maxAP: 6,
            tempHealth: 0,
            tempMana: 0,
            tempActionPoints: 0,
            conditions: [],
        },
    });

    beforeAll(() => {
        initStoreRegistry();
    });

    beforeEach(() => {
        initStoreRegistry();
        localStorage.clear();
        savedAuthState = useAuthStore.getState();
        savedGameState = useGameStore.getState();
        savedCharState = useCharacterStore.getState();
        savedCharTokenState = useCharacterTokenStore.getState();
        savedCreatureState = useCreatureStore.getState();
        savedSpellState = useSpellConsequenceStore.getState();
        origRandomUUID = global.crypto?.randomUUID;
        let uuidSeq = 1;
        if (!global.crypto) {
            global.crypto = {};
        }
        global.crypto.randomUUID = () => `00000000-0000-4000-8000-${String(uuidSeq++).padStart(12, '0')}`;
    });

    afterEach(async () => {
        act(() => {
            cleanup();
            jest.restoreAllMocks();
            closeOwnerPanel();
            replaceAuthoredRegistry(null, []);
            useAuthStore.setState(savedAuthState, true);
        });
        await whenHandoffIdle();
        act(() => {
            useSpellConsequenceStore.setState(savedSpellState, true);
            useCharacterTokenStore.setState(savedCharTokenState, true);
            useCreatureStore.setState(savedCreatureState, true);
            useCharacterStore.setState(savedCharState, true);
            useGameStore.setState(savedGameState, true);
        });
        if (origRandomUUID) {
            global.crypto.randomUUID = origRandomUUID;
        }
    });

    it('renders calm 3-Wildcard-Slot SVG strip only in portal tooltip & popover while container.querySelector("text") stays null', () => {
        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 40, afflictions: 2, current: 40, max: 100 }}
                isOwner={true}
            />
        );

        expect(container.querySelector('text')).toBeNull();
        expect(container.querySelector('[data-pb-wildcard-slots-svg]')).toBeNull();

        const bar = container.querySelector('.plaguebringer-resource-bar');
        fireEvent.mouseEnter(bar);

        const tooltip = screen.getByRole('tooltip');
        const tipSvg = tooltip.querySelector('svg[data-pb-wildcard-slots-svg="true"]');
        expect(tipSvg).toBeInTheDocument();
        expect(tipSvg.querySelectorAll('[data-pb-wildcard-socket]')).toHaveLength(3);
        expect(tipSvg.querySelector('filter')).toBeNull();
        expect(tipSvg.querySelector('animate, animateTransform')).toBeNull();
        expect(within(tooltip).getAllByText(/Awaiting PB-Q1\.\.PB-Q4 & N6-CARDS/).length).toBeGreaterThanOrEqual(1);
        expect(tipSvg.querySelectorAll('text')).toHaveLength(2);
        expect(tipSvg.querySelectorAll('text')[0]).toHaveTextContent('3 Wildcard Slots (Aces / Jokers)');
        expect(tipSvg.querySelectorAll('text')[1]).toHaveTextContent('Awaiting PB-Q1..PB-Q4 & N6-CARDS');
        expect(container.querySelector('text')).toBeNull();

        fireEvent.click(container.querySelector('.plague-cog'));
        const dialog = screen.getByRole('dialog', { name: 'Plaguebringer Cultivar Menu' });
        const menuSvg = dialog.querySelector('svg[data-pb-wildcard-slots-svg="true"]');
        expect(menuSvg).toBeInTheDocument();
        expect(menuSvg.querySelectorAll('[data-pb-wildcard-socket]')).toHaveLength(3);
        expect(within(dialog).getAllByText(/Awaiting PB-Q1\.\.PB-Q4 & N6-CARDS/).length).toBeGreaterThanOrEqual(1);
        expect(menuSvg.querySelectorAll('text')).toHaveLength(2);
        expect(menuSvg.querySelectorAll('text')[1]).toHaveTextContent('Awaiting PB-Q1..PB-Q4 & N6-CARDS');
        expect(container.querySelector('text')).toBeNull();
    });

    it('conceals Virulence & Afflictions for hidden actors in multiplayer across bar, tooltip, and popover', async () => {
        const hiddenTok = makePlaguebringerToken({ virulence: 79, afflictions: 7, hidden: true });
        await act(async () => {
            useAuthStore.setState({ user: { uid: OBSERVER_UID } });
            await whenHandoffIdle();
        });
        act(() => {
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: ROOM_ID },
                isGMMode: false,
                tokens: [hiddenTok],
                currentMapId: MAP_ID,
            });
            useCharacterTokenStore.setState({ characterTokens: [hiddenTok] });
        });

        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 79, afflictions: 7, current: 79, max: 100 }}
                isOwner={false}
                ownerUid={OWNER_UID}
                characterId={CHAR_ID}
                tokenId={OWNER_TOKEN_ID}
            />
        );

        expect(container.querySelector('[data-pb-hidden="true"]')).toBeInTheDocument();
        expect(container.querySelectorAll('.affliction-nodule.active')).toHaveLength(0);
        expect(container.querySelector('text')).toBeNull();
        expect(container.innerHTML).not.toContain('79');
        expect(container.innerHTML).not.toContain('Peak Harvest');

        const bar = container.querySelector('.plaguebringer-resource-bar');
        expect(bar).toHaveAttribute('aria-label', 'Cultivar vat: concealed');

        fireEvent.mouseEnter(bar);
        const tooltip = screen.getByRole('tooltip');
        expect(within(tooltip).getByText('Concealed')).toBeInTheDocument();
        expect(within(tooltip).getByText(/Hidden actor — Virulence and Afflictions are concealed/i)).toBeInTheDocument();
        expect(tooltip.querySelector('svg[data-pb-wildcard-slots-svg="true"]')).toBeInTheDocument();
        expect(tooltip.textContent).not.toContain('79');
        expect(tooltip.textContent).not.toContain('7/10');

        fireEvent.click(bar);
        const dialog = screen.getByRole('dialog', { name: 'Plaguebringer Cultivar Menu' });
        expect(within(dialog).getAllByText('Concealed')).toHaveLength(2);
        expect(within(dialog).getByText(/Token is hidden from players — Virulence and Afflictions are concealed/i)).toBeInTheDocument();
        expect(dialog.querySelector('svg[data-pb-wildcard-slots-svg="true"]')).toBeInTheDocument();
        expect(within(dialog).queryByText('Admitted Plaguebringer Plagues & Spells')).toBeNull();
        expect(dialog.textContent).not.toContain('79');
        expect(dialog.textContent).not.toContain('7/10');
    });

    it('reads committed room resource over stale props and gates offline calibration in multiplayer (awaiting PB-Q1..PB-Q4)', async () => {
        const pbTok = makePlaguebringerToken({ virulence: 60, afflictions: 4 });
        const onUpdate = jest.fn();

        await act(async () => {
            useAuthStore.setState({ user: { uid: OWNER_UID } });
            await whenHandoffIdle();
        });
        act(() => {
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: ROOM_ID },
                isGMMode: false,
                tokens: [pbTok],
                currentMapId: MAP_ID,
            });
            useCharacterTokenStore.setState({ characterTokens: [pbTok] });
            useCharacterStore.setState({
                currentCharacterId: CHAR_ID,
                class: 'Plaguebringer',
            });
            selectOwnerAttachment(pbTok.state.actorContract);
        });

        const { container } = render(
            <PlaguebringerResourceBar
                classResource={{ virulence: 10, afflictions: 1, current: 10, max: 100 }}
                isOwner={true}
                ownerUid={OWNER_UID}
                characterId={CHAR_ID}
                tokenId={OWNER_TOKEN_ID}
                onClassResourceUpdate={onUpdate}
            />
        );

        expect(container.querySelectorAll('.affliction-nodule.active')).toHaveLength(4);
        const bar = container.querySelector('.plaguebringer-resource-bar');
        expect(bar).toHaveAttribute('aria-label', expect.stringContaining('virulence 60 of 100, 4 of 10 afflictions'));
        expect(container.querySelector('text')).toBeNull();

        fireEvent.click(container.querySelector('.affliction-nodule.nodule-9'));
        fireEvent.keyDown(bar, { key: 'ArrowUp' });
        expect(onUpdate).not.toHaveBeenCalled();

        fireEvent.click(container.querySelector('.plaguebringer-vat-svg rect'));
        expect(onUpdate).not.toHaveBeenCalled();

        const dialog = screen.getByRole('dialog', { name: 'Plaguebringer Cultivar Menu' });
        expect(within(dialog).getByText(/Virulence: 60\/100/)).toBeInTheDocument();
        expect(within(dialog).getByText('Offline tracker only — awaiting PB-Q1..PB-Q4')).toHaveClass('crm-action-reason');

        for (const label of ['-10', '-5', '+5', '+10', '-1 Stack', '+1 Stack', 'Reset', 'Max']) {
            expect(within(dialog).getByRole('button', { name: label })).toBeDisabled();
        }
    });

    it('discovers admitted Blight spell via syncIfStale, casts via routeSpellCast into SpellConsequenceHost with zero pre-spend, and shows blockers', async () => {
        const entry = buildAdmittedBlightEntry();
        const pbTok = makePlaguebringerToken({ virulence: 35, afflictions: 2, ap: 4, mana: 10 });
        const foeTok = makeEnemyToken();
        const emitted = [];
        let capturedApproval = null;

        const mockSocket = {
            connected: true,
            on: jest.fn(),
            off: jest.fn(),
            removeListener: jest.fn(),
            emit: jest.fn((event, payload, ack) => {
                emitted.push({ event, payload });
                if (typeof ack !== 'function') return;
                if (event === 'actor_authored_list') {
                    ack({ success: true, entries: [entry], revision: 1, creatureSources: [] });
                    return;
                }
                if (event === 'actor_snapshot') {
                    ack({
                        success: true,
                        roomId: ROOM_ID,
                        actionEpoch: 'epoch-pb-1',
                        commitSequence: 3,
                        replayFloor: 0,
                        actorProjection: { version: 1, roomId: ROOM_ID, epoch: 'proj-pb-1', cut: 1 },
                        maps: {
                            [MAP_ID]: {
                                id: MAP_ID,
                                characterTokens: { [OWNER_TOKEN_ID]: pbTok },
                                tokens: { [FOE_TOKEN_ID]: foeTok },
                            },
                        },
                    });
                    return;
                }
                if (event === 'actor_relationship_list') {
                    ack({ success: true, revision: 1, value: 'enemy' });
                    return;
                }
                if (event === 'actor_spell_list') {
                    ack({ success: true, pending: [], targetProposals: [] });
                    return;
                }
                if (event === 'actor_spell_approve') {
                    capturedApproval = payload;
                    ack({ success: false, code: 'awaiting_gm', approvalId: payload.approvalId, contentHash: 'c'.repeat(64) });
                    return;
                }
                ack({ success: true });
            }),
        };

        await act(async () => {
            useAuthStore.setState({ user: { uid: OWNER_UID } });
            await whenHandoffIdle();
        });
        act(() => {
            useCharacterStore.setState({
                id: CHAR_ID,
                currentCharacterId: CHAR_ID,
                name: 'Vespera',
                class: 'Plaguebringer',
                stats: { strength: 10, agility: 10, constitution: 10, intelligence: 14, spirit: 11, charisma: 10 },
                health: { current: 24, max: 30 },
                mana: { current: 10, max: 10 },
                actionPoints: { current: 4, max: 4 },
                tempHealth: 0,
                tempMana: 0,
                tempActionPoints: 0,
                classResource: { type: 'virulenceCultivation', virulence: 35, current: 35, max: 100, afflictions: 2 },
            });
            useCharacterTokenStore.setState({ characterTokens: [pbTok] });
            useCreatureStore.setState({
                creatureTokens: [foeTok],
                creatures: [{ id: 'cre-raider', name: 'Blighted Raider', maxHealth: 40 }],
            });
            useGameStore.setState({
                isInMultiplayer: true,
                isGMMode: false,
                currentRoomId: ROOM_ID,
                multiplayerRoom: { id: ROOM_ID },
                multiplayerSocket: mockSocket,
                currentMapId: MAP_ID,
                gridType: 'square',
                gridSize: 50,
                feetPerTile: 5,
            });
            selectOwnerAttachment(pbTok.state.actorContract);
        });

        const { container, rerender } = render(
            <>
                <PlaguebringerResourceBar
                    isOwner={true}
                    ownerUid={OWNER_UID}
                    characterId={CHAR_ID}
                    tokenId={OWNER_TOKEN_ID}
                />
                <SpellConsequenceHost />
            </>
        );

        // Open popover -> syncIfStale calls actor_authored_list and reveals Admitted Plaguebringer Plagues & Spells
        fireEvent.click(container.querySelector('.plaguebringer-resource-bar'));
        const dialog = screen.getByRole('dialog', { name: 'Plaguebringer Cultivar Menu' });
        expect(within(dialog).getByText('Admitted Plaguebringer Plagues & Spells')).toBeInTheDocument();

        const castBtn = await within(dialog).findByRole('button', { name: /Cast Blighted Wasting Curse/i });
        expect(castBtn).toBeEnabled();
        expect(emitted.some((e) => e.event === 'actor_authored_list')).toBe(true);
        expect(within(dialog).getByText(/1 AP · 2 Mana/)).toBeInTheDocument();
        expect(within(dialog).getByText(/1d6 \+ intelligence/)).toBeInTheDocument();

        // Click Cast -> closes popover, zero local pre-spend, opens real SpellConsequenceHost panel
        fireEvent.click(castBtn);
        expect(screen.queryByRole('dialog', { name: 'Plaguebringer Cultivar Menu' })).toBeNull();
        expect(useSpellConsequenceStore.getState().owner).toEqual(
            expect.objectContaining({
                spellId: actionId(entry.definitionRef),
                origin: expect.objectContaining({ producer: 'plaguebringer-hud' }),
            })
        );
        expect(useCharacterStore.getState().actionPoints.current).toBe(4);
        expect(useCharacterStore.getState().mana.current).toBe(10);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(4);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);

        const panel = await screen.findByRole('dialog', { name: 'Supported spell cast' });
        expect(within(panel).getByRole('heading', { name: 'Blighted Wasting Curse' })).toBeInTheDocument();

        const targetSelect = within(panel).getByLabelText(/^Target/i);
        const foeOption = Array.from(targetSelect.options).find((opt) => /Blighted Raider/i.test(opt.textContent));
        expect(foeOption).toBeTruthy();
        fireEvent.change(targetSelect, { target: { value: foeOption.value } });

        await waitFor(() => {
            expect(within(panel).getByText(/Target is an enemy of the caster\./i)).toBeInTheDocument();
        });

        jest.spyOn(Math, 'random').mockReturnValue(0.7); // floor(0.7 * 6) + 1 = 5 -> 5 + 14 = 19
        fireEvent.click(within(panel).getByRole('button', { name: /Roll 1d6 once/i }));

        await act(async () => {
            fireEvent.click(within(panel).getByRole('button', { name: /Approve exact price, target, effects and duration/i }));
        });
        await waitFor(() => expect(capturedApproval).not.toBeNull());
        expect(capturedApproval.rollAttributes).toEqual({ intelligence: 14 });
        expect(capturedApproval.formulaSourceRevision).toBe(2);
        expect(capturedApproval.formulaSourceHash).toMatch(/^[0-9a-f]{64}$/);
        expect(capturedApproval.roll.total).toBe(19);
        expect(capturedApproval.classPayment).toBeNull();
        expect(useCharacterStore.getState().actionPoints.current).toBe(4);
        expect(useCharacterStore.getState().mana.current).toBe(10);

        act(() => {
            closeOwnerPanel();
        });

        // Low AP blocker
        const lowApTok = makePlaguebringerToken({ ap: 0, mana: 10 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowApTok] });
            useCharacterStore.setState({ actionPoints: { current: 0, max: 4 } });
        });
        rerender(
            <PlaguebringerResourceBar
                isOwner={true}
                ownerUid={OWNER_UID}
                characterId={CHAR_ID}
                tokenId={OWNER_TOKEN_ID}
            />
        );
        fireEvent.click(container.querySelector('.plaguebringer-resource-bar'));
        let menu = screen.getByRole('dialog', { name: 'Plaguebringer Cultivar Menu' });
        expect(within(menu).getByRole('button', { name: /Cast Blighted Wasting Curse/i })).toBeDisabled();
        expect(within(menu).getByText('Need 1 AP (have 0).')).toHaveClass('crm-action-reason');

        // Low Mana blocker
        const lowManaTok = makePlaguebringerToken({ ap: 4, mana: 1 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowManaTok] });
            useCharacterStore.setState({ actionPoints: { current: 4, max: 4 }, mana: { current: 1, max: 10 } });
        });
        rerender(
            <PlaguebringerResourceBar
                isOwner={true}
                ownerUid={OWNER_UID}
                characterId={CHAR_ID}
                tokenId={OWNER_TOKEN_ID}
            />
        );
        expect(within(menu).getByText('Need 2 Mana (have 1).')).toHaveClass('crm-action-reason');

        // Unbound token blocker
        const unboundTok = makePlaguebringerToken({ ap: 4, mana: 10, bound: false });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [unboundTok] });
            useCharacterStore.setState({ actionPoints: { current: 4, max: 4 }, mana: { current: 10, max: 10 } });
            selectOwnerAttachment(null);
        });
        rerender(
            <PlaguebringerResourceBar
                isOwner={true}
                ownerUid={OWNER_UID}
                characterId={CHAR_ID}
                tokenId={OWNER_TOKEN_ID}
            />
        );
        expect(within(menu).getByText('Bind token in room first.')).toHaveClass('crm-action-reason');

        // Non-owner blocker
        const activeTok = makePlaguebringerToken({ ap: 4, mana: 10 });
        await act(async () => {
            useAuthStore.setState({ user: { uid: OBSERVER_UID } });
            await whenHandoffIdle();
        });
        act(() => {
            useGameStore.setState({
                isInMultiplayer: true,
                isGMMode: false,
                currentRoomId: ROOM_ID,
                multiplayerRoom: { id: ROOM_ID },
                multiplayerSocket: mockSocket,
                currentMapId: MAP_ID,
            });
            useCharacterTokenStore.setState({ characterTokens: [activeTok] });
            replaceAuthoredRegistry(ROOM_ID, [entry]);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [entry],
                authoredRoomId: ROOM_ID,
                registryRevision: 1,
            });
        });
        rerender(
            <PlaguebringerResourceBar
                isOwner={false}
                ownerUid={OWNER_UID}
                characterId={CHAR_ID}
                tokenId={OWNER_TOKEN_ID}
            />
        );
        expect(within(menu).getByText(/Owner only — only this character's player can cast/i)).toHaveClass('crm-action-reason');
    });

    it('useGameStore.getState().takeShortRest() cools virulenceCultivation current to 0 while retaining afflictions', () => {
        const prevStores = ['gameStore', 'characterStore', 'partyStore', 'conditionStore'].map((k) => [k, getStore(k)]);
        registerStore('gameStore', useGameStore);
        registerStore('characterStore', useCharacterStore);
        registerStore('partyStore', usePartyStore);
        registerStore('conditionStore', useConditionStore);

        try {
            act(() => {
                usePartyStore.setState({ partyMembers: [] });
                useCharacterStore.setState({
                    currentCharacterId: CHAR_ID,
                    class: 'Plaguebringer',
                    stats: { spirit: 14 },
                    health: { current: 15, max: 30 },
                    mana: { current: 5, max: 10 },
                    actionPoints: { current: 2, max: 4 },
                    classResource: {
                        type: 'virulenceCultivation',
                        virulence: 75,
                        current: 75,
                        max: 100,
                        afflictions: 4,
                        maxAfflictions: 10,
                    },
                    syncResourcesWithMultiplayer: jest.fn(),
                });
            });

            act(() => {
                useGameStore.getState().takeShortRest();
            });

            const after = useCharacterStore.getState().classResource;
            expect(after).toMatchObject({
                type: 'virulenceCultivation',
                current: 0,
                virulence: 0,
                afflictions: 4,
            });
        } finally {
            prevStores.forEach(([key, prev]) => {
                if (prev) registerStore(key, prev);
            });
        }
    });
});
