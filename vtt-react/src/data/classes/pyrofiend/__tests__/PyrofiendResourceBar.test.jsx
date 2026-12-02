import React, { useState } from 'react';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import PyrofiendResourceBar from '../components/PyrofiendResourceBar';
import ClassResourceBar from '../../../../components/hud/ClassResourceBar';
import { updateManagedClassResource } from '../../../classResourceContracts';
import useGameStore from '../../../../store/gameStore';
import useAuthStore from '../../../../store/authStore';
import useCharacterStore from '../../../../store/characterStore';
import useCharacterTokenStore from '../../../../store/characterTokenStore';
import useCreatureStore from '../../../../store/creatureStore';
import useInventoryStore from '../../../../store/inventoryStore';
import { getStore, registerStore } from '../../../../store/storeRegistry';
import { selectOwnerAttachment } from '../../../../services/actorConsequenceService';
import { replaceAuthoredRegistry } from '../../../../services/authoredAbilityRegistry';
import { useSpellConsequenceStore } from '../../../../services/spellConsequenceService';
import { actionId, CAPABILITY } from '../../../../services/authoredAbility';

describe('PyrofiendResourceBar Component (Scathrach Veil — Nine Swallowed Coals)', () => {
    let savedMultiplayer;

    beforeEach(() => {
        savedMultiplayer = useGameStore.getState().isInMultiplayer;
        useGameStore.setState({ isInMultiplayer: false });
    });

    afterEach(() => {
        cleanup();
        useGameStore.setState({ isInMultiplayer: savedMultiplayer });
    });

    it('renders the pure SVG furnace with 9 coals, anchor Veil/Ring + Debt Call state, and no text clutter in SVG', () => {
        const { container } = render(
            <PyrofiendResourceBar
                classResource={{ current: 4, max: 9 }}
                isOwner={true}
            />
        );

        // Check SVG existence and full-bleed 300x64 viewBox
        const svgElement = container.querySelector('.pyrofiend-caldera-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 300 64');

        // Check 9 coals
        const crucibles = container.querySelectorAll('.pyro-rune-crucible');
        expect(crucibles.length).toBe(9);

        // Check 4 filled coals
        const filled = container.querySelectorAll('.pyro-rune-crucible.filled');
        expect(filled.length).toBe(4);

        // Every seal carries its demonic rune glyph; lit seals burn double-stroked
        expect(container.querySelectorAll('.pyro-rune-crucible .pyro-rune-core, .pyro-rune-crucible .pyro-rune-etch').length).toBe(9);
        expect(container.querySelectorAll('.pyro-rune-crucible.filled .pyro-rune-fire').length).toBe(4);

        // Anchor displays Veil 4/9 · Ring II and Inactive Debt Call
        expect(screen.getByText('Veil 4/9 · Ring II')).toBeInTheDocument();
        expect(screen.getByText('Inactive')).toBeInTheDocument();

        // Zero text on the SVG bar itself (stage/bonus live in tooltip + menu)
        expect(container.querySelector('.pyrofiend-caldera-svg text')).toBeNull();
        // No HTML strips around the bar either
        expect(container.querySelector('.pyro-status-strip')).toBeNull();
        expect(container.querySelector('.pyro-readout-strip')).toBeNull();
    });

    it('marks surge/heresy/death states on the bar and Debt Call anchor pills', () => {
        const { container, rerender } = render(
            <PyrofiendResourceBar classResource={{ current: 5, max: 9 }} isOwner={true} />
        );
        expect(container.querySelector('.pyrofiend-resource-bar.surging')).toBeInTheDocument();

        rerender(<PyrofiendResourceBar classResource={{ current: 6, max: 9 }} isOwner={true} />);
        expect(container.querySelector('.pyrofiend-resource-bar.heresy')).toBeInTheDocument();

        rerender(<PyrofiendResourceBar classResource={{ current: 9, max: 9 }} isOwner={true} />);
        expect(container.querySelector('.pyrofiend-resource-bar.catastrophic')).toBeInTheDocument();
        expect(screen.getByText('Latched: 3/3 own turns')).toBeInTheDocument();

        rerender(<PyrofiendResourceBar classResource={{ current: 2, max: 9, debtCall: { latched: true, turnsRemaining: 0, expired: true } }} isOwner={true} />);
        expect(screen.getByText('Expired')).toBeInTheDocument();
    });

    it('exposes slider semantics for keyboard stoke/cool', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PyrofiendResourceBar
                classResource={{ current: 3, max: 9 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );
        const bar = container.querySelector('.pyrofiend-resource-bar');
        expect(bar).toHaveAttribute('role', 'slider');
        expect(bar).toHaveAttribute('aria-valuenow', '3');
        fireEvent.keyDown(bar, { key: 'ArrowRight' });
        expect(onUpdate).toHaveBeenCalledWith('current', 4);
    });

    it('clicking a seal ascends or cools straight to that stage without opening the menu', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PyrofiendResourceBar
                classResource={{ current: 3, max: 9 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        fireEvent.click(container.querySelector('.pyro-rune-crucible.rune-7'));
        expect(onUpdate).toHaveBeenCalledWith('current', 7);
        // Direct seal click must not toggle the controls menu
        expect(screen.queryByText(/Inferno: Stage/)).toBeNull();

        onUpdate.mockClear();
        fireEvent.click(container.querySelector('.pyro-rune-crucible.rune-1'));
        expect(onUpdate).toHaveBeenCalledWith('current', 1);
        expect(screen.queryByText(/Inferno: Stage/)).toBeNull();
    });

    it('opens unified context menu on click, shows Ring I-III & PYRO-S1 reason, and handles inferno adjustments', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PyrofiendResourceBar
                classResource={{ current: 3, max: 9 }}
                isOwner={true}
                onClassResourceUpdate={onUpdate}
            />
        );

        const bar = container.querySelector('.pyrofiend-resource-bar');
        fireEvent.click(bar);

        // Menu should be rendered in portal with Ring I-III thresholds and PYRO-S1 reason
        expect(screen.getByText(/Inferno: Stage 3\/9/)).toBeInTheDocument();
        expect(screen.getByText(/Ring II \(4–6\) · 4\+\/5\+ Surges/i)).toBeInTheDocument();
        expect(screen.getByText('Awaiting PYRO-S1 (combat-end reset, cooling & Mana Tax scope)')).toHaveClass('crm-action-reason');

        // Click +1 (Stoke)
        const stokeBtn = screen.getByText(/\+1 \(Stoke\)/);
        fireEvent.click(stokeBtn);
        expect(onUpdate).toHaveBeenCalledWith('current', 4);

        // Click -1 (Cool)
        const coolBtn = screen.getByText(/-1 \(Cool\)/);
        fireEvent.click(coolBtn);
        expect(onUpdate).toHaveBeenCalledWith('current', 2);
    });

    it('supports hover, focus, Escape dismissal, touch ? ClassTip toggle, and owner-only gating', () => {
        const { container, rerender } = render(
            <PyrofiendResourceBar classResource={{ current: 5, max: 9 }} isOwner={true} />
        );

        const bar = container.querySelector('.pyrofiend-resource-bar');
        const infoBtn = screen.getByRole('button', { name: 'Pyrofiend Inferno Veil info' });
        expect(infoBtn).toHaveClass('crm-info-btn');

        fireEvent.focus(bar);
        expect(document.querySelector('.pyrofiend-tooltip')).toBeInTheDocument();
        expect(screen.getByText(/Veil 0–9 crosses Ring I/i)).toBeInTheDocument();

        fireEvent.keyDown(bar, { key: 'Escape' });
        expect(document.querySelector('.pyrofiend-tooltip')).not.toBeInTheDocument();

        fireEvent.click(infoBtn);
        expect(document.querySelector('.pyrofiend-tooltip')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        fireEvent.click(infoBtn);
        expect(document.querySelector('.pyrofiend-tooltip')).not.toBeInTheDocument();

        // Hovering/focusing while toggling '?' opens and cleanly closes the tooltip without sticking
        fireEvent.mouseEnter(bar);
        fireEvent.focus(bar);
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        fireEvent.click(infoBtn);
        expect(infoBtn).toHaveAttribute('aria-pressed', 'true');
        expect(infoBtn).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        fireEvent.click(infoBtn);
        expect(infoBtn).toHaveAttribute('aria-pressed', 'false');
        expect(infoBtn).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        expect(document.querySelector('.pyrofiend-tooltip')).not.toBeInTheDocument();

        fireEvent.keyDown(bar, { key: 'Enter' });
        expect(screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' })).toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        rerender(<PyrofiendResourceBar classResource={{ current: 5, max: 9 }} isOwner={false} />);
        fireEvent.click(container.querySelector('.pyrofiend-resource-bar'));
        expect(screen.getByText('Owner only')).toHaveClass('crm-action-reason');
        expect(screen.getByText(/\+1 \(Stoke\)/).closest('button')).toBeDisabled();
    });

    it('renders correctly through ClassResourceBar router for Pyrofiend without text clutter', () => {
        const { container } = render(
            <ClassResourceBar
                characterClass="Pyrofiend"
                classResource={{ current: 7, max: 9 }}
                isOwner={true}
            />
        );

        const svgElement = container.querySelector('.pyrofiend-caldera-svg');
        expect(svgElement).toBeInTheDocument();
        expect(svgElement).toHaveAttribute('viewBox', '0 0 300 64');

        const filled = container.querySelectorAll('.pyro-rune-crucible.filled');
        expect(filled.length).toBe(7);

        expect(container.querySelector('.pyrofiend-caldera-svg text')).toBeNull();
    });

    it('the controlled slider latches at nine, retains the call when cooled, and counts three own turns', () => {
        let resource;
        const Bank = () => {
            const [value, setValue] = useState({ current: 8, max: 20 });
            resource = value;
            return <PyrofiendResourceBar classResource={value} isOwner={true}
                onClassResourceUpdate={(field, amount) => setValue(previous => updateManagedClassResource(previous, 'Pyrofiend', field, amount))} />;
        };
        const { container } = render(<Bank />);
        fireEvent.click(container.querySelector('.pyro-rune-crucible.rune-9'));
        expect(resource).toMatchObject({ current: 9, max: 9, debtCall: { latched: true, turnsRemaining: 3 } });
        fireEvent.click(container.querySelector('.pyrofiend-resource-bar'));
        fireEvent.click(screen.getByRole('button', { name: '0', exact: true }));
        expect(screen.getByText('Ring 0')).toBeInTheDocument();
        expect(screen.getByText('Debt Call latched: 3 own turns remaining')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Record next own turn' }));
        expect(resource.debtCall.turnsRemaining).toBe(2);
        fireEvent.click(screen.getByRole('button', { name: '9', exact: true }));
        expect(resource.debtCall.turnsRemaining).toBe(2);
        fireEvent.click(screen.getByRole('button', { name: 'Record next own turn' }));
        fireEvent.click(screen.getByRole('button', { name: 'Record next own turn' }));
        expect(screen.getByText('Debt Call expired — terminal consequence due')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Record next own turn' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: '0', exact: true }));
        expect(resource).toMatchObject({ current: 0, debtCall: { latched: true, expired: true, turnsRemaining: 0 } });
    });
});

describe('PyrofiendResourceBar multiplayer room projection, hidden privacy & admitted spell launcher', () => {
    const defRef = {
        definitionId: '22222222-2222-4222-8222-222222222222',
        definitionVersion: 1,
        definitionHash: 'b'.repeat(64),
    };
    const admittedEmberBolt = {
        definitionRef: defRef,
        revoked: false,
        creatureOnly: false,
        descriptor: {
            schemaVersion: 1,
            capabilityId: CAPABILITY,
            compilerVersion: 'cr-a1a-1',
            definitionRef: defRef,
            binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: 'pyrofiend' },
            price: { ap: 2, mana: 3 },
            targeting: { kind: 'single', maxTargets: 1, rangeFeet: 60, restriction: 'enemy' },
            effect: { kind: 'damage', dice: [{ count: 1, sides: 6 }], constant: 0, damageTypes: ['ember'] },
        },
        canonicalDefinition: {
            schemaVersion: 1,
            scope: { roomId: 'room-pyro' },
            definitionId: defRef.definitionId,
            definitionVersion: 1,
            name: 'Ember Bolt',
            description: 'Hurl a bolt of ember at one enemy.',
            binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: 'pyrofiend' },
            spellType: 'ACTION',
            castTimeType: 'IMMEDIATE',
            targeting: { kind: 'single', maxTargets: 1, rangeFeet: 60, restriction: 'enemy' },
            resourceCost: { actionPoints: 2, mana: 3 },
            effect: { kind: 'damage', formula: '1d6', damageTypes: ['ember'] },
        },
    };

    const makePyroToken = ({
        current = 5,
        debtCall = { latched: true, turnsRemaining: 2, expired: false, status: 'called' },
        ap = 2,
        mana = 10,
        hidden = false,
    } = {}) => ({
        id: 'tok-pyro',
        name: 'Kaelen',
        ownerUserId: 'uid-pyro',
        mapId: 'default',
        isPlayerToken: true,
        ...(hidden ? { hiddenFromPlayers: true } : {}),
        character: {
            id: 'char-pyro',
            name: 'Kaelen',
            class: 'Pyrofiend',
            actionPoints: { current: ap, max: 3 },
            mana: { current: mana, max: 20 },
            tempActionPoints: 0,
            tempMana: 0,
            classResource: {
                type: 'infernoVeil',
                current,
                max: 9,
                ring: current === 0 ? 0 : current <= 3 ? 1 : current <= 6 ? 2 : 3,
                debtCall,
            },
        },
        state: {
            ...(hidden ? { hiddenFromPlayers: true } : {}),
            actorContract: {
                version: 1,
                primary: true,
                kind: 'character',
                roomId: 'room-pyro',
                mapId: 'default',
                tokenId: 'tok-pyro',
                instanceId: 'inst-pyro',
                ownerUid: 'uid-pyro',
                characterId: 'char-pyro',
                revision: 1,
            },
        },
    });

    let savedStores;
    let savedGame;
    let savedAuth;
    let savedChar;
    let savedTokens;
    let savedConseq;
    let savedInnerWidth;
    let savedInnerHeight;

    beforeEach(() => {
        savedInnerWidth = window.innerWidth;
        savedInnerHeight = window.innerHeight;
        savedStores = [
            ['gameStore', getStore('gameStore')],
            ['authStore', getStore('authStore')],
            ['characterStore', getStore('characterStore')],
            ['characterTokenStore', getStore('characterTokenStore')],
            ['creatureStore', getStore('creatureStore')],
            ['inventoryStore', getStore('inventoryStore')],
        ];
        registerStore('gameStore', useGameStore);
        registerStore('authStore', useAuthStore);
        registerStore('characterStore', useCharacterStore);
        registerStore('characterTokenStore', useCharacterTokenStore);
        registerStore('creatureStore', useCreatureStore);
        registerStore('inventoryStore', useInventoryStore);

        const g = useGameStore.getState();
        savedGame = {
            isInMultiplayer: g.isInMultiplayer,
            multiplayerRoom: g.multiplayerRoom,
            isGMMode: g.isGMMode,
            tokens: g.tokens,
            currentMapId: g.currentMapId,
        };
        savedAuth = { user: useAuthStore.getState().user };
        const c = useCharacterStore.getState();
        savedChar = {
            class: c.class,
            currentCharacterId: c.currentCharacterId,
            actionPoints: c.actionPoints,
            mana: c.mana,
            tempActionPoints: c.tempActionPoints,
            tempMana: c.tempMana,
            classResource: c.classResource,
        };
        savedTokens = { characterTokens: useCharacterTokenStore.getState().characterTokens };
        const cq = useSpellConsequenceStore.getState();
        savedConseq = {
            owner: cq.owner,
            authoredEntries: cq.authoredEntries,
            authoredRoomId: cq.authoredRoomId,
            registryRevision: cq.registryRevision,
        };

        const tok = makePyroToken();
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-pyro' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-pyro' },
                isGMMode: false,
                tokens: [tok],
                currentMapId: 'default',
            });
            useCharacterTokenStore.setState({ characterTokens: [tok] });
            useCharacterStore.setState({
                class: 'Pyrofiend',
                currentCharacterId: 'char-pyro',
                actionPoints: { current: 2, max: 3 },
                mana: { current: 10, max: 20 },
                tempActionPoints: 0,
                tempMana: 0,
                classResource: { type: 'infernoVeil', current: 0, max: 9 },
            });
            replaceAuthoredRegistry('room-pyro', [admittedEmberBolt]);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [admittedEmberBolt],
                authoredRoomId: 'room-pyro',
                registryRevision: 1,
            });
            selectOwnerAttachment(tok.state.actorContract);
        });
    });

    afterEach(() => {
        cleanup();
        jest.restoreAllMocks();
        replaceAuthoredRegistry(null, []);
        window.innerWidth = savedInnerWidth;
        window.innerHeight = savedInnerHeight;
        act(() => {
            useGameStore.setState(savedGame);
            useAuthStore.setState(savedAuth);
            useCharacterStore.setState(savedChar);
            useCharacterTokenStore.setState(savedTokens);
            useSpellConsequenceStore.setState(savedConseq);
        });
        savedStores.forEach(([k, prev]) => {
            if (prev) registerStore(k, prev);
        });
    });

    it('reads committed room infernoVeil & debtCall over stale props and blocks offline mutations in multiplayer', () => {
        const onUpdate = jest.fn();
        const { container } = render(
            <PyrofiendResourceBar
                classResource={{ type: 'infernoVeil', current: 0, max: 9 }}
                isOwner={true}
                ownerUid="uid-pyro"
                characterId="char-pyro"
                tokenId="tok-pyro"
                onClassResourceUpdate={onUpdate}
            />
        );

        expect(screen.getByText('Veil 5/9 · Ring II')).toBeInTheDocument();
        expect(screen.getByText('Latched: 2/3 own turns')).toBeInTheDocument();
        expect(container.querySelector('.pyrofiend-resource-wrapper')).toHaveAttribute('data-pyro-veil', '5');
        expect(container.querySelector('.pyrofiend-resource-wrapper')).toHaveAttribute('data-pyro-ring', 'Ring II');
        expect(container.querySelector('.pyrofiend-resource-wrapper')).toHaveAttribute('data-pyro-debt', 'latched');

        fireEvent.click(container.querySelector('.pyro-rune-crucible.rune-8'));
        expect(onUpdate).not.toHaveBeenCalled();

        if (!screen.queryByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' })) {
            fireEvent.click(container.querySelector('.pyrofiend-resource-bar'));
        }
        const menu = screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' });
        expect(within(menu).getByText('Offline tracker only — awaiting PYRO-S1')).toHaveClass('crm-action-reason');
        expect(within(menu).getByText(/\+1 \(Stoke\)/).closest('button')).toBeDisabled();
    });

    it('conceals hidden Pyrofiend tokens from non-GM observers across bar, ClassTip, and menu', () => {
        const hiddenTok = makePyroToken({ current: 8, hidden: true });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-ally' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-pyro' },
                isGMMode: false,
                tokens: [hiddenTok],
            });
            useCharacterTokenStore.setState({ characterTokens: [hiddenTok] });
        });

        const { container } = render(
            <PyrofiendResourceBar
                classResource={{ type: 'infernoVeil', current: 8, max: 9 }}
                isOwner={false}
                ownerUid="uid-pyro"
                characterId="char-pyro"
                tokenId="tok-pyro"
            />
        );

        const wrapper = container.querySelector('.pyrofiend-resource-wrapper');
        expect(wrapper).toHaveAttribute('data-pyro-hidden', 'true');
        expect(wrapper).toHaveAttribute('data-pyro-veil', '0');
        expect(wrapper).toHaveAttribute('data-pyro-ring', 'Hidden');
        expect(wrapper).toHaveAttribute('data-pyro-debt', 'hidden');
        expect(screen.getByText('Veil Concealed')).toBeInTheDocument();
        expect(screen.getByText('Hidden')).toBeInTheDocument();
        expect(container.querySelectorAll('.pyro-rune-crucible.filled')).toHaveLength(0);

        fireEvent.click(screen.getByRole('button', { name: 'Pyrofiend Inferno Veil info' }));
        expect(screen.getByText('Concealed')).toBeInTheDocument();
        expect(screen.getByText(/Hidden actor — Inferno Veil is concealed/i)).toBeInTheDocument();

        fireEvent.click(container.querySelector('.pyrofiend-resource-bar'));
        const menu = screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' });
        expect(within(menu).getByText(/Token is hidden from players — Inferno Veil is withheld/i)).toBeInTheDocument();
        expect(within(menu).queryByText('Admitted Pyrofiend Spells')).not.toBeInTheDocument();
    });

    it('routes admitted Pyrofiend spells via routeSpellCast with zero local pre-spend and shows actionable blockers', () => {
        const { container, rerender } = render(
            <PyrofiendResourceBar
                isOwner={true}
                ownerUid="uid-pyro"
                characterId="char-pyro"
                tokenId="tok-pyro"
            />
        );

        fireEvent.click(container.querySelector('.pyrofiend-resource-bar'));
        let menu = screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' });
        const castBtn = within(menu).getByRole('button', { name: /Cast Ember Bolt/i });
        expect(castBtn).toBeEnabled();

        fireEvent.click(castBtn);
        expect(useSpellConsequenceStore.getState().owner).toEqual(
            expect.objectContaining({
                spellId: actionId(defRef),
                origin: { producer: 'pyrofiend-hud', slotIndex: null },
            })
        );
        expect(useCharacterTokenStore.getState().characterTokens[0].character.actionPoints.current).toBe(2);
        expect(useCharacterTokenStore.getState().characterTokens[0].character.mana.current).toBe(10);
        expect(screen.queryByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' })).not.toBeInTheDocument();

        // Low AP blocker
        const lowApTok = makePyroToken({ ap: 0, mana: 10 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowApTok] });
            useCharacterStore.setState({ actionPoints: { current: 0, max: 3 } });
        });
        rerender(<PyrofiendResourceBar isOwner={true} ownerUid="uid-pyro" characterId="char-pyro" tokenId="tok-pyro" />);
        fireEvent.click(container.querySelector('.pyrofiend-resource-bar'));
        menu = screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' });
        expect(within(menu).getByRole('button', { name: /Cast Ember Bolt/i })).toBeDisabled();
        expect(within(menu).getByText('Need 2 AP (have 0).')).toHaveClass('crm-action-reason');

        // Low Mana blocker
        const lowManaTok = makePyroToken({ ap: 2, mana: 1 });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [lowManaTok] });
            useCharacterStore.setState({ actionPoints: { current: 2, max: 3 }, mana: { current: 1, max: 20 } });
        });
        rerender(<PyrofiendResourceBar isOwner={true} ownerUid="uid-pyro" characterId="char-pyro" tokenId="tok-pyro" />);
        expect(within(menu).getByText('Need 3 Mana (have 1).')).toHaveClass('crm-action-reason');

        // Debt Call expired blocker
        const expiredTok = makePyroToken({
            ap: 2,
            mana: 10,
            current: 2,
            debtCall: { latched: true, turnsRemaining: 0, expired: true, status: 'expired' },
        });
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [expiredTok] });
            useCharacterStore.setState({ actionPoints: { current: 2, max: 3 }, mana: { current: 10, max: 20 } });
        });
        rerender(<PyrofiendResourceBar isOwner={true} ownerUid="uid-pyro" characterId="char-pyro" tokenId="tok-pyro" />);
        const spellsSection = menu.querySelector('.pyro-admitted-spells');
        expect(within(spellsSection).getByText('Debt Call expired — terminal consequence due')).toHaveClass('crm-action-reason');
        expect(within(menu).getByText('Awaiting PYRO-S1 (combat-end reset, cooling & Mana Tax scope)')).toHaveClass('crm-action-reason');

        // Unbound token blocker
        const unboundTok = {
            ...makePyroToken({
                ap: 2,
                mana: 10,
                debtCall: { latched: false, turnsRemaining: 3, expired: false, status: 'inactive' },
            }),
            state: {},
        };
        act(() => {
            useCharacterTokenStore.setState({ characterTokens: [unboundTok] });
            selectOwnerAttachment(null);
        });
        rerender(<PyrofiendResourceBar isOwner={true} ownerUid="uid-pyro" characterId="char-pyro" tokenId="tok-pyro" />);
        expect(within(spellsSection).getByText('Bind token in room')).toHaveClass('crm-action-reason');

        // Non-owner blocker (re-assert room state after principal handoff reset)
        const activeTok = makePyroToken({ ap: 2, mana: 10 });
        act(() => {
            useAuthStore.setState({ user: { uid: 'uid-observer' } });
            useGameStore.setState({
                isInMultiplayer: true,
                multiplayerRoom: { id: 'room-pyro' },
                isGMMode: false,
                tokens: [activeTok],
                currentMapId: 'default',
            });
            useCharacterTokenStore.setState({ characterTokens: [activeTok] });
            replaceAuthoredRegistry('room-pyro', [admittedEmberBolt]);
            useSpellConsequenceStore.setState({
                owner: null,
                authoredEntries: [admittedEmberBolt],
                authoredRoomId: 'room-pyro',
                registryRevision: 1,
            });
        });
        rerender(<PyrofiendResourceBar isOwner={false} ownerUid="uid-pyro" characterId="char-pyro" tokenId="tok-pyro" />);
        expect(within(spellsSection).getByText('Owner only')).toHaveClass('crm-action-reason');
    });

    it('clamps portal menu inside 1024x768 and 1440x1000 viewports', () => {
        const { container } = render(
            <PyrofiendResourceBar isOwner={true} ownerUid="uid-pyro" characterId="char-pyro" tokenId="tok-pyro" />
        );
        const bar = container.querySelector('.pyrofiend-resource-bar');

        window.innerWidth = 1024;
        window.innerHeight = 768;
        jest.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
            left: 880, right: 1018, top: 660, bottom: 734, width: 138, height: 74,
        });
        fireEvent.click(bar);
        const compactDialog = screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' });
        expect(parseFloat(compactDialog.style.left) + parseFloat(compactDialog.style.width)).toBeLessThanOrEqual(1014);
        expect(compactDialog.style.overflowY).toBe('auto');

        fireEvent.keyDown(document, { key: 'Escape' });
        window.innerWidth = 1440;
        window.innerHeight = 1000;
        bar.getBoundingClientRect.mockReturnValue({
            left: 4, right: 290, top: 40, bottom: 114, width: 286, height: 74,
        });
        fireEvent.click(bar);
        const wideDialog = screen.getByRole('dialog', { name: 'Pyrofiend Inferno Veil Menu' });
        expect(parseFloat(wideDialog.style.left)).toBeGreaterThanOrEqual(10);
        expect(parseFloat(wideDialog.style.maxHeight)).toBeLessThanOrEqual(560);
    });
});
