import { useEffect, useRef } from 'react';

/**
 * Silently re-fetches when the tab regains focus or becomes visible again, so cards pushed from
 * the CLI on a Mac appear on the iPad without a manual refresh. Throttled so focus + visibility
 * firing together cost one request.
 */
export function useRefetchOnFocus(refetch: () => void, minIntervalMs = 2000): void {
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    let last = 0;
    const run = () => {
      const now = Date.now();
      if (now - last < minIntervalMs) return;
      last = now;
      refetchRef.current();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') run();
    };
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [minIntervalMs]);
}
