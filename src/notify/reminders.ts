/**
 * Reminders made on the phone, refreshed every time the bike's data loads:
 *   - documents: 30, 7 and 1 day before a saved expiry date, and on the day
 *     (only for documents that have a date: adding one is optional);
 *   - bike care: when chain oiling, oil change... is due by km (once per cycle);
 *   - daily summary: at 9 PM, today's km, rides and your petrol (only on days
 *     you rode; can be switched off);
 *   - monthly budget: at 80% and 100% of the petrol budget you set (optional).
 */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { careStatus, CARE_ITEMS } from '@/domain/care';
import { daysUntil, docKind } from '@/domain/docs';
import { formatKm, formatRupees } from '@/domain/format';
import { readLocalValue, writeLocal } from '@/lib/local';
import { inventoryOf, onBikeLoaded, useBike } from '@/store/bike';
import { useCare, usePrefs } from '@/store/extras';
import { alert } from './alerts';

const CHANNEL = 'alerts';
const isWeb = Platform.OS === 'web';

type Memory = { careSent: Record<string, number>; budget: { month: string; level: number } | null; docsLoaded: number };
let mem: Memory = { careSent: {}, budget: null, docsLoaded: 0, ...(readLocalValue<Memory>('reminders') ?? {}) };
const save = () => writeLocal('reminders', mem);

let setUp = false;
export function setupReminders() {
  if (setUp || isWeb) return;
  setUp = true;
  onBikeLoaded(() => { refresh().catch(() => undefined); });
  usePrefs.subscribe((s, p) => { if (s.dailySummary !== p.dailySummary || s.budget !== p.budget) refresh().catch(() => undefined); });
}

let running = false;
async function refresh() {
  const s = useBike.getState();
  if (running || s.phase !== 'ready' || !s.meId) return;
  if (!(await Notifications.getPermissionsAsync()).granted) return;
  running = true;
  try {
    // Documents load on demand; fetch them about once a day for their dates.
    if (Date.now() - mem.docsLoaded > 20 * 3_600_000) {
      await s.loadDocuments().catch(() => undefined);
      mem.docsLoaded = Date.now();
    }
    await scheduleDocs();
    await scheduleDaily();
    await checkCare();
    checkBudget();
    save();
  } finally {
    running = false;
  }
}

const at = (base: Date, hours: number) => { const d = new Date(base); d.setHours(hours, 0, 0, 0); return d; };

async function scheduleDocs() {
  const docs = useBike.getState().documents.filter((d) => d.expiresOn);
  const want = new Map<string, { date: Date; title: string; body: string }>();
  for (const d of docs) {
    const days = daysUntil(d.expiresOn!);
    for (const before of [30, 7, 1, 0]) {
      if (days < before) continue;
      const when = at(new Date(Date.now() + (days - before) * 86_400_000), 10);
      if (when.getTime() <= Date.now() + 60_000) continue;
      const name = d.title || docKind(d.kind).label;
      want.set(`doc-${d.id}-${before}`, {
        date: when,
        title: before === 0 ? `${name} expires today` : `${name} expires in ${before} day${before === 1 ? '' : 's'}`,
        body: before === 0 ? 'Renew it today to stay covered.' : 'Renew it before it runs out. Tap to see it.',
      });
    }
  }
  await sync('doc-', want, '/documents');
}

async function scheduleDaily() {
  const s = useBike.getState();
  const want = new Map<string, { date: Date; title: string; body: string }>();
  const nine = at(new Date(), 21);
  if (usePrefs.getState().dailySummary && nine.getTime() > Date.now()) {
    const dayStart = at(new Date(), 0).getTime();
    const mine = s.rides.filter((r) => r.startedAt >= dayStart && r.riderIds.includes(s.meId));
    if (mine.length) {
      const km = mine.reduce((a, r) => a + r.distanceKm, 0);
      const cost = new Map(inventoryOf(s).consumptions.map((c) => [c.rideId, c.cost]));
      const share = mine.reduce((a, r) => a + (cost.get(r.id) ?? 0) / r.riderIds.length, 0);
      want.set('daily', {
        date: nine,
        title: `Today: ${formatKm(km)} km`,
        body: `${mine.length} ride${mine.length > 1 ? 's' : ''} · ${formatRupees(share)} petrol for you${mine.some((r) => r.riderIds.length > 1) ? ' (shared rides split 50/50)' : ''}`,
      });
    }
  }
  await sync('daily', want, '/rides');
}

/** Makes the phone's scheduled notifications with this prefix match `want`. */
async function sync(prefix: string, want: Map<string, { date: Date; title: string; body: string }>, url: string) {
  const all = await Notifications.getAllScheduledNotificationsAsync();
  const have = all.filter((n) => n.identifier.startsWith(prefix));
  for (const n of have) {
    const w = want.get(n.identifier);
    if (!w || n.content.title !== w.title || n.content.body !== w.body) await Notifications.cancelScheduledNotificationAsync(n.identifier);
  }
  const kept = new Set(have.filter((n) => { const w = want.get(n.identifier); return w && n.content.title === w.title && n.content.body === w.body; }).map((n) => n.identifier));
  for (const [id, w] of want) {
    if (kept.has(id)) continue;
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title: w.title, body: w.body, data: { url }, color: '#1F7A4D' },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: w.date, channelId: CHANNEL },
    }).catch(() => undefined);
  }
}

async function checkCare() {
  const s = useBike.getState();
  if (useCare.getState().groupId !== s.groupId) await useCare.getState().load().catch(() => undefined);
  const log = useCare.getState().log;
  const status = careStatus(CARE_ITEMS, usePrefs.getState().careKm, log.map((l) => ({ item: l.item, at: l.at })), s.rides);
  for (const c of status) {
    if (c.state !== 'due' || c.lastAt === null) continue;
    if (mem.careSent[c.item.id] === c.lastAt) continue;
    mem.careSent[c.item.id] = c.lastAt;
    alert(`${c.item.label}: due`, `${Math.round(c.kmSince ?? 0)} km since it was last done (every ${c.interval} km). Tap Done once it's done.`, '/care');
  }
}

function checkBudget() {
  const budget = usePrefs.getState().budget;
  if (!budget) return;
  const s = useBike.getState();
  const d = new Date();
  const month = `${d.getFullYear()}-${d.getMonth()}`;
  const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const cost = new Map(inventoryOf(s).consumptions.map((c) => [c.rideId, c.cost]));
  const used = s.rides.filter((r) => r.startedAt >= start && r.riderIds.includes(s.meId)).reduce((a, r) => a + (cost.get(r.id) ?? 0) / r.riderIds.length, 0);
  const level = used >= budget ? 100 : used >= budget * 0.8 ? 80 : 0;
  const prev = mem.budget?.month === month ? mem.budget.level : 0;
  if (level > prev) {
    alert(level === 100 ? 'Petrol budget used up' : 'Petrol budget at 80%', `${formatRupees(used)} of your ${formatRupees(budget)} this month.`, '/money');
  }
  mem.budget = { month, level: Math.max(level, prev) };
}

/** Today's numbers, for the settings preview. */
export function myMonthPetrol() {
  const s = useBike.getState();
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const cost = new Map(inventoryOf(s).consumptions.map((c) => [c.rideId, c.cost]));
  return s.rides.filter((r) => r.startedAt >= start && r.riderIds.includes(s.meId)).reduce((a, r) => a + (cost.get(r.id) ?? 0) / r.riderIds.length, 0);
}
