/**
 * Words for a ride story: a title with some personality ("Midnight Run").
 */
type R = { id: string; from?: string; to?: string; startedAt: number; endedAt: number; distanceKm: number; riderIds: string[] };

/** Title ideas for a ride, best first. The first one is the default. */
export function rideTitles(ride: R, opts: { avgKmh?: number | null; smooth?: number | null } = {}): string[] {
  const d = new Date(ride.startedAt);
  const h = d.getHours() + d.getMinutes() / 60;
  const day = d.getDay();
  const km = ride.distanceKm;
  const avg = opts.avgKmh ?? 0;
  const out: string[] = [];
  if (km >= 80) out.push('The Long Way');
  if (km >= 30 && avg >= 40) out.push('Highway Therapy');
  if (h >= 22 || h < 4) out.push('Midnight Run');
  if (h >= 4 && h < 7) out.push('Sunrise Ride');
  if (h >= 17 && h < 19) out.push('Golden Hour Ride');
  if (day === 0 && h < 13) out.push('Sunday Reset');
  if ((day === 0 || day === 6) && km >= 15) out.push('Weekend Escape');
  if ((opts.smooth ?? 0) >= 90) out.push('Butter Smooth');
  if (ride.from && ride.to && ride.from !== ride.to) out.push(`${ride.from} → ${ride.to}`);
  out.push(h < 4 ? 'Night Ride' : h < 12 ? 'Morning Ride' : h < 17 ? 'Afternoon Cruise' : h < 22 ? 'Evening Cruise' : 'Night Ride');
  return [...new Set(out)].slice(0, 4);
}
