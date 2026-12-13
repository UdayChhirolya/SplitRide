/**
 * Bike care by kilometres, set for medium-to-hard daily use in Indian city
 * traffic (dust, potholes, stop-and-go). Intervals can be changed per phone.
 * "Km since" counts every ride on the bike after it was last done, by anyone.
 */
export type CareItem = { id: string; label: string; what: string; km: number; icon: 'water' | 'link' | 'speedometer' | 'leaf' | 'disc' | 'flash' | 'ellipse' };

export const CARE_ITEMS: CareItem[] = [
  { id: 'chain_lube', label: 'Oil the chain', what: 'Clean and oil the chain. Sooner after rain or dusty roads.', km: 500, icon: 'water' },
  { id: 'chain_adjust', label: 'Check chain tension', what: 'A loose chain wears the sprockets and can slip.', km: 1000, icon: 'link' },
  { id: 'engine_oil', label: 'Change engine oil', what: 'City traffic is hard on oil. Check the level every 500 km too.', km: 2500, icon: 'speedometer' },
  { id: 'brakes', label: 'Check brakes', what: 'Pads, shoes and brake play. Adjust or replace if spongy.', km: 3000, icon: 'disc' },
  { id: 'air_filter', label: 'Clean air filter', what: 'Dust chokes the engine and hurts mileage. Replace if torn.', km: 4000, icon: 'leaf' },
  { id: 'tyres', label: 'Check tyre wear', what: 'Look for worn tread, cracks or bulges on both tyres.', km: 5000, icon: 'ellipse' },
  { id: 'spark_plug', label: 'Check spark plug', what: 'Clean or replace for easy starts and steady mileage.', km: 8000, icon: 'flash' },
];

export type CareStatus = {
  item: CareItem;
  interval: number;
  lastAt: number | null;
  kmSince: number | null;
  /** 0..1+ share of the interval used; null if never logged */
  used: number | null;
  state: 'ok' | 'soon' | 'due' | 'unknown';
};

export function careStatus(
  items: CareItem[],
  intervals: Record<string, number>,
  log: { item: string; at: number }[],
  rides: { startedAt: number; distanceKm: number }[],
): CareStatus[] {
  return items.map((item) => {
    const interval = intervals[item.id] ?? item.km;
    const lastAt = log.filter((l) => l.item === item.id).reduce<number | null>((m, l) => (m === null || l.at > m ? l.at : m), null);
    if (lastAt === null) return { item, interval, lastAt, kmSince: null, used: null, state: 'unknown' as const };
    const kmSince = rides.filter((r) => r.startedAt >= lastAt).reduce((s, r) => s + r.distanceKm, 0);
    const used = kmSince / interval;
    return { item, interval, lastAt, kmSince, used, state: used >= 1 ? 'due' : used >= 0.85 ? 'soon' : 'ok' };
  });
}
