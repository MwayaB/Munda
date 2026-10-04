import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getPlannerState } from './api.js';

type PlannerState = Awaited<ReturnType<typeof getPlannerState>>;

// Refresh server-owned lists without replacing form or review state.
export function usePlannerRefresh(
  farmId: string | null,
  enabled: boolean,
  apply: (state: PlannerState) => void,
  home: boolean,
) {
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [error, setError] = useState('');
  const refreshRef = useRef<() => void>(() => {});
  const applyRef = useRef(apply);
  useLayoutEffect(() => {
    applyRef.current = apply;
  }, [apply]);

  useEffect(() => {
    setLastUpdated(null);
    setError('');
  }, [farmId]);

  useEffect(() => {
    if (!farmId || !enabled) return;
    let disposed = false;
    let pending = false;
    const refresh = async () => {
      if (disposed || pending || document.visibilityState === 'hidden') return;
      if (!navigator.onLine) {
        setError('You are offline. Showing the last loaded farm work.');
        return;
      }
      pending = true;
      setRefreshing(true);
      setError('');
      try {
        const state = await getPlannerState(farmId);
        if (!disposed) {
          applyRef.current(state);
          setLastUpdated(new Date());
        }
      } catch {
        if (!disposed) setError('Could not refresh farm work. Please try again.');
      } finally {
        pending = false;
        if (!disposed) setRefreshing(false);
      }
    };
    refreshRef.current = refresh;
    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      refreshRef.current = () => {};
      setRefreshing(false);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [farmId, enabled, home]);
  return { refreshing, lastUpdated, error, refresh: () => refreshRef.current() };
}
