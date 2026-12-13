/**
 * Monthly report and odometer checks: plain sums over the bike's records.
 */

type Ride = { id: string; riderIds: string[]; startedAt: number; endedAt: number; distanceKm: number; from?: string; to?: string };
type Purchase = { at: number; litres: number; amount: number };
type Expense = { at: number; amount: number; paidBy: string; split: 'equal' | 'payer'; category: string };

export type PersonMonth = { km: number; petrol: number; expenses: number; total: number };
export type MonthReport = {
  from: number;
  to: number;
  rides: number;
  km: number;
  ms: number;
  litresBought: number;
  petrolBought: number;
  petrolUsed: number;
  expenses: number;
  byCategory: { category: string; amount: number }[];
  perKm: number | null;
  people: Record<string, PersonMonth>;
  /** km per calendar day, first day first. */
  days: number[];
  /** The longest ride of the period. */
  longest: { id: string; km: number } | null;
  /** Most ridden From → To pairs. */
  routes: { from: string; to: string; n: number; km: number }[];
};

export const monthStart = (ts: number) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
export const nextMonth = (start: number) => { const d = new Date(start); return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(); };
export const prevMonth = (start: number) => { const d = new Date(start); return new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(); };

/**
 * One calendar month. A ride belongs to the month it ended in. Together rides
 * count half to each rider (km and cost). Shared expenses count half each;
 * "paid by one" expenses count to the payer.
 */
export function monthReport(start: number, users: string[], rides: Ride[], purchases: Purchase[], expenses: Expense[], costByRide: Map<string, number>): MonthReport {
  return periodReport(start, nextMonth(start), users, rides, purchases, expenses, costByRide);
}

const DAY = 86_400_000;

/** Same sums for any span of whole days, e.g. one week. */
export function periodReport(start: number, end: number, users: string[], rides: Ride[], purchases: Purchase[], expenses: Expense[], costByRide: Map<string, number>): MonthReport {
  const inMonth = (t: number) => t >= start && t < end;
  const people: Record<string, PersonMonth> = Object.fromEntries(users.map((u) => [u, { km: 0, petrol: 0, expenses: 0, total: 0 }]));
  const r = rides.filter((x) => inMonth(x.endedAt));
  let petrolUsed = 0;
  for (const x of r) {
    const cost = costByRide.get(x.id) ?? 0;
    petrolUsed += cost;
    for (const u of x.riderIds) {
      if (!people[u]) continue;
      people[u].km += x.distanceKm / x.riderIds.length;
      people[u].petrol += cost / x.riderIds.length;
    }
  }
  const e = expenses.filter((x) => inMonth(x.at));
  const cats = new Map<string, number>();
  for (const x of e) {
    cats.set(x.category, (cats.get(x.category) ?? 0) + x.amount);
    if (x.split === 'equal') for (const u of users) people[u].expenses += x.amount / users.length;
    else if (people[x.paidBy]) people[x.paidBy].expenses += x.amount;
  }
  for (const u of users) people[u].total = people[u].petrol + people[u].expenses;
  const p = purchases.filter((x) => inMonth(x.at));
  const km = r.reduce((a, x) => a + x.distanceKm, 0);
  const days = new Array<number>(Math.max(1, Math.round((end - start) / DAY))).fill(0);
  for (const x of r) {
    const d = new Date(x.endedAt); d.setHours(0, 0, 0, 0);
    const i = Math.round((d.getTime() - start) / DAY);
    if (i >= 0 && i < days.length) days[i] += x.distanceKm;
  }
  const longestRide = r.reduce<Ride | null>((a, x) => (!a || x.distanceKm > a.distanceKm ? x : a), null);
  const pairs = new Map<string, { from: string; to: string; n: number; km: number }>();
  for (const x of r) {
    if (!x.from || !x.to) continue;
    const k = `${x.from}→${x.to}`.toLowerCase();
    const cur = pairs.get(k) ?? { from: x.from, to: x.to, n: 0, km: 0 };
    cur.n += 1; cur.km += x.distanceKm;
    pairs.set(k, cur);
  }
  return {
    days,
    longest: longestRide ? { id: longestRide.id, km: longestRide.distanceKm } : null,
    routes: [...pairs.values()].filter((x) => x.n > 1).sort((a, b) => b.n - a.n).slice(0, 3),
    from: start, to: end, rides: r.length, km,
    ms: r.reduce((a, x) => a + (x.endedAt - x.startedAt), 0),
    litresBought: p.reduce((a, x) => a + x.litres, 0),
    petrolBought: p.reduce((a, x) => a + x.amount, 0),
    petrolUsed,
    expenses: e.reduce((a, x) => a + x.amount, 0),
    byCategory: [...cats.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    perKm: km >= 1 ? petrolUsed / km : null,
    people,
  };
}

export type OdoCheck = { from: number; to: number; meterKm: number; appKm: number; missingKm: number };

/**
 * Between each pair of readings: how far the meter says the bike went, and
 * how far the app recorded. A big positive gap means rides were missed.
 */
export function odometerChecks(readings: { at: number; km: number }[], rides: Pick<Ride, 'endedAt' | 'distanceKm'>[]): OdoCheck[] {
  const sorted = [...readings].sort((a, b) => a.at - b.at);
  const out: OdoCheck[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    const appKm = rides.filter((r) => r.endedAt > a.at && r.endedAt <= b.at).reduce((s, r) => s + r.distanceKm, 0);
    const meterKm = b.km - a.km;
    out.push({ from: a.at, to: b.at, meterKm, appKm, missingKm: meterKm - appKm });
  }
  return out.reverse();
}

/** A gap worth acting on: over 2 km and over 5% of what the meter shows. */
export const isMissing = (c: OdoCheck) => c.missingKm > 2 && c.missingKm > c.meterKm * 0.05;
