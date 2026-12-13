/**
 * What happened during a ride, from its GPS points: how long it was moving
 * or stuck, how many stops, which speeds it was ridden at, and how long each
 * kilometre (or each 5 km) took. Everything here is shown on the ride page.
 */
import { haversineM } from './geo';

type P = { lat: number; lng: number; t: number };

export type Zone = 'stopped' | 'slow' | 'steady' | 'fast';
/** km/h limits: under 4 is stopped, under 25 is slow traffic, 25–55 steady, above 55 fast. */
export const ZONE_LIMITS = { stopped: 4, slow: 25, steady: 55 } as const;

export type Split = {
  /** km at the start and end of this stretch */
  fromKm: number;
  toKm: number;
  ms: number;
  kmh: number;
  /** where the stretch ends, for a marker on the map */
  at: { lat: number; lng: number };
};

export type RideStats = {
  totalMs: number;
  movingMs: number;
  stoppedMs: number;
  /** stops of 20 seconds or more */
  stops: number;
  longestStopMs: number;
  zones: Record<Zone, number>;
  /** size of each split in km (1, 5 or 10) */
  step: number;
  splits: Split[];
  fastest: number | null;
  slowest: number | null;
};

const MIN_STOP_MS = 20_000;
const JUMP_KMH = 160;

const zoneOf = (kmh: number): Zone =>
  kmh < ZONE_LIMITS.stopped ? 'stopped' : kmh < ZONE_LIMITS.slow ? 'slow' : kmh < ZONE_LIMITS.steady ? 'steady' : 'fast';

/** Split size that gives a handful of rows: 1 km rides under 12 km, 5 km up to 60 km, then 10 km. */
export const splitStep = (km: number) => (km < 12 ? 1 : km <= 60 ? 5 : 10);

export function rideStats(points: P[]): RideStats | null {
  if (points.length < 3) return null;
  const totalMs = points[points.length - 1].t - points[0].t;
  if (totalMs <= 0) return null;

  const zones: Record<Zone, number> = { stopped: 0, slow: 0, steady: 0, fast: 0 };
  let stops = 0;
  let longestStopMs = 0;
  let still = 0; // time in the current run of standing still

  // Pass 1: speed zones and stops, from short smoothed stretches so one noisy fix can't fake a stop.
  const W = 3;
  for (let i = 1; i < points.length; i++) {
    const a = points[Math.max(0, i - W)], b = points[i];
    const dt = points[i].t - points[i - 1].t;
    if (dt <= 0) continue;
    let d = 0;
    for (let j = Math.max(1, i - W + 1); j <= i; j++) d += haversineM(points[j - 1], points[j]);
    const span = b.t - a.t;
    const kmh = span > 0 ? (d / span) * 3600 : 0;
    if (kmh > JUMP_KMH) continue;
    // A gap with no fixes for a long time is the phone resting, count it as stopped.
    const z = dt > 30_000 && haversineM(points[i - 1], b) < 60 ? 'stopped' : zoneOf(kmh);
    zones[z] += dt;
    if (z === 'stopped') {
      still += dt;
    } else {
      if (still >= MIN_STOP_MS) { stops++; longestStopMs = Math.max(longestStopMs, still); }
      still = 0;
    }
  }
  if (still >= MIN_STOP_MS) { stops++; longestStopMs = Math.max(longestStopMs, still); }

  // Pass 2: splits by distance.
  let km = 0;
  for (let i = 1; i < points.length; i++) {
    const d = haversineM(points[i - 1], points[i]);
    const dt = points[i].t - points[i - 1].t;
    if (dt > 0 && (d / dt) * 3600 <= JUMP_KMH) km += d / 1000;
  }
  const step = splitStep(km);
  const splits: Split[] = [];
  let run = 0;
  let mark = 0;
  let markT = points[0].t;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dt = b.t - a.t;
    const segKm = haversineM(a, b) / 1000;
    if (dt <= 0 || (segKm * 1000 / dt) * 3600 > JUMP_KMH) continue;
    let left = segKm;
    let from = 0;
    // A long segment can cross more than one boundary.
    while (run + left >= mark + step - 1e-9) {
      const need = mark + step - run;
      const f = (from + need) / segKm;
      const t = a.t + dt * f;
      const ms = t - markT;
      splits.push({
        fromKm: mark, toKm: mark + step, ms, kmh: ms > 0 ? (step / ms) * 3_600_000 : 0,
        at: { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f },
      });
      run += need;
      left -= need;
      from += need;
      mark += step;
      markT = t;
    }
    run += left;
  }
  // The last part of the ride, if it is a real stretch.
  const rest = km - mark;
  const lastT = points[points.length - 1].t;
  if (rest >= step * 0.3 && lastT > markT) {
    const end = points[points.length - 1];
    splits.push({ fromKm: mark, toKm: km, ms: lastT - markT, kmh: (rest / (lastT - markT)) * 3_600_000, at: { lat: end.lat, lng: end.lng } });
  }

  const full = splits.map((s, i) => ({ s, i })).filter(({ s }) => s.toKm - s.fromKm >= step * 0.99);
  const by = (pick: (a: number, b: number) => boolean) =>
    full.length > 1 ? full.reduce((best, x) => (pick(x.s.kmh, best.s.kmh) ? x : best)).i : null;

  return {
    totalMs,
    movingMs: totalMs - zones.stopped,
    stoppedMs: zones.stopped,
    stops,
    longestStopMs,
    zones,
    step,
    splits,
    fastest: by((a, b) => a > b),
    slowest: by((a, b) => a < b),
  };
}

/** One sentence on how the ride went. */
export function rideInsight(s: RideStats): string {
  const moving = Math.max(1, s.totalMs);
  const share = (z: Zone) => s.zones[z] / moving;
  const min = Math.round(s.stoppedMs / 60_000);
  if (share('stopped') >= 0.3 && min >= 3) return `Heavy traffic: ${min} min of this ride was spent standing still.`;
  if (share('steady') >= 0.5) return 'Smooth ride. Most of it was at a steady 25–55 km/h, the best range for mileage.';
  if (share('fast') >= 0.3) return 'Fast ride. Much of it was above 55 km/h, where bikes burn more petrol per km.';
  if (share('slow') + share('stopped') >= 0.6) return 'Mostly slow city riding, with a lot of stop and go.';
  return 'A mix of traffic and open road.';
}
