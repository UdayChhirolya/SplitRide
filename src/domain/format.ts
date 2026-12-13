const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatRupees = (v: number, precise = false) => `${v < 0 ? '−' : ''}₹${(precise ? inr2 : inr).format(Math.abs(v))}`;
export const formatKm = (km: number) => (km < 100 ? km.toFixed(1) : Math.round(km).toString());
export const formatKmPrecise = (km: number) => km.toFixed(2);
export const formatLitres = (l: number) => l.toFixed(2);

export function formatDuration(ms: number, clock = false): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (clock) {
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  if (h > 0) return `${h} h ${m} min`;
  if (m < 10) return m === 0 ? `${s} s` : s ? `${m} min ${s} s` : `${m} min`;
  return `${m} min`;
}

/** "Today", "Yesterday" or "28 Nov", without the time. */
export function dayName(ts: number, now = Date.now()): string {
  const d = new Date(ts).toDateString();
  if (d === new Date(now).toDateString()) return 'Today';
  if (d === new Date(now - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function formatDay(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const today = new Date(now);
  const yest = new Date(now - 86_400_000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (same(d, today)) return `Today, ${time}`;
  if (same(d, yest)) return `Yesterday, ${time}`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** Clock time like "9:42 AM". */
export const formatClock = (ts: number) => new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();

/**
 * Average speed over the whole ride (distance ÷ time from start to end), so
 * signal stops count, the same way a speedometer trip meter would show it.
 * Null when the ride is too short for the number to mean anything.
 */
export function averageKmh(distanceKm: number, ms: number): number | null {
  if (ms < 60_000 || distanceKm < 0.05) return null;
  return distanceKm / (ms / 3_600_000);
}

/** "10:12–10:27 AM", or "11:50 AM–12:10 PM" when the half of the day changes. */
export function formatClockRange(from: number, to: number): string {
  const a = formatClock(from);
  const b = formatClock(to);
  const [ta, pa] = a.split(' ');
  const pb = b.split(' ')[1];
  return pa && pa === pb ? `${ta}–${b}` : `${a}–${b}`;
}
