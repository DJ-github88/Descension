import React from 'react';
import { STATES } from '../../utils/executionCompatibility';
import './ExecutionCompatibility.css';

const ICON = {
  [STATES.EXECUTABLE]: 'fa-check',
  [STATES.PARTIAL]: 'fa-adjust',
  [STATES.BLOCKED]: 'fa-hourglass-half',
  [STATES.UNSUPPORTED]: 'fa-hand-paper'
};

/**
 * Read-only inline or cross-step compatibility callout rendered inside the Spell Wizard.
 * Displays only the single shared `explainExecution` view model (zero local support rules).
 */
export default function StepCompatibilityNotice({
  view,
  readySummary,
  dataControl,
  placement = 'inline',
  onJumpToBlocker = null
}) {
  if (!view) return null;
  const isReady = view.state === STATES.EXECUTABLE || view.state === STATES.PARTIAL;
  const readyHeading = readySummary || view.outcomeSummary || view.title;
  const manualItems = Array.isArray(view.manual) && view.manual.length > 0
    ? view.manual
    : (view.summary ? [view.summary] : []);
  const controlId = dataControl || view.stepGuidance?.controlId || '';

  if (placement === 'banner') {
    if (isReady) return null;
    const target = view.blockerTarget || null;
    return (
      <aside
        className={`exec-compat exec-compat-${view.state} exec-compat-banner`}
        role="region"
        aria-label="Active spell compatibility blocker"
        data-state={view.state}
        data-compat-step={target?.stepId !== undefined && target?.stepId !== null ? String(target.stepId) : ''}
        data-compat-control={controlId}
      >
        <div className="exec-compat-banner-row">
          <div className="exec-compat-banner-body">
            <p className="exec-compat-title">
              <i className={`fas ${ICON[view.state]}`} aria-hidden="true" />{' '}
              {target?.settingLabel ? `Kept GM-managed by ${target.settingLabel}` : view.title}
            </p>
            <p className="exec-compat-inline-reason">
              {view.reasons?.[0]?.text || view.summary}
            </p>
            {view.stepGuidance?.alternative && (
              <p className="exec-compat-inline-alternative">
                <strong>Supported alternative:</strong> {view.stepGuidance.alternative}
              </p>
            )}
            <p className="exec-compat-note">
              Your draft stays intact when you follow a fix link or save for GM-managed play.
            </p>
          </div>
          {target && typeof onJumpToBlocker === 'function' && (
            <div className="exec-compat-blocker-action">
              <button
                type="button"
                className="exec-compat-jump-btn"
                onClick={() => onJumpToBlocker(target, controlId)}
              >
                <span>{target.actionLabel}</span>
              </button>
            </div>
          )}
        </div>
      </aside>
    );
  }

  return (
    <div
      className={`exec-compat exec-compat-${view.state} exec-compat-inline`}
      role="status"
      data-state={view.state}
      data-compat-control={controlId}
    >
      {isReady ? (
        <>
          <p className="exec-compat-title">
            <i className={`fas ${ICON[view.state]}`} aria-hidden="true" /> {readyHeading}
          </p>
          {(readySummary || view.outcomeSummary) && (
            <p className="exec-compat-note">{view.title}</p>
          )}
        </>
      ) : (
        <>
          <p className="exec-compat-title">
            <i className={`fas ${ICON[view.state]}`} aria-hidden="true" /> {view.title}
          </p>
          <p className="exec-compat-inline-reason">
            {view.reasons?.[0]?.text || view.summary}
          </p>
          {view.stepGuidance?.alternative && (
            <p className="exec-compat-inline-alternative">
              <strong>Supported alternative:</strong> {view.stepGuidance.alternative}
            </p>
          )}
          {view.blockerTarget && typeof onJumpToBlocker === 'function' && (
            <div className="exec-compat-blocker-action">
              <button
                type="button"
                className="exec-compat-jump-btn"
                onClick={() => onJumpToBlocker(view.blockerTarget, controlId)}
              >
                <span>{view.blockerTarget.actionLabel}</span>
              </button>
            </div>
          )}
          <div className="exec-compat-inline-manual">
            <p className="exec-compat-head">
              Keeping it manual? Your draft stays intact when you save. What the GM will handle:
            </p>
            {manualItems.length > 0 && (
              <ul>
                {manualItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
