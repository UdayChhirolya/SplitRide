import { litresForDistance, rangeKm, recalculateConsumption, replayLedger, settle, validatePurchase, type FuelConsumption, type FuelPurchase, type LedgerEvent } from '../fuel';

const A = 'user-a';
const B = 'user-b';
const purchase = (over: Partial<FuelPurchase> = {}): FuelPurchase => ({
  kind: 'purchase', id: 'p1', at: 1, litres: 2, amount: 200, paidBy: A,
  contributions: [{ userId: A, amount: 100 }, { userId: B, amount: 100 }], ...over,
});
const ride = (id: string, riderId: string | string[], distanceKm: number, at: number, kmPerLitre = 35): FuelConsumption => ({
  kind: 'consumption', id, rideId: id, riderIds: Array.isArray(riderId) ? riderId : [riderId], distanceKm, kmPerLitre, at,
});

describe('fuel engine — spec test cases', () => {
  test('TC1: combined distance of 4 km + 8 km is 12 km', () => {
    const s = settle([purchase(), ride('r1', A, 4, 2), ride('r2', B, 8, 3)], [A, B]);
    expect(s.perUser[A].distanceKm + s.perUser[B].distanceKm).toBe(12);
    expect(s.perUser[A].litres).toBeCloseTo(4 / 35, 10);
    expect(s.perUser[B].litres).toBeCloseTo(8 / 35, 10);
  });

  test('TC2: ₹200 at ₹100/L gives 2 L and 70 km of range at 35 km/L', () => {
    const inv = replayLedger([purchase()]);
    expect(inv.litres).toBe(2);
    expect(inv.avgCostPerLitre).toBe(100);
    expect(rangeKm(inv.litres, 35)).toBe(70);
  });

  test('TC3: after 12 km, remaining fuel is 2 − 12/35 L and range is 58 km', () => {
    const inv = replayLedger([purchase(), ride('r1', A, 4, 2), ride('r2', B, 8, 3)]);
    expect(inv.litres).toBeCloseTo(2 - 12 / 35, 10);
    expect(rangeKm(inv.litres, 35)).toBeCloseTo(58, 10);
  });

  test('TC4: two ₹100 contributions are recorded separately', () => {
    const p = purchase();
    expect(validatePurchase(p)).toBeNull();
    expect(p.contributions).toEqual([{ userId: A, amount: 100 }, { userId: B, amount: 100 }]);
    const s = settle([p], [A, B]);
    expect(s.perUser[A].contributed).toBe(100);
    expect(s.perUser[B].contributed).toBe(100);
  });

  test('TC8: changing mileage does not modify recorded consumption without an explicit recalculation', () => {
    const recorded = [ride('r1', A, 35, 2, 35)];
    const before = replayLedger([purchase(), ...recorded]);
    // the user changes mileage to 40 km/L — recorded events keep their snapshot
    const after = replayLedger([purchase(), ...recorded]);
    expect(after.totalConsumedLitres).toBe(before.totalConsumedLitres);
    expect(after.totalConsumedLitres).toBe(1);
    // explicit recalculation produces new records
    const recalced = recalculateConsumption(recorded, 40);
    expect(recalced[0].id).not.toBe(recorded[0].id);
    expect(replayLedger([purchase(), ...recalced]).totalConsumedLitres).toBeCloseTo(35 / 40, 10);
  });
});

describe('fuel engine — inventory behaviour', () => {
  test('refuelling carries forward the previous balance', () => {
    const inv = replayLedger([purchase(), ride('r1', A, 35, 2), purchase({ id: 'p2', at: 3, litres: 1, amount: 110, contributions: [{ userId: B, amount: 110 }] })]);
    expect(inv.litres).toBeCloseTo(2, 10);
  });

  test('weighted average cost across different prices', () => {
    const inv = replayLedger([purchase(), purchase({ id: 'p2', at: 2, litres: 2, amount: 220, contributions: [{ userId: B, amount: 220 }] })]);
    expect(inv.avgCostPerLitre).toBeCloseTo(105, 10);
    const after = replayLedger([purchase(), purchase({ id: 'p2', at: 2, litres: 2, amount: 220, contributions: [{ userId: B, amount: 220 }] }), ride('r1', A, 35, 3)]);
    expect(after.consumptions[0].cost).toBeCloseTo(105, 10);
    expect(after.value).toBeCloseTo(315, 10);
  });

  test('consumption is never counted twice and costs are reproducible', () => {
    const events: LedgerEvent[] = [purchase(), ride('r1', A, 4, 2), ride('r2', B, 8, 3)];
    const one = replayLedger(events);
    const two = replayLedger([...events].reverse());
    expect(two).toEqual(one);
    expect(one.totalConsumedLitres).toBeCloseTo(12 / 35, 10);
  });

  test('consumption beyond the estimate is tracked as uncovered, never negative fuel', () => {
    const inv = replayLedger([purchase(), ride('r1', A, 80, 2)]);
    expect(inv.litres).toBe(0);
    expect(inv.uncoveredLitres).toBeCloseTo(80 / 35 - 2, 10);
  });

  test('settlement: balances sum to remaining fuel value; transfer evens them', () => {
    const s = settle([purchase(), ride('r1', A, 4, 2), ride('r2', B, 8, 3)], [A, B]);
    expect(s.perUser[A].balance + s.perUser[B].balance).toBeCloseTo(s.inventoryValue, 8);
    // A used less fuel, so B owes A half the gap
    expect(s.transfer?.from).toBe(B);
    expect(s.transfer?.to).toBe(A);
    expect(s.transfer?.amount).toBeCloseTo(((100 - 400 / 35) - (100 - 800 / 35)) / 2, 8);
  });

  test('a ride taken together is split 50/50 in distance, litres and cost', () => {
    const s = settle([purchase(), ride('r1', [A, B], 14, 2)], [A, B]);
    expect(s.perUser[A].distanceKm).toBe(7);
    expect(s.perUser[B].distanceKm).toBe(7);
    expect(s.perUser[A].sharedKm).toBe(7);
    expect(s.perUser[A].usageCost).toBeCloseTo(20, 10);
    expect(s.perUser[B].usageCost).toBeCloseTo(20, 10);
    expect(s.transfer).toBeNull();
  });

  test('validation rejects inconsistent contributions and bad mileage', () => {
    expect(validatePurchase(purchase({ contributions: [{ userId: A, amount: 150 }] }))).toMatch(/add up/);
    expect(() => litresForDistance(10, 0)).toThrow();
  });
});

describe('real mileage from full tanks', () => {
  const { mileageFromFullTanks, kmSince } = jest.requireActual('../fuel') as typeof import('../fuel');
  const buy = (at: number, litres: number, fullTank = false) => ({ kind: 'purchase' as const, id: `p${at}`, at, litres, amount: litres * 105, paidBy: 'a', contributions: [], fullTank });
  const ride = (endedAt: number, distanceKm: number) => ({ endedAt, distanceKm });

  test('two full fills give km per litre, partial top-ups count', () => {
    const s = mileageFromFullTanks([buy(0, 10, true), buy(50, 1), buy(100, 2, true)], [ride(10, 60), ride(60, 60), ride(120, 99)]);
    expect(s).toHaveLength(1);
    expect(s[0].km).toBe(120);
    expect(s[0].litres).toBe(3);
    expect(s[0].kmPerLitre).toBe(40);
  });

  test('implausible results are dropped and a single full fill gives nothing', () => {
    expect(mileageFromFullTanks([buy(0, 10, true)], [ride(5, 50)])).toEqual([]);
    expect(mileageFromFullTanks([buy(0, 10, true), buy(100, 0.2, true)], [ride(50, 80)])).toEqual([]);
  });

  test('km since a service', () => {
    expect(kmSince([ride(10, 5), ride(20, 7)], 10)).toBe(7);
  });
});
