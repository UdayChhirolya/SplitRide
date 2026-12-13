/**
 * Speed along a recorded route, for the ride detail graph.
 * GPS points are noisy one by one, so speeds are averaged over short
 * stretches; a single bad fix cannot produce a silly top speed.
 */
import { haversineM } from './geo';

type P = { lat: number; lng: number; t: number };

/** Average km/h in `buckets` equal slices of the ride's time. */
export function speedProfile(points: P[], buckets = 36): number[] {
  if (points.length < 2) return [];
  const t0 = points[0].t;
  const span = points[points.length - 1].t - t0;
  if (span <= 0) return [];
  const dist = new Array<number>(buckets).fill(0);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dt = b.t - a.t;
    if (dt <= 0) continue;
    const d = haversineM(a, b);
    if ((d / dt) * 3600 > 160) continue; // a GPS jump, not riding
    const k = Math.min(buckets - 1, Math.floor(((a.t + dt / 2 - t0) / span) * buckets));
    dist[k] += d;
  }
  const slice = span / buckets;
  return dist.map((m) => (m / slice) * 3600);
}

/** Highest speed held for about 10 seconds, in km/h. */
export function topSpeedKmh(points: P[], windowMs = 10_000): number | null {
  if (points.length < 3) return null;
  let best = 0;
  let j = 0;
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    const d = haversineM(points[i - 1], points[i]);
    const dt = points[i].t - points[i - 1].t;
    meters += dt > 0 && (d / dt) * 3600 <= 160 ? d : 0;
    while (points[i].t - points[j].t > windowMs && j < i - 1) {
      const dj = haversineM(points[j], points[j + 1]);
      const tj = points[j + 1].t - points[j].t;
      meters -= tj > 0 && (dj / tj) * 3600 <= 160 ? dj : 0;
      j++;
    }
    const span = points[i].t - points[j].t;
    if (span >= windowMs * 0.6) best = Math.max(best, (meters / span) * 3600);
  }
  return best > 0 ? best : null;
}
