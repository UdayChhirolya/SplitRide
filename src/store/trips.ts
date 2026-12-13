/**
 * Trips that were not on the bike: metro, auto, cab, bus, walking. The phone
 * notices movement and starts a ride; when the rider says "not the bike", the
 * ride leaves the bike's rides and petrol split and is kept here instead.
 *
 * Kept on this phone only. The partner never sees them, and no route is kept:
 * only when, how far, how long and how you went.
 */
import { create } from 'zustand';
import { readLocalValue, writeLocal } from '@/lib/local';

export type TripKind = 'metro' | 'auto' | 'cab' | 'bus' | 'walk' | 'other';

export const TRIP_KINDS: { kind: TripKind; label: string; icon: 'subway' | 'car-sport' | 'car' | 'bus' | 'walk' | 'ellipsis-horizontal-circle' }[] = [
  { kind: 'metro', label: 'Metro', icon: 'subway' },
  { kind: 'auto', label: 'Auto', icon: 'car-sport' },
  { kind: 'cab', label: 'Cab', icon: 'car' },
  { kind: 'bus', label: 'Bus', icon: 'bus' },
  { kind: 'walk', label: 'Walk', icon: 'walk' },
  { kind: 'other', label: 'Other', icon: 'ellipsis-horizontal-circle' },
];

export const tripKind = (k: TripKind) => TRIP_KINDS.find((t) => t.kind === k) ?? TRIP_KINDS[TRIP_KINDS.length - 1];

export type OtherTrip = {
  id: string;
  kind: TripKind;
  startedAt: number;
  endedAt: number;
  distanceKm: number;
  from?: string;
  to?: string;
  /** What it cost, if the rider wrote it down (auto or cab fare). */
  fare?: number;
};

const KEY = 'otherTrips';
const MAX = 500;

type TripsState = {
  trips: OtherTrip[];
  add: (t: OtherTrip) => void;
  update: (id: string, patch: Partial<Pick<OtherTrip, 'kind' | 'fare'>>) => void;
  remove: (id: string) => void;
  /** Called on sign-out: these belong to the person, not the phone. */
  clear: () => void;
};

const save = (trips: OtherTrip[]) => writeLocal(KEY, trips.length ? trips : null);

export const useTrips = create<TripsState>((set, get) => ({
  trips: readLocalValue<OtherTrip[]>(KEY) ?? [],
  add: (t) => {
    const trips = [t, ...get().trips.filter((x) => x.id !== t.id)].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX);
    set({ trips });
    save(trips);
  },
  update: (id, patch) => {
    const trips = get().trips.map((t) => (t.id === id ? { ...t, ...patch } : t));
    set({ trips });
    save(trips);
  },
  remove: (id) => {
    const trips = get().trips.filter((t) => t.id !== id);
    set({ trips });
    save(trips);
  },
  clear: () => { set({ trips: [] }); save([]); },
}));
