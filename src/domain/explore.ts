/**
 * Explore map maths: which bits of road you have ridden, how much is new this
 * month, and places you keep stopping at that have no name yet.
 *
 * Roads are counted on a grid of ~100 m squares along each ride's line, so
 * riding the same road twice counts once.
 */
import { haversineM } from './geo';

export type Line = { id: string; at: number; pts: [number, number][] };

const CELL_DEG = 0.0009; // ~100 m north–south

/** Grid squares a line passes through (filled in between points). */
function cellsOf(pts: [number, number][]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < pts.length; i++) {
    const [lat, lng] = pts[i];
    const k = Math.cos((lat * Math.PI) / 180) || 1;
    const add = (a: number, b: number) => out.add(`${Math.floor(a / CELL_DEG)}:${Math.floor((b * k) / CELL_DEG)}`);
    add(lat, lng);
    const prev = pts[i - 1];
    if (!prev) continue;
    const d = haversineM({ lat: prev[0], lng: prev[1] }, { lat, lng });
    if (d > 2000) continue; // a GPS gap, not a road
    const steps = Math.floor(d / 50);
    for (let s = 1; s < steps; s++) {
      const u = s / steps;
      add(prev[0] + (lat - prev[0]) * u, prev[1] + (lng - prev[1]) * u);
    }
  }
  return out;
}

export type ExploreStats = {
  /** km of different roads ridden (~100 m per square) */
  km: number;
  /** of those, first ridden this month */
  newKm: number;
  /** 1 km areas you have ridden through */
  areas: number;
  /** ride ids that went somewhere new this month */
  newRideIds: Set<string>;
  rides: number;
};

export function exploreStats(lines: Line[], monthStart: number): ExploreStats {
  const seen = new Set<string>();
  const areas = new Set<string>();
  let fresh = 0;
  const newRideIds = new Set<string>();
  for (const l of [...lines].sort((a, b) => a.at - b.at)) {
    let added = 0;
    for (const c of cellsOf(l.pts)) {
      if (seen.has(c)) continue;
      seen.add(c);
      const [a, b] = c.split(':').map(Number);
      areas.add(`${Math.floor(a / 10)}:${Math.floor(b / 10)}`);
      if (l.at >= monthStart) { fresh++; added++; }
    }
    if (added >= 3) newRideIds.add(l.id);
  }
  return { km: seen.size * 0.1, newKm: fresh * 0.1, areas: areas.size, newRideIds, rides: lines.length };
}

export type Spot = { lat: number; lng: number; visits: number };

/**
 * Places where rides often start or end that aren't saved yet: three or more
 * ride ends within 150 m of each other, away from every named place.
 */
export function suggestSpots(lines: Line[], places: { lat: number; lng: number; radiusM: number }[], dismissed: { lat: number; lng: number }[] = []): Spot[] {
  const ends: { lat: number; lng: number }[] = [];
  for (const l of lines) {
    const a = l.pts[0], b = l.pts[l.pts.length - 1];
    if (a) ends.push({ lat: a[0], lng: a[1] });
    if (b && l.pts.length > 1) ends.push({ lat: b[0], lng: b[1] });
  }
  const groups: { lat: number; lng: number; n: number }[] = [];
  for (const e of ends) {
    const g = groups.find((x) => haversineM(x, e) <= 150);
    if (g) {
      g.lat = (g.lat * g.n + e.lat) / (g.n + 1);
      g.lng = (g.lng * g.n + e.lng) / (g.n + 1);
      g.n++;
    } else {
      groups.push({ lat: e.lat, lng: e.lng, n: 1 });
    }
  }
  return groups
    .filter((g) => g.n >= 3)
    .filter((g) => !places.some((p) => haversineM(p, g) <= p.radiusM + 100))
    .filter((g) => !dismissed.some((d) => haversineM(d, g) <= 200))
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((g) => ({ lat: g.lat, lng: g.lng, visits: g.n }));
}
