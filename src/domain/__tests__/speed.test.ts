import { speedProfile, topSpeedKmh } from '../speed';

// 1 fix per second heading north; 0.0001° latitude ≈ 11.1 m.
const steady = (n: number, degPerSec: number, t0 = 0, lat0 = 28.6) =>
  Array.from({ length: n }, (_, i) => ({ lat: lat0 + i * degPerSec, lng: 77.2, t: t0 + i * 1000 }));

test('steady 40 km/h reads as 40', () => {
  const pts = steady(120, 0.0001); // 11.1 m/s ≈ 40 km/h
  const top = topSpeedKmh(pts)!;
  expect(top).toBeGreaterThan(38);
  expect(top).toBeLessThan(42);
  const prof = speedProfile(pts, 6);
  expect(prof).toHaveLength(6);
  prof.forEach((v) => expect(Math.abs(v - 40)).toBeLessThan(3));
});

test('one GPS jump does not become the top speed', () => {
  const pts = steady(60, 0.0001);
  pts[30] = { ...pts[30], lat: pts[30].lat + 0.01 }; // 1.1 km off for one fix
  expect(topSpeedKmh(pts)!).toBeLessThan(45);
});

test('too few points', () => {
  expect(topSpeedKmh([{ lat: 0, lng: 0, t: 0 }])).toBeNull();
  expect(speedProfile([])).toEqual([]);
});
