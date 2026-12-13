import * as Battery from 'expo-battery';
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { readLocalValue, writeLocal } from '@/lib/local';

const SNOOZE_MS = 7 * 24 * 60 * 60_000;

/**
 * True when Android's battery optimisation is still on for SplitRide, which on
 * many phones pauses the location service mid-ride or before a ride starts.
 * Rechecked whenever the app comes back, so the card clears as soon as the
 * rider sets Battery to Unrestricted. "Later" hides it for a week.
 */
export function useBatteryRestricted(enabled: boolean): { restricted: boolean; snooze: () => void } {
  const [restricted, setRestricted] = useState(false);
  const [snoozed, setSnoozed] = useState(() => Date.now() - (readLocalValue<number>('batterySnooze') ?? 0) < SNOOZE_MS);
  useEffect(() => {
    if (!enabled || Platform.OS !== 'android') return;
    let alive = true;
    const check = () => Battery.isBatteryOptimizationEnabledAsync().then((on) => alive && setRestricted(on)).catch(() => undefined);
    check();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => { alive = false; sub.remove(); };
  }, [enabled]);
  const snooze = () => { writeLocal('batterySnooze', Date.now()); setSnoozed(true); };
  return { restricted: enabled && restricted && !snoozed, snooze };
}
