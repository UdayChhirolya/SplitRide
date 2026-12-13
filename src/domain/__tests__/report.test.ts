import { isMissing, monthReport, monthStart, odometerChecks, periodReport } from '../report';

const may = new Date(2026, 4, 1).getTime();
const day = (d: number, h = 10) => new Date(2026, 4, d, h).getTime();

test('month report splits together rides and shared expenses in half', () => {
  const rides = [
    { id: 'a', riderIds: ['u'], startedAt: day(2), endedAt: day(2, 11), distanceKm: 10 },
    { id: 'b', riderIds: ['u', 'm'], startedAt: day(3), endedAt: day(3, 11), distanceKm: 8 },
    { id: 'c', riderIds: ['m'], startedAt: day(40), endedAt: day(40, 11), distanceKm: 99 }, // next month
  ];
  const cost = new Map([['a', 30], ['b', 24], ['c', 300]]);
  const expenses = [
    { at: day(5), amount: 120, paidBy: 'u', split: 'equal' as const, category: 'wash' },
    { at: day(6), amount: 30, paidBy: 'm', split: 'payer' as const, category: 'parking' },
  ];
  const r = monthReport(may, ['u', 'm'], rides, [{ at: day(1), litres: 3, amount: 300 }], expenses, cost);
  expect(r.rides).toBe(2);
  expect(r.km).toBe(18);
  expect(r.people.u).toEqual({ km: 14, petrol: 42, expenses: 60, total: 102 });
  expect(r.people.m).toEqual({ km: 4, petrol: 12, expenses: 90, total: 102 });
  expect(r.perKm).toBeCloseTo(54 / 18);
  expect(r.byCategory[0]).toEqual({ category: 'wash', amount: 120 });
  expect(monthStart(day(17))).toBe(may);
});

test('odometer check finds km the app missed', () => {
  const readings = [{ at: day(1), km: 1000 }, { at: day(10), km: 1100 }, { at: day(20), km: 1150 }];
  const rides = [{ endedAt: day(5), distanceKm: 90 }, { endedAt: day(15), distanceKm: 49.5 }];
  const [late, early] = odometerChecks(readings, rides);
  expect(early).toMatchObject({ meterKm: 100, appKm: 90, missingKm: 10 });
  expect(isMissing(early)).toBe(true);
  expect(isMissing(late)).toBe(false);
});

describe('periodReport', () => {
  const day = (d: number, h = 10) => new Date(2026, 11, d, h).getTime();
  const ride = (id: string, d: number, km: number, from?: string, to?: string) => ({ id, riderIds: ['a'], startedAt: day(d) - 600_000, endedAt: day(d), distanceKm: km, from, to });
  const start = new Date(2026, 11, 7).getTime(); // Monday
  const end = start + 7 * 86_400_000;
  const r = periodReport(start, end, ['a', 'b'], [
    ride('1', 7, 5, 'Flat', 'College'), ride('2', 8, 3, 'Flat', 'College'), ride('3', 8, 2), ride('4', 20, 9),
  ], [], [], new Map());

  it('puts km on the right day and leaves out rides after the period', () => {
    expect(r.days).toHaveLength(7);
    expect(r.days.slice(0, 3)).toEqual([5, 5, 0]);
    expect(r.km).toBe(10);
  });
  it('finds the longest ride and repeated trips', () => {
    expect(r.longest).toEqual({ id: '1', km: 5 });
    expect(r.routes).toEqual([{ from: 'Flat', to: 'College', n: 2, km: 8 }]);
  });
});
