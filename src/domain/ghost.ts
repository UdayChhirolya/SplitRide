/**
 * Ghost race, shown only after a ride (never while riding): this ride against
 * your fastest earlier ride of the same trip (same From and To, similar
 * distance). Nothing here runs during the ride, so it can't distract.
 */
type R = { id: string; from?: string; to?: string; startedAt: number; endedAt: number; distanceKm: number; riderIds: string[] };

export type Ghost = {
  /** your best earlier ride of this trip */
  best: R;
  /** this ride minus the best; negative = faster */
  diffMs: number;
  /** earlier rides of this trip that were compared */
  n: number;
  /** this ride is now the fastest */
  record: boolean;
  /** place among all rides of this trip, 1 = fastest */
  rank: number;
};

export const tripKey = (r: { from?: string; to?: string }) =>
  r.from && r.to ? `${r.from}→${r.to}`.toLowerCase().trim() : null;

export function ghostRace(ride: R, rides: R[], meId: string): Ghost | null {
  const key = tripKey(ride);
  if (!key || !ride.riderIds.includes(meId)) return null;
  const ms = ride.endedAt - ride.startedAt;
  const similar = (r: R) => Math.abs(r.distanceKm - ride.distanceKm) <= Math.max(0.6, ride.distanceKm * 0.25);
  const earlier = rides.filter((r) => r.id !== ride.id && r.startedAt < ride.startedAt && r.riderIds.includes(meId) && tripKey(r) === key && similar(r) && r.endedAt > r.startedAt);
  if (!earlier.length) return null;
  const best = earlier.reduce((a, b) => (b.endedAt - b.startedAt < a.endedAt - a.startedAt ? b : a));
  const all = rides.filter((r) => r.riderIds.includes(meId) && tripKey(r) === key && similar(r));
  const rank = 1 + all.filter((r) => r.id !== ride.id && r.endedAt - r.startedAt < ms).length;
  const diffMs = ms - (best.endedAt - best.startedAt);
  return { best, diffMs, n: earlier.length, record: diffMs < 0, rank };
}
