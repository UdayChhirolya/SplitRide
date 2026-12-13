import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { getPermissions } from '@/tracking/tracker';

/**
 * True when auto-detect is switched on but Android only lets SplitRide read
 * location while the app is open. Rechecked whenever the app comes back, so
 * the warning clears as soon as the user picks "Allow all the time".
 */
export function useAutoDetectBlocked(enabled: boolean): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return;
    let alive = true;
    const check = () => getPermissions().then((p) => alive && setBlocked(!p.background)).catch(() => undefined);
    check();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => { alive = false; sub.remove(); };
  }, [enabled]);
  return enabled && blocked;
}
