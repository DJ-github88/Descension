import React, { useState } from 'react';

const SECTION_ICONS = {
  mechanic: 'fas fa-cogs',
  combat: 'fas fa-shield-alt',
  narrative: 'fas fa-book-open',
  danger: 'fas fa-exclamation-triangle',
  nature: 'fas fa-leaf',
  arcane: 'fas fa-hat-wizard',
  undead: 'fas fa-skull',
  trade: 'fas fa-coins',
  social: 'fas fa-users'
};

const RulesSectionCard = ({
  id,
  anchorId,
  onCopyLink,
  'data-section-index': sectionIndex,
  title,
  icon,
  theme,
  short,
  children
}) => {
  const [copied, setCopied] = useState(false);
  const themeClass = theme ? `theme-${theme}` : 'theme-mechanic';
  const displayIcon = icon || SECTION_ICONS[theme] || 'fas fa-scroll';
  const contentClass = short ? 'rules-section-card-content no-columns' : 'rules-section-card-content';

  const handleCopyClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!anchorId) return;
    if (onCopyLink) {
      onCopyLink(anchorId);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      id={anchorId || id}
      data-section-index={sectionIndex}
      data-rule-id={anchorId || undefined}
      className={`rules-section-card ${themeClass}`}
    >
      {title && (
        <div className="rules-section-card-title">
          <span className="rules-section-card-title-main">
            <i className={displayIcon} aria-hidden="true" />
            <span>{title}</span>
          </span>
          {anchorId && (
            <button
              type="button"
              className={`rules-section-anchor-btn ${copied ? 'copied' : ''}`}
              onClick={handleCopyClick}
              title={copied ? 'Direct link copied' : `Copy direct link to ${title}`}
              aria-label={`Copy direct link to ${title}`}
            >
              <i className={copied ? 'fas fa-check' : 'fas fa-link'} aria-hidden="true" />
              <span className="rules-section-anchor-label">{copied ? 'Copied' : 'Link'}</span>
            </button>
          )}
        </div>
      )}
      <div className={contentClass}>
        {children}
      </div>
    </div>
  );
};

export default RulesSectionCard;
