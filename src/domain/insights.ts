/**
 * A small, honest summary of the rides: this week against last week.
 * Pure functions so they are easy to test.
 */
type Ride = { id: string; riderIds: string[]; startedAt: number; endedAt: number; distanceKm: number };

const DAY = 86_400_000;

/** Monday 00:00 (phone time) of the week containing ts. */
export function weekStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  const back = (d.getDay() + 6) % 7; // Monday = 0
  return d.getTime() - back * DAY;
}

export type WeekStats = {
  km: number;
  rides: number;
  cost: number;
  /** Km each rider is charged for: a ride together counts half to each. */
  byRider: Record<string, number>;
  lastKm: number;
  /** Change against last week up to the same weekday and time, in percent; null with no rides last week. */
  change: number | null;
  /** km per day, Monday first. */
  days: number[];
};

export function weekStats(rides: Ride[], riders: string[], now: number, costOf: (id: string) => number | undefined): WeekStats {
  const start = weekStart(now);
  const lastStart = start - 7 * DAY;
  const elapsed = now - start;
  const byRider: Record<string, number> = Object.fromEntries(riders.map((r) => [r, 0]));
  const days = new Array<number>(7).fill(0);
  let km = 0, n = 0, cost = 0, lastKm = 0;
  for (const r of rides) {
    if (r.endedAt >= start && r.endedAt <= now) {
      km += r.distanceKm;
      n += 1;
      cost += costOf(r.id) ?? 0;
      const share = r.distanceKm / r.riderIds.length;
      r.riderIds.forEach((id) => { if (id in byRider) byRider[id] += share; });
      days[Math.min(6, Math.floor((r.endedAt - start) / DAY))] += r.distanceKm;
    } else if (r.endedAt >= lastStart && r.endedAt < lastStart + elapsed) {
      lastKm += r.distanceKm;
    }
  }
  const change = lastKm > 0.05 ? Math.round(((km - lastKm) / lastKm) * 100) : null;
  return { km, rides: n, cost, byRider, lastKm, change, days };
}
