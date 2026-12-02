/** P12C-B1 §3: unsupported shared-room actions post a notice and spend nothing. */
import { registerStore } from '../../store/storeRegistry';
import { spellDiagnostic } from '../spellConsequenceService';
import { strikeDiagnostic } from '../weaponStrikeService';
import { postManualNotice, manualSharedReason, extractManualSpellDraft } from '../manualActionGate';

jest.mock('../spellConsequenceService', () => ({ spellDiagnostic: jest.fn() }));
jest.mock('../weaponStrikeService', () => ({ strikeDiagnostic: jest.fn() }));

test('manual in a shared room: notice only; supported or local: not handled here', () => {
  const addCombatNotification = jest.fn();
  registerStore('chatStore', { getState: () => ({ addCombatNotification }) });
  strikeDiagnostic.mockReturnValue(null); spellDiagnostic.mockReturnValue('Effect types ["damage","control"] are not exactly damage or healing.');
  expect(manualSharedReason({ name: 'Frost Nova' })).toMatch(/Effect types/);
  expect(postManualNotice({ name: 'Frost Nova' }, 'Ilsa')).toBe(true);
  expect(addCombatNotification.mock.calls[0][0].content).toMatch(/Ilsa uses Frost Nova — manual: resolved at the table; nothing applied by the VTT/);
  spellDiagnostic.mockReturnValue(null);
  expect(postManualNotice({ name: 'Marrow-Piercing Slug' }, 'Ilsa')).toBe(false);
  expect(addCombatNotification).toHaveBeenCalledTimes(1);
});

test('extractManualSpellDraft & postManualNotice preserve 4-jump Chain range, jumps, explicit 0% decay, dice, and listed costs', () => {
  const addCombatNotification = jest.fn();
  registerStore('chatStore', { getState: () => ({ addCombatNotification }) });
  strikeDiagnostic.mockReturnValue(null);
  spellDiagnostic.mockReturnValue('propagation (Chain runs up to 2 additional targets; this spell asks for 4, so it stays GM-managed and nothing is truncated): unsupported or conflicting mechanics; keep this ability manual.');

  const chain4ZeroDecay = {
    id: 'spell-chain4-zero',
    name: 'Four-Jump Storm Chain',
    spellType: 'ACTION',
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: 'storm', damageTypes: ['storm'], formula: '2d6+4', resolution: 'DICE' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 40, targetRestrictions: ['enemy'] },
    propagation: { method: 'chain', behavior: 'nearest', parameters: { count: 4, range: 25, decay: 0 } },
    resourceCost: { actionPoints: 2, mana: 8 }
  };

  expect(postManualNotice(chain4ZeroDecay, 'Ilsa')).toBe(true);
  const posted = addCombatNotification.mock.calls[0][0];
  expect(posted.content).toContain('Range: 40 ft');
  expect(posted.content).toContain('Chain: 4 jumps (nearest, 25 ft hop)');
  expect(posted.content).toContain('Decay: 0% (no decay)');
  expect(posted.content).toContain('Dice: 2d6+4 storm damage');
  expect(posted.content).toContain('Listed cost: 2 AP, 8 Mana');
  expect(posted.manualNotice.spellDraft).toMatchObject({
    rangeText: '40 ft',
    jumps: 4,
    hopRangeFeet: 25,
    decayPercent: 0,
    decayText: '0% (no decay)',
    dice: '2d6+4',
    effectKind: 'damage',
    listedCosts: { ap: 2, mana: 8 }
  });

  const withDecay20 = extractManualSpellDraft({
    ...chain4ZeroDecay,
    propagation: { method: 'chain', behavior: 'nearest', parameters: { count: 4, range: 25, decay: 20 } }
  });
  expect(withDecay20.decayPercent).toBe(20);
  expect(withDecay20.decayText).toBe('20% per jump');
});
