/**
 * Small on-device key/value store (expo-sqlite localStorage on Android,
 * window.localStorage on web). Holds device-only state: tracking prefs,
 * an in-progress ride for crash recovery, and server calls still to retry.
 */
import { authStorage } from './authStorage';

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = authStorage?.getItem(`splitride.${key}`);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export function readLocalValue<T>(key: string): T | null {
  try {
    const raw = authStorage?.getItem(`splitride.${key}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: unknown) {
  try {
    if (value === null || value === undefined) authStorage?.removeItem(`splitride.${key}`);
    else authStorage?.setItem(`splitride.${key}`, JSON.stringify(value));
  } catch {
    // storage full or unavailable: nothing useful to do
  }
}
