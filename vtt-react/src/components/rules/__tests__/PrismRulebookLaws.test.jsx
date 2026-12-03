/** @jest-environment jsdom */
import React from 'react';
import { render, waitFor, fireEvent, act } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { initRulesData, searchRulesIndex } from '../../../data/rulesData';
import RulesPage from '../RulesPage';

if (!global.fetch) {
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve([]) }));
}

jest.mock('../../../hooks/useGameData', () => {
  const fsMod = require('fs');
  const pathMod = require('path');
  const rules = JSON.parse(fsMod.readFileSync(pathMod.resolve(__dirname, '../../../../public/data/rules.json'), 'utf8'));
  return { __esModule: true, default: () => ({ data: rules, isLoading: false, error: null }), getLoadedData: () => null };
});
jest.mock('../../../store/authStore', () => ({ __esModule: true, default: () => ({ user: null, isGM: false }) }));

beforeAll(() => {
  const rules = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../public/data/rules.json'), 'utf8'));
  initRulesData(rules);
});

const openRoute = (route) => render(
  <MemoryRouter initialEntries={[route]}>
    <Routes>
      <Route path="/codex/:category/:subcategory" element={<RulesPage />} />
    </Routes>
  </MemoryRouter>
);

describe('Prism Rulebook & VTT Guide in Laws', () => {
  it('answers the four common table lookup questions via Laws search', () => {
    const damage = searchRulesIndex('damage order of operations flat DR');
    expect(damage.some(r => r.categoryId === 'combat-system' && r.subcategoryId === 'attacks-damage')).toBe(true);

    const spellCosts = searchRulesIndex('reusable focus consumed ingredient');
    expect(spellCosts.some(r => r.categoryId === 'magic-system' && r.subcategoryId === 'spellcasting')).toBe(true);

    const turnTiming = searchRulesIndex('three-tick channel breaks');
    expect(turnTiming.some(r => r.categoryId === 'magic-system' && r.subcategoryId === 'spellcasting')).toBe(true);

    const classRes = searchRulesIndex('Hunter Flow Arcanoneer Martyr Minstrel');
    expect(classRes.some(r => r.categoryId === 'magic-system' && r.subcategoryId === 'magic-resources')).toBe(true);

    const ward = searchRulesIndex('Aegis Ward flat DR');
    expect(ward.some(r => r.subcategoryId === 'damage-modifiers' || r.subcategoryId === 'glossary')).toBe(true);
  });

  it('deep-links directly to #damage-order-of-operations and renders the worked hit and copy-link button', async () => {
    openRoute('/codex/combat-system/attacks-damage#damage-order-of-operations');
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Exact Damage Order of Operations/i);
      expect(document.body.textContent).toMatch(/Equipment DR.*Flat DR.*Typed Resistance.*Temp HP.*Base HP/i);
      expect(document.body.textContent).toMatch(/Sera holds/i);
    });
    const copyBtn = document.querySelector('.rules-section-anchor-btn');
    expect(copyBtn).toBeTruthy();
  });

  it('deep-links directly to #channeled-spells-and-interruption and explains the 3-tick channel', async () => {
    openRoute('/codex/magic-system/spellcasting#channeled-spells-and-interruption');
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Three-Tick Channel/i);
      expect(document.body.textContent).toMatch(/Rime Conduit/i);
      expect(document.body.textContent).toMatch(/periodic_tick_stale/i);
    });
  });

  it('renders the First Session Walkthrough with GM/player flow and Spell Wizard steps', async () => {
    openRoute('/codex/getting-started/quick-start');
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Branvig/i);
      expect(document.body.textContent).toMatch(/Ash-Stalker/i);
    });
    const tabs = Array.from(document.querySelectorAll('button.rpg-custom-tab'));
    expect(tabs.length).toBe(5);
    await act(async () => {
      fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    });
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Starting Combat, Initiative/i);
    });
  });

  it('renders all 30 canonical classes in magic-system/magic-resources and GM & Multiplayer Play', async () => {
    openRoute('/codex/magic-system/magic-resources#classes-21-to-30');
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Witch Doctor/i);
      expect(document.body.textContent).toMatch(/Pyrofiend/i);
    });

    openRoute('/codex/gm-multiplayer/visibility-and-traps#per-player-trap-reveals');
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/Reveal → \[Player\]/);
    });
  });
});
