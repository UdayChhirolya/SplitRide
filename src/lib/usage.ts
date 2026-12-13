/**
 * App usage time: how long the app stays open in the foreground.
 * Only the start time and length of each visit are sent, with the app
 * version. No screens, taps or location. Finished visits wait on the
 * device and are sent in small batches, so offline time is not lost.
 */
import Constants from 'expo-constants';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { readLocalValue, writeLocal } from './local';
import { supabase } from './supabase';

type Visit = { started_at: string; seconds: number; app_version: string; platform: string };

const KEY = 'usageQueue';
const MAX_QUEUE = 50;
const MIN_SECONDS = 2;

let startedAt: number | null = null;
let sending = false;
let started = false;

function finishVisit() {
  if (startedAt === null) return;
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  const visit: Visit = {
    started_at: new Date(startedAt).toISOString(),
    seconds,
    app_version: Constants.expoConfig?.version ?? '',
    platform: Platform.OS,
  };
  startedAt = null;
  if (seconds < MIN_SECONDS) return;
  const queue = readLocalValue<Visit[]>(KEY) ?? [];
  writeLocal(KEY, [...queue, visit].slice(-MAX_QUEUE));
}

async function send() {
  if (!supabase || sending) return;
  const queue = readLocalValue<Visit[]>(KEY) ?? [];
  if (queue.length === 0) return;
  sending = true;
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const { error } = await supabase.rpc('log_app_sessions', { p: queue });
    if (!error) {
      // Drop only what was sent; a visit may have finished meanwhile.
      const now = readLocalValue<Visit[]>(KEY) ?? [];
      writeLocal(KEY, now.slice(queue.length));
    }
  } catch {
    // offline: try again on the next visit
  } finally {
    sending = false;
  }
}

function onChange(state: AppStateStatus) {
  if (state === 'active') {
    if (startedAt === null) startedAt = Date.now();
    void send();
  } else {
    finishVisit();
    void send();
  }
}

export function startUsageTracking() {
  if (started || !supabase || Platform.OS === 'web') return;
  started = true;
  if (AppState.currentState === 'active') startedAt = Date.now();
  AppState.addEventListener('change', onChange);
  void send();
}
