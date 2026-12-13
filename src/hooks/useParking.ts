import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { haversineM } from '@/domain/geo';
import { formatClock } from '@/domain/format';
import type { Parking, Place } from '@/store/bike';

// Street names already looked up on this phone, so the card does not ask again on every render.
const streets = new Map<string, string | null>();
const keyOf = (p: { lat: number; lng: number }) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;

/** "Flat" when the bike is inside a saved place, else the street from the phone's geocoder. */
export function useSpotName(spot: Parking | null, places: Place[]): string | null {
  const inside = spot ? places.find((pl) => haversineM(pl, spot) <= pl.radiusM) : undefined;
  const key = spot ? keyOf(spot) : '';
  const [found, setFound] = useState<{ key: string; name: string | null } | null>(null);
  const street = streets.get(key) ?? (found?.key === key ? found.name : null);

  useEffect(() => {
    if (!spot || inside || Platform.OS === 'web' || streets.has(key)) return;
    let alive = true;
    Location.reverseGeocodeAsync({ latitude: spot.lat, longitude: spot.lng })
      .then((r) => {
        const a = r[0];
        const name = a ? [a.name && !/^\d/.test(a.name) ? a.name : a.street, a.district ?? a.city].filter(Boolean).slice(0, 2).join(', ') || null : null;
        streets.set(key, name);
        if (alive) setFound({ key, name });
      })
      .catch(() => { streets.set(key, null); });
    return () => { alive = false; };
  }, [key, inside, spot]);

  return inside ? inside.name : street;
}

/** "Just now", "12 min ago", "3 h ago", "Yesterday, 9:12 PM", "28 Nov". */
export function parkedAgo(at: number, now = Date.now()): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  if (min < 12 * 60) return `${Math.floor(min / 60)} h ago`;
  const d = new Date(at).toDateString();
  if (d === new Date(now).toDateString()) return `Today, ${formatClock(at)}`;
  if (d === new Date(now - 86_400_000).toDateString()) return `Yesterday, ${formatClock(at)}`;
  return new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** Walking directions to the bike in Google Maps (or the browser). */
export const openDirections = (p: { lat: number; lng: number }) =>
  Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=walking`);

/** Petrol pumps around you, in Google Maps. The app itself never reads your location for this. */
export const openPetrolPumps = () => Linking.openURL('https://www.google.com/maps/search/?api=1&query=petrol+pump');
