/* eslint-env jest */
/**
 * B42 owner-facing refusal feedback.
 *
 * The GM confirmation refusal closes the exact approval; the owner must see the
 * server's exact material/V-S reason and one next step, with an explicit
 * no-payment statement. The server production proof separately verifies zero
 * spend/effects and private-holding scoping.
 */
import { ownerRefusal, gmRefusal } from '../spellConsequence';
import { closureOutcomeFor } from '../spellConsequenceService';

describe('B42 cast refusal feedback', () => {
  test('a material refusal at GM confirmation gives the owner the exact reason, a next step, and no-payment wording', () => {
    const outcome = closureOutcomeFor('material_requirement_unmet', 'Missing required focus: Ruby Lens.');
    expect(outcome.phase).toBe('closed');
    expect(outcome.message).toContain('Missing required focus: Ruby Lens.');
    expect(outcome.message).toMatch(/No payment was recorded/i);
    expect(outcome.message).toMatch(/Add the required reusable focus \(or equip it\)/i);
    expect(outcome.message).toMatch(/private inventory/i);
    expect(outcome.preserveRoll).toBe(true);
  });

  test('the stale-approval material code keeps the same clear owner path', () => {
    const outcome = closureOutcomeFor('approval_material_requirement_unmet');
    expect(outcome.phase).toBe('closed');
    expect(outcome.message).toMatch(/required linked focus or consumed ingredient/i);
    expect(outcome.message).toMatch(/No payment was recorded/i);
    expect(outcome.message).toMatch(/submit a fresh approval/i);
  });

  test('first approval refusal includes the exact ingredient quantity and a private-inventory next step', () => {
    const outcome = ownerRefusal(true, 'material_requirement_unmet', 'Missing required reagent: Sulfur Pinch (×2).');
    expect(outcome.phase).toBe('refused');
    expect(outcome.message).toContain('Missing required reagent: Sulfur Pinch (×2).');
    expect(outcome.message).toMatch(/No payment was recorded/i);
    expect(outcome.message).toMatch(/private inventory/i);
    expect(outcome.message).toMatch(/consumed ingredient/i);
  });

  test('the GM sees the exact material reason and an explicit no-charge statement', () => {
    const outcome = gmRefusal(false, 'material_requirement_unmet', 'Missing required reagent: Sulfur Pinch (×2).');
    expect(outcome.phase).toBe('refused');
    expect(outcome.message).toContain('Missing required reagent: Sulfur Pinch (×2).');
    expect(outcome.message).toMatch(/Nothing was applied or charged/i);
    expect(outcome.message).toMatch(/private holdings/i);
  });

  test('verbal and somatic refusals give the owner the exact condition next step', () => {
    const verbal = ownerRefusal(true, 'verbal_component_blocked', 'Silenced: the caster cannot speak, so a spell with a verbal component cannot be cast.');
    expect(verbal.message).toContain('Silenced: the caster cannot speak');
    expect(verbal.message).toMatch(/Remove Silenced/i);
    expect(verbal.message).toMatch(/No payment was recorded/i);

    const somatic = ownerRefusal(true, 'somatic_component_blocked', 'Bound Hands: the caster cannot form the required gestures, so a spell with a somatic component cannot be cast.');
    expect(somatic.message).toContain('Bound Hands: the caster cannot form the required gestures');
    expect(somatic.message).toMatch(/Remove Bound Hands or free a casting hand/i);
    expect(somatic.message).toMatch(/No payment was recorded/i);
  });

  test('a verbal or somatic refusal at GM confirmation also names the owner remedy', () => {
    const verbal = closureOutcomeFor('verbal_component_blocked', 'Silenced: the caster cannot speak, so a spell with a verbal component cannot be cast.');
    expect(verbal.message).toContain('Silenced: the caster cannot speak');
    expect(verbal.message).toMatch(/No payment was recorded/i);
    expect(verbal.message).toMatch(/Remove Silenced/i);

    const somatic = closureOutcomeFor('somatic_component_blocked', 'Bound Hands: the caster cannot form the required gestures, so a spell with a somatic component cannot be cast.');
    expect(somatic.message).toContain('Bound Hands: the caster cannot form the required gestures');
    expect(somatic.message).toMatch(/No payment was recorded/i);
    expect(somatic.message).toMatch(/Remove Bound Hands or free a casting hand/i);
  });

  test('a re-check refusal never claims nothing was paid', () => {
    const outcome = closureOutcomeFor('material_requirement_unmet');
    expect(outcome.message).toMatch(/No payment was recorded/i);
    // closureOutcomeFor only runs for an authoritative server closure; the
    // first-submission owner path still distinguishes re-checks by phase.
    const recheck = ownerRefusal(false, 'material_requirement_unmet');
    expect(recheck.phase).toBe('unresolved');
    expect(recheck.message).not.toMatch(/No payment was recorded/i);
  });
});
