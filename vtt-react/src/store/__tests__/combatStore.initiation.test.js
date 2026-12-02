import useCombatStore from '../combatStore';
import { registerStore } from '../storeRegistry';

describe('combatStore: Normal Combat Initiation with PC and Placed Creatures', () => {
    let mockGameStore;
    let mockCharacterStore;
    let mockSocket;

    beforeEach(() => {
        useCombatStore.getState().forceResetCombat();
        useCombatStore.getState().resetMovementState();
        useCombatStore.getState().initializeStore();

        mockSocket = {
            connected: true,
            emit: jest.fn()
        };

        mockGameStore = {
            getState: jest.fn(() => ({
                isInMultiplayer: true,
                multiplayerSocket: mockSocket,
                multiplayerRoom: { id: 'room-1' },
                isGMMode: true
            }))
        };

        mockCharacterStore = {
            getState: jest.fn(() => ({
                name: 'Local Hero',
                stats: { agility: 10 },
                derivedStats: { moveSpeed: 30 }
            }))
        };

        registerStore('gameStore', mockGameStore);
        registerStore('characterStore', mockCharacterStore);
    });

    it('1. retains primary player character token alongside creature tokens and includes actorRefs', () => {
        const pcToken = {
            id: 'pc-1',
            mapId: 'map-1',
            ownerUserId: 'user-ilse',
            character: {
                id: 'ilse',
                name: 'Ilse',
                class: 'Arcanoneer',
                stats: { agility: 16 },
                actionPoints: { current: 3, max: 5 }
            },
            state: {
                actorContract: {
                    version: 1,
                    kind: 'character',
                    roomId: 'room-1',
                    mapId: 'map-1',
                    tokenId: 'pc-1',
                    ownerUid: 'user-ilse',
                    characterId: 'ilse',
                    primary: true
                }
            }
        };

        const creatureToken = {
            id: 'foe-1',
            creatureId: 'c-stalker',
            name: 'Grimmstalk',
            mapId: 'map-1',
            state: {
                currentActionPoints: 4,
                actorContract: {
                    version: 1,
                    kind: 'creature',
                    roomId: 'room-1',
                    mapId: 'map-1',
                    tokenId: 'foe-1'
                }
            }
        };

        const creatures = [
            {
                id: 'c-stalker',
                name: 'Grimmstalk',
                stats: { agility: 12, maxActionPoints: 4 }
            }
        ];

        // Start combat with PC and creature
        useCombatStore.getState().startCombat([pcToken, creatureToken], creatures);

        const state = useCombatStore.getState();
        expect(state.isInCombat).toBe(true);
        expect(state.turnOrder.length).toBe(2);

        const pcCombatant = state.turnOrder.find(c => c.tokenId === 'pc-1');
        expect(pcCombatant).toBeDefined();
        expect(pcCombatant.isCharacterToken).toBe(true);
        expect(pcCombatant.name).toBe('Ilse');
        expect(pcCombatant.actorRef).toEqual({
            kind: 'character',
            roomId: 'room-1',
            mapId: 'map-1',
            tokenId: 'pc-1',
            ownerUid: 'user-ilse',
            characterId: 'ilse'
        });

        const foeCombatant = state.turnOrder.find(c => c.tokenId === 'foe-1');
        expect(foeCombatant).toBeDefined();
        expect(foeCombatant.isCharacterToken).toBe(false);
        expect(foeCombatant.name).toBe('Grimmstalk');
        expect(foeCombatant.actorRef).toEqual({
            kind: 'creature',
            roomId: 'room-1',
            mapId: 'map-1',
            tokenId: 'foe-1'
        });

        expect(mockSocket.emit).toHaveBeenCalledWith('combat_started', expect.objectContaining({
            roomId: 'room-1',
            round: 1,
            currentTurnIndex: 0,
            turnOrder: expect.any(Array)
        }));
    });

    it('2. respects custom manual initiative when supplied', () => {
        const pcToken = {
            id: 'pc-1',
            ownerUserId: 'user-ilse',
            character: { id: 'ilse', name: 'Ilse', stats: { agility: 14 } },
            state: { actorContract: { version: 1, kind: 'character', primary: true } }
        };

        const foeToken = {
            id: 'foe-1',
            creatureId: 'c-1',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };

        const creatures = [{ id: 'c-1', name: 'Beast', stats: { agility: 10 } }];

        useCombatStore.getState().startCombat(
            [pcToken, foeToken],
            creatures,
            null,
            { 'pc-1': 25, 'foe-1': 5 } // Custom initiatives
        );

        const state = useCombatStore.getState();
        expect(state.turnOrder[0].tokenId).toBe('pc-1');
        expect(state.turnOrder[0].initiative).toBe(25);
        expect(state.turnOrder[1].tokenId).toBe('foe-1');
        expect(state.turnOrder[1].initiative).toBe(5);
    });

    it('3. stores absolute agility score and breaks initiative ties by highest Agility score', () => {
        const pcToken = {
            id: 'pc-ilse',
            ownerUserId: 'user-ilse',
            character: { id: 'ilse', name: 'Ilse', stats: { agility: 16 } },
            state: { actorContract: { version: 1, kind: 'character', primary: true } }
        };
        const foeAToken = {
            id: 'foe-a',
            creatureId: 'c-a',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };
        const foeBToken = {
            id: 'foe-b',
            creatureId: 'c-b',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };
        const creatures = [
            { id: 'c-a', name: 'Foe A', stats: { agility: 14 } },
            { id: 'c-b', name: 'Foe B', stats: { agility: 12 } }
        ];

        // Creature-before-PC input order (matching CombatSelectionOverlay) with tied initiative
        useCombatStore.getState().startCombat(
            [foeBToken, foeAToken, pcToken],
            creatures,
            null,
            { 'foe-b': 15, 'foe-a': 15, 'pc-ilse': 15 }
        );

        const { turnOrder } = useCombatStore.getState();
        expect(turnOrder.map(c => c.tokenId)).toEqual(['pc-ilse', 'foe-a', 'foe-b']);
        expect(turnOrder.map(c => c.agility)).toEqual([16, 14, 12]);
        expect(turnOrder.map(c => c.agilityMod)).toEqual([3, 2, 1]);
    });

    it('4. breaks initiative ties by absolute Agility score even when agilityMod is identical (AGI 13 vs 12)', () => {
        const pcToken = {
            id: 'pc-13',
            ownerUserId: 'user-ilse',
            character: { id: 'ilse', name: 'Ilse', stats: { agility: 13 } },
            state: { actorContract: { version: 1, kind: 'character', primary: true } }
        };
        const foeToken = {
            id: 'foe-12',
            creatureId: 'c-12',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };
        const foeNoAgi = {
            id: 'foe-default',
            creatureId: 'c-default',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };
        const creatures = [
            { id: 'c-12', name: 'Skirmisher', stats: { agility: 12 } },
            { id: 'c-default', name: 'Construct', stats: {} }
        ];

        useCombatStore.getState().startCombat(
            [foeNoAgi, foeToken, pcToken],
            creatures,
            null,
            { 'foe-default': 15, 'foe-12': 15, 'pc-13': 15 }
        );

        const { turnOrder } = useCombatStore.getState();
        expect(turnOrder.map(c => c.tokenId)).toEqual(['pc-13', 'foe-12', 'foe-default']);
        expect(turnOrder.map(c => c.agility)).toEqual([13, 12, 10]);
        expect(turnOrder.map(c => c.agilityMod)).toEqual([1, 1, 0]);
    });

    it('5. updateInitiative breaks ties by Agility score and preserves active turn holder when non-active combatants shift order', () => {
        const pcToken = {
            id: 'pc-1',
            ownerUserId: 'user-ilse',
            character: { id: 'ilse', name: 'Ilse', stats: { agility: 16 } },
            state: { actorContract: { version: 1, kind: 'character', primary: true } }
        };
        const foeAToken = {
            id: 'foe-a',
            creatureId: 'c-a',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };
        const foeBToken = {
            id: 'foe-b',
            creatureId: 'c-b',
            state: { actorContract: { version: 1, kind: 'creature' } }
        };
        const creatures = [
            { id: 'c-a', name: 'Foe A', stats: { agility: 14 } },
            { id: 'c-b', name: 'Foe B', stats: { agility: 15 } }
        ];

        useCombatStore.getState().startCombat(
            [foeAToken, foeBToken, pcToken],
            creatures,
            null,
            { 'pc-1': 18, 'foe-a': 14, 'foe-b': 10 }
        );

        // Order: [pc-1 (18), foe-a (14), foe-b (10)]; advance active index to foe-a (index 1)
        useCombatStore.setState({ currentTurnIndex: 1 });
        expect(useCombatStore.getState().getCurrentCombatant().tokenId).toBe('foe-a');

        // Non-active foe-b (AGI 15) jumps to tie foe-a (14, AGI 14) -> foe-b moves ahead of foe-a; active stays foe-a!
        useCombatStore.getState().updateInitiative('foe-b', 14);
        let state = useCombatStore.getState();
        expect(state.turnOrder.map(c => c.tokenId)).toEqual(['pc-1', 'foe-b', 'foe-a']);
        expect(state.currentTurnIndex).toBe(2);
        expect(state.getCurrentCombatant().tokenId).toBe('foe-a');

        // Non-active pc-1 drops below both to 5 -> order becomes [foe-b (14), foe-a (14), pc-1 (5)]; active stays foe-a!
        useCombatStore.getState().updateInitiative('pc-1', 5);
        state = useCombatStore.getState();
        expect(state.turnOrder.map(c => c.tokenId)).toEqual(['foe-b', 'foe-a', 'pc-1']);
        expect(state.currentTurnIndex).toBe(1);
        expect(state.getCurrentCombatant().tokenId).toBe('foe-a');

        // Active foe-a updates to 22 -> moves to index 0 and remains active
        useCombatStore.getState().updateInitiative('foe-a', 22);
        state = useCombatStore.getState();
        expect(state.turnOrder.map(c => c.tokenId)).toEqual(['foe-a', 'foe-b', 'pc-1']);
        expect(state.currentTurnIndex).toBe(0);
        expect(state.getCurrentCombatant().tokenId).toBe('foe-a');

        // Legacy entries without agility fall back to agilityMod on tie-break
        useCombatStore.setState({
            turnOrder: [
                { tokenId: 'legacy-low', name: 'Low', initiative: 12, agilityMod: 1 },
                { tokenId: 'legacy-high', name: 'High', initiative: 8, agilityMod: 3 }
            ],
            currentTurnIndex: 0
        });
        useCombatStore.getState().updateInitiative('legacy-high', 12);
        state = useCombatStore.getState();
        expect(state.turnOrder.map(c => c.tokenId)).toEqual(['legacy-high', 'legacy-low']);
        expect(state.currentTurnIndex).toBe(1);
    });
});
