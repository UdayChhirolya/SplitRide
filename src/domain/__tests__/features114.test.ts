import { careStatus, CARE_ITEMS } from '../care';
import { exploreStats, suggestSpots, type Line } from '../explore';
import { ghostRace } from '../ghost';
import { smoothScore } from '../smooth';

// A straight ride north at a steady speed (m/s), one fix a second.
const ride = (speeds: number[], t0 = 0) => {
  let lat = 28.6;
  return speeds.map((v, i) => {
    if (i) lat += v / 111_195;
    return { lat, lng: 77.2, t: t0 + i * 1000, accuracy: 5, speed: v };
  });
};

describe('smooth score', () => {
  it('a steady ride scores 100', () => {
    const s = smoothScore(ride(Array(300).fill(10)));
    expect(s?.score).toBe(100);
    expect(s?.label).toBe('Very smooth');
  });
  it('counts a hard brake once and takes points off', () => {
    const v = [...Array(150).fill(12), 8, 4, 1, 0, 0, 0, ...Array(150).fill(12)];
    const s = smoothScore(ride(v))!;
    expect(s.brakes).toBe(1);
    expect(s.score).toBeLessThan(100);
    expect(s.minus.brakes).toBeGreaterThan(0);
  });
  it('ignores one jumpy GPS speed', () => {
    const v = Array(300).fill(10); v[100] = 25;
    expect(smoothScore(ride(v))?.events.length).toBe(0);
  });
  it('no score for very short rides', () => {
    expect(smoothScore(ride(Array(60).fill(5)))).toBeNull();
  });
});

describe('ghost race', () => {
  const base = { from: 'Flat', to: 'Office', riderIds: ['me'] };
  const rides = [
    { ...base, id: 'a', startedAt: 0, endedAt: 20 * 60_000, distanceKm: 8 },
    { ...base, id: 'b', startedAt: 86_400_000, endedAt: 86_400_000 + 17 * 60_000, distanceKm: 8.2 },
    { ...base, id: 'c', startedAt: 2 * 86_400_000, endedAt: 2 * 86_400_000 + 15 * 60_000, distanceKm: 8.1 },
  ];
  it('compares with the best earlier ride', () => {
    const g = ghostRace(rides[2], rides, 'me')!;
    expect(g.best.id).toBe('b');
    expect(g.diffMs).toBe(-2 * 60_000);
    expect(g.record).toBe(true);
    expect(g.rank).toBe(1);
  });
  it('needs an earlier ride of the same trip', () => {
    expect(ghostRace(rides[0], rides, 'me')).toBeNull();
    expect(ghostRace({ ...rides[2], to: 'Gym' }, rides, 'me')).toBeNull();
  });
});

describe('explore', () => {
  const line = (id: string, at: number, lat0: number): Line => ({ id, at, pts: Array.from({ length: 11 }, (_, i) => [lat0 + i * 0.0009, 77.2] as [number, number]) });
  it('counts a road once and spots new ones', () => {
    const s = exploreStats([line('a', 0, 28.6), line('b', 10, 28.6), line('c', 100, 28.7)], 50);
    expect(s.km).toBeGreaterThan(0.9);
    expect(s.km).toBeLessThan(2.6);
    expect(s.newRideIds.has('c')).toBe(true);
    expect(s.newRideIds.has('b')).toBe(false);
  });
  it('suggests a frequent unnamed stop', () => {
    const ls = [0, 1, 2].map((i) => line(`r${i}`, i, 28.6));
    const spots = suggestSpots(ls, []);
    expect(spots.length).toBe(2);
    expect(suggestSpots(ls, [{ lat: 28.6, lng: 77.2, radiusM: 150 }]).length).toBe(1);
  });
});

describe('care', () => {
  it('counts km since it was last done', () => {
    const s = careStatus(CARE_ITEMS.slice(0, 1), {}, [{ item: 'chain_lube', at: 1000 }], [{ startedAt: 500, distanceKm: 100 }, { startedAt: 2000, distanceKm: 450 }]);
    expect(s[0].kmSince).toBe(450);
    expect(s[0].state).toBe('soon');
    expect(careStatus(CARE_ITEMS.slice(1, 2), {}, [], [])[0].state).toBe('unknown');
  });
});
