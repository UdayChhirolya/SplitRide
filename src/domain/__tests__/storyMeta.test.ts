import { rideTitles } from '../storyMeta';

const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const ride = (id: string, start: number, km: number, extra: Partial<{ from: string; to: string; riderIds: string[] }> = {}) =>
  ({ id, startedAt: start, endedAt: start + 30 * 60_000, distanceKm: km, riderIds: ['me'], ...extra });

describe('rideTitles', () => {
  it('names a late night ride', () => {
    expect(rideTitles(ride('a', at(2026, 12, 8, 23, 10), 6))[0]).toBe('Midnight Run');
  });
  it('puts the long fast ride first', () => {
    expect(rideTitles(ride('a', at(2026, 12, 8, 9), 42), { avgKmh: 48 })[0]).toBe('Highway Therapy');
  });
  it('golden hour and Sunday mornings', () => {
    expect(rideTitles(ride('a', at(2026, 12, 8, 17, 40), 6))).toContain('Golden Hour Ride');
    expect(rideTitles(ride('a', at(2026, 12, 6, 8), 6))[0]).toBe('Sunday Reset');
  });
  it('keeps the trip as an option and always has a plain fallback', () => {
    const t = rideTitles(ride('a', at(2026, 12, 8, 10), 6, { from: 'Home', to: 'Office' }));
    expect(t).toContain('Home → Office');
    expect(t).toContain('Morning Ride');
    expect(t.length).toBeLessThanOrEqual(4);
  });
});
