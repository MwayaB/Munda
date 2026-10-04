import { useEffect, useMemo, useState } from 'react';
import type { Setup } from '../../app/types.js';
import { getSetupReadiness } from './readiness.js';

/**
 * Hides the planner readiness banner for the current farm session only.
 * A changed farm or changed readiness requirement makes the banner visible again.
 */
export function useReadinessBanner(farmId: string | null, setup: Setup) {
  const [dismissed, setDismissed] = useState(false);
  const readinessKey = useMemo(() => {
    const readiness = getSetupReadiness(setup);
    return `${setup.farm}:${readiness.ready}:${readiness.missing.join('|')}`;
  }, [setup]);

  useEffect(() => {
    setDismissed(false);
  }, [farmId, readinessKey]);

  return { dismissed, dismiss: () => setDismissed(true) };
}
