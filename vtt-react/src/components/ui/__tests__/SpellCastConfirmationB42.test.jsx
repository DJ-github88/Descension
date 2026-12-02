/** @jest-environment jsdom */
/**
 * B42 player-facing cast confirmation feedback.
 *
 * Proves the dialog reads the completed material/V-S policy results, shows the
 * exact reason plus one concrete owner next step, blocks the cast while blocked,
 * and becomes usable as soon as the owner remedies the requirement.
 */
import React from 'react';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellCastConfirmation from '../SpellCastConfirmation';
import useInventoryStore from '../../../store/inventoryStore';
import useConditionStore from '../../../store/conditionStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useSpellAoEStore from '../../../store/spellAoEStore';

jest.mock('../../../store/characterStore', () => {
    const state = {
        mana: { current: 30, max: 30 },
        actionPoints: { current: 4, max: 4 },
        classResource: { type: 'elementalSpheres', spheres: ['arcane'], current: 1, max: 12 },
        class: 'Arcanoneer',
        currentCharacterId: 'b42-caster',
        equipment: {}
    };
    const store = selector => selector(state);
    store.getState = () => state;
    store.subscribe = () => () => {};
    return { __esModule: true, default: store };
});
jest.mock('../../../services/spellConsequenceService', () => ({
    spellDiagnostic: () => null,
    ownerSource: () => ({ ref: { kind: 'character', characterId: 'b42-caster' }, token: { position: { x: 25, y: 25 } } })
}));
jest.mock('../../../services/weaponStrikeService', () => ({ strikeDiagnostic: () => null }));
jest.mock('../../../services/actorProjectionOrder', () => ({
    captureActorDelivery: () => ({ uid: 'u', roomId: 'r', socket: { connected: true } }),
    currentActorDelivery: () => true
}));

const FOCUS = { id: 'focus-ruby-lens', definitionId: 'focus-ruby-lens', name: 'Ruby Lens' };
const REAGENT = { id: 'reagent-sulfur', definitionId: 'reagent-sulfur', name: 'Sulfur Pinch' };

const materialSpell = {
    id: 'b42-ruby-shard-blast',
    name: 'Ruby Shard Blast',
    resourceCost: {
        actionPoints: 1,
        mana: 2,
        components: ['verbal', 'somatic', 'material'],
        materialComponents: [
            { ...FOCUS, consumeOnCast: false, quantityPerCast: 1 },
            { ...REAGENT, consumeOnCast: true, quantityPerCast: 2 }
        ]
    }
};

const componentSpell = {
    id: 'b42-voice-and-gesture',
    name: 'Voice and Gesture',
    resourceCost: {
        actionPoints: 1,
        mana: 2,
        components: ['verbal', 'somatic']
    }
};

beforeEach(() => {
    useInventoryStore.setState({ items: [] });
    useConditionStore.setState({ activeBuffs: [], activeDebuffs: [] });
    useCharacterTokenStore.setState({ characterTokens: [] });
    useSpellAoEStore.setState({ actionPreview: null });
});

test('missing focus and ingredient show exact B42 reasons and next steps, then the cast becomes usable after the owner remedies them', () => {
    useInventoryStore.setState({ items: [{ id: 'reagent-stack', definitionId: REAGENT.definitionId, name: REAGENT.name, quantity: 1 }] });
    const view = render(<SpellCastConfirmation spell={materialSpell} onConfirm={jest.fn()} onCancel={jest.fn()} />);

    const feedback = screen.getByTestId('cast-component-feedback');
    expect(feedback).toHaveTextContent('Missing required focus: Ruby Lens.');
    expect(feedback).toHaveTextContent(/Add one copy of Ruby Lens.*private inventory or equip it/i);
    expect(feedback).toHaveTextContent('Missing required reagent: Sulfur Pinch (×2).');
    expect(feedback).toHaveTextContent(/Add one more Sulfur Pinch.*private inventory/i);
    expect(screen.getByRole('button', { name: /Cast/ })).toBeDisabled();

    act(() => {
        useInventoryStore.setState({
            items: [
                { id: 'focus-copy', definitionId: FOCUS.definitionId, name: FOCUS.name, quantity: 1 },
                { id: 'reagent-stack', definitionId: REAGENT.definitionId, name: REAGENT.name, quantity: 2 }
            ]
        });
    });

    expect(screen.queryByTestId('cast-component-feedback')).toBeNull();
    expect(screen.getByRole('button', { name: /Cast/ })).not.toBeDisabled();
    view.unmount();
});

test('a broken reusable focus is treated as unavailable until it is repaired', () => {
    useInventoryStore.setState({ items: [
        { id: 'focus-copy', definitionId: FOCUS.definitionId, name: FOCUS.name, quantity: 1, broken: true },
        { id: 'reagent-stack', definitionId: REAGENT.definitionId, name: REAGENT.name, quantity: 2 }
    ] });
    const view = render(<SpellCastConfirmation spell={materialSpell} onConfirm={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByTestId('cast-component-feedback')).toHaveTextContent('Missing required focus: Ruby Lens.');
    expect(screen.getByRole('button', { name: /Cast/ })).toBeDisabled();

    act(() => useInventoryStore.setState({ items: [
        { id: 'focus-copy', definitionId: FOCUS.definitionId, name: FOCUS.name, quantity: 1, broken: false },
        { id: 'reagent-stack', definitionId: REAGENT.definitionId, name: REAGENT.name, quantity: 2 }
    ] }));
    expect(screen.queryByTestId('cast-component-feedback')).toBeNull();
    expect(screen.getByRole('button', { name: /Cast/ })).not.toBeDisabled();
    view.unmount();
});

test('a failed verbal or somatic check names the blocking condition and next step, then clears when the condition is removed', () => {
    useConditionStore.setState({ activeBuffs: [], activeDebuffs: [
        { id: 'silenced-1', conditionKey: 'silenced', name: 'Silenced' },
        { id: 'bound-hands-1', conditionKey: 'boundHands', name: 'Bound Hands' }
    ] });
    const view = render(<SpellCastConfirmation spell={componentSpell} onConfirm={jest.fn()} onCancel={jest.fn()} />);

    const feedback = screen.getByTestId('cast-component-feedback');
    expect(feedback).toHaveTextContent(/Silenced/);
    expect(feedback).toHaveTextContent(/Bound Hands/);
    expect(feedback).toHaveTextContent(/Remove Silenced and Bound Hands/i);
    expect(screen.getByRole('button', { name: /Cast/ })).toBeDisabled();

    act(() => useConditionStore.setState({ activeBuffs: [], activeDebuffs: [] }));

    expect(screen.queryByTestId('cast-component-feedback')).toBeNull();
    expect(screen.getByRole('button', { name: /Cast/ })).not.toBeDisabled();
    view.unmount();
});
