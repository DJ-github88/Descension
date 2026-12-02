import React from 'react';
import './RuleHelpLink.css';

const rulePath = (category, subcategory) => `/rules/${category}/${subcategory}`;

/**
 * Stable player-facing Laws routes. The category/subcategory ids are the same
 * ids published in public/data/rules.json and used by the guide's own links.
 * Keep these routes intact so combat help always lands on the owning rule.
 */
export const RULE_LINKS = Object.freeze({
  damageResistance: Object.freeze({
    category: 'combat-system',
    subcategory: 'damage-modifiers',
    href: rulePath('combat-system', 'damage-modifiers'),
    title: 'Laws: Damage Modifiers — Damage Resistance and typed resistances'
  }),
  channeledSpells: Object.freeze({
    category: 'magic-system',
    subcategory: 'spellcasting',
    href: rulePath('magic-system', 'spellcasting'),
    title: 'Laws: Spellcasting — channel tick timing and interruption'
  })
});

/**
 * Compact, keyboard-native link from a combat surface to its Laws rule.
 * Opens in a new tab so the player's pending combat decision stays intact.
 */
export default function RuleHelpLink({ target, children, className = '' }) {
  if (!target) return null;
  return (
    <a
      className={`rule-help-link${className ? ` ${className}` : ''}`}
      href={target.href}
      target="_blank"
      rel="noopener noreferrer"
      title={`${target.title} (opens in a new tab)`}
    >
      <i className="fas fa-book" aria-hidden="true" />
      <span>{children}</span>
      <span className="rule-help-link-arrow" aria-hidden="true">↗</span>
      <span className="rule-help-link-sr"> (opens in a new tab)</span>
    </a>
  );
}
