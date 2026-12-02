import React from 'react';
import { MAX_EFFECT_CUES, useCombatFeedStore } from '../../services/acceptedResultFeed';

/**
 * Purely presentational spell-impact overlay rendered inside TokenCombatFloats
 * (only mounted when the target token itself is visible to the local viewer).
 */
export default function TokenSpellEffectCue({ tokenKey, squash = 1 }) {
  const cues = useCombatFeedStore(s => (tokenKey ? s.effectCues?.[tokenKey] : null));
  if (!tokenKey || !Array.isArray(cues) || cues.length === 0) return null;

  const shown = cues.slice(-MAX_EFFECT_CUES);
  const layerStyle = squash !== 1 ? { transform: `scaleY(${1 / squash})` } : undefined;

  return (
    <div className="token-spell-cue-layer" aria-hidden="true" style={layerStyle}>
      {shown.map((cue) => (
        <div
          key={cue.id}
          className={`token-spell-cue token-spell-cue--${cue.effect?.kind || 'burst'}`}
          data-testid="spell-map-effect-cue"
          data-effect-id={cue.effect?.id || ''}
          data-command-id={cue.commandId || ''}
          style={{
            '--spell-cue-accent': cue.effect?.accentColor || '#5B3A8C',
            '--spell-cue-duration': `${Math.max(200, cue.effect?.durationMs || 750)}ms`
          }}
        >
          <span className="token-spell-cue__ring" />
          <span className="token-spell-cue__core" />
          {cue.effect?.assetUrl && (
            <img
              className="token-spell-cue__sprite"
              src={cue.effect.assetUrl}
              alt=""
              draggable={false}
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
          )}
        </div>
      ))}
    </div>
  );
}
