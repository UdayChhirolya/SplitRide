/**
 * GPS processing: Haversine distance and point filtering.
 *
 * Ride distance is the sum of segment lengths over every accepted point,
 * never the straight line between the first and last fix.
 */

export type GpsPoint = {
  lat: number;
  lng: number;
  /** epoch ms */
  t: number;
  /** horizontal accuracy radius in metres, if the OS reports one */
  accuracy?: number | null;
  /** speed in m/s, if the OS reports one */
  speed?: number | null;
};

export type FilterConfig = {
  /** Reject fixes whose reported accuracy is worse than this (m). */
  maxAccuracyM: number;
  /** Reject a fix implying a speed above this from the last accepted fix (km/h). */
  maxSpeedKmh: number;
  /** Ignore movement smaller than this — GPS jitter while parked (m). */
  minStepM: number;
};

export const DEFAULT_FILTER: FilterConfig = {
  maxAccuracyM: 25,
  maxSpeedKmh: 130,
  minStepM: 4,
};

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance between two coordinates, in metres. */
export function haversineM(a: Pick<GpsPoint, 'lat' | 'lng'>, b: Pick<GpsPoint, 'lat' | 'lng'>): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type RejectReason = 'inaccurate' | 'duplicate' | 'out_of_order' | 'jump' | 'stationary';

/**
 * Decide whether `next` should be accepted after `last` (the last accepted point).
 * Returns null when accepted, or the reason it was rejected.
 */
export function rejectReason(last: GpsPoint | null, next: GpsPoint, cfg: FilterConfig = DEFAULT_FILTER): RejectReason | null {
  if (!Number.isFinite(next.lat) || !Number.isFinite(next.lng)) return 'inaccurate';
  if (next.accuracy != null && next.accuracy > cfg.maxAccuracyM) return 'inaccurate';
  if (!last) return null;
  if (next.t <= last.t) return next.t === last.t ? 'duplicate' : 'out_of_order';
  const d = haversineM(last, next);
  if (d < cfg.minStepM) return 'stationary';
  const kmh = (d / 1000) / ((next.t - last.t) / 3_600_000);
  if (kmh > cfg.maxSpeedKmh) return 'jump';
  return null;
}

/** Filter a raw point stream into the accepted route. */
export function filterRoute(points: GpsPoint[], cfg: FilterConfig = DEFAULT_FILTER): GpsPoint[] {
  const out: GpsPoint[] = [];
  for (const p of points) {
    if (rejectReason(out[out.length - 1] ?? null, p, cfg) === null) out.push(p);
  }
  return out;
}

/** Total length of an (already filtered) route, in kilometres. */
export function routeDistanceKm(route: GpsPoint[]): number {
  let m = 0;
  for (let i = 1; i < route.length; i++) m += haversineM(route[i - 1], route[i]);
  return m / 1000;
}

/**
 * Speed of a fix. The phone's own (Doppler) speed when it has one. Many phones
 * report 0 instead of "unknown" for Wi-Fi/cell fixes or a weak GPS in a pocket,
 * which used to keep auto-detect from ever seeing a ride; then the speed comes
 * from the distance to the previous fix, minus the two fixes' error radius so
 * GPS jitter while parked does not look like movement.
 */
export function fixSpeedKmh(p: GpsPoint, prev: GpsPoint | null): number {
  if (p.speed != null && p.speed > 0) return p.speed * 3.6;
  if (!prev || p.t <= prev.t) return 0;
  const dt = (p.t - prev.t) / 1000;
  if (dt > 30) return 0;
  const slack = ((p.accuracy ?? 10) + (prev.accuracy ?? 10)) / 2;
  const derived = (Math.max(0, haversineM(prev, p) - slack) / Math.max(dt, 1)) * 3.6;
  return Math.min(derived, 150);
}
