import { useEffect, useState } from 'react';
import type { GpsPoint } from '@/domain/geo';
import { api } from '@/lib/api';
import { useBike, type CompletedRide } from '@/store/bike';

/**
 * The GPS route of a finished ride: from memory if it ended on this phone,
 * otherwise from the server (the partner's rides, older rides). Rides added
 * by hand have no route.
 */
export function useRideRoute(ride: CompletedRide | undefined): { route: GpsPoint[]; loading: boolean } {
  const live = useBike((s) => s.mode === 'live');
  const local = ride?.route && ride.route.length > 1 ? ride.route : null;
  const id = ride?.id;
  const needsFetch = !!id && !local && live && ride?.source !== 'entered';
  const [state, setState] = useState<{ id: string | null; route: GpsPoint[] }>({ id: null, route: [] });

  useEffect(() => {
    if (!needsFetch || !id) return;
    let alive = true;
    api.ridePoints(id)
      .then((rows) => alive && setState({ id, route: rows.map((p) => ({ lat: p.lat, lng: p.lng, t: Date.parse(p.recorded_at), accuracy: p.accuracy_m, speed: p.speed_ms })) }))
      .catch(() => alive && setState({ id, route: [] }));
    return () => { alive = false; };
  }, [needsFetch, id]);

  if (local) return { route: local, loading: false };
  if (!needsFetch || !ride) return { route: [], loading: false };
  // Points stored while an auto-stop was waiting (after the ride really ended) are not part of the ride.
  const inRide = state.id === id ? state.route.filter((p) => p.t <= ride.endedAt + 1000) : [];
  return { route: inRide, loading: state.id !== id };
}
