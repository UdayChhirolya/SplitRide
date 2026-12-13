/**
 * Phone GPS → rides.
 *
 * Modes
 *   off   – nothing is read (no bike yet, partner is riding, or auto-detect off)
 *   watch – auto-detect: speed is checked on the phone; nothing is stored or
 *           uploaded. A ride starts once speed stays ≥ the start speed for ~7 s.
 *   ride  – your own active ride: high-accuracy fixes go into the ride and are
 *           uploaded. Auto rides end after 4 min below 5 km/h, manual rides
 *           after 10 min (a forgotten ride does not run all night).
 *
 * Android keeps this alive with the screen locked through a foreground
 * service (the ongoing "SplitRide" notification). watch and ride share one
 * location request, so switching between them never restarts the service:
 * Android 12+ refuses to start a foreground service while the app is in the
 * background, which would silently stop auto-detect after the first ride.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { fixSpeedKmh as speedKmh, type GpsPoint } from '@/domain/geo';
import { DEFAULT_DETECTOR, initialDetector, step, type DetectorState } from '@/domain/tripDetector';
import { readLocalValue, writeLocal } from '@/lib/local';
import { alert, alertOwnRideEnded, backgroundTick, batteryTick } from '@/notify/alerts';
import { useBike } from '@/store/bike';

export const LOCATION_TASK = 'splitride-location';
type Mode = 'off' | 'watch' | 'ride';

const STOP_KMH = 5;
const AUTO_STOP_MS = 4 * 60_000;
const MANUAL_STOP_MS = 10 * 60_000;
const DETECT_MAX_ACCURACY_M = 50;
/** No fix at all for this long during a ride: the phone was off or Android stopped the service. */
const STALE_GAP_MS = 30 * 60_000;
/**
 * GPS is read every 2 s, but Android hands the fixes to the app in batches about
 * every 5 s while it is in the background. Waking JavaScript and scheduling an
 * Android job every second was the main load on slower phones: jobs piled up
 * behind a busy app, the app hung on open and fixes went missing mid-ride.
 */
const GPS_INTERVAL_MS = 2_000;
/** Longest a batch of fixes waits for the app to open its saved copy after a restart. */
const BOOT_WAIT_MS = 4_000;
/** Fixes that arrived before the store could open (about 1 h at one fix per 2 s). */
const held: Location.LocationObject[] = [];
const MAX_HELD = 1_800;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Resolves once the store has left 'booting' (the saved copy is open, or it is clear there is none). */
const untilOpened = () => new Promise<void>((resolve) => {
  if (useBike.getState().phase !== 'booting') return resolve();
  const off = useBike.subscribe((st) => { if (st.phase !== 'booting') { off(); resolve(); } });
});
const BATCH_MS = 5_000;

let detector: DetectorState = initialDetector();
let slowSince: number | null = null;
/** Moving fixes in a row since the bike stopped (see the ride branch in handleFixes). */
let fastStreak = 0;
let fastPrevT: number | null = null;
let lastFix: GpsPoint | null = null;
let current: Mode = 'off';
let applying: Promise<void> | null = null;
let webWatch: Location.LocationSubscription | null = null;
let autoStarting = false;
let startBuffer: GpsPoint[] = [];
let booting: Promise<void> | null = null;
let lastBeat = 0;
// Partner's ride in progress and this phone moving: samples to check on the
// server whether both phones are on the bike (compared there, never stored).
let joinSamples: GpsPoint[] = [];
const joinTries = { rideId: '', count: 0, next: 0 };

const isWeb = Platform.OS === 'web';


const toPoint = (l: Location.LocationObject): GpsPoint => ({
  lat: l.coords.latitude, lng: l.coords.longitude, t: l.timestamp,
  accuracy: l.coords.accuracy ?? null, speed: l.coords.speed ?? null,
});

/** Feed raw fixes from the OS. Exported for tests and the web fallback. */
export function handleFixes(locations: Location.LocationObject[]) {
  for (const l of [...locations].sort((a, b) => a.timestamp - b.timestamp)) {
    if (l.mocked) continue; // ignore fake-GPS apps
    const p = toPoint(l);
    const kmh = speedKmh(p, lastFix);
    // To end a ride, trust the phone's own speed, 0 included: the distance-based
    // fallback can read a parked phone's GPS drift as slow movement and keep a
    // finished ride open. The fallback is only for noticing that a ride began.
    const stopKmh = p.speed != null && p.speed >= 0 ? p.speed * 3.6 : kmh;
    lastFix = p;
    const s = useBike.getState();
    if (s.phase !== 'ready') continue;
    if (p.t - lastBeat > 60_000) { lastBeat = p.t; writeLocal('heartbeat', p.t); }
    backgroundTick(p.t);
    batteryTick(p.t, !!s.active && s.active.startedBy === s.meId);

    if (autoStarting) { startBuffer.push(p); continue; }

    if (s.active && s.active.startedBy === s.meId) {
      const limit = s.active.source === 'auto' ? AUTO_STOP_MS : MANUAL_STOP_MS;
      // A parked phone that lies still sends no fixes. When the next fix comes
      // (maybe the next morning, already riding again), the old ride must end
      // where it stopped instead of carrying on into the new trip.
      const lastT = s.active.route[s.active.route.length - 1]?.t ?? null;
      const quietSince = slowSince ?? (lastT != null && p.t - lastT >= STALE_GAP_MS ? lastT : null);
      if (quietSince != null && p.t - quietSince >= (slowSince != null ? limit : STALE_GAP_MS)) {
        const done = s.endRide(quietSince, { review: s.active.source === 'auto' });
        if (done) alertOwnRideEnded(done);
        slowSince = null;
        detector = initialDetector();
        continue;
      }
      s.addPoint(p);
      // One stray fast fix (GPS noise while parked) must not restart the stop
      // timer: on 10 Dec a single 14 km/h blip kept a parked ride open 20 more
      // minutes. Two moving fixes in a row mean the bike really moves again.
      if (stopKmh >= STOP_KMH) {
        fastStreak = slowSince != null && fastPrevT != null && p.t - fastPrevT <= 15_000 ? fastStreak + 1 : 1;
        fastPrevT = p.t;
        if (slowSince == null || fastStreak >= 2) { slowSince = null; fastStreak = 0; }
      } else {
        fastStreak = 0;
        fastPrevT = null;
        slowSince ??= p.t;
        if (p.t - slowSince >= limit) {
          const done = s.endRide(slowSince, { review: s.active.source === 'auto' });
          if (done) alertOwnRideEnded(done);
          slowSince = null;
        }
      }
      continue;
    }

    if (s.active && !s.active.riderIds.includes(s.meId) && s.settings.autoDetect && s.hasPartner) {
      tryJoin(s.active.id, p, kmh);
      continue;
    }

    if (!s.active && s.settings.autoDetect) {
      if ((p.accuracy ?? 0) > DETECT_MAX_ACCURACY_M) continue;
      detector = step(detector, { ...p, speedKmh: kmh }, { ...DEFAULT_DETECTOR, startKmh: s.settings.startSpeedKmh });
      if (detector.phase === 'riding') {
        const points = detector.points.map(({ speedKmh: _k, ...gp }) => gp);
        detector = initialDetector();
        slowSince = null;
        autoStarting = true;
        startBuffer = [];
        s.startRide({ source: 'auto', points })
          .catch(() => undefined)
          .finally(() => {
            autoStarting = false;
            const st = useBike.getState();
            // Fixes that arrived while the server was creating the ride belong to it.
            if (st.active && st.active.startedBy === st.meId) startBuffer.forEach((q) => st.addPoint(q));
            startBuffer = [];
          });
      }
    }
  }
}

/** Both phones moving the same way for ~45 s → the ride becomes "together". Up to 3 tries per ride. */
function tryJoin(rideId: string, p: GpsPoint, kmh: number) {
  if (joinTries.rideId !== rideId) { joinTries.rideId = rideId; joinTries.count = 0; joinTries.next = 0; joinSamples = []; }
  if (joinTries.count >= 3 || p.t < joinTries.next) return;
  const last = joinSamples[joinSamples.length - 1];
  if (kmh < 10 || (p.accuracy ?? 0) > DETECT_MAX_ACCURACY_M) { joinSamples = []; return; }
  if (last && p.t - last.t > 15_000) joinSamples = [];
  joinSamples.push(p);
  joinSamples = joinSamples.filter((q) => p.t - q.t <= 90_000);
  if (p.t - joinSamples[0].t < 45_000) return;
  // Six evenly spaced samples, oldest to newest.
  const picks = Array.from({ length: 6 }, (_, i) => joinSamples[Math.round((i * (joinSamples.length - 1)) / 5)]);
  joinSamples = [];
  joinTries.count += 1;
  joinTries.next = p.t + 2 * 60_000; // the rider's phone uploads its route every ~15 s; give it time
  useBike.getState().autoJoin(picks.map((q) => ({ lat: q.lat, lng: q.lng, t: q.t }))).then((ok) => {
    if (!ok) return;
    joinTries.count = 3;
    const st = useBike.getState();
    const mate = st.members.find((m) => m.id !== st.meId)?.name ?? 'your partner';
    alert('You’re on this ride too', `Your phone is moving with ${mate}’s, so the ride is split 50/50.`, '/');
  });
}

if (!isWeb && !TaskManager.isTaskDefined(LOCATION_TASK)) {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    // After Android closes the app, the service wakes a fresh JS runtime with no
    // screen mounted, so the store has not loaded yet. The saved copy on the
    // phone (bike, ride in progress) opens at once; only that is needed here.
    // Waiting for the whole boot (sign-in check and data over a weak mobile
    // network) held every fix for minutes until Android timed the jobs out and
    // dropped them: Uday's 40 km ride on 10 Dec lost 14 min (~14 km) that way.
    if (useBike.getState().phase === 'booting') {
      booting ??= useBike.getState().boot().catch(() => undefined).finally(() => { booting = null; });
      await Promise.race([booting, untilOpened(), wait(BOOT_WAIT_MS)]);
      if (useBike.getState().phase === 'booting') {
        // Still not open: keep the fixes (never drop them) and feed them in once it is.
        const first = held.length === 0;
        held.push(...data.locations.slice(-MAX_HELD));
        if (held.length > MAX_HELD) held.splice(0, held.length - MAX_HELD);
        if (first) untilOpened().then(() => { const all = held.splice(0); handleFixes(all); });
        return;
      }
    }
    if (held.length) handleFixes(held.splice(0));
    handleFixes(data.locations);
  });
}

function desiredMode(): Mode {
  const s = useBike.getState();
  if (s.mode !== 'live' || s.phase !== 'ready') return 'off';
  if (s.active && s.active.startedBy === s.meId) return 'ride';
  // While the partner rides, keep listening (nothing is stored) so the service
  // does not have to be restarted from the background when their ride ends.
  return s.settings.autoDetect ? 'watch' : 'off';
}

export type PermissionState = { foreground: boolean; background: boolean };

export async function getPermissions(): Promise<PermissionState> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (isWeb) return { foreground: fg.granted, background: fg.granted };
  const bg = await Location.getBackgroundPermissionsAsync();
  return { foreground: fg.granted, background: bg.granted };
}

export async function requestPermissions(): Promise<PermissionState> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted || isWeb) return { foreground: fg.granted, background: fg.granted };
  const bg = await Location.requestBackgroundPermissionsAsync();
  return { foreground: true, background: bg.granted };
}

async function stopAll() {
  webWatch?.remove();
  webWatch = null;
  if (!isWeb && (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false))) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
  }
}

/** Returns true only when location updates are really running. */
async function start(mode: Exclude<Mode, 'off'>): Promise<boolean> {
  const perms = await getPermissions();
  if (!perms.foreground) return false;
  if (isWeb) {
    if (mode !== 'ride') return false; // the web preview cannot watch in the background
    webWatch = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: GPS_INTERVAL_MS, distanceInterval: 3 }, (l) => handleFixes([l]));
    return true;
  }
  if (mode === 'watch' && !perms.background) return false; // auto-detect needs "Allow all the time"
  const ride = mode === 'ride';
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: GPS_INTERVAL_MS,
    distanceInterval: 3,
    deferredUpdatesInterval: BATCH_MS,
    deferredUpdatesDistance: 0,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: ride ? 'Ride in progress' : 'SplitRide is on',
      notificationBody: ride ? 'Measuring distance for the shared bike.' : 'Rides are logged automatically when you start riding.',
      notificationColor: '#1F7A4D',
      killServiceOnDestroy: false,
    },
  });
  return true;
}

const running = (m: Mode) => m !== 'off';

/** Bring the OS location updates in line with the store. Safe to call often. */
export function syncTracking(): Promise<void> {
  const run = async () => {
    const want = desiredMode();
    if (want === current) return;
    if (want === 'ride') slowSince = null;
    if (want === 'watch') detector = initialDetector();
    // watch ⇄ ride on Android: same request, the service keeps running.
    if (!isWeb && running(want) && running(current) && (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false))) {
      current = want;
      return;
    }
    await stopAll();
    current = 'off';
    detector = initialDetector();
    slowSince = null;
    if (want === 'off') { if (!isWeb) writeLocal('trackingOn', false); return; }
    try {
      if (await start(want)) { current = want; if (!isWeb) writeLocal('trackingOn', true); }
    } catch {
      current = 'off'; // permission missing or service refused; retried when the app comes back
    }
  };
  applying = (applying ?? Promise.resolve()).then(run, run);
  return applying;
}

/**
 * At launch: if tracking was on but Android has stopped the location service
 * (battery saver, phone restarted, app swiped away on some phones), tell the
 * rider from when rides may be missing. Tracking is then started again.
 */
async function checkStopped() {
  if (isWeb || readLocalValue<boolean>('trackingOn') !== true) return;
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => true)) return;
  const since = readLocalValue<number>('heartbeat');
  // A few minutes off (a quick restart) is not worth a warning.
  if (since && Date.now() - since < 15 * 60_000) return;
  useBike.setState({ trackingGap: { since, found: Date.now() } });
}

let started = false;
/** Call once from the root layout. */
export function initTracking() {
  if (started) return;
  started = true;
  applying = checkStopped().catch(() => undefined);
  useBike.subscribe((s, prev) => {
    if (s.phase !== prev.phase || s.active?.id !== prev.active?.id || s.active?.startedBy !== prev.active?.startedBy || s.settings.autoDetect !== prev.settings.autoDetect) {
      syncTracking();
    }
  });
  AppState.addEventListener('change', (st) => {
    if (st !== 'active') return;
    syncTracking();
    const s = useBike.getState();
    s.retryPending().catch(() => undefined);
    s.flushPoints().catch(() => undefined);
  });
  syncTracking();
}

/** Re-apply after the user grants permissions. */
export function restartTracking() {
  current = 'off';
  return syncTracking();
}

/** Before a manual ride: make sure we may read location while the app is open. */
export async function ensureRidePermission(): Promise<boolean> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.granted) return true;
  if (!fg.canAskAgain) return false;
  return (await Location.requestForegroundPermissionsAsync()).granted;
}
