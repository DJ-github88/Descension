import React from 'react';
import { render, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpellCompatibilityCard from '../SpellCompatibilityCard';
import { EFFECT_CAPABILITY, FOLLOWUP_TRIGGER_ID } from '../../../../../services/authoredAbility';
import { STATES } from '../../../utils/executionCompatibility';

const ID = '33333333-3333-4333-8333-333333333333';
const wrap = (d) => ({
  ...JSON.parse(JSON.stringify(d)),
  id: `rec-${d.name}`,
  authoredDefinitionId: ID,
  authoredDraft: JSON.parse(JSON.stringify(d))
});

const TWO_TARGET_SPELL = wrap({
  name: 'Ashen Mercy',
  description: 'Sears one foe at range and closes one ally’s wounds by touch.',
  spellType: 'ACTION',
  typeConfig: { school: 'ember', castTimeType: 'IMMEDIATE' },
  effectTypes: ['damage', 'healing'],
  damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d8', resolution: 'DICE' },
  healingConfig: { healingType: 'direct', formula: '1d6', resolution: 'DICE' },
  targetingMode: 'effect',
  targetingConfig: {
    targetingType: 'single',
    maxTargets: 1,
    rangeType: 'touch',
    rangeDistance: 5,
    targetRestrictions: ['any']
  },
  effectTargeting: {
    damage: {
      targetingType: 'single',
      maxTargets: 1,
      rangeType: 'ranged',
      rangeDistance: 45,
      targetRestrictions: ['enemy']
    },
    healing: {
      targetingType: 'single',
      maxTargets: 1,
      rangeType: 'touch',
      rangeDistance: 5,
      targetRestrictions: ['ally']
    }
  },
  resourceCost: { actionPoints: 1, mana: 0 }
});

const MANUAL_GM_STEP_SPELL = wrap({
  name: 'Hobbling Ember',
  description: 'Chilling strike that slows on a failed save.',
  spellType: 'ACTION',
  typeConfig: { castTimeType: 'IMMEDIATE', school: 'rime' },
  effectTypes: ['damage', 'control'],
  damageConfig: { damageType: 'direct', elementType: 'rime', formula: '1d6+2', resolution: 'DICE' },
  controlConfig: {
    authoredCondition: {
      profile: EFFECT_CAPABILITY,
      effect: 'movement',
      movementFeet: -10,
      label: 'Hobbled',
      expiryPolicy: 'gm-manual',
      durationText: 'Until the embers cool',
      gmNote: 'PRIVATE-GM-NOTE do not display',
      save: { ability: 'constitution', dc: 12, outcome: 'negates' }
    }
  },
  targetingConfig: {
    targetingType: 'single',
    rangeType: 'ranged',
    rangeDistance: 30,
    maxTargets: 1,
    targetRestrictions: ['enemy']
  },
  resourceCost: { actionPoints: 1, mana: 2 }
});

const WATCHED_DAMAGE_SPELL = wrap({
  name: 'Shatter Watch',
  description: 'Direct damage watched for a separate follow-up, plus Hobbled.',
  spellType: 'ACTION',
  typeConfig: { castTimeType: 'IMMEDIATE', school: 'rime' },
  effectTypes: ['damage', 'control'],
  damageConfig: { damageType: 'direct', elementType: 'rime', formula: '1d6+2', resolution: 'DICE' },
  controlConfig: {
    authoredCondition: {
      profile: EFFECT_CAPABILITY,
      effect: 'movement',
      movementFeet: -10,
      label: 'Hobbled',
      expiryPolicy: 'target-next-end',
      durationText: 'Until end of turn',
      gmNote: 'PRIVATE-GM-NOTE do not display'
    }
  },
  targetingConfig: {
    targetingType: 'single',
    rangeType: 'ranged',
    rangeDistance: 30,
    maxTargets: 1,
    targetRestrictions: ['enemy']
  },
  resourceCost: { actionPoints: 1, mana: 2 },
  triggerConfig: {
    global: { logicType: 'AND', compoundTriggers: [] },
    effectTriggers: {
      damage_direct: {
        logicType: 'AND',
        compoundTriggers: [{ id: FOLLOWUP_TRIGGER_ID, category: 'combat', name: 'Follow-up After My Damage', parameters: {} }],
        targetingOverride: null
      }
    },
    conditionalEffects: {},
    buffDebuffTriggers: {},
    requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
    triggerRole: { mode: 'CONDITIONAL' }
  }
});

const ctx = { roomId: 'room-secret-7', classId: 'arcanoneer', shared: true, gm: false };

afterEach(() => {
  cleanup();
});

describe('SpellCompatibilityCard', () => {
  test('renders When / Who / Cost / Result / Ends and puts each effect beside its own target and trigger for a two-target spell', () => {
    const { container } = render(<SpellCompatibilityCard record={TWO_TARGET_SPELL} context={ctx} />);

    const card = container.querySelector('.spell-compat-card');
    expect(card).toBeInTheDocument();
    expect(card).toHaveAttribute('data-compat-state', STATES.EXECUTABLE);
    expect(card.querySelector('[data-compat-badge]')).toHaveTextContent('Prism-supported');
    expect(card.querySelector('[data-compat-type]')).toHaveTextContent('Two-target');

    const facts = card.querySelector('[data-compat-facts="true"]');
    expect(Array.from(facts.querySelectorAll('dt')).map((el) => el.textContent)).toEqual([
      'When',
      'Who',
      'Cost',
      'Result',
      'Ends'
    ]);
    expect(card.querySelector('[data-compat-fact="who"] dd').textContent).toContain('1 enemy, 45 ft');
    expect(card.querySelector('[data-compat-fact="who"] dd').textContent).toContain('1 ally, Touch (5 ft)');
    expect(card.querySelector('[data-compat-fact="cost"] dd').textContent).toContain('1 AP, 0 mana');
    expect(card.querySelector('[data-compat-fact="result"] dd').textContent).toContain('Deal 1d8 ember damage');
    expect(card.querySelector('[data-compat-fact="result"] dd').textContent).toContain('Restore 1d6 HP');

    const dmgRow = card.querySelector('[data-compat-effect-row="damage"]');
    const healRow = card.querySelector('[data-compat-effect-row="healing"]');
    expect(dmgRow).toBeInTheDocument();
    expect(healRow).toBeInTheDocument();

    expect(within(dmgRow).getByText(/Deal 1d8 ember damage/)).toBeInTheDocument();
    expect(dmgRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('1 enemy, 45 ft');
    expect(dmgRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('Per-effect');
    expect(dmgRow.querySelector('[data-compat-effect-cell="trigger"]').textContent).toContain('On cast');

    expect(within(healRow).getByText(/Restore 1d6 HP/)).toBeInTheDocument();
    expect(healRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('1 ally, Touch (5 ft)');
    expect(healRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('Per-effect');
    expect(healRow.querySelector('[data-compat-effect-cell="trigger"]').textContent).toContain('On cast');

    expect(card.querySelector('[data-compat-confirm="true"]')).toBeInTheDocument();
    const details = card.querySelector('[data-compat-details="true"]');
    expect(details).not.toHaveAttribute('open');
  });

  test('supports pre-compiled two-target definition and per-effect trigger scoping without leaking across effects', () => {
    const withPerEffectTrigger = wrap({
      ...TWO_TARGET_SPELL.authoredDraft,
      triggerConfig: {
        global: { logicType: 'AND', compoundTriggers: [] },
        effectTriggers: {
          damage_direct: {
            logicType: 'AND',
            compoundTriggers: [{ id: FOLLOWUP_TRIGGER_ID, category: 'combat', name: 'Follow-up After My Damage', parameters: {} }],
            targetingOverride: null
          }
        },
        conditionalEffects: {},
        buffDebuffTriggers: {},
        requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
        triggerRole: { mode: 'CONDITIONAL' }
      }
    });

    const { container } = render(<SpellCompatibilityCard record={withPerEffectTrigger} context={ctx} />);
    const dmgTrigger = container.querySelector('[data-compat-effect-row="damage"] [data-compat-effect-cell="trigger"]');
    const healTrigger = container.querySelector('[data-compat-effect-row="healing"] [data-compat-effect-cell="trigger"]');
    expect(dmgTrigger.textContent).toContain('Follow-up After My Damage');
    expect(dmgTrigger).toHaveAttribute('data-trigger-manual', 'true');
    expect(healTrigger.textContent).not.toContain('Follow-up After My Damage');
    cleanup();

    const preCompiled = {
      name: 'Ashen Mercy',
      spellType: 'ACTION',
      resourceCost: { actionPoints: 1, mana: 0 },
      effects: {
        damage: {
          kind: 'damage',
          formula: '1d8',
          damageTypes: ['ember'],
          targeting: { kind: 'single', restriction: 'enemy', rangeType: 'ranged', rangeFeet: 45 }
        },
        healing: {
          kind: 'healing',
          formula: '1d6',
          targeting: { kind: 'single', restriction: 'ally', rangeType: 'touch', rangeFeet: 5 }
        }
      }
    };
    const compatView = {
      state: STATES.EXECUTABLE,
      summary: 'Checked two-target definition.',
      automated: ['damage · 1d8 ember', 'healing · 1d6'],
      confirm: ['The owner approves the exact price, targets and rolls.', 'The GM confirms both final amounts atomically.'],
      manual: [],
      reasons: [],
      preserved: [],
      next: [],
      notes: ['Structural check only; does not grant admission.']
    };
    const forward = render(
      <SpellCompatibilityCard record={TWO_TARGET_SPELL} definition={preCompiled} compatibility={compatView} context={ctx} />
    );
    expect(forward.container.querySelector('.spell-compat-card')).toHaveAttribute('data-compat-state', STATES.EXECUTABLE);
    expect(forward.container.querySelector('[data-compat-badge]')).toHaveTextContent('Prism-supported');
    expect(forward.container.querySelector('[data-compat-effect-row="damage"] [data-compat-effect-cell="target"]').textContent).toContain('1 enemy, 45 ft');
    expect(forward.container.querySelector('[data-compat-effect-row="healing"] [data-compat-effect-cell="target"]').textContent).toContain('1 ally, Touch (5 ft)');
  });

  test('renders manual GM steps, save-triggered rider row, and closed details for a manual-GM-step spell', () => {
    const { container } = render(<SpellCompatibilityCard record={MANUAL_GM_STEP_SPELL} context={ctx} />);

    const card = container.querySelector('.spell-compat-card');
    expect(card).toHaveAttribute('data-compat-state', STATES.PARTIAL);
    expect(card.querySelector('[data-compat-badge]')).toHaveTextContent('Partially automated');

    const facts = card.querySelector('[data-compat-facts="true"]');
    expect(Array.from(facts.querySelectorAll('dt')).map((el) => el.textContent)).toEqual([
      'When',
      'Who',
      'Cost',
      'Result',
      'Ends'
    ]);
    expect(card.querySelector('[data-compat-fact="ends"] dd').textContent).toMatch(/GM removes.*Until the embers cool/);

    const dmgRow = card.querySelector('[data-compat-effect-row="damage"]');
    const ctrlRow = card.querySelector('[data-compat-effect-row="control"]');
    expect(dmgRow).toBeInTheDocument();
    expect(ctrlRow).toBeInTheDocument();

    expect(dmgRow.querySelector('[data-compat-effect-cell="effect"]').textContent).toContain('Deal 1d6+2 rime damage');
    expect(dmgRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('1 enemy, 30 ft');
    expect(dmgRow.querySelector('[data-compat-effect-cell="trigger"]').textContent).toContain('applies on both save outcomes');
    expect(dmgRow.querySelector('[data-compat-effect-cell="trigger"]')).toHaveAttribute('data-trigger-manual', 'false');

    expect(ctrlRow.querySelector('[data-compat-effect-cell="effect"]').textContent).toContain('Hobbled: Movement −10 ft');
    expect(ctrlRow.querySelector('[data-compat-effect-cell="target"]').textContent).toContain('1 enemy, 30 ft');
    expect(ctrlRow.querySelector('[data-compat-effect-cell="trigger"]').textContent).toContain('On failed Constitution DC 12 save (GM records outcome)');
    expect(ctrlRow.querySelector('[data-compat-effect-cell="trigger"]')).toHaveAttribute('data-trigger-manual', 'true');

    const gmBox = card.querySelector('[data-compat-gm-step="true"]');
    expect(gmBox).toBeInTheDocument();
    expect(gmBox.textContent).toContain('Manual GM step');
    expect(gmBox.textContent).toContain('GM removes it');
    expect(gmBox.textContent).toContain('Constitution DC 12');

    const details = card.querySelector('[data-compat-details="true"]');
    expect(details).not.toHaveAttribute('open');
    expect(details.textContent).toContain('does not grant admission');
  });

  test('places watched-part trigger beside the damage effect only', () => {
    const { container } = render(<SpellCompatibilityCard record={WATCHED_DAMAGE_SPELL} context={ctx} />);

    const dmgTrigger = container.querySelector('[data-compat-effect-row="damage"] [data-compat-effect-cell="trigger"]');
    const ctrlTrigger = container.querySelector('[data-compat-effect-row="control"] [data-compat-effect-cell="trigger"]');
    expect(dmgTrigger.textContent).toContain('watches this part → offers paired follow-up');
    expect(ctrlTrigger.textContent).toBe('On cast');
  });

  test('never leaks private room IDs, gmNotes, or 64-char hex hashes and supports draft variant', () => {
    const { container } = render(
      <SpellCompatibilityCard draft={MANUAL_GM_STEP_SPELL.authoredDraft} variant="draft" context={ctx} />
    );
    const fullText = container.textContent;
    expect(fullText).not.toMatch(/room-secret-7/);
    expect(fullText).not.toMatch(/PRIVATE-GM-NOTE/);
    expect(fullText).not.toMatch(/[0-9a-f]{64}/);
    expect(container.querySelector('[data-compat-details="true"]').textContent).toContain('Draft check.');
  });
});
