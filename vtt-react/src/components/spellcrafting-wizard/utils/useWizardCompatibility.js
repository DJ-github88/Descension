import { useMemo, useRef } from 'react';
import useGameStore from '../../../store/gameStore';
import * as executionCompatibility from './executionCompatibility';

/**
 * Computes (or reuses) the single shared execution-compatibility subject and view model
 * for the live Spell Wizard draft without duplicating `draftSubject` / `explainExecution`.
 * Caches by serialized authored draft + room/role context so step navigation does not
 * recompute compatibility when no spell field changed.
 */
export function useWizardCompatibility(spellState, provided = null) {
  const storeShared = useGameStore(s => s.isInMultiplayer);
  const storeGm = useGameStore(s => s.isGMMode);
  const storeRoom = useGameStore(s => s.multiplayerRoom?.id);
  const cacheRef = useRef(null);

  const hasProvided = Boolean(provided && provided.view && provided.subject);
  const providedSubject = provided?.subject;
  const providedView = provided?.view;

  return useMemo(() => {
    if (hasProvided) {
      return { subject: providedSubject, view: providedView };
    }

    const rawSubject = executionCompatibility.draftSubject(spellState);
    const key = JSON.stringify([
      rawSubject?.serializedData ?? null,
      rawSubject?.authoredDefinitionId ?? null,
      rawSubject?.id ?? null,
      storeRoom ?? null,
      storeShared === true,
      storeGm === true
    ]);

    if (cacheRef.current && cacheRef.current.key === key) {
      return {
        subject: cacheRef.current.subject,
        view: cacheRef.current.view
      };
    }

    const view = executionCompatibility.explainExecution(rawSubject, {
      roomId: storeRoom,
      shared: storeShared === true,
      gm: storeGm === true
    });
    cacheRef.current = { key, subject: rawSubject, view };
    return { subject: rawSubject, view };
  }, [hasProvided, providedSubject, providedView, spellState, storeRoom, storeShared, storeGm]);
}
