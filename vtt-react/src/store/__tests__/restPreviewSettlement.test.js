import useGameStore from '../gameStore';
import { getStore, registerStore } from '../storeRegistry';
import { createResourceSlice } from '../characterSlices/resourceSlice';
import { buildRestPreview } from '../../services/restPreview';

const makeCharacterStore = (className, classResource) => {
  let state = {
    ...createResourceSlice(
      (update) => {
        const patch = typeof update === 'function' ? update(state) : update;
        state = { ...state, ...patch };
      },
      () => state
    ),
    class: className,
    level: 3,
    stats: { spirit: 14 },
    classResource,
    currentCharacterId: null,
    updateEquipmentState: jest.fn(),
    syncResourcesWithMultiplayer: jest.fn()
  };
  return { getState: () => state };
};

const runRest = (restType, className, classResource) => {
  const characterStore = makeCharacterStore(className, classResource);
  const previousStores = ['characterStore', 'partyStore', 'conditionStore'].map((key) => [key, getStore(key)]);
  registerStore('characterStore', characterStore);
  registerStore('partyStore', { getState: () => ({ partyMembers: [] }) });
  registerStore('conditionStore', { getState: () => ({ clearAllConditions: jest.fn() }) });

  try {
    if (restType === 'short') useGameStore.getState().takeShortRest();
    else useGameStore.getState().takeLongRest();
    return {
      preview: useGameStore.getState().restOverlayPreview,
      resource: characterStore.getState().classResource
    };
  } finally {
    previousStores.forEach(([key, previous]) => registerStore(key, previous));
    useGameStore.getState().hideRestOverlay();
  }
};

describe('rest preview agrees with the existing settlement flow', () => {
  test('long rest previews and settles an Arcanoneer reset, and the reconnected value matches', () => {
    const before = {
      type: 'elementalSpheres',
      spheres: ['arcane', 'ember'],
      current: 2,
      max: 12
    };

    const { preview, resource } = runRest('long', 'Arcanoneer', before);
    expect(preview).toHaveLength(1);
    expect(preview[0]).toMatchObject({
      domain: 'elementalSpheres',
      beforeText: '2/12 · arcane, ember',
      afterText: '0/12 · none',
      outcome: 'reset'
    });
    expect(resource).toMatchObject({ type: 'elementalSpheres', spheres: [], current: 0, max: 12 });

    const reconnected = JSON.parse(JSON.stringify(resource));
    const [visible] = buildRestPreview({ className: 'Arcanoneer', classResource: reconnected, restType: 'short' });
    expect(visible.beforeText).toBe(preview[0].afterText);
  });

  test('short rest previews and settles a Minstrel hold, and the reconnected value matches', () => {
    const before = {
      type: 'musicalNotes',
      notes: [2, 0, 2, 0, 0, 0, 0],
      current: 4,
      max: 35
    };

    const { preview, resource } = runRest('short', 'Minstrel', before);
    expect(preview).toHaveLength(1);
    expect(preview[0]).toMatchObject({
      domain: 'musicalNotes',
      beforeText: '4/35',
      afterText: '4/35',
      outcome: 'unchanged'
    });
    expect(resource).toMatchObject({ type: 'musicalNotes', notes: [2, 0, 2, 0, 0, 0, 0], current: 4, max: 35 });

    const reconnected = JSON.parse(JSON.stringify(resource));
    const [visible] = buildRestPreview({ className: 'Minstrel', classResource: reconnected, restType: 'short' });
    expect(visible.beforeText).toBe(preview[0].afterText);
  });

  test('a long-rested Martyr Devotion settles to the previewed value', () => {
    const before = {
      type: 'devotionGauge',
      current: 2,
      max: 6,
      damage: 20,
      earnedLevels: 2,
      spentLevels: 0,
      bonusLevels: 0
    };

    const { preview, resource } = runRest('long', 'Martyr', before);
    expect(preview).toHaveLength(1);
    expect(preview[0]).toMatchObject({ beforeText: '2/6', afterText: '0/6', outcome: 'reset' });
    expect(resource).toMatchObject({ current: 0, max: 6, damage: 0, earnedLevels: 0, spentLevels: 0, bonusLevels: 0 });
  });
});
