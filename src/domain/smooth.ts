/**
 * Smooth riding score, out of 100, from the ride's own GPS points.
 *
 * The rules are fixed and shown in the app, so the number can be checked:
 *   - speed is smoothed over 3 fixes, so one jumpy GPS reading counts for nothing;
 *   - a HARD BRAKE is losing more than 11 km/h within one second (−3 m/s²);
 *   - a QUICK START is gaining more than 9 km/h within one second (+2.5 m/s²);
 *   - one event is counted once: the same kind within 5 seconds is the same event;
 *   - FAST is time spent above 70 km/h.
 * Score = 100 − brakes − starts − speed, where
 *   brakes = 8 per hard brake per 10 km (at most 40 off),
 *   starts = 5 per quick start per 10 km (at most 25 off),
 *   (rides under 5 km count as 5 km, so a short ride isn't punished twice)
 *   speed  = share of riding time above 70 km/h × 50 (at most 25 off).
 * Speed is a share of the ride, not minutes, so a long highway ride is judged
 * the same way as a short one: 10 of 60 minutes above 70 is −8, half the ride
 * is −25.
 * Only fixes 1–6 s apart with accuracy within 20 m are used. Rides under
 * 1.5 km, or with too few good fixes, get no score.
 */
import { haversineM } from './geo';

type P = { lat: number; lng: number; t: number; accuracy?: number | null; speed?: number | null };

export const SMOOTH_RULES = {
  brakeMs2: -3,
  startMs2: 2.5,
  fastKmh: 70,
  cooldownMs: 5000,
  brakePenalty: 8,
  startPenalty: 5,
  brakeMax: 40,
  startMax: 25,
  fastPerShare: 50,
  fastMax: 25,
  perKm: 10,
  minKmForRate: 5,
  minKm: 1.5,
  maxAccuracyM: 20,
} as const;

export type SmoothEvent = { kind: 'brake' | 'start'; t: number; lat: number; lng: number; kmhFrom: number; kmhTo: number };

export type SmoothScore = {
  score: number;
  label: 'Very smooth' | 'Smooth' | 'A bit jerky' | 'Jerky';
  brakes: number;
  starts: number;
  fastMs: number;
  /** time moving (above 7 km/h), the base for the speed rule */
  movingMs: number;
  /** points taken off for each rule */
  minus: { brakes: number; starts: number; fast: number };
  events: SmoothEvent[];
  km: number;
};

export function smoothScore(route: P[]): SmoothScore | null {
  const R = SMOOTH_RULES;
  const good = route.filter((p) => p.accuracy == null || p.accuracy <= R.maxAccuracyM);
  if (good.length < 20) return null;

  // Speed at each fix: the phone's own reading when it gives one, else distance ÷ time.
  const raw: number[] = good.map((p, i) => {
    if (typeof p.speed === 'number' && p.speed >= 0) return p.speed;
    const q = good[i - 1];
    if (!q) return 0;
    const dt = (p.t - q.t) / 1000;
    return dt > 0 ? haversineM(q, p) / dt : 0;
  });
  const v = raw.map((_, i) => {
    const xs = [raw[i - 1], raw[i], raw[i + 1]].filter((x): x is number => x !== undefined).sort((a, b) => a - b);
    return xs[Math.floor(xs.length / 2)];
  });

  let km = 0, fastMs = 0, movingMs = 0;
  const events: SmoothEvent[] = [];
  const last = { brake: -Infinity, start: -Infinity };
  for (let i = 1; i < good.length; i++) {
    const a = good[i - 1], b = good[i];
    const dtMs = b.t - a.t;
    const d = haversineM(a, b);
    if (dtMs > 0 && (d / dtMs) * 3600 <= 160) km += d / 1000;
    if (dtMs < 1000 || dtMs > 6000) continue;
    if (v[i] * 3.6 > 7 || v[i - 1] * 3.6 > 7) movingMs += dtMs;
    if (v[i] * 3.6 > R.fastKmh && v[i - 1] * 3.6 > R.fastKmh) fastMs += dtMs;
    const acc = (v[i] - v[i - 1]) / (dtMs / 1000);
    const kind = acc <= R.brakeMs2 ? 'brake' : acc >= R.startMs2 ? 'start' : null;
    if (!kind || b.t - last[kind] < R.cooldownMs) continue;
    last[kind] = b.t;
    events.push({ kind, t: b.t, lat: b.lat, lng: b.lng, kmhFrom: Math.round(v[i - 1] * 3.6), kmhTo: Math.round(v[i] * 3.6) });
  }
  if (km < R.minKm) return null;

  const brakes = events.filter((e) => e.kind === 'brake').length;
  const starts = events.length - brakes;
  const per = R.perKm / Math.max(km, R.minKmForRate);
  const minus = {
    brakes: Math.min(R.brakeMax, Math.round(brakes * per * R.brakePenalty)),
    starts: Math.min(R.startMax, Math.round(starts * per * R.startPenalty)),
    fast: movingMs > 0 ? Math.min(R.fastMax, Math.round((fastMs / movingMs) * R.fastPerShare)) : 0,
  };
  const score = Math.max(0, Math.min(100, 100 - minus.brakes - minus.starts - minus.fast));
  const label = score >= 90 ? 'Very smooth' : score >= 75 ? 'Smooth' : score >= 60 ? 'A bit jerky' : 'Jerky';
  return { score, label, brakes, starts, fastMs, movingMs, minus, events, km };
}
