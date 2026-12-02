import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ClassResourceBar from '../../../../components/hud/ClassResourceBar';
import { normalizeManagedClassResource, updateManagedClassResource } from '../../../classResourceContracts';
import { ALL_CLASS_SPELLS } from '../../../classSpellGenerator';
import * as spellConsequenceService from '../../../../services/spellConsequenceService';

jest.mock('../../../../services/spellConsequenceService', () => {
  const actual = jest.requireActual('../../../../services/spellConsequenceService');
  return {
    __esModule: true,
    ...actual,
    routeSpellCast: jest.fn(() => false),
    isP9Routed: jest.fn(() => false)
  };
});

test('mounted Minstrel callbacks cap pitches at five and resolve a four-note cadence once', () => {
  let resource;
  const Bank = () => {
    const [bank, setBank] = useState(() => normalizeManagedClassResource({ notes: [2, 0, 0, 1, 1, 0, 0] }, 'Minstrel'));
    resource = bank;
    return <ClassResourceBar characterClass="Minstrel" classResource={bank} context="party" isOwner={true}
      onClassResourceUpdate={(field, value) => setBank(previous => updateManagedClassResource(previous, 'Minstrel', field, value))} />;
  };
  const { container } = render(<Bank />);
  fireEvent.click(container.querySelector('.minstrel-cadence-seal'));
  fireEvent.click(screen.getByTitle('Resolve Perfect Cadence'));
  expect(resource).toMatchObject({ current: 0, max: 35, notes: [0, 0, 0, 0, 0, 0, 0] });
  expect(screen.queryByTitle('Resolve Perfect Cadence')).not.toBeInTheDocument();
  for (let n = 0; n < 6; n++) fireEvent.click(screen.getByTitle('Increase I'));
  expect(resource).toMatchObject({ current: 5, notes: [5, 0, 0, 0, 0, 0, 0] });
  expect(screen.getByTitle('Increase I')).toBeDisabled();
});

describe('learned cadences only', () => {
  // eslint-disable-next-line global-require
  const useCharacterStore = require('../../../../store/characterStore').default;
  let saved;
  beforeEach(() => { saved = useCharacterStore.getState(); });
  afterEach(() => { useCharacterStore.setState({ class: saved.class, class_spells: saved.class_spells }); });

  const renderOwnBar = () => {
    const Bank = () => {
      const [bank, setBank] = useState(() => normalizeManagedClassResource({ notes: [2, 0, 0, 1, 1, 0, 0] }, 'Minstrel'));
      return <ClassResourceBar characterClass="Minstrel" classResource={bank} context="party" isOwner={true}
        onClassResourceUpdate={(field, value) => setBank(previous => updateManagedClassResource(previous, 'Minstrel', field, value))} />;
    };
    const utils = render(<Bank />);
    fireEvent.click(utils.container.querySelector('.minstrel-cadence-seal'));
    return utils;
  };

  test("a Minstrel's own panel lists only the cadence spells they know", () => {
    useCharacterStore.setState({ class: 'Minstrel', class_spells: { known_spells: ['minstrel_perfect_cadence', 'minstrel_opening_chord'] } });
    renderOwnBar();
    expect(screen.getByText('Your cadences')).toBeInTheDocument();
    expect(screen.getByTitle('Resolve Perfect Cadence')).toBeInTheDocument();
    expect(screen.queryByText('Deceptive Cadence')).not.toBeInTheDocument();
    expect(screen.queryByText('Circle of Fifths')).not.toBeInTheDocument();
  });

  test('a Minstrel who knows no cadence is told so instead of seeing the songbook', () => {
    useCharacterStore.setState({ class: 'Minstrel', class_spells: { known_spells: ['minstrel_opening_chord'] } });
    renderOwnBar();
    expect(screen.getByText(/You have not learned a cadence yet/)).toBeInTheDocument();
    expect(screen.queryByText('Perfect Cadence')).not.toBeInTheDocument();
  });
});

describe('shared-room P9 routing via spellConsequenceService', () => {
  // eslint-disable-next-line global-require
  const useCharacterStore = require('../../../../store/characterStore').default;
  let saved;

  beforeEach(() => {
    saved = useCharacterStore.getState();
    spellConsequenceService.routeSpellCast.mockReset().mockReturnValue(false);
    spellConsequenceService.isP9Routed.mockReset().mockReturnValue(false);
  });

  afterEach(() => {
    useCharacterStore.setState({ class: saved.class, class_spells: saved.class_spells });
  });

  test('routes Resolve on learned minstrel_resolving_strike through routeSpellCast without locally deducting notes', () => {
    const resolvingSpell = ALL_CLASS_SPELLS.Minstrel.find(spell => spell.id === 'minstrel_resolving_strike');
    expect(resolvingSpell).toBeDefined();

    useCharacterStore.setState({
      class: 'Minstrel',
      class_spells: { known_spells: ['minstrel_resolving_strike'] }
    });
    spellConsequenceService.routeSpellCast.mockReturnValue(true);

    const onUpdate = jest.fn();
    const initialBank = normalizeManagedClassResource({ notes: [2, 0, 0, 0, 1, 0, 0] }, 'Minstrel');
    const { container } = render(
      <ClassResourceBar
        characterClass="Minstrel"
        classResource={initialBank}
        context="party"
        isOwner={true}
        onClassResourceUpdate={onUpdate}
      />
    );

    fireEvent.click(container.querySelector('.minstrel-cadence-seal'));
    fireEvent.click(screen.getByTitle('Resolve Resolving Strike'));

    expect(spellConsequenceService.routeSpellCast).toHaveBeenCalledTimes(1);
    expect(spellConsequenceService.routeSpellCast).toHaveBeenCalledWith(resolvingSpell, { producer: 'minstrel' });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  test('renders Cast button in Your songs when isP9Routed is true and routes Harmonic Strike and Opening Chord', () => {
    const harmonicSpell = ALL_CLASS_SPELLS.Minstrel.find(spell => spell.id === 'minstrel_harmonic_strike');
    const openingSpell = ALL_CLASS_SPELLS.Minstrel.find(spell => spell.id === 'minstrel_opening_chord');
    expect(harmonicSpell).toBeDefined();
    expect(openingSpell).toBeDefined();

    useCharacterStore.setState({
      class: 'Minstrel',
      class_spells: { known_spells: ['minstrel_harmonic_strike', 'minstrel_opening_chord'] }
    });
    spellConsequenceService.isP9Routed.mockImplementation(
      spell => ['minstrel_harmonic_strike', 'minstrel_opening_chord'].includes(spell?.id)
    );
    spellConsequenceService.routeSpellCast.mockReturnValue(true);

    const onUpdate = jest.fn();
    const initialBank = normalizeManagedClassResource({ notes: [0, 0, 0, 0, 0, 0, 0] }, 'Minstrel');
    const { container } = render(
      <ClassResourceBar
        characterClass="Minstrel"
        classResource={initialBank}
        context="party"
        isOwner={true}
        onClassResourceUpdate={onUpdate}
      />
    );

    fireEvent.click(container.querySelector('.minstrel-cadence-seal'));
    expect(screen.getByText('Your songs')).toBeInTheDocument();

    const castHarmonicBtn = screen.getByTitle('Cast Harmonic Strike');
    expect(castHarmonicBtn).toHaveTextContent('Cast');
    fireEvent.click(castHarmonicBtn);
    expect(spellConsequenceService.routeSpellCast).toHaveBeenCalledWith(harmonicSpell, { producer: 'minstrel' });

    fireEvent.click(container.querySelector('.minstrel-cadence-seal'));
    const castOpeningBtn = screen.getByTitle('Cast Opening Chord');
    expect(castOpeningBtn).toHaveTextContent('Cast');
    fireEvent.click(castOpeningBtn);
    expect(spellConsequenceService.routeSpellCast).toHaveBeenCalledWith(openingSpell, { producer: 'minstrel' });

    expect(spellConsequenceService.routeSpellCast).toHaveBeenCalledTimes(2);
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
