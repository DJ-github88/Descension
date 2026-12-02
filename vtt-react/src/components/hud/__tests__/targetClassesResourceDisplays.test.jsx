import React from 'react';
import { render, screen } from '@testing-library/react';
import CovenbaneResourceDisplay from '../CovenbaneResourceDisplay';
import ExorcistResourceDisplay from '../ExorcistResourceDisplay';
import DreadnaughtResourceDisplay from '../DreadnaughtResourceDisplay';
import InscriptorResourceDisplay from '../InscriptorResourceDisplay';
import WitchDoctorResourceDisplay from '../WitchDoctorResourceDisplay';
import BladedancerResourceDisplay from '../BladedancerResourceDisplay';
import TotemistResourceDisplay from '../TotemistResourceDisplay';

describe('Target 7 Classes SVG Resource Displays (Calm Tabletop RPG HUD)', () => {
  describe('CovenbaneResourceDisplay', () => {
    test('renders empty state safely', () => {
      const { container } = render(<CovenbaneResourceDisplay resource={null} />);
      expect(screen.getByRole('img', { name: /Hexbreaker Charges: 0\/6/i })).toBeInTheDocument();
      expect(container.querySelector('svg')).toBeInTheDocument();
    });

    test('renders partial charges and full state', () => {
      render(<CovenbaneResourceDisplay resource={{ charges: 4 }} />);
      expect(screen.getByRole('img', { name: /Hexbreaker Charges: 4\/6/i })).toBeInTheDocument();

      const { rerender } = render(<CovenbaneResourceDisplay resource={6} />);
      expect(screen.getByRole('img', { name: /Hexbreaker Charges: 6\/6/i })).toBeInTheDocument();
    });
  });

  describe('ExorcistResourceDisplay', () => {
    test('renders default and warning state on 0 sanctity', () => {
      render(<ExorcistResourceDisplay resource={0} />);
      expect(screen.getByRole('img', { name: /Purification Sanctity: 0\/10/i })).toBeInTheDocument();
      expect(screen.getByText(/SANCTITY DEPLETED/i)).toBeInTheDocument();
    });

    test('renders positive sanctity values', () => {
      render(<ExorcistResourceDisplay resource={{ sanctity: 7 }} />);
      expect(screen.getByRole('img', { name: /Purification Sanctity: 7\/10/i })).toBeInTheDocument();
    });
  });

  describe('DreadnaughtResourceDisplay', () => {
    test('renders working range PSI', () => {
      render(<DreadnaughtResourceDisplay resource={{ psi: 50 }} />);
      expect(screen.getByRole('img', { name: /Furnace Pressure: 50 PSI \(WORKING\)/i })).toBeInTheDocument();
    });

    test('renders critical overheat state at 95 PSI', () => {
      render(<DreadnaughtResourceDisplay resource={95} />);
      expect(screen.getByRole('img', { name: /Furnace Pressure: 95 PSI \(OVERHEAT\)/i })).toBeInTheDocument();
      expect(screen.getByText(/VENT REQUIRED/i)).toBeInTheDocument();
    });
  });

  describe('InscriptorResourceDisplay', () => {
    test('renders canonical Inscription Slots while preserving legacy runic_resonance read-only', () => {
      render(<InscriptorResourceDisplay resource={{ resonance: 5 }} />);
      expect(screen.getByRole('img', { name: /Inscription Slots: 4\/4 Available.*Legacy Runic Resonance: 5\/10/i })).toBeInTheDocument();

      render(<InscriptorResourceDisplay resource={{ slots: ['gear', 'ground', 'expended', 'available'] }} />);
      expect(screen.getByRole('img', { name: /Inscription Slots: 1\/4 Available \(1 Gear Enchantment, 1 Ground Mark, 1 Expended\*\)/i })).toBeInTheDocument();
    });
  });

  describe('WitchDoctorResourceDisplay', () => {
    test('renders canonical Juju Pool + fair-coin glyph while preserving legacy bog_tallow read-only', () => {
      const { container } = render(<WitchDoctorResourceDisplay resource={{ type: 'bog_tallow', tallow: 65 }} />);
      const root = container.querySelector('.witch-doctor-resource-display');
      expect(root).toHaveAttribute('data-witchdoctor-juju', '0');
      expect(root).toHaveAttribute('data-witchdoctor-legacy-tallow', '65');
      expect(screen.getByRole('img', { name: /Witch Doctor Juju Pool: 0 of 4 vessels lit/i })).toBeInTheDocument();
    });
  });

  describe('BladedancerResourceDisplay', () => {
    test('renders flow tempo tiers (Adagio, Allegro, Presto)', () => {
      const { rerender } = render(<BladedancerResourceDisplay resource={2} />);
      expect(screen.getByRole('img', { name: /Kinetic Momentum: 2\/10 \(ADAGIO\)/i })).toBeInTheDocument();

      rerender(<BladedancerResourceDisplay resource={7} />);
      expect(screen.getByRole('img', { name: /Kinetic Momentum: 7\/10 \(ALLEGRO\)/i })).toBeInTheDocument();

      rerender(<BladedancerResourceDisplay resource={10} />);
      expect(screen.getByRole('img', { name: /Kinetic Momentum: 10\/10 \(PRESTO\)/i })).toBeInTheDocument();
    });
  });

  describe('TotemistResourceDisplay', () => {
    test('renders canonical non-geometric Totem Vessels while preserving legacy totemic_attunement read-only', () => {
      render(<TotemistResourceDisplay resource={{ type: 'totemic_attunement', attunement: 4, activePylons: 2 }} />);
      expect(screen.getByRole('img', { name: /Totem Vessels: Hearth d4 Dormant, Earth d4 Dormant, Storm d4 Dormant.*Legacy Totemic Attunement: 4\/10 Attunement · 2\/3 Pylons \(read-only\)/i })).toBeInTheDocument();

      const { container } = render(
        <TotemistResourceDisplay
          resource={{
            type: 'totemist-vessels',
            vessels: [
              { id: 'hearth', name: 'Hearth', die: 'd6', state: 'awake' },
              { id: 'earth', name: 'Earth', die: 'd8', state: 'dormant' },
              { id: 'storm', name: 'Storm', die: 'd12', state: 'awake' }
            ]
          }}
        />
      );
      expect(container.querySelector('[data-non-geometric="true"]')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: /Totem Vessels: Hearth d6 Awake, Earth d8 Dormant, Storm d12 Awake/i })).toBeInTheDocument();
    });
  });
});
