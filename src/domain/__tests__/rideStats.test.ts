import { rideInsight, rideStats, splitStep } from '../rideStats';

// A straight ride north: `kmh` for `min` minutes, one fix every 2 s.
function leg(start: { lat: number; t: number }, kmh: number, min: number) {
  const pts = [];
  const stepM = (kmh / 3.6) * 2;
  let { lat, t } = start;
  for (let i = 0; i < (min * 60) / 2; i++) {
    lat += stepM / 111_195;
    t += 2000;
    pts.push({ lat, lng: 77.2, t });
  }
  return pts;
}

describe('rideStats', () => {
  const t0 = 1_700_000_000_000;
  const a = leg({ lat: 28.6, t: t0 }, 40, 15); // 10 km steady
  const b = leg({ lat: a[a.length - 1].lat, t: a[a.length - 1].t }, 0, 2); // a 2 min stop
  const c = leg({ lat: b[b.length - 1].lat, t: b[b.length - 1].t }, 20, 6); // 2 km slow
  const pts = [{ lat: 28.6, lng: 77.2, t: t0 }, ...a, ...b, ...c];
  const s = rideStats(pts)!;

  it('finds the stop', () => {
    expect(s.stops).toBe(1);
    expect(s.longestStopMs).toBeGreaterThan(100_000);
    expect(s.stoppedMs).toBeGreaterThan(100_000);
  });

  it('times the speed zones', () => {
    expect(s.zones.steady / 60_000).toBeGreaterThan(13);
    expect(s.zones.slow / 60_000).toBeGreaterThan(4);
    expect(s.zones.fast).toBe(0);
  });

  it('splits by 5 km for a 12 km ride and spots the fastest', () => {
    expect(s.step).toBe(5);
    expect(s.splits.map((x) => Math.round(x.toKm))).toEqual([5, 10, 12]);
    expect(s.splits[0].kmh).toBeCloseTo(40, 0);
    expect(s.fastest).not.toBeNull();
  });

  it('describes the ride', () => {
    expect(rideInsight(s)).toMatch(/Smooth ride/);
  });

  it('picks split sizes', () => {
    expect(splitStep(4)).toBe(1);
    expect(splitStep(33)).toBe(5);
    expect(splitStep(90)).toBe(10);
  });

  it('needs a few points', () => {
    expect(rideStats(pts.slice(0, 2))).toBeNull();
  });
});
