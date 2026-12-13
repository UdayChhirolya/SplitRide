/**
 * Live ride share: a private link anyone can open in a browser (iPhone
 * Safari or Chrome, no app needed) to watch this ride on a map.
 *
 * Rules:
 *   - only for your own ride, only while it is active;
 *   - the link stops showing location the moment the ride ends (and expires
 *     after at most 8 hours anyway); you can stop it any time;
 *   - when the ride ends at a saved place (or the place you said you were
 *     going), the page shows "Reached <place>" instead;
 *   - meet-up: the person watching can share where they are, and this phone
 *     shows how far apart you are. Their location is wiped when it stops.
 */
import { create } from 'zustand';
import { Share } from 'react-native';
import { haversineM } from '@/domain/geo';
import { api } from '@/lib/api';
import { readLocalValue, writeLocal } from '@/lib/local';
import { alert } from '@/notify/alerts';
import { uploadEvery, useBike } from './bike';

export type Dest = { name: string; lat: number; lng: number };
export type Viewer = { name: string | null; lat: number; lng: number; at: number };

type Saved = { token: string; url: string; rideId: string; dest: Dest | null; startedAt: number };

type ShareState = Saved & {
  on: boolean;
  viewer: Viewer | null;
  /** last ride that ended while shared: where it ended, for the "Reached" line */
  reached: { rideId: string; place: string | null } | null;
  start: (dest: Dest | null) => Promise<void>;
  send: () => Promise<void>;
  stop: () => Promise<void>;
  poll: () => Promise<void>;
};

const blank: Saved = { token: '', url: '', rideId: '', dest: null, startedAt: 0 };
const saved = readLocalValue<Saved>('liveShare');
let baseUrl: string | null = null;

export const useLiveShare = create<ShareState>((set, get) => ({
  ...(saved ?? blank),
  on: !!saved?.token,
  viewer: null,
  reached: null,

  start: async (dest) => {
    const s = useBike.getState();
    const a = s.active;
    if (!a || a.startedBy !== s.meId) throw new Error('Start a ride first. The link only works during your own ride.');
    if (a.id.startsWith('offline-')) throw new Error('No internet right now. Live share starts once the phone is online.');
    let row: Saved;
    if (s.mode === 'live') {
      baseUrl ??= (await api.liveShareUrl()) ?? 'https://splitride-live.netlify.app';
      const r = await api.startLiveShare(a.id, dest, 4);
      row = { token: r.token, url: `${baseUrl.replace(/\/$/, '')}/#${r.token}`, rideId: a.id, dest, startedAt: Date.now() };
      await s.flushPoints().catch(() => undefined);
    } else {
      row = { token: 'preview', url: 'https://splitride-live.netlify.app/#preview', rideId: a.id, dest, startedAt: Date.now() };
    }
    set({ ...row, on: true, viewer: null, reached: null });
    writeLocal('liveShare', row);
    uploadEvery.points = 2;
    await get().send();
  },

  send: async () => {
    const { url, dest } = get();
    if (!url) return;
    const name = useBike.getState().members.find((m) => m.id === useBike.getState().meId)?.name ?? 'I';
    const message = `${name} is riding${dest ? ` to ${dest.name}` : ''}. Watch live on the map (no app needed): ${url}\nThe link stops when the ride ends.`;
    await Share.share({ message }).catch(() => undefined);
  },

  stop: async () => {
    const { token } = get();
    end();
    if (token && token !== 'preview' && useBike.getState().mode === 'live') await api.stopLiveShare(token).catch(() => undefined);
  },

  poll: async () => {
    const { token, on } = get();
    if (!on || !token || token === 'preview' || useBike.getState().mode !== 'live') return;
    const r = await api.liveShare(token).catch(() => null);
    if (!r || get().token !== token) return;
    if (r.stopped_at) { end(); return; }
    set({ viewer: r.viewer_lat != null && r.viewer_lng != null ? { name: r.viewer_name, lat: r.viewer_lat, lng: r.viewer_lng, at: Date.parse(r.viewer_at ?? r.created_at) } : null });
  },
}));

function end() {
  useLiveShare.setState({ ...blank, on: false, viewer: null });
  writeLocal('liveShare', null);
  uploadEvery.points = useLiveLinks.getState().links.some((l) => !l.paused) ? 2 : 10;
}

/** Where a finished ride ended, by saved place or the place you said you were going. */
function placeAt(lat: number, lng: number, dest: Dest | null): string | null {
  if (dest && haversineM(dest, { lat, lng }) <= 250) return dest.name;
  const near = useBike.getState().places
    .map((p) => ({ p, d: haversineM(p, { lat, lng }) }))
    .filter((x) => x.d <= Math.max(150, x.p.radiusM + 50))
    .sort((a, b) => a.d - b.d)[0];
  return near?.p.name ?? null;
}

// The shared ride ended: stop the link, and say "Reached" when it ended somewhere known.
useBike.subscribe((s, prev) => {
  const share = useLiveShare.getState();
  if (!share.on || !prev.active || s.active?.id === prev.active.id || prev.active.id !== share.rideId) return;
  const last = prev.active.route[prev.active.route.length - 1];
  const place = last ? placeAt(last.lat, last.lng, share.dest) : null;
  const token = share.token;
  const viewer = share.viewer?.name;
  end();
  useLiveShare.setState({ reached: { rideId: share.rideId, place } });
  if (s.mode !== 'live' || token === 'preview') return;
  (async () => {
    if (place) {
      await api.liveShareReached(token, place);
      alert(`Reached ${place}`, `${viewer ?? 'The person watching'} can see you reached. Live location has stopped.`);
    } else {
      await api.stopLiveShare(token);
    }
  })().catch(() => undefined);
});

// A share left over from a ride that is no longer active (app was killed) is stopped.
useBike.subscribe((s) => {
  const share = useLiveShare.getState();
  if (share.on && s.phase === 'ready' && (!s.active || s.active.id !== share.rideId) && s.mode === 'live' && !s.pendingEnds.some((p) => p.rideId === share.rideId)) {
    const token = share.token;
    end();
    api.stopLiveShare(token).catch(() => undefined);
  }
});
if (saved?.token) uploadEvery.points = 2;

// ---------------------------------------------------------------- auto live share

/**
 * Permanent live links: send one to a person once, and every ride you start
 * shows on it by itself. Between rides it shows nothing ("not riding").
 * Pause a link, or delete it, any time. Location is never shown outside one
 * of your own active rides (the server enforces this, not the app).
 */
export type LiveLink = { token: string; name: string; paused: boolean; createdAt: number; url: string };
export type Watcher = { link: string; name: string; viewer: Viewer | null };

type LinksState = {
  links: LiveLink[];
  loaded: boolean;
  /** this ride's auto shares that are on, and who is watching */
  watching: Watcher[];
  load: () => Promise<void>;
  add: (name: string) => Promise<LiveLink>;
  send: (link: LiveLink) => Promise<void>;
  setPaused: (token: string, paused: boolean) => Promise<void>;
  remove: (token: string) => Promise<void>;
  pollRide: () => Promise<void>;
  stopThisRide: () => Promise<void>;
};

async function viewerBase() {
  baseUrl ??= (await api.liveShareUrl().catch(() => null)) ?? 'https://splitride-live.netlify.app';
  return baseUrl.replace(/\/$/, '');
}
const savedLinks = readLocalValue<LiveLink[]>('liveLinks') ?? [];

export const useLiveLinks = create<LinksState>((set, get) => ({
  links: savedLinks,
  loaded: false,
  watching: [],

  load: async () => {
    if (useBike.getState().mode !== 'live') { set({ loaded: true }); return; }
    const base = await viewerBase();
    const rows = await api.liveLinks();
    const links = rows.map((r) => ({ token: r.token, name: r.name, paused: r.paused, createdAt: Date.parse(r.created_at), url: `${base}/#${r.token}` }));
    set({ links, loaded: true });
    writeLocal('liveLinks', links);
    syncUploadPace();
  },

  add: async (name) => {
    if (useBike.getState().mode !== 'live') throw new Error('Sign in to use live links.');
    const r = await api.addLiveLink(name);
    const link = { token: r.token, name: r.name, paused: r.paused, createdAt: Date.parse(r.created_at), url: `${await viewerBase()}/#${r.token}` };
    const links = [...get().links, link];
    set({ links });
    writeLocal('liveLinks', links);
    syncUploadPace();
    return link;
  },

  send: async (link) => {
    const me = useBike.getState().members.find((m) => m.id === useBike.getState().meId)?.name ?? 'I';
    const message = `${link.name}, this is my live ride link from SplitRide. Save it: whenever I'm riding it shows where I am on a map, on its own (no app needed). When I'm not riding it shows nothing.\n${link.url}\n— ${me}`;
    await Share.share({ message }).catch(() => undefined);
  },

  setPaused: async (token, paused) => {
    const links = get().links.map((l) => (l.token === token ? { ...l, paused } : l));
    set({ links });
    writeLocal('liveLinks', links);
    syncUploadPace();
    await api.setLiveLinkPaused(token, paused);
    await get().pollRide().catch(() => undefined);
  },

  remove: async (token) => {
    await api.revokeLiveLink(token);
    const links = get().links.filter((l) => l.token !== token);
    set({ links, watching: get().watching.filter((w) => w.link !== token) });
    writeLocal('liveLinks', links);
    syncUploadPace();
  },

  pollRide: async () => {
    const s = useBike.getState();
    const a = s.active;
    if (!a || a.startedBy !== s.meId || s.mode !== 'live' || a.id.startsWith('offline-')) { set({ watching: [] }); return; }
    const rows = await api.autoShares(a.id);
    const names = new Map(get().links.map((l) => [l.token, l.name]));
    set({
      watching: rows.map((r) => ({
        link: r.link_token, name: names.get(r.link_token) ?? r.viewer_name ?? 'Someone',
        viewer: r.viewer_lat != null && r.viewer_lng != null ? { name: r.viewer_name, lat: r.viewer_lat, lng: r.viewer_lng, at: Date.parse(r.viewer_at ?? r.created_at) } : null,
      })),
    });
  },

  stopThisRide: async () => {
    const a = useBike.getState().active;
    set({ watching: [] });
    if (a && useBike.getState().mode === 'live') await api.stopRideAutoShare(a.id);
  },
}));

/** Upload GPS more often while someone can be watching, so the map keeps up. */
function syncUploadPace() {
  const auto = useLiveLinks.getState().links.some((l) => !l.paused);
  uploadEvery.points = useLiveShare.getState().on || auto ? 2 : 10;
}
syncUploadPace();

// My ride ended: the auto links show "Reached <place>" when it ended somewhere known.
useBike.subscribe((s, prev) => {
  if (!prev.active || s.active?.id === prev.active.id || prev.active.startedBy !== prev.meId) return;
  if (s.mode !== 'live' || prev.active.id.startsWith('offline-')) return;
  if (!useLiveLinks.getState().links.some((l) => !l.paused)) return;
  const last = prev.active.route[prev.active.route.length - 1];
  const place = last ? placeAt(last.lat, last.lng, null) : null;
  useLiveLinks.setState({ watching: [] });
  api.liveRideReached(prev.active.id, place ?? '').catch(() => undefined);
});

// Signed out or switched account: forget the links on this phone.
useBike.subscribe((s, prev) => {
  if (prev.meId && s.meId !== prev.meId) {
    useLiveLinks.setState({ links: [], watching: [], loaded: false });
    writeLocal('liveLinks', null);
    syncUploadPace();
  }
});
