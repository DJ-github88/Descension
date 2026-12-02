/** @jest-environment jsdom */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import RuleHelpLink, { RULE_LINKS } from '../RuleHelpLink';

describe('RuleHelpLink', () => {
  test('damage resistance help is a native new-tab link to the exact Laws rule', () => {
    render(<RuleHelpLink target={RULE_LINKS.damageResistance}>Damage resistance rules</RuleHelpLink>);
    const link = screen.getByRole('link', { name: /damage resistance rules.*opens in a new tab/i });
    expect(link).toHaveAttribute('href', '/rules/combat-system/damage-modifiers');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    link.focus();
    expect(link).toHaveFocus();
  });

  test('channel tick help is a native new-tab link to the exact Laws rule', () => {
    render(<RuleHelpLink target={RULE_LINKS.channeledSpells}>Channel tick rules</RuleHelpLink>);
    const link = screen.getByRole('link', { name: /channel tick rules.*opens in a new tab/i });
    expect(link).toHaveAttribute('href', '/rules/magic-system/spellcasting');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    link.focus();
    expect(link).toHaveFocus();
  });
});
