import React from 'react';

/**
 * Read-only resource summary shown inside the rest confirmation.
 * The rows are produced by buildRestPreview from the shared A34 recovery rules.
 */
const RestResourcePreview = ({ rows = [], restType = null }) => {
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const restLabel = restType === 'long' ? 'Long rest' : restType === 'short' ? 'Short rest' : 'Rest';

    return (
        <div
            className="rest-resource-preview"
            aria-label={`${restLabel} resource preview`}
            onClick={(event) => event.stopPropagation()}
        >
            <div className="rest-resource-preview__title">
                <i className="fas fa-gauge-high" aria-hidden="true" />
                <span>{restLabel} resource changes</span>
            </div>
            <ul className="rest-resource-preview__list">
                {rows.map((row) => (
                    <li
                        key={row.domain}
                        className={`rest-resource-preview__row ${row.outcome === 'reset' ? 'is-reset' : 'is-unchanged'}`}
                        data-testid={`rest-preview-${row.domain}`}
                    >
                        <span className="rest-resource-preview__name">{row.label}</span>
                        <span className="rest-resource-preview__value">
                            <span>{row.beforeText}</span>
                            <span className="rest-resource-preview__arrow" aria-hidden="true">→</span>
                            <span>{row.afterText}</span>
                        </span>
                        <span className="rest-resource-preview__status">{row.statusText}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
};

export default RestResourcePreview;
