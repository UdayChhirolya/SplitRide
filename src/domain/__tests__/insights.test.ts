import { weekStart, weekStats } from '../insights';

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const ride = (id: string, end: number, km: number, riders = ['a']) => ({ id, riderIds: riders, startedAt: end - 20 * 60_000, endedAt: end, distanceKm: km });

describe('weekStart', () => {
  it('is Monday midnight', () => {
    const wed = at(2026, 12, 9, 15); // a Wednesday
    const d = new Date(weekStart(wed));
    expect(d.getDay()).toBe(1);
    expect(d.getDate()).toBe(7);
    expect(d.getHours()).toBe(0);
  });
  it('keeps Sunday in the week that started the Monday before', () => {
    expect(new Date(weekStart(at(2026, 12, 13))).getDate()).toBe(7);
  });
});

describe('weekStats', () => {
  const now = at(2026, 12, 9, 18); // Wednesday evening
  const rides = [
    ride('1', at(2026, 12, 7), 10),
    ride('2', at(2026, 12, 8), 6, ['a', 'b']),
    ride('3', at(2026, 12, 1), 4), // last Tuesday: before the same point last week
    ride('4', at(2026, 12, 4), 50), // last Friday: after that point, not compared
  ];
  const s = weekStats(rides, ['a', 'b'], now, (id) => (id === '1' ? 30 : 18));

  it('adds up this week', () => {
    expect(s.km).toBe(16);
    expect(s.rides).toBe(2);
    expect(s.cost).toBe(48);
  });
  it('splits rides together half and half', () => {
    expect(s.byRider).toEqual({ a: 13, b: 3 });
  });
  it('compares with last week up to the same moment', () => {
    expect(s.lastKm).toBe(4);
    expect(s.change).toBe(300);
  });
  it('puts km on the right weekday', () => {
    expect(s.days.slice(0, 3)).toEqual([10, 6, 0]);
  });
  it('has no change without last week', () => {
    expect(weekStats([ride('1', at(2026, 12, 7), 3)], ['a'], now, () => 0).change).toBeNull();
  });
});
