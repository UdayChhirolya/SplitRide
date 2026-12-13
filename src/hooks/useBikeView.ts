import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { rangeKm } from '@/domain/fuel';
import { inventoryOf, settlementOf, tankSinceRefill, useBike } from '@/store/bike';
import { useTheme } from '@/theme';

/** Derived, display-ready view of the shared bike. One place for every screen. */
export function useBikeView() {
  // The live ride changes about once a second. Screens only need who is riding and a
  // rough distance, so they re-render every 100 m, not on every GPS fix.
  const rest = useBike(useShallow((s) => { const { active: _a, ...others } = s; return others; }));
  const active = useBike(useShallow((s) => (s.active
    ? { id: s.active.id, riderIds: s.active.riderIds, startedBy: s.active.startedBy, startedAt: s.active.startedAt, source: s.active.source, distanceM: Math.floor(s.active.distanceM / 100) * 100 }
    : null)));
  const state = useMemo(() => ({ ...rest, active }), [rest, active]);
  const { colors } = useTheme();
  const { purchases, rides, members, meId, settings, payments, expenses } = state;

  const inv = useMemo(() => inventoryOf({ purchases, rides }), [purchases, rides]);
  const settlement = useMemo(() => settlementOf({ purchases, rides, members, payments, expenses }), [purchases, rides, members, payments, expenses]);
  const tank = useMemo(() => tankSinceRefill({ purchases, rides, members }), [purchases, rides, members]);
  const range = rangeKm(inv.litres, settings.kmPerLitre);
  const me = members.find((m) => m.id === meId)!;
  const mate = members.find((m) => m.id !== meId)!;

  const riderColor = (riderIds: string[]) => (riderIds.length > 1 ? colors.rider.together : riderIds[0] === meId ? colors.rider.me : colors.rider.mate);
  const riderLabel = (riderIds: string[]) => (riderIds.length > 1 ? 'Together' : riderIds[0] === meId ? me.name : mate.name);
  const nameOf = (id: string) => (id === meId ? 'You' : members.find((m) => m.id === id)?.name ?? '—');
  /** A rider's name for history text; someone removed from the bike reads as "Former rider". */
  const personName = (id: string) => members.find((m) => m.id === id)?.name ?? 'Former rider';
  const costByRide = useMemo(() => new Map(inv.consumptions.map((c) => [c.rideId, c.cost])), [inv]);

  return { ...state, inv, settlement, tank, range, low: purchases.length > 0 && range <= settings.lowFuelKm, me, mate, riderColor, riderLabel, nameOf, personName, costByRide };
}

export function useNow(interval: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(id);
  }, [interval]);
  return now;
}

export function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function greeting(ts: number) {
  const h = new Date(ts).getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
