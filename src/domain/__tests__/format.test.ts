import { averageKmh, formatClockRange, formatDuration } from '../format';

describe('ride stats', () => {
  test('12 km in 30 min is 24 km/h', () => {
    expect(averageKmh(12, 30 * 60_000)).toBeCloseTo(24, 10);
  });
  test('too short to say', () => {
    expect(averageKmh(0.4, 30_000)).toBeNull();
    expect(averageKmh(0.01, 10 * 60_000)).toBeNull();
  });
  test('duration reads in minutes and hours', () => {
    expect(formatDuration(24 * 60_000)).toBe('24 min');
    expect(formatDuration(85 * 60_000)).toBe('1 h 25 min');
    expect(formatDuration(95_000)).toBe('1 min 35 s');
    expect(formatDuration(40_000)).toBe('40 s');
  });
});

test('clock range shares AM/PM when it can', () => {
  const at = (h: number, m: number) => new Date(2026, 10, 29, h, m).getTime();
  expect(formatClockRange(at(10, 12), at(10, 27))).toBe('10:12–10:27 AM');
  expect(formatClockRange(at(11, 50), at(12, 10))).toBe('11:50 AM–12:10 PM');
});
