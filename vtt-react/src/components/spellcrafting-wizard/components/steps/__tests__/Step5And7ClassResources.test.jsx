import React, { useEffect, useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import Step5Resources from '../Step5Resources';
import Step7Mechanics from '../Step7Mechanics';
import {
  SpellWizardProvider,
  useSpellWizardState,
  useSpellWizardDispatch,
  actionCreators
} from '../../../context/spellWizardContext';

jest.mock('../../common/SimpleFormulaHelp', () => () => null);
jest.mock('../../common/SpellComponentsSelector', () => () => null);
jest.mock('../../common/WizardStep', () => ({ children, title }) => (
  <div data-testid="wizard-step">
    <h2>{title}</h2>
    {children}
  </div>
));
jest.mock('../../mechanics/SimplifiedMechanicsConfig', () => () => null);

let observedState = null;

const StateObserver = () => {
  observedState = useSpellWizardState();
  return null;
};

const SeedGate = ({ patch, children }) => {
  const dispatch = useSpellWizardDispatch();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (patch) dispatch(actionCreators.updateResourceCost(patch));
    setReady(true);
  }, []);

  if (!ready) return null;
  return (
    <>
      <StateObserver />
      {children}
    </>
  );
};

describe('Step5Resources & Step7Mechanics 30-Class Shared Resource Interface (A34)', () => {
  test('Step5Resources exposes all 30 class systems, emits normalized patch & privacy disclosure, and adds no extra spinbuttons when unselected', () => {
    observedState = null;
    render(
      <SpellWizardProvider>
        <SeedGate>
          <Step5Resources />
        </SeedGate>
      </SpellWizardProvider>
    );

    const select = screen.getByLabelText('Class Resource System');
    // 1 default "None" + 30 canonical classes = 31 options
    expect(select.querySelectorAll('option')).toHaveLength(31);
    expect(screen.queryByLabelText('Class Resource Cost')).not.toBeInTheDocument();

    // Select Martyr (signed + owner-private ledger)
    fireEvent.change(select, { target: { value: 'martyr' } });
    expect(observedState.resourceCost.classResource).toMatchObject({
      classId: 'martyr',
      domain: 'devotionGauge'
    });
    const costInput = screen.getByLabelText('Class Resource Cost');
    fireEvent.change(costInput, { target: { value: '2' } });
    expect(observedState.resourceCost.classResource.cost).toBe(2);

    const disclosure = screen.getByLabelText('Class resource disclosure');
    expect(disclosure.textContent).toMatch(/Devotion/i);
    expect(disclosure.textContent).toMatch(/owner-private/i);
    expect(disclosure.textContent).toMatch(/Signed runtime adapter/i);

    // Select cataloged-only Pyrofiend (unsigned / manual pending sign-off)
    fireEvent.change(select, { target: { value: 'pyrofiend' } });
    expect(observedState.resourceCost.classResource).toMatchObject({
      classId: 'pyrofiend',
      domain: 'infernoVeil'
    });
    expect(screen.getByLabelText('Class resource disclosure').textContent).toMatch(/awaits A35-A37 adapter sign-off/i);

    // Select Hunter (stage interaction, no spend/gain inputs)
    fireEvent.change(select, { target: { value: 'hunter' } });
    expect(screen.queryByLabelText('Class Resource Cost')).not.toBeInTheDocument();
    expect(observedState.resourceCost.classResource).toMatchObject({
      classId: 'hunter',
      domain: 'hunterFlow',
      mode: 'stage'
    });

    // Clear back to None removes classResource value
    fireEvent.change(select, { target: { value: '' } });
    expect(observedState.resourceCost.classResource).toBeUndefined();
  });

  test('Step7Mechanics configures earning event, recovery boundary, cast summary & privacy disclosure across all 30 classes', () => {
    observedState = null;
    render(
      <SpellWizardProvider>
        <SeedGate>
          <Step7Mechanics stepNumber={7} totalSteps={10} onNext={() => {}} onPrevious={() => {}} isActive />
        </SeedGate>
      </SpellWizardProvider>
    );

    const enableCheckbox = screen.getByLabelText('Enable Class Resource Mechanics (30-Class Interface)');
    expect(enableCheckbox).not.toBeChecked();

    fireEvent.click(enableCheckbox);
    expect(enableCheckbox).toBeChecked();

    const classSelect = screen.getByLabelText('Step 7 Class Resource Adapter');
    expect(classSelect.querySelectorAll('option')).toHaveLength(30);

    fireEvent.change(classSelect, { target: { value: 'minstrel' } });
    const eventSelect = screen.getByLabelText('Class Resource Earning Event');
    fireEvent.change(eventSelect, { target: { value: 'cast_gain' } });
    const recoverySelect = screen.getByLabelText('Class Resource Recovery Boundary');
    fireEvent.change(recoverySelect, { target: { value: 'out_of_combat_decay' } });
    const summaryInput = screen.getByLabelText('Class Resource Cast Effect Summary');
    fireEvent.change(summaryInput, { target: { value: 'Cadence builds VII pitch' } });

    expect(observedState.mechanicsConfig.classResource).toEqual({
      enabled: true,
      classId: 'minstrel',
      domain: 'musicalNotes',
      earningEventKind: 'cast_gain',
      recoveryBoundary: 'out_of_combat_decay',
      castEffectSummary: 'Cadence builds VII pitch'
    });

    const disclosure = screen.getByLabelText('Step 7 class resource disclosure');
    expect(disclosure.textContent).toMatch(/Musical Notes/i);
    expect(disclosure.textContent).toMatch(/owner-private/i);
  });
});
