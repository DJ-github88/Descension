import { submittedTermsLine } from '../SpellConsequencePanel';

const approval = overrides => ({
  spell: { name: 'Penitent Reckoning', kind: 'damage', damageTypes: ['sacred'], definitionId: 'authored:def-1:1:hash-1' },
  roll: { mode: 'physical', dice: [{ sides: 6, faces: [3] }], constant: 4, total: 7, reading: '1d6 + 4' },
  price: { ap: 0, mana: 2 },
  classPayment: null,
  source: { tokenId: 'pc-b', instanceId: 'inst-pc-b' },
  target: { tokenId: 'foe', instanceId: 'inst-foe' },
  ...overrides
});

test('the pending/old approval keeps the exact formula, roll, price, source and target it was submitted with', () => {
  const text = submittedTermsLine(approval({}));
  expect(text).toContain('Penitent Reckoning');
  expect(text).toContain('1d6 + 4 = 7');
  expect(text).toContain('sacred');
  expect(text).toContain('0 AP / 2 mana');
  expect(text).toContain('source pc-b/inst-pc-b → target foe/inst-foe');
  expect(text).not.toContain('v2 later terms');
});

test('a later admitted revision has its own submitted terms instead of rewriting the old approval', () => {
  const later = submittedTermsLine(approval({
    spell: { name: 'Penitent Reckoning', kind: 'damage', damageTypes: ['sacred'], definitionId: 'authored:def-1:2:hash-2' },
    roll: { mode: 'physical', dice: [{ sides: 6, faces: [6] }], constant: 6, total: 12, reading: '1d6 + 6' },
    price: { ap: 1, mana: 3 }
  }));
  expect(later).toContain('1d6 + 6 = 12');
  expect(later).toContain('1 AP / 3 mana');
  expect(later).not.toContain('1d6 + 4 = 7');
});
