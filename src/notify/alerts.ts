/**
 * Phone notifications, made on the phone itself (no push server).
 *
 * The location service keeps SplitRide alive in the background, and every
 * time the bike's data reloads (realtime, or a check every few minutes while
 * the service runs) this compares what changed and notifies:
 *   - your ride ended (only you; both riders for a ride taken together)
 *   - your partner added petrol or an expense
 *   - a ride needs your approval, or your partner objected to one
 *   - fuel is low (both phones, once per refill)
 *   - battery is low, so rides may stop being recorded
 * When this phone has registered for server push (Firebase), the server
 * sends the partner's changes, approvals, together rides and low fuel, so they
 * arrive even when the app is closed; this file then only shows what this
 * phone itself saw (your ride ended, low battery).
 */
import * as Battery from 'expo-battery';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications/build/NotificationChannelManager.types';
import { AppState, Platform } from 'react-native';
import { CATEGORY_LABEL } from '@/domain/activity';
import { formatDuration, formatKm, formatRupees } from '@/domain/format';
import { rangeKm } from '@/domain/fuel';
import { api } from '@/lib/api';
import { readLocalValue, writeLocal } from '@/lib/local';
import { supabase } from '@/lib/supabase';
import { inventoryOf, onBikeLoaded, useBike, type CompletedRide } from '@/store/bike';

const isWeb = Platform.OS === 'web';
const CHANNEL = 'alerts';

type Memory = {
  lastActivityId: number | null;
  rideEnds: string[];
  approvals: string[];
  lowFuelFor: string | null;
  batteryWarned: boolean;
  /** Firebase token this phone last gave the server. */
  pushToken?: string | null;
};
const blank: Memory = { lastActivityId: null, rideEnds: [], approvals: [], lowFuelFor: null, batteryWarned: false, pushToken: null };
let mem: Memory = { ...blank, ...(readLocalValue<Memory>('notify') ?? {}) };
const save = () => writeLocal('notify', mem);
const remember = (list: string[], id: string) => [...list.filter((x) => x !== id), id].slice(-60);

let setUp = false;
export function setupAlerts() {
  if (setUp) return;
  setUp = true;
  onBikeLoaded(() => {
    check().catch(() => undefined);
    registerPush().catch(() => undefined);
  });
  if (isWeb) return;
  Notifications.addPushTokenListener((t) => { if (typeof t.data === 'string') sendToken(t.data).catch(() => undefined); });
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Rides and fuel',
    description: 'Ride saved, petrol added, low fuel, approvals and low battery.',
    importance: AndroidImportance.HIGH,
    lightColor: '#1F7A4D',
  }).catch(() => undefined);
}

export async function alertsAllowed() {
  if (isWeb) return false;
  return (await Notifications.getPermissionsAsync()).granted;
}

export async function askForAlerts() {
  if (isWeb) return false;
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  if (!cur.canAskAgain) return false;
  const ok = (await Notifications.requestPermissionsAsync()).granted;
  if (ok) registerPush().catch(() => undefined);
  return ok;
}

/** Push from the server works once this phone's token is saved there. */
const serverPush = () => !!mem.pushToken && useBike.getState().mode === 'live';

let registering = false;
let registeredFor: string | null = null;
/** Gives the server this phone's Firebase token (once per signed-in user per run). */
async function registerPush() {
  const s = useBike.getState();
  if (isWeb || registering || s.mode !== 'live' || !s.meId || registeredFor === s.meId) return;
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  registering = true;
  try {
    const t = await Notifications.getDevicePushTokenAsync();
    if (typeof t.data === 'string') await sendToken(t.data);
    registeredFor = s.meId;
  } finally {
    registering = false;
  }
}

async function sendToken(token: string) {
  await api.savePushToken(token);
  mem.pushToken = token;
  save();
}

/** Shows a notification now. `url` is opened when it is tapped. */
export async function alert(title: string, body: string, url?: string) {
  if (isWeb) return;
  await Notifications.scheduleNotificationAsync({
    content: { title, body, data: url ? { url } : {}, color: '#1F7A4D' },
    trigger: { channelId: CHANNEL },
  }).catch(() => undefined);
}

const rideLine = (r: Pick<CompletedRide, 'distanceKm' | 'startedAt' | 'endedAt'>) =>
  `${formatKm(r.distanceKm)} km · ${formatDuration(r.endedAt - r.startedAt)}`;

/** Your own ride just ended on this phone. Silent while the app is open (the screen shows it). */
export function alertOwnRideEnded(r: CompletedRide) {
  mem.rideEnds = remember(mem.rideEnds, r.id);
  save();
  if (AppState.currentState === 'active') return;
  alert(r.riderIds.length > 1 ? 'Ride saved · together' : 'Ride saved', `${rideLine(r)}${r.riderIds.length > 1 ? ' · split 50/50' : ''}`, `/ride/${r.id}`);
}

let checking = false;
async function check() {
  const s = useBike.getState();
  if (checking || s.phase !== 'ready' || !s.meId) return;
  checking = true;
  try {
    const first = mem.lastActivityId === null;
    const server = serverPush();
    const mateName = s.members.find((m) => m.id !== s.meId)?.name ?? 'Your partner';

    // Rides your partner recorded with you on them.
    const recent = s.rides.filter((r) => r.endedAt > Date.now() - 3 * 3_600_000);
    for (const r of recent) {
      if (r.startedBy === s.meId || !r.riderIds.includes(s.meId) || mem.rideEnds.includes(r.id)) continue;
      mem.rideEnds = remember(mem.rideEnds, r.id);
      if (!first && !server && r.source !== 'entered') alert('Ride saved · together', `${rideLine(r)} with ${mateName} · split 50/50`, `/ride/${r.id}`);
    }

    // Waiting for your approval.
    for (const r of s.rides) {
      if (r.pendingFor !== s.meId || mem.approvals.includes(r.id)) continue;
      mem.approvals = remember(mem.approvals, r.id);
      if (!first && !server) alert(`${mateName} added a ride with you`, `${formatKm(r.distanceKm)} km on ${new Date(r.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}. Tap to approve or object.`, `/ride/${r.id}`);
    }

    // Low fuel: once per refill, on both phones.
    const latest = [...s.purchases].sort((a, b) => b.at - a.at)[0];
    if (latest) {
      const left = rangeKm(inventoryOf(s).litres, s.settings.kmPerLitre);
      if (left <= s.settings.lowFuelKm && mem.lowFuelFor !== latest.id) {
        mem.lowFuelFor = latest.id;
        if (!first && !server) alert('Low fuel', left < 0.5 ? 'The tank is about empty. Refill before the next ride.' : `About ${formatKm(left)} km left. Refill soon.`, '/fuel/add');
      }
    }

    // Your partner's changes, from the bike's history.
    if (s.mode === 'live' && s.groupId) {
      if (first) {
        const top = await api.activity(s.groupId, 1);
        mem.lastActivityId = top[0]?.id ?? 0;
      } else {
        const rows = await api.activitySince(s.groupId, mem.lastActivityId ?? 0);
        for (const a of rows) {
          mem.lastActivityId = Math.max(mem.lastActivityId ?? 0, a.id);
          if (a.actor === s.meId || server) continue;
          const v = a.after ?? {};
          if (a.kind === 'fuel_added') {
            alert(`${a.actor_name} added petrol`, `${formatRupees(Number(v.amount))} · ${Number(v.litres).toFixed(1)} L${v.full_tank ? ' · full tank' : ''}`, '/fuel');
          } else if (a.kind === 'expense_added') {
            alert(`${a.actor_name} added an expense`, `${CATEGORY_LABEL[String(v.category)] ?? 'Other'} · ${formatRupees(Number(v.amount))}${v.split === 'payer' ? '' : ' · split 50/50'}`, '/expenses');
          } else if (a.kind === 'ride_flagged' && a.target_id) {
            alert(a.reason === 'Not the bike' ? `${a.actor_name}: a ride wasn’t the bike` : `${a.actor_name} objected to a ride`, a.reason === 'Not the bike' ? 'Open it to fix or delete it.' : a.reason ?? 'Open the ride to see why.', `/ride/${a.target_id}`);
          }
        }
      }
    } else if (first) {
      mem.lastActivityId = 0;
    }
    save();
  } finally {
    checking = false;
  }
}

let lastPoll = 0;
/**
 * Called from the location task. In the background the app's realtime link
 * may be asleep, so reload every few minutes while the service is running.
 */
export function backgroundTick(now: number) {
  if (AppState.currentState === 'active' || now - lastPoll < 4 * 60_000) return;
  lastPoll = now;
  (async () => {
    await supabase?.auth.getSession(); // refreshes an expired sign-in token
    await useBike.getState().refresh();
  })().catch(() => undefined);
}

let lastBattery = 0;
/** Warn once per discharge when the battery is low enough that the phone may die mid-ride. */
export function batteryTick(now: number, riding: boolean) {
  if (isWeb || now - lastBattery < 2 * 60_000) return;
  lastBattery = now;
  (async () => {
    const [level, state] = await Promise.all([Battery.getBatteryLevelAsync(), Battery.getBatteryStateAsync()]);
    if (level < 0) return;
    const charging = state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL;
    if (charging || level >= 0.3) {
      if (mem.batteryWarned) { mem.batteryWarned = false; save(); }
      return;
    }
    if (level <= 0.15 && !mem.batteryWarned) {
      mem.batteryWarned = true;
      save();
      const pct = Math.round(level * 100);
      alert(
        `Battery at ${pct}%`,
        riding
          ? 'If the phone switches off, this ride stops being measured. You can add the rest later from Rides.'
          : 'If the phone switches off, rides are not recorded. Charge it, or add missed rides later.',
      );
    }
  })().catch(() => undefined);
}
