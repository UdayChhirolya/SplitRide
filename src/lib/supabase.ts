import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { authStorage, isWeb } from './authStorage';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

/** True once .env has a Supabase project. Until then the app runs on preview data. */
export const isBackendConfigured = Boolean(url && key && !url.includes('YOUR-PROJECT'));

if (key && /service_role|sb_secret_/.test(key)) {
  // A secret key in a shipped app gives everyone full database access.
  throw new Error('Refusing to start: a secret Supabase key was put in the app. Use the publishable key.');
}

/**
 * A bad mobile network can leave a request hanging for minutes, which froze
 * the app on its launch screen. Every call now gives up after a limit, so the
 * app falls back to what it has saved and tries again later. File uploads get
 * longer; realtime uses a websocket and is not affected.
 */
const API_TIMEOUT_MS = 15_000;
const FILE_TIMEOUT_MS = 90_000;

const fetchWithTimeout: typeof fetch = (input, init) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const ms = href.includes('/storage/v1/') ? FILE_TIMEOUT_MS : API_TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  // Keep a caller's own cancel signal working too.
  init?.signal?.addEventListener?.('abort', () => ctrl.abort());
  return fetch(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
};

export const supabase: SupabaseClient | null = isBackendConfigured
  ? createClient(url!, key!, {
      auth: { storage: authStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: isWeb },
      global: { fetch: fetchWithTimeout },
    })
  : null;

if (supabase && !isWeb) {
  // Refresh tokens only while the app is in the foreground.
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
