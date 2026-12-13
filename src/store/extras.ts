/**
 * Smaller shared lists that sit next to the bike store: bike problem notes,
 * the care log (chain oiled, oil changed...), your ride lines for the explore
 * map, and this phone's own preferences (budget, daily summary, intervals).
 *
 * Notes and the care log live on the server (both riders see them). Lines are
 * cached on the phone and refreshed from the server. Preferences never leave
 * the phone.
 */
import { create } from 'zustand';
import type { Line } from '@/domain/explore';
import { api, type DbBikeNote } from '@/lib/api';
import { readLocal, readLocalValue, writeLocal } from '@/lib/local';
import { useBike } from './bike';

const live = () => useBike.getState().mode === 'live';
const group = () => useBike.getState().groupId;

// ---------------------------------------------------------------- preferences

export type Prefs = {
  /** monthly petrol budget for your share, in rupees; 0 = off */
  budget: number;
  dailySummary: boolean;
  /** km per care item, when changed from the default */
  careKm: Record<string, number>;
  /** suggested spots the rider said no to */
  noSpots: { lat: number; lng: number }[];
  /** The Rides tab opens on the range you last picked. */
  ridesRange?: 'today' | 'week' | 'month' | 'all';
};
const PREFS: Prefs = { budget: 0, dailySummary: true, careKm: {}, noSpots: [] };

export const usePrefs = create<Prefs & { set: (p: Partial<Prefs>) => void }>((set, get) => ({
  ...readLocal<Prefs>('prefs', PREFS),
  set: (p) => {
    set(p);
    const { set: _s, ...rest } = { ...get(), ...p };
    writeLocal('prefs', rest);
  },
}));

// ---------------------------------------------------------------- bike notes

export type BikeNote = { id: string; body: string; by: string | null; at: number; doneAt?: number; doneBy?: string | null };
const noteOf = (n: DbBikeNote): BikeNote => ({ id: n.id, body: n.body, by: n.created_by, at: Date.parse(n.created_at), doneAt: n.done_at ? Date.parse(n.done_at) : undefined, doneBy: n.done_by });

type NotesState = {
  groupId: string | null;
  notes: BikeNote[];
  load: () => Promise<void>;
  add: (body: string) => Promise<void>;
  setDone: (id: string, done: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

export const useNotes = create<NotesState>((set, get) => ({
  groupId: null,
  notes: [],
  load: async () => {
    const g = group();
    if (!g || !live()) return;
    const rows = await api.bikeNotes(g);
    if (group() === g) set({ groupId: g, notes: rows.map(noteOf) });
  },
  add: async (body) => {
    const g = group();
    if (live() && g) { await api.addBikeNote(g, body); await get().load(); return; }
    set({ notes: [{ id: `n-${Date.now()}`, body: body.trim(), by: useBike.getState().meId, at: Date.now() }, ...get().notes] });
  },
  setDone: async (id, done) => {
    const me = useBike.getState().meId;
    set({ notes: get().notes.map((n) => (n.id === id ? { ...n, doneAt: done ? Date.now() : undefined, doneBy: done ? me : null } : n)) });
    if (live()) { try { await api.setBikeNoteDone(id, done); } finally { get().load().catch(() => undefined); } }
  },
  remove: async (id) => {
    if (live()) await api.deleteBikeNote(id);
    set({ notes: get().notes.filter((n) => n.id !== id) });
  },
}));

// ---------------------------------------------------------------- care log

export type CareEntry = { id: string; item: string; at: number; by: string | null };

type CareState = {
  groupId: string | null;
  log: CareEntry[];
  load: () => Promise<void>;
  done: (item: string, at?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

export const useCare = create<CareState>((set, get) => ({
  groupId: null,
  log: [],
  load: async () => {
    const g = group();
    if (!g || !live()) return;
    const rows = await api.careLog(g);
    if (group() === g) set({ groupId: g, log: rows.map((c) => ({ id: c.id, item: c.item, at: Date.parse(c.done_at), by: c.done_by })) });
  },
  done: async (item, at) => {
    const g = group();
    if (live() && g) { await api.logCare(g, item, at); await get().load(); return; }
    set({ log: [{ id: `c-${Date.now()}`, item, at: at ?? Date.now(), by: useBike.getState().meId }, ...get().log] });
  },
  remove: async (id) => {
    if (live()) await api.deleteCare(id);
    set({ log: get().log.filter((c) => c.id !== id) });
  },
}));

// ---------------------------------------------------------------- explore lines

type LinesCache = { groupId: string; lines: Line[]; at: number };
const MAX_LINES = 600;

type LinesState = {
  groupId: string | null;
  lines: Line[];
  loading: boolean;
  load: (force?: boolean) => Promise<void>;
};

const cached = readLocalValue<LinesCache>('lines');

export const useLines = create<LinesState>((set, get) => ({
  groupId: cached?.groupId ?? null,
  lines: cached?.lines ?? [],
  loading: false,
  load: async (force) => {
    const s = useBike.getState();
    const g = s.groupId;
    if (!g || get().loading) return;
    if (!live()) {
      // Preview: lines from the sample rides that have a route.
      const lines = s.rides.filter((r) => r.route && r.route.length > 1 && r.riderIds.includes(s.meId))
        .map((r) => ({ id: r.id, at: r.startedAt, pts: r.route!.map((p) => [p.lat, p.lng] as [number, number]) }));
      set({ groupId: g, lines });
      return;
    }
    const prev = readLocalValue<LinesCache>('lines');
    const same = prev?.groupId === g;
    if (!force && same && Date.now() - prev.at < 5 * 60_000 && get().groupId === g) return;
    set({ loading: true });
    try {
      const have = new Map((same ? prev.lines : []).map((l) => [l.id, l]));
      const out: Line[] = [];
      let before: string | undefined;
      // Newest first; stop once a page is all rides we already have.
      for (let page = 0; page < 6; page++) {
        const rows = await api.rideLines(g, before);
        rows.forEach((r) => out.push({ id: r.ride_id, at: Date.parse(r.started_at), pts: r.pts }));
        if (rows.length < 150 || rows.every((r) => have.has(r.ride_id))) break;
        before = rows[rows.length - 1].started_at;
      }
      const ids = new Set(out.map((l) => l.id));
      const oldest = out.length ? Math.min(...out.map((l) => l.at)) : Infinity;
      // Keep older cached lines the pages above didn't reach; drop ones the server no longer has.
      const kept = [...have.values()].filter((l) => !ids.has(l.id) && l.at < oldest);
      const lines = [...out, ...kept].filter((l) => l.pts.length > 1).sort((a, b) => b.at - a.at).slice(0, MAX_LINES);
      if (useBike.getState().groupId !== g) return;
      set({ groupId: g, lines });
      writeLocal('lines', { groupId: g, lines, at: Date.now() } satisfies LinesCache);
    } finally {
      set({ loading: false });
    }
  },
}));

// A different bike (or signing out) means different notes, care log and lines.
useBike.subscribe((s, prev) => {
  if (s.groupId === prev.groupId) return;
  useNotes.setState({ groupId: null, notes: [] });
  useCare.setState({ groupId: null, log: [] });
  if (useLines.getState().groupId !== s.groupId) useLines.setState({ groupId: null, lines: [] });
  if (!s.groupId) { writeLocal('lines', null); usePrefs.setState({ ...PREFS }); }
});
