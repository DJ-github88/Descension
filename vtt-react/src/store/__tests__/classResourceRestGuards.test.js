import useGameStore from '../gameStore';
import { getStore, registerStore } from '../storeRegistry';
import { createResourceSlice } from '../characterSlices/resourceSlice';
import { GAMBLER_CARD_IDS, validateGamblerState } from '../../data/classes/gamblerData';
import { FATE_WEAVER_RESOURCE_RULES } from '../../data/classes/fateWeaverData';

const makeValidSettledGamblerState = () => ({
    type: 'gambler-hand',
    version: 1,
    fortune: 0,
    escrow: 0,
    pending: null,
    cards: {
        hand: GAMBLER_CARD_IDS.slice(0, 2),
        deck: GAMBLER_CARD_IDS.slice(2, 12),
        discard: GAMBLER_CARD_IDS.slice(12),
        'pending-wager': []
    }
});

describe('A08 Class Resource Short & Long Rest Guards', () => {
    it('excludes non-rest-recovery class resources from gameStore.takeShortRest generic healing', () => {
        const excludedSamples = [
            { type: 'devotionGauge', current: 2, max: 6, damage: 20, earnedLevels: 2, spentLevels: 1, bonusLevels: 1 },
            { type: 'elementalSpheres', current: 2, max: 12, spheres: ['arcane', 'ember'] },
            { type: 'musicalNotes', current: 3, max: 35, notes: [2, 0, 0, 0, 1, 0, 0] },
            { type: 'hunterFlow', current: 3, min: 1, max: 4, sharedWithCompanion: true },
            { type: 'fate-links', current: 1, max: 3, state: { reserved: 2 } },
            { type: 'gambler-hand', current: 2, max: 7, state: makeValidSettledGamblerState() }
        ];

        const previousStores = ['characterStore', 'partyStore', 'conditionStore'].map((key) => [key, getStore(key)]);
        registerStore('partyStore', { getState: () => ({ partyMembers: [] }) });
        registerStore('conditionStore', { getState: () => ({ clearAllConditions: jest.fn() }) });

        try {
            for (const sample of excludedSamples) {
                const updateSpy = jest.fn();
                const syncSpy = jest.fn();
                const className = sample.type === 'devotionGauge'
                    ? 'Martyr'
                    : sample.type === 'elementalSpheres'
                        ? 'Arcanoneer'
                        : sample.type === 'musicalNotes'
                            ? 'Minstrel'
                            : sample.type === 'hunterFlow'
                                ? 'Hunter'
                                : sample.type === 'fate-links'
                                    ? 'Fate Weaver'
                                    : 'Gambler';
                registerStore('characterStore', {
                    getState: () => ({
                        class: className,
                        classResource: { ...sample },
                        stats: { spirit: 18 },
                        updateClassResource: updateSpy,
                        syncResourcesWithMultiplayer: syncSpy
                    })
                });

                useGameStore.getState().takeShortRest();
                expect(updateSpy).not.toHaveBeenCalled();
                expect(syncSpy).not.toHaveBeenCalled();
            }
        } finally {
            previousStores.forEach(([key, prev]) => registerStore(key, prev));
        }
    });

    it('cools infernoVeil current to 0 on short rest while leaving debtCall untouched', () => {
        const updateSpy = jest.fn();
        const syncSpy = jest.fn();
        const previousStores = ['characterStore', 'partyStore', 'conditionStore'].map((key) => [key, getStore(key)]);
        registerStore('partyStore', { getState: () => ({ partyMembers: [] }) });
        registerStore('conditionStore', { getState: () => ({ clearAllConditions: jest.fn() }) });
        registerStore('characterStore', {
            getState: () => ({
                class: 'Pyrofiend',
                classResource: {
                    type: 'infernoVeil',
                    current: 7,
                    max: 9,
                    debtCall: { latched: true, turnsRemaining: 2, expired: false, status: 'called', processedOwnTurns: ['t1'] }
                },
                stats: { spirit: 12 },
                updateClassResource: updateSpy,
                syncResourcesWithMultiplayer: syncSpy
            })
        });

        try {
            useGameStore.getState().takeShortRest();
            expect(updateSpy).toHaveBeenCalledWith('current', 0, true, true);
            expect(syncSpy).toHaveBeenCalledWith({ classResource: 0 });
        } finally {
            previousStores.forEach(([key, prev]) => registerStore(key, prev));
        }
    });

    it('preserves fate-links on long-rest resetClassResource because refreshOnLongRest is false', () => {
        expect(FATE_WEAVER_RESOURCE_RULES.refreshOnLongRest).toBe(false);
        const initial = { type: 'fate-links', current: 1, max: 3, tokens: 3 };
        let state = {
            class: 'Fate Weaver',
            level: 3,
            stats: { spirit: 12 },
            classResource: initial,
            currentCharacterId: null,
            updateEquipmentState: jest.fn(),
            syncResourcesWithMultiplayer: jest.fn()
        };
        const set = jest.fn((updater) => {
            const patch = typeof updater === 'function' ? updater(state) : updater;
            state = { ...state, ...patch };
        });
        const get = () => state;
        const slice = createResourceSlice(set, get);
        slice.resetClassResource();

        expect(set).not.toHaveBeenCalled();
        expect(state.classResource).toEqual(initial);
    });

    it('blocks gambler-hand long-rest reset while pending wager exists and resets settled state', () => {
        const pendingStateObj = {
            type: 'gambler-hand',
            version: 1,
            fortune: 1,
            escrow: 2,
            pending: { id: 'w-1', kind: 'attack', stake: 2, cardIds: [GAMBLER_CARD_IDS[0], GAMBLER_CARD_IDS[1]] },
            cards: {
                hand: GAMBLER_CARD_IDS.slice(2, 5),
                deck: GAMBLER_CARD_IDS.slice(5, 19),
                discard: [GAMBLER_CARD_IDS[19]],
                'pending-wager': [GAMBLER_CARD_IDS[0], GAMBLER_CARD_IDS[1]]
            }
        };
        expect(validateGamblerState(pendingStateObj).ok).toBe(true);
        const pendingResource = {
            type: 'gambler-hand',
            current: 1,
            max: 7,
            state: pendingStateObj
        };

        let pendingState = {
            class: 'Gambler',
            level: 3,
            stats: { charisma: 14 },
            classResource: pendingResource,
            currentCharacterId: null,
            updateEquipmentState: jest.fn(),
            syncResourcesWithMultiplayer: jest.fn()
        };
        const pendingSet = jest.fn();
        createResourceSlice(pendingSet, () => pendingState).resetClassResource();
        expect(pendingSet).not.toHaveBeenCalled();

        const settledStateObj = makeValidSettledGamblerState();
        expect(validateGamblerState(settledStateObj).ok).toBe(true);
        const settledResource = {
            type: 'gambler-hand',
            current: 0,
            max: 7,
            state: settledStateObj
        };
        let settledState = {
            class: 'Gambler',
            level: 3,
            stats: { charisma: 14 },
            classResource: settledResource,
            currentCharacterId: null,
            updateEquipmentState: jest.fn(),
            syncResourcesWithMultiplayer: jest.fn()
        };
        const settledSet = jest.fn((updater) => {
            const patch = typeof updater === 'function' ? updater(settledState) : updater;
            settledState = { ...settledState, ...patch };
        });
        createResourceSlice(settledSet, () => settledState).resetClassResource();

        expect(settledSet).toHaveBeenCalled();
        expect(settledState.classResource.state.fortune).toBe(3);
        expect(settledState.classResource.state.cards.hand).toHaveLength(5);
        expect(settledState.classResource.state.cards.deck).toHaveLength(15);
        expect(settledState.classResource.state.cards.discard).toEqual([]);
        expect(settledState.classResource.state.cards['pending-wager']).toEqual([]);
    });

    it('cools infernoVeil current to 0 on long-rest resetClassResource while preserving latched debtCall', () => {
        const latchedCall = { latched: true, turnsRemaining: 2, expired: false, status: 'called', processedOwnTurns: ['t1'] };
        let state = {
            class: 'Pyrofiend',
            level: 4,
            stats: { intelligence: 16 },
            classResource: { type: 'infernoVeil', current: 8, max: 9, debtCall: latchedCall },
            currentCharacterId: null,
            updateEquipmentState: jest.fn(),
            syncResourcesWithMultiplayer: jest.fn()
        };
        const set = jest.fn((updater) => {
            const patch = typeof updater === 'function' ? updater(state) : updater;
            state = { ...state, ...patch };
        });
        createResourceSlice(set, () => state).resetClassResource();

        expect(set).toHaveBeenCalled();
        expect(state.classResource.current).toBe(0);
        expect(state.classResource.debtCall).toMatchObject({ latched: true, turnsRemaining: 2, status: 'called' });
    });

    it('resets Minstrel musicalNotes from [2,0,2,0,0,0,0] (current: 4) to [0,0,0,0,0,0,0] (current: 0, max: 35) on long-rest resetClassResource', () => {
        let state = {
            class: 'Minstrel',
            level: 3,
            stats: { spirit: 14 },
            classResource: { type: 'musicalNotes', notes: [2, 0, 2, 0, 0, 0, 0], current: 4, max: 35 },
            currentCharacterId: null,
            updateEquipmentState: jest.fn(),
            syncResourcesWithMultiplayer: jest.fn()
        };
        const set = jest.fn((updater) => {
            const patch = typeof updater === 'function' ? updater(state) : updater;
            state = { ...state, ...patch };
        });
        createResourceSlice(set, () => state).resetClassResource();

        expect(set).toHaveBeenCalled();
        expect(state.classResource).toMatchObject({
            type: 'musicalNotes',
            notes: [0, 0, 0, 0, 0, 0, 0],
            current: 0,
            max: 35
        });
        expect(state.syncResourcesWithMultiplayer).toHaveBeenCalledWith({ classResource: 0 });
    });
});
