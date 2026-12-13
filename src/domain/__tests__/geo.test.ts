import { filterRoute, haversineM, rejectReason, routeDistanceKm, type GpsPoint } from '../geo';
import { fixSpeedKmh } from '../geo';

const p = (lat: number, lng: number, t: number, accuracy = 5): GpsPoint => ({ lat, lng, t, accuracy });

describe('geo', () => {
  test('haversine: 0.01° latitude ≈ 1.112 km', () => {
    expect(haversineM({ lat: 28.6, lng: 77.2 }, { lat: 28.61, lng: 77.2 })).toBeCloseTo(1111.95, 0);
  });

  test('distance sums the route, not the straight line', () => {
    // out and back: straight line ≈ 0, route ≈ 2.22 km
    const route = filterRoute([p(28.6, 77.2, 0), p(28.61, 77.2, 120_000), p(28.6, 77.2, 240_000)]);
    expect(routeDistanceKm(route)).toBeCloseTo(2.224, 2);
  });

  test('rejects inaccurate, duplicate, stationary and impossible points', () => {
    const last = p(28.6, 77.2, 1000);
    expect(rejectReason(last, p(28.601, 77.2, 2000, 80))).toBe('inaccurate');
    expect(rejectReason(last, p(28.601, 77.2, 1000))).toBe('duplicate');
    expect(rejectReason(last, p(28.60001, 77.2, 5000))).toBe('stationary');
    expect(rejectReason(last, p(28.7, 77.2, 11_000))).toBe('jump'); // 11 km in 10 s
    expect(rejectReason(last, p(28.6005, 77.2, 6000))).toBeNull();
  });
});

describe('fixSpeedKmh', () => {
  const a = { lat: 28.6, lng: 77.2, t: 0, accuracy: 8, speed: null };
  const east = (m: number) => m / (111_320 * Math.cos((28.6 * Math.PI) / 180));
  test('uses the phone speed when it has one', () => {
    expect(fixSpeedKmh({ ...a, t: 2000, speed: 10 }, a)).toBeCloseTo(36);
  });
  test('a phone that reports 0 while moving still shows riding speed', () => {
    const b = { ...a, lng: a.lng + east(40), t: 2000, speed: 0 }; // 40 m in 2 s
    expect(fixSpeedKmh(b, a)).toBeGreaterThan(50);
  });
  test('GPS jitter while parked is not movement', () => {
    expect(fixSpeedKmh({ ...a, lng: a.lng + east(6), t: 2000, speed: 0 }, a)).toBe(0);
  });
  test('a long gap gives no speed', () => {
    expect(fixSpeedKmh({ ...a, lng: a.lng + east(500), t: 60_000, speed: 0 }, a)).toBe(0);
  });
});
