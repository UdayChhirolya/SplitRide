/**
 * DESIGN-REVIEW SAMPLE DATA.
 *
 * Used only to render the three review screens before Supabase is wired
 * up in Phase 1. Nothing in src/domain depends on this file. It will be
 * deleted when the store is backed by Supabase + SQLite.
 */
import type { FuelPurchase } from '@/domain/fuel';
import type { GpsPoint } from '@/domain/geo';
import type { BikeDoc, CompletedRide, Expense, Member, OdoReading, Parking, Place } from '@/store/bike';

export const ME = 'me';
export const MATE = 'mate';

export const sampleMembers: [Member, Member] = [
  { id: ME, name: 'Uday', initial: 'U' },
  { id: MATE, name: 'Arjun', initial: 'A' },
];

export const sampleBike = { name: 'Pulsar 150', plate: 'DL 5S CK 2217' };

const DAY = 86_400_000;

// deterministic PRNG so the preview looks the same on every reload
function rng(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

const PLACES = ['College', 'Market', 'Metro station', 'Gym', 'Interview, Sector 62', 'Library'];
const pick = (r: () => number) => PLACES[Math.floor(r() * PLACES.length)];

export function buildSampleHistory(now = Date.now()): { purchases: FuelPurchase[]; rides: CompletedRide[] } {
  const r = rng(7);
  const kmpl = 35;
  const purchases: FuelPurchase[] = [];
  const rides: CompletedRide[] = [];
  let tankKm = 0;
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);

  for (let d = 170; d >= 1; d--) {
    const day = startOfToday.getTime() - d * DAY;
    if (tankKm < 25) {
      const amount = [200, 300, 300, 500][Math.floor(r() * 4)];
      const price = d > 60 ? 94.77 : 95.2;
      const payer = r() > 0.5 ? ME : MATE;
      const split = r() > 0.4;
      purchases.push({
        kind: 'purchase', id: `p-${d}`, at: day + 9 * 3_600_000, litres: amount / price, amount, paidBy: payer,
        contributions: split ? [{ userId: ME, amount: amount / 2 }, { userId: MATE, amount: amount / 2 }] : [{ userId: payer, amount }],
        station: ['Indian Oil, Sector 18', 'HP, Ring Road', 'Bharat Petroleum, Malviya Nagar'][Math.floor(r() * 3)],
      });
      tankKm += (amount / price) * kmpl;
    }
    const n = r() > 0.25 ? (r() > 0.6 ? 2 : 1) : 0;
    for (let i = 0; i < n; i++) {
      const roll = r();
      const riderIds = roll > 0.88 ? [ME, MATE] : roll > 0.45 ? [ME] : [MATE];
      const km = Math.round((2 + r() * 7) * 10) / 10;
      const start = day + (8 + i * 9 + Math.floor(r() * 3)) * 3_600_000;
      rides.push({ id: `r-${d}-${i}`, riderIds, startedAt: start, endedAt: start + (km / 24) * 3_600_000, distanceKm: km, kmPerLitre: kmpl, source: r() > 0.3 ? 'auto' : 'manual', from: 'Flat', to: pick(r) });
      tankKm -= km;
    }
  }
  // a refuel two days ago and today's rides, matching the spec's dashboard example
  const twoDays = startOfToday.getTime() - 2 * DAY + 18 * 3_600_000;
  purchases.push({ kind: 'purchase', id: 'p-recent', at: twoDays, litres: 300 / 95.2, amount: 300, paidBy: MATE, contributions: [{ userId: ME, amount: 150 }, { userId: MATE, amount: 150 }], station: 'Indian Oil, Sector 18' });
  tankKm += (300 / 95.2) * kmpl;
  // settle the sample tank near the spec's example (≈42 km left after today)
  let extra = tankKm - 15.9 - 42;
  for (let k = 0; extra > 0.05; k++) {
    const km = Math.min(extra, Math.round((4 + r() * 5) * 10) / 10);
    const start = startOfToday.getTime() - (1 + (k % 4)) * DAY + (7 + Math.floor(k / 4) * 2.5) * 3_600_000;
    rides.push({ id: `r-fill-${k}`, riderIds: k % 5 === 4 ? [ME, MATE] : [k % 2 ? ME : MATE], startedAt: start, endedAt: start + (km / 24) * 3_600_000, distanceKm: km, kmPerLitre: kmpl, source: 'auto', from: 'Flat', to: pick(r) });
    extra -= km;
  }
  const t = startOfToday.getTime();
  rides.push({ id: 'r-today-1', riderIds: [MATE], startedAt: t + 8.6 * 3_600_000, endedAt: t + 8.95 * 3_600_000, distanceKm: 8.1, kmPerLitre: kmpl, source: 'auto', from: 'Flat', to: 'College' });
  rides.push({ id: 'r-today-2', riderIds: [ME], startedAt: t + 10.2 * 3_600_000, endedAt: t + 10.45 * 3_600_000, distanceKm: 4.2, kmPerLitre: kmpl, source: 'auto', from: 'College', to: 'Market' });
  rides.push({ id: 'r-today-3', riderIds: [ME, MATE], startedAt: t + 7.4 * 3_600_000, endedAt: t + 7.6 * 3_600_000, distanceKm: 3.6, kmPerLitre: kmpl, source: 'manual', from: 'Flat', to: 'Gym' });
  // A ride Arjun added by hand with both on it: waits for Uday's approval.
  const y = t - DAY;
  rides.push({ id: 'r-hand-1', riderIds: [ME, MATE], startedAt: y + 19.1 * 3_600_000, endedAt: y + 19.5 * 3_600_000, distanceKm: 6.4, kmPerLitre: kmpl, source: 'entered', startedBy: MATE, note: 'Phone was at home', pendingFor: ME });
  // One Uday added for himself (no approval needed) and one he objected to.
  rides.push({ id: 'r-hand-2', riderIds: [ME], startedAt: y - DAY + 17 * 3_600_000, endedAt: y - DAY + 17.3 * 3_600_000, distanceKm: 3.2, kmPerLitre: kmpl, source: 'entered', startedBy: ME, note: 'Battery died' });
  const flagged = rides.find((x) => x.id === 'r-fill-1');
  if (flagged) flagged.flag = { by: ME, reason: 'I was in college at this time', at: now - 3_600_000 };
  const done = rides.filter((x) => x.endedAt < now);
  // The latest GPS ride gets a route, so the ride page shows a real map.
  const showcase = [...done].filter((x) => x.source !== 'entered' && x.distanceKm >= 3).sort((a, b) => b.endedAt - a.endedAt)[0];
  if (showcase) showcase.route = sampleRoute(showcase.startedAt, showcase.endedAt, showcase.distanceKm);
  return { purchases, rides: done };
}

/**
 * A finished ride's route for the preview: city traffic, two signal stops,
 * a steady main road and a quick stretch, bending through the streets.
 */
function sampleRoute(t0: number, t1: number, km: number): GpsPoint[] {
  // km/h over the ride, by share of time
  const plan: [number, number][] = [[0.12, 18], [0.05, 0], [0.18, 32], [0.22, 44], [0.06, 0], [0.15, 58], [0.14, 36], [0.08, 14]];
  const total = plan.reduce((a, [f, v]) => a + f * v, 0);
  const scale = (km / ((t1 - t0) / 3_600_000)) / total;
  const pts: GpsPoint[] = [];
  let lat = 28.5706, lng = 77.3261, heading = 0.6, t = t0;
  const step = 3000;
  for (const [f, v] of plan) {
    const end = t + f * (t1 - t0);
    for (; t < end; t += step) {
      const m = ((v * scale) / 3.6) * (step / 1000);
      heading += Math.sin(t / 97_000) * 0.05;
      lat += (m * Math.cos(heading)) / 111_195;
      lng += (m * Math.sin(heading)) / (111_195 * Math.cos((lat * Math.PI) / 180));
      pts.push({ lat, lng, t, accuracy: 6 });
    }
  }
  return pts;
}

/**
 * A recorded raw GPS stream (≈1 Hz) for replay on the Live Ride screen,
 * including the noise a phone really produces: poor-accuracy fixes, a
 * stationary wait at a signal, and one multipath jump. The GPS filter
 * must remove those before distance is counted.
 */
export function buildSampleStream(t0 = Date.now()): GpsPoint[] {
  const way = [
    [28.5355, 77.391], [28.5372, 77.3936], [28.5391, 77.3949], [28.5409, 77.3931], [28.5431, 77.3944],
    [28.5452, 77.3979], [28.5468, 77.4012], [28.5449, 77.4041], [28.5426, 77.4063], [28.5402, 77.4049],
  ];
  const r = rng(11);
  const out: GpsPoint[] = [];
  let t = t0;
  for (let s = 0; s < way.length - 1; s++) {
    const [aLat, aLng] = way[s];
    const [bLat, bLng] = way[s + 1];
    const steps = 32;
    for (let i = 0; i < steps; i++) {
      const f = i / steps;
      t += 1000;
      out.push({ lat: aLat + (bLat - aLat) * f + (r() - 0.5) * 0.00002, lng: aLng + (bLng - aLng) * f + (r() - 0.5) * 0.00002, t, accuracy: 4 + r() * 6 });
      if (s === 3 && i === 10) for (let w = 0; w < 12; w++) { t += 1000; out.push({ lat: out[out.length - 1].lat + (r() - 0.5) * 0.00001, lng: out[out.length - 1].lng, t, accuracy: 6 }); }
      if (s === 5 && i === 4) { t += 1000; out.push({ lat: aLat + 0.004, lng: aLng + 0.004, t, accuracy: 18 }); }
      if (i % 17 === 0) { t += 1000; out.push({ lat: aLat, lng: aLng + 0.0007, t, accuracy: 60 }); }
    }
  }
  return out;
}

/** Expenses, odometer readings, places and documents for the design preview. */
export function buildSampleExtras(rides: CompletedRide[], now = Date.now()): { expenses: Expense[]; odometer: OdoReading[]; places: Place[]; documents: BikeDoc[]; parking: Parking | null } {
  const expenses: Expense[] = [
    { id: 'e-1', at: now - 34 * DAY, category: 'service', amount: 1450, paidBy: ME, split: 'equal', note: 'General service, oil change' },
    { id: 'e-2', at: now - 19 * DAY, category: 'puncture', amount: 80, paidBy: MATE, split: 'equal' },
    { id: 'e-3', at: now - 6 * DAY, category: 'wash', amount: 120, paidBy: ME, split: 'equal' },
    { id: 'e-4', at: now - 2 * DAY, category: 'parking', amount: 30, paidBy: MATE, split: 'payer', note: 'Mall parking' },
  ];
  // Readings that roughly follow the app's km, with a small gap the app missed.
  const kmBetween = (from: number, to: number) => rides.filter((r) => r.endedAt > from && r.endedAt <= to).reduce((a, r) => a + r.distanceKm, 0);
  const t1 = now - 30 * DAY, t2 = now - 9 * DAY, t3 = now - 1 * DAY;
  const o1 = 18240.5;
  const o2 = Math.round((o1 + kmBetween(t1, t2) + 6.4) * 10) / 10;
  const o3 = Math.round((o2 + kmBetween(t2, t3) + 1.1) * 10) / 10;
  const odometer: OdoReading[] = [
    { id: 'o-1', at: t1, km: o1, createdBy: ME },
    { id: 'o-2', at: t2, km: o2, createdBy: MATE },
    { id: 'o-3', at: t3, km: o3, createdBy: ME },
  ];
  const places: Place[] = [
    { id: 'pl-1', name: 'Flat', lat: 28.5355, lng: 77.391, radiusM: 150 },
    { id: 'pl-2', name: 'College', lat: 28.6289, lng: 77.3649, radiusM: 250 },
  ];
  const documents: BikeDoc[] = [
    { id: 'd-1', kind: 'plate', title: 'Number plate', number: 'DL 5S CK 2217', private: false, updatedAt: now - 60 * DAY },
    { id: 'd-2', kind: 'insurance', title: 'Insurance', number: 'OG-24-1902-1801', expiresOn: new Date(now + 23 * DAY).toISOString().slice(0, 10), private: false, updatedAt: now - 60 * DAY },
    { id: 'd-3', kind: 'licence', title: 'My driving licence', number: 'DL-0420110012345', expiresOn: '2038-04-11', private: true, updatedAt: now - 60 * DAY },
  ];
  const parking: Parking = { lat: 28.53562, lng: 77.39121, note: 'Basement, pillar B2', by: MATE, at: now - 2.4 * 3600_000 };
  return { expenses, odometer, places, documents, parking };
}
