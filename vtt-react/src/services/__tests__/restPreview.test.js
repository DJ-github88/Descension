import { evaluateRecoveryEvent } from '../classResourceRuntime';
import { normalizeManagedClassResource } from '../../data/classResourceContracts';
import { buildRestPreview } from '../restPreview';

const arcanoneer = {
  type: 'elementalSpheres',
  spheres: ['arcane', 'ember'],
  current: 2,
  max: 12
};

const minstrel = {
  type: 'musicalNotes',
  notes: [2, 0, 2, 0, 0, 0, 0],
  current: 4,
  max: 35
};

const martyr = {
  type: 'devotionGauge',
  current: 2,
  max: 6,
  damage: 20,
  earnedLevels: 2,
  spentLevels: 0,
  bonusLevels: 0
};

describe('A19/A34 rest resource preview', () => {
  test('long rest previews the approved Arcanoneer reset and reads the shared adapter rule', () => {
    const [row] = buildRestPreview({ className: 'Arcanoneer', classResource: arcanoneer, restType: 'long' });

    expect(row).toMatchObject({
      domain: 'elementalSpheres',
      label: 'Elemental Spheres',
      beforeText: '2/12 · arcane, ember',
      afterText: '0/12 · none',
      outcome: 'reset',
      statusText: 'Resets',
      changed: true,
      boundary: 'long_rest'
    });
  });

  test('short rest leaves Minstrel notes exactly as they were', () => {
    const [row] = buildRestPreview({ className: 'Minstrel', classResource: minstrel, restType: 'short' });

    expect(row).toMatchObject({
      domain: 'musicalNotes',
      beforeText: '4/35',
      afterText: '4/35',
      outcome: 'unchanged',
      statusText: 'Unchanged',
      changed: false,
      boundary: 'short_rest'
    });
  });

  test('Martyr uses the same reset/hold split for Devotion', () => {
    const [longRow] = buildRestPreview({ className: 'Martyr', classResource: martyr, restType: 'long' });
    const [shortRow] = buildRestPreview({ className: 'Martyr', classResource: martyr, restType: 'short' });

    expect(longRow).toMatchObject({ beforeText: '2/6', afterText: '0/6', outcome: 'reset', changed: true });
    expect(shortRow).toMatchObject({ beforeText: '2/6', afterText: '2/6', outcome: 'unchanged', changed: false });
  });

  test('the reconnected visible value agrees with the previewed after value', () => {
    const [preview] = buildRestPreview({ className: 'Arcanoneer', classResource: arcanoneer, restType: 'long' });
    const normalized = normalizeManagedClassResource(arcanoneer, 'Arcanoneer');
    const settled = evaluateRecoveryEvent('elementalSpheres', {
      before: { type: 'elementalSpheres', spheres: normalized.spheres },
      recovery: { boundary: 'long_rest' }
    });
    const reconnectedResource = JSON.parse(JSON.stringify(settled.after));
    const [reconnected] = buildRestPreview({ className: 'Arcanoneer', classResource: reconnectedResource, restType: 'short' });

    expect(reconnected.beforeText).toBe(preview.afterText);
    expect(reconnected.beforeText).toBe('0/12 · none');
  });

  test('a short-rested Minstrel value survives a reconnect and still matches the preview', () => {
    const [preview] = buildRestPreview({ className: 'Minstrel', classResource: minstrel, restType: 'short' });
    const normalized = normalizeManagedClassResource(minstrel, 'Minstrel');
    const settled = evaluateRecoveryEvent('musicalNotes', {
      before: { type: 'musicalNotes', notes: normalized.notes },
      recovery: { boundary: 'short_rest' }
    });
    const reconnectedResource = JSON.parse(JSON.stringify(settled.after));
    const [reconnected] = buildRestPreview({ className: 'Minstrel', classResource: reconnectedResource, restType: 'short' });

    expect(reconnected.beforeText).toBe(preview.afterText);
    expect(reconnected.beforeText).toBe('4/35');
  });

  test('accepts the rest labels used by the socket/GM confirmation path', () => {
    const [row] = buildRestPreview({ className: 'Minstrel', classResource: minstrel, restType: 'Short Rest' });
    expect(row).toMatchObject({ domain: 'musicalNotes', boundary: 'short_rest', outcome: 'unchanged' });
  });

  test('unsupported classes and invalid rest types produce no preview rows', () => {
    expect(buildRestPreview({ className: 'Warden', classResource: { current: 4, max: 10 }, restType: 'long' })).toEqual([]);
    expect(buildRestPreview({ className: 'Arcanoneer', classResource: arcanoneer, restType: 'travel' })).toEqual([]);
  });
});
