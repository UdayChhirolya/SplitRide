/**
 * Automatic ride detection from speed.
 *
 * Phones cannot tell a motorcycle from a bus or a car, so detection only
 * decides "a vehicle trip probably happened"; the rider confirms it
 * afterwards (bike / together / not the bike).
 *
 *   idle ──(speed ≥ startKmh for startHoldMs)──▶ riding
 *   riding ──(speed < stopKmh for stopHoldMs)──▶ ended
 *
 * Points from the moment speed first crossed the threshold are kept, so the
 * first stretch of the ride is not lost while the detector makes up its mind.
 * The pull-away just before that (moving, but still under the start speed,
 * up to `preRollMs`) is kept too, so the ride starts where the bike started.
 */
import type { GpsPoint } from './geo';

export type DetectorConfig = {
  startKmh: number;
  /** At least this many fast fixes, so one GPS jump cannot start a ride. */
  startMinSamples?: number;
  startHoldMs: number;
  stopKmh: number;
  stopHoldMs: number;
  /** How far back to keep slow-but-moving fixes from before the start speed was reached. */
  preRollMs?: number;
  /**
   * Stop-and-go traffic rarely holds the start speed for 7 s in a row. Also start
   * when the last `trailMs` of movement add up to `trailM` metres with at least
   * `trailFastSamples` fixes at the start speed (a jogger never gets there).
   */
  trailMs?: number;
  trailM?: number;
  trailFastSamples?: number;
};

export const DEFAULT_DETECTOR: DetectorConfig = {
  startKmh: 12, // brisk walking is ~5, a jog ~8–10
  startHoldMs: 7_000,
  stopKmh: 5,
  stopHoldMs: 4 * 60_000, // a red light or a jam does not end the ride
  preRollMs: 20_000,
  trailMs: 90_000,
  trailM: 250,
  trailFastSamples: 3,
};

export type Sample = GpsPoint & { speedKmh: number };

export type DetectorState =
  | { phase: 'idle'; candidateSince: number | null; buffer: Sample[]; pre?: Sample[]; trail?: Sample[] }
  | { phase: 'riding'; startedAt: number; slowSince: number | null; points: Sample[] }
  | { phase: 'ended'; startedAt: number; endedAt: number; points: Sample[] };

export const initialDetector = (): DetectorState => ({ phase: 'idle', candidateSince: null, buffer: [] });

export function step(state: DetectorState, s: Sample, cfg: DetectorConfig = DEFAULT_DETECTOR): DetectorState {
  switch (state.phase) {
    case 'idle': {
      const preRoll = cfg.preRollMs ?? 0;
      const trail = nextTrail(state.trail, s, cfg);
      const ride = trimWalk(trail);
      if (trailStarts(ride, cfg)) return { phase: 'riding', startedAt: ride[0].t, slowSince: null, points: ride };
      if (s.speedKmh < cfg.startKmh) {
        // Below start speed: remember recent moving fixes; standing still clears them.
        const moving = s.speedKmh >= cfg.stopKmh;
        const pre = moving && preRoll > 0 ? [...(state.pre ?? []), ...state.buffer, s].filter((p) => s.t - p.t <= preRoll) : [];
        return { phase: 'idle', candidateSince: null, buffer: [], pre, trail };
      }
      const since = state.candidateSince ?? s.t;
      const buffer = [...state.buffer, s];
      if (s.t - since >= cfg.startHoldMs && buffer.length >= (cfg.startMinSamples ?? 3)) {
        const pre = (state.pre ?? []).filter((p) => since - p.t <= preRoll && p.t < since);
        const points = [...pre, ...buffer];
        return { phase: 'riding', startedAt: points[0].t, slowSince: null, points };
      }
      return { phase: 'idle', candidateSince: since, buffer, pre: state.pre, trail };
    }
    case 'riding': {
      const points = [...state.points, s];
      if (s.speedKmh >= cfg.stopKmh) return { ...state, slowSince: null, points };
      const slowSince = state.slowSince ?? s.t;
      if (s.t - slowSince >= cfg.stopHoldMs) return { phase: 'ended', startedAt: state.startedAt, endedAt: slowSince, points: points.filter((p) => p.t <= slowSince) };
      return { ...state, slowSince, points };
    }
    case 'ended':
      return state;
  }
}

/** Moving fixes (≥ stop speed) from the last `trailMs`. */
function nextTrail(trail: Sample[] | undefined, s: Sample, cfg: DetectorConfig): Sample[] {
  const ms = cfg.trailMs ?? 0;
  if (!ms) return [];
  const kept = (trail ?? []).filter((p) => s.t - p.t <= ms && p.t < s.t);
  return s.speedKmh >= cfg.stopKmh ? [...kept, s] : kept;
}

/** Distance from speed × time (GPS position jitter cannot add to it); gaps count at most 10 s. */
function trailStarts(trail: Sample[], cfg: DetectorConfig): boolean {
  if (!cfg.trailMs || !cfg.trailM || trail.length < 3) return false;
  if (trail.filter((p) => p.speedKmh >= cfg.startKmh).length < (cfg.trailFastSamples ?? 3)) return false;
  if (trail[0].speedKmh < WALK_KMH) return false; // trimmed by trimWalk before the ride starts
  let m = 0;
  for (let i = 1; i < trail.length; i++) m += (trail[i].speedKmh / 3.6) * Math.min(10, (trail[i].t - trail[i - 1].t) / 1000);
  return m >= cfg.trailM;
}

/** Walking pace: the walk to the parked bike is not part of the ride. */
const WALK_KMH = 8;
function trimWalk(trail: Sample[]): Sample[] {
  const i = trail.findIndex((p) => p.speedKmh >= WALK_KMH);
  return i <= 0 ? trail : trail.slice(i);
}
