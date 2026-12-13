/**
 * The shared-bike store.
 *
 * Two modes:
 *   - preview: no Supabase configured, runs on sample data (design review).
 *   - live: Supabase is the source of truth. Reads come from the server and
 *     realtime keeps both phones in sync. Writes go through server functions
 *     that validate everything; local state is only an optimistic copy.
 *
 * GPS points are only kept while a ride is active, and only uploaded for the
 * rider's own active ride.
 */
import { create } from 'zustand';
import { replayLedger, settle, type FuelConsumption, type FuelPurchase, type LedgerEvent } from '@/domain/fuel';
import { tripKind, useTrips, type TripKind } from './trips';
import { haversineM, rejectReason, routeDistanceKm, type GpsPoint } from '@/domain/geo';
import { api, ApiError, type ActivityKind, type DbActivity, type DbBike, type DbDocument, type DbExpense, type DbOdometer, type DbPayment, type DbParking, type DbPlace, type DbRide, type DocKind, type RidePurpose, type ExpenseCategory, type ExpenseInput } from '@/lib/api';
import { BUCKET, newPath, uploadFile, type PickedFile } from '@/lib/files';
import { readLocal, readLocalValue, writeLocal } from '@/lib/local';
import { isBackendConfigured, supabase } from '@/lib/supabase';
import { useUndo } from './undo';
import { useAppLock } from '@/lib/appLock';
import { buildSampleExtras, buildSampleHistory, sampleBike, sampleMembers } from '@/preview/sampleData';

export type Member = { id: string; name: string; initial: string; /** profile photo: a storage path, or a local uri in the preview */ photo?: string };

export type CompletedRide = {
  id: string;
  riderIds: string[]; // one rider, or both for a ride taken together
  startedAt: number;
  endedAt: number;
  distanceKm: number;
  kmPerLitre: number; // mileage snapshot at the end of the ride
  /** auto = detected, manual = Start button, entered = added later by hand */
  source: 'manual' | 'auto' | 'entered';
  startedBy?: string;
  note?: string;
  from?: string;
  to?: string;
  route?: GpsPoint[];
  /** Waiting for this rider's approval (their share went up by someone else's change). */
  pendingFor?: string;
  /** A rider objected to this ride. */
  flag?: { by: string; reason: string; at: number };
  /** What the ride was for (tagged by a rider). */
  purpose?: RidePurpose;
  /** A friend borrowed the bike: their petrol stays on the rider who lent it, to collect. */
  guest?: { name: string; paidAt?: number };
};

export type Expense = { id: string; at: number; category: ExpenseCategory; amount: number; paidBy: string; split: 'equal' | 'payer'; note?: string; createdBy?: string };
export type OdoReading = { id: string; at: number; km: number; note?: string; createdBy?: string };
export type Place = { id: string; name: string; lat: number; lng: number; radiusM: number };
/** Where the shared bike was last left: saved when a ride ends, or by hand. */
export type Parking = { lat: number; lng: number; note?: string; by?: string; at: number };
export type BikeDoc = {
  id: string; kind: DocKind; title: string; number?: string; expiresOn?: string; private: boolean;
  filePath?: string; fileType?: 'image/jpeg' | 'image/png' | 'application/pdf'; updatedAt: number;
};
export type DocInput = Omit<BikeDoc, 'id' | 'updatedAt' | 'filePath' | 'fileType'> & { id?: string; file?: PickedFile };

export type ActiveRide = {
  id: string;
  riderIds: string[];
  startedBy: string;
  startedAt: number;
  source: 'manual' | 'auto';
  route: GpsPoint[];
  distanceM: number;
  lastAccuracy: number | null;
  rejected: number;
  badStreak: number;
  /** Number of route points already stored on the server. */
  uploaded: number;
  /** Zero point for this ride's point numbers on the server (3 min before the server's start time). */
  seqBase?: number;
};

/** One of the bikes you are on. The app shows one at a time: the current bike. */
export type BikeSummary = { id: string; name: string; plate: string };

export type SettlementPayment = { id: string; from: string; to: string; amount: number; at: number };

export type Settings = {
  kmPerLitre: number;
  /** Low-fuel alert fires at or below this range — set it to the distance of the nearest pump. */
  lowFuelKm: number;
  tankCapacityL: number;
  autoDetect: boolean;
  startSpeedKmh: number;
};

export type Phase = 'booting' | 'welcome' | 'needsBike' | 'ready';

type DeviceSettings = Pick<Settings, 'autoDetect' | 'startSpeedKmh'> & { permissionsAsked: boolean; v?: number };
/**
 * A ride ended on this phone, waiting for the server.
 * offline: the server never created this ride (no network when it started),
 * so it is saved as a finished ride instead, with these start details.
 */
type PendingEnd = {
  rideId: string; distanceKm: number; endedAt: number; points: UploadablePoint[];
  offline?: { groupId: string; startedAt: number; riderIds: string[] };
};
/** Rides started without network get a local id; the server gives them a real one when they are saved. */
const OFFLINE_PREFIX = 'offline-';
const isOffline = (id: string) => id.startsWith(OFFLINE_PREFIX);
/** Rides recorded before seqBase existed number from here (still far above their old 0, 1, 2… numbers). */
const SEQ_EPOCH = Date.UTC(2026, 10, 1);
/** The server accepts points from 2 min before its start time; the detector's lead-in fits inside 3 min. */
const SEQ_LEAD_MS = 3 * 60_000;
export const seqBaseFor = (serverStartedAt: string) => Date.parse(serverStartedAt) - SEQ_LEAD_MS;
/**
 * A point's number on the server: tenths of a second since the ride's zero
 * point. Unique, because accepted fixes are always more than 0.1 s apart, and
 * the same however often the app restarts. A 24 h ride stays under 1 million.
 */
export const seqOf = (t: number, base = SEQ_EPOCH) => Math.max(0, Math.round((t - base) / 100));
/** Write the in-progress ride to the phone at most this often (the whole route is serialised). */
const PERSIST_EVERY_MS = 30_000;
let lastPersist = 0;
/** The server takes at most 600 points per call. */
const POINT_BATCH = 500;
type UploadablePoint = { seq: number; lat: number; lng: number; accuracy?: number | null; speed?: number | null; t: number };

export const PENDING_PARTNER = '__partner';
/** Points gathered before sending them to the server (one fix per 2 s: about every 20 s); 2 while a live link is shared, so the viewer sees each batch of fixes. */
export const uploadEvery = { points: 10 };

export type PastRide = { startedAt: number; endedAt: number; distanceKm: number; riderIds: string[]; note?: string };
export type PurchaseInput = Pick<FuelPurchase, 'litres' | 'amount' | 'paidBy' | 'contributions' | 'station' | 'fullTank' | 'at'>;

type State = {
  mode: 'preview' | 'live';
  phase: Phase;
  groupId: string | null;
  /** Every bike you are on; rides are recorded on the current one (groupId). */
  bikes: BikeSummary[];
  /** True while another bike's data is loading after a switch. */
  switching: boolean;
  meId: string;
  members: [Member, Member];
  hasPartner: boolean;
  bike: { name: string; plate: string };
  /** The rider who created the bike: only they can remove riders or change the code. */
  ownerId: string;
  /** Change history, newest first (loaded on demand). */
  activity: DbActivity[];
  /** Shared service reminder: every intervalKm, counted from lastAt. */
  service: { intervalKm: number; lastAt: number };
  inviteCode: string;
  settings: Settings;
  permissionsAsked: boolean;
  purchases: FuelPurchase[];
  rides: CompletedRide[];
  payments: SettlementPayment[];
  expenses: Expense[];
  odometer: OdoReading[];
  places: Place[];
  parking: Parking | null;
  documents: BikeDoc[];
  /** Auto-detect was found switched off by the phone (battery saver, reboot). since = last location received. */
  trackingGap: { since: number | null; found: number } | null;
  active: ActiveRide | null;
  /** Rides the user has not yet seen (added by the roommate). */
  unseenRideIds: string[];
  /** Rides that ended on this phone but are not yet confirmed by the server. */
  pendingEnds: PendingEnd[];
  /** Auto-detected rides the rider should confirm (bike / together / not the bike). */
  toReview: string[];

  boot: () => Promise<void>;
  signUp: (name: string) => Promise<void>;
  createBike: (name: string, plate?: string) => Promise<void>;
  /** Makes another of your bikes the current one: new rides go on it. */
  switchBike: (groupId: string) => Promise<void>;
  /** Moves your finished ride to another of your bikes. */
  moveRide: (rideId: string, groupId: string) => Promise<void>;
  loadBikes: () => Promise<void>;
  joinBike: (code: string) => Promise<void>;
  refresh: () => Promise<void>;
  /** Sets your profile photo, or removes it with null. */
  setPhoto: (file: PickedFile | null) => Promise<void>;
  setPermissionsAsked: () => void;
  /** Deletes your account on the server, then signs this phone out. */
  deleteAccount: () => Promise<void>;

  startRide: (opts?: { together?: boolean; source?: 'manual' | 'auto'; points?: GpsPoint[] }) => Promise<{ ok: true } | { ok: false; reason: string }>;
  setTogether: (together: boolean) => void;
  joinPartnerRide: () => Promise<void>;
  releaseStaleRide: () => Promise<string | null>;
  addPoint: (p: GpsPoint) => void;
  flushPoints: () => Promise<void>;
  endRide: (endedAt?: number, opts?: { review?: boolean }) => CompletedRide | null;
  resolveReview: (id: string) => void;
  updateRide: (id: string, patch: Partial<Pick<CompletedRide, 'riderIds'>>) => void;
  deleteRide: (id: string, reason?: string, opts?: { label?: string; onUndo?: () => void }) => void;
  /** A detected ride that was a metro, auto or cab trip: off the bike, kept as a personal trip on this phone. */
  notTheBike: (id: string, kind: TripKind) => void;
  setPurpose: (id: string, purpose: RidePurpose | null) => Promise<void>;
  /** A friend rode this; null clears it. */
  setGuest: (id: string, name: string | null) => Promise<void>;
  setGuestPaid: (id: string, paid: boolean) => Promise<void>;
  /** Joins two of your back-to-back rides (the signal dropped in between). */
  mergeRides: (a: string, b: string) => Promise<void>;
  /** groupId: save it on another of your bikes instead of the current one. */
  addPastRide: (r: PastRide, groupId?: string) => Promise<void>;
  editRide: (id: string, reason: string, patch: Partial<PastRide>) => Promise<void>;
  editPurchase: (id: string, reason: string, p: PurchaseInput) => Promise<void>;
  voidPurchase: (id: string, reason: string) => Promise<void>;
  removeMember: (userId: string) => Promise<void>;
  newInviteCode: () => Promise<void>;
  loadActivity: () => Promise<void>;
  /** Returns the saved refill's id. */
  addPurchase: (p: FuelPurchase) => Promise<string>;
  recordPayment: (p: Omit<SettlementPayment, 'id' | 'at'>) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  /** Fix the bike's name or number plate. Any rider on the bike can. */
  updateBikeInfo: (name: string, plate: string) => Promise<void>;
  setService: (patch: { intervalKm?: number; serviced?: boolean }) => Promise<void>;
  markSeen: () => void;
  retryPending: () => Promise<void>;

  approveRide: (id: string) => Promise<void>;
  flagRide: (id: string, reason: string) => Promise<void>;
  clearFlag: (id: string) => Promise<void>;
  autoJoin: (points: { lat: number; lng: number; t: number }[]) => Promise<boolean>;
  addExpense: (e: ExpenseInput) => Promise<void>;
  editExpense: (id: string, reason: string, e: ExpenseInput) => Promise<void>;
  voidExpense: (id: string, reason: string) => Promise<void>;
  addOdometer: (km: number, note?: string) => Promise<void>;
  voidOdometer: (id: string, reason: string) => Promise<void>;
  savePlace: (name: string, lat: number, lng: number, radiusM?: number) => Promise<void>;
  deletePlace: (id: string) => Promise<void>;
  /** Saves where the bike is. A note of '' clears it; no note keeps it if the bike barely moved. */
  setParking: (lat: number, lng: number, note?: string) => Promise<void>;
  attachBill: (purchaseId: string, file: PickedFile) => Promise<void>;
  loadDocuments: () => Promise<void>;
  saveDocument: (d: DocInput) => Promise<void>;
  deleteDocument: (id: string) => Promise<void>;
  dismissGap: () => void;
};

const live = isBackendConfigured && !!supabase;
const seed = live ? { purchases: [], rides: [] } : buildSampleHistory();
const extras = live ? { expenses: [], odometer: [], places: [], documents: [], parking: null } : buildSampleExtras(seed.rides);

/** Everything this phone keeps for the signed-in rider; cleared when the account is deleted. */
const DEVICE_KEYS = ['active', 'alertsAsked', 'appLock', 'backupNudged', 'group', 'heartbeat', 'notify', 'pendingEnds', 'seenRides', 'snapshot', 'toReview', 'trackingOn', 'widget', 'otherTrips', 'prefs', 'lines', 'liveShare', 'reminders', 'liveLinks'];

/** Rides and refills deleted but still inside their undo window: a reload must not bring them back. */
const hiddenIds = new Set<string>();

const parkingOf = (r: DbParking | null | undefined): Parking | null =>
  r ? { lat: r.lat, lng: r.lng, note: r.note ?? undefined, by: r.parked_by ?? undefined, at: Date.parse(r.parked_at) } : null;
const storedDevice = readLocal<DeviceSettings>('device', { autoDetect: true, startSpeedKmh: 12, permissionsAsked: false, v: 2 });
// v1 started rides at 15 km/h after 30 s; v2 uses 12 km/h after ~7 s. Older
// installs may also have auto-detect switched off by a permission bug in v1.
const device: DeviceSettings = storedDevice.v === 2 ? storedDevice
  : { ...storedDevice, startSpeedKmh: storedDevice.startSpeedKmh === 15 ? 12 : storedDevice.startSpeedKmh, autoDetect: true, v: 2 };
const placeholderMember = (id: string, name: string): Member => ({ id, name, initial: name.trim().charAt(0).toUpperCase() || '?' });

/** Errors from background sync are shown on the next screen that reads them. */
export const syncErrors = { last: null as string | null };
const report = (e: unknown) => { syncErrors.last = e instanceof Error ? e.message : String(e); };

/**
 * The last data loaded from the server, kept on the phone. At launch the app
 * opens straight onto it, then refreshes from the server in the background,
 * so a slow or missing network never holds the app on its launch screen.
 */
type Snapshot = Pick<State, 'groupId' | 'bikes' | 'members' | 'hasPartner' | 'bike' | 'inviteCode' | 'ownerId' | 'service' | 'purchases' | 'rides' | 'payments' | 'expenses' | 'odometer' | 'places' | 'parking'> & {
  meId: string; v: 1; mileage: Pick<Settings, 'kmPerLitre' | 'tankCapacityL' | 'lowFuelKm'>;
};

/**
 * The signed-in rider's id as saved on the phone by the auth client, read
 * without the network. Lets the app open offline, and tells a dropped
 * network apart from a real sign-out.
 */
function storedUserId(): string | null {
  try {
    const store = globalThis.localStorage;
    if (!store) return null;
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k || !/^sb-.*-auth-token$/.test(k)) continue;
      const id = JSON.parse(store.getItem(k) ?? 'null')?.user?.id;
      if (typeof id === 'string') return id;
    }
  } catch {
    // unreadable: treat as signed out
  }
  return null;
}

let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
let uploading = false;
let retrying: Promise<void> | null = null;
let bootRun: Promise<void> | null = null;

export const useBike = create<State>((set, get) => {
  const persistActive = () => {
    const a = get().active;
    writeLocal('active', a && a.startedBy === get().meId ? a : null);
  };
  const persistPending = () => writeLocal('pendingEnds', get().pendingEnds.length ? get().pendingEnds : null);

  /** Preview only: the server writes the real history; this mimics it for the design preview. */
  let localSeq = 1;
  const logLocal = (kind: ActivityKind, target: string | null, before: Record<string, unknown> | null, after: Record<string, unknown> | null, reason: string | null) => {
    const me = get().members.find((m) => m.id === get().meId);
    const row: DbActivity = {
      id: localSeq++, group_id: 'preview', actor: get().meId, actor_name: me?.name ?? 'You', kind, target_id: target,
      before, after, reason, created_at: new Date().toISOString(),
    };
    set({ activity: [row, ...get().activity] });
  };

  async function loadGroup(groupId: string) {
    const db = supabase!;
    const meId = get().meId;
    const [bikeRes, membersRes, ridesRes, purchasesRes, paymentsRes, expensesRes, odoRes, placesRes, parkRes] = await Promise.all([
      db.from('bike_groups').select('*').eq('id', groupId).single<DbBike>(),
      db.from('group_members').select('user_id, joined_at').eq('group_id', groupId).order('joined_at'),
      db.from('rides').select('*').eq('group_id', groupId).neq('status', 'discarded').order('started_at'),
      db.from('fuel_purchases').select('*, fuel_contributions(user_id, amount)').eq('group_id', groupId).is('voided_at', null).order('at'),
      db.from('settlement_payments').select('*').eq('group_id', groupId).order('at'),
      db.from('expenses').select('*').eq('group_id', groupId).is('voided_at', null).order('at'),
      db.from('odometer_readings').select('*').eq('group_id', groupId).is('voided_at', null).order('at'),
      db.from('places').select('*').eq('group_id', groupId).order('name'),
      db.from('parking').select('*').eq('group_id', groupId).maybeSingle(),
    ]);
    const err = bikeRes.error ?? membersRes.error ?? ridesRes.error ?? purchasesRes.error ?? paymentsRes.error ?? expensesRes.error ?? odoRes.error ?? placesRes.error;
    if (err) throw new Error(err.message);

    const ids = (membersRes.data ?? []).map((m) => m.user_id as string);
    const { data: profiles } = await db.from('profiles').select('id, display_name, avatar_path').in('id', ids);
    const photoOf = (id: string) => (profiles?.find((p) => p.id === id)?.avatar_path as string | null) ?? undefined;
    const nameOf = (id: string) => profiles?.find((p) => p.id === id)?.display_name ?? 'Rider';
    const me = { ...placeholderMember(meId, nameOf(meId)), photo: photoOf(meId) };
    const mateId = ids.find((id) => id !== meId);
    const mate = mateId ? { ...placeholderMember(mateId, nameOf(mateId)), photo: photoOf(mateId) } : { id: PENDING_PARTNER, name: 'Partner', initial: '+' };

    const b = bikeRes.data!;
    const dbRides = (ridesRes.data ?? []) as DbRide[];
    const rides: CompletedRide[] = dbRides
      .filter((r) => r.status === 'completed' && r.ended_at && r.distance_km !== null && r.km_per_litre)
      .map((r) => ({
        id: r.id, riderIds: r.rider_ids, startedAt: Date.parse(r.started_at), endedAt: Date.parse(r.ended_at!),
        distanceKm: Number(r.distance_km), kmPerLitre: Number(r.km_per_litre), source: r.source,
        from: r.from_label ?? undefined, to: r.to_label ?? undefined, startedBy: r.started_by, note: r.note ?? undefined,
        pendingFor: r.pending_for ?? undefined,
        flag: r.flagged_by ? { by: r.flagged_by, reason: r.flag_reason ?? '', at: Date.parse(r.flagged_at ?? r.updated_at) } : undefined,
        purpose: r.purpose ?? undefined,
        guest: r.guest_name ? { name: r.guest_name, paidAt: r.guest_paid_at ? Date.parse(r.guest_paid_at) : undefined } : undefined,
      }));
    // Rides that ended here but the server has not confirmed yet stay visible.
    const known = new Set(rides.map((r) => r.id));
    const localOnly = get().rides.filter((r) => get().pendingEnds.some((p) => p.rideId === r.id) && !known.has(r.id));

    const serverActive = dbRides.find((r) => r.status === 'active');
    const localActive = get().active;
    let active: ActiveRide | null = null;
    if (serverActive) {
      active = localActive && localActive.id === serverActive.id
        ? { ...localActive, riderIds: serverActive.rider_ids }
        : {
            id: serverActive.id, riderIds: serverActive.rider_ids, startedBy: serverActive.started_by,
            startedAt: Date.parse(serverActive.started_at), source: serverActive.source === 'auto' ? 'auto' : 'manual',
            route: [], distanceM: 0, lastAccuracy: null, rejected: 0, badStreak: 0, uploaded: 0, seqBase: seqBaseFor(serverActive.started_at),
          };
    } else if (localActive && localActive.startedBy === meId && get().pendingEnds.length === 0 && !known.has(localActive.id)) {
      active = null; // the server no longer has this ride (discarded elsewhere)
    }

    const purchases: FuelPurchase[] = (purchasesRes.data ?? []).map((p) => ({
      kind: 'purchase', id: p.id, at: Date.parse(p.at), litres: Number(p.litres), amount: Number(p.amount), paidBy: p.paid_by,
      contributions: ((p.fuel_contributions ?? []) as { user_id: string; amount: number }[]).map((c) => ({ userId: c.user_id, amount: Number(c.amount) })),
      station: p.station ?? undefined, fullTank: !!p.full_tank, billPath: p.bill_path ?? undefined, createdBy: p.created_by,
    }));
    const expenses: Expense[] = ((expensesRes.data ?? []) as DbExpense[]).map((e) => ({
      id: e.id, at: Date.parse(e.at), category: e.category, amount: Number(e.amount), paidBy: e.paid_by, split: e.split,
      note: e.note ?? undefined, createdBy: e.created_by,
    }));
    const odometer: OdoReading[] = ((odoRes.data ?? []) as DbOdometer[]).map((o) => ({
      id: o.id, at: Date.parse(o.at), km: Number(o.reading_km), note: o.note ?? undefined, createdBy: o.created_by,
    }));
    const places: Place[] = ((placesRes.data ?? []) as DbPlace[]).map((x) => ({ id: x.id, name: x.name, lat: x.lat, lng: x.lng, radiusM: x.radius_m }));
    const payments: SettlementPayment[] = ((paymentsRes.data ?? []) as DbPayment[]).map((p) => ({
      id: p.id, from: p.from_user, to: p.to_user, amount: Number(p.amount), at: Date.parse(p.at),
    }));

    const seen = new Set(readLocalValue<string[]>('seenRides') ?? []);
    const unseenRideIds = rides.filter((r) => !r.riderIds.includes(meId) && !seen.has(r.id)).map((r) => r.id);

    set({
      groupId, members: [me, mate], hasPartner: !!mateId,
      bike: { name: b.bike_name, plate: b.plate ?? '' }, inviteCode: b.invite_code, ownerId: b.created_by,
      service: { intervalKm: Number(b.service_interval_km ?? 3000), lastAt: b.last_service_at ? Date.parse(b.last_service_at) : Date.parse(b.created_at) },
      settings: { ...get().settings, kmPerLitre: Number(b.km_per_litre), tankCapacityL: Number(b.tank_capacity_l), lowFuelKm: Number(b.low_fuel_km) },
      rides: [...rides, ...localOnly].filter((r) => !hiddenIds.has(r.id)), purchases: purchases.filter((p) => !hiddenIds.has(p.id)), payments, expenses, odometer, places, parking: parkingOf(parkRes.data), active, unseenRideIds, phase: 'ready',
    });
    afterLoad.forEach((f) => f());
    persistActive();
    saveSnapshot();
  }

  function saveSnapshot() {
    const s = get();
    if (!s.groupId) return;
    const snap: Snapshot = {
      v: 1, meId: s.meId, groupId: s.groupId, bikes: s.bikes, members: s.members, hasPartner: s.hasPartner, bike: s.bike,
      inviteCode: s.inviteCode, ownerId: s.ownerId, service: s.service,
      mileage: { kmPerLitre: s.settings.kmPerLitre, tankCapacityL: s.settings.tankCapacityL, lowFuelKm: s.settings.lowFuelKm },
      // Routes stay on the server; the list only needs the totals.
      rides: s.rides.map(({ route: _r, ...r }) => r), purchases: s.purchases, payments: s.payments,
      expenses: s.expenses, odometer: s.odometer, places: s.places, parking: s.parking,
    };
    writeLocal('snapshot', snap);
  }

  /** Opens the app on the saved copy. Returns false when there is none for this rider. */
  function openSnapshot(meId: string): boolean {
    const snap = readLocalValue<Snapshot>('snapshot');
    if (!snap || snap.v !== 1 || snap.meId !== meId || !snap.groupId) return false;
    const { v: _v, mileage, ...rest } = snap;
    // Rides that ended here but are not on the server yet stay in the list.
    const pendingIds = new Set(get().pendingEnds.map((p) => p.rideId));
    const localOnly = get().rides.filter((r) => pendingIds.has(r.id) && !rest.rides.some((x) => x.id === r.id));
    set({ ...rest, bikes: rest.bikes ?? [], rides: [...rest.rides, ...localOnly], settings: { ...get().settings, ...mileage }, phase: 'ready' });
    return true;
  }

  function subscribe(groupId: string) {
    const db = supabase!;
    if (channel) db.removeChannel(channel);
    const reload = () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => { get().refresh().catch(report); }, 400);
    };
    channel = db.channel(`bike-${groupId}`);
    for (const table of ['rides', 'fuel_purchases', 'settlement_payments', 'group_members', 'bike_groups', 'expenses', 'odometer_readings', 'places', 'parking']) {
      const filter = table === 'bike_groups' ? `id=eq.${groupId}` : `group_id=eq.${groupId}`;
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, reload);
    }
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity_log', filter: `group_id=eq.${groupId}` }, () => {
      if (get().activity.length) get().loadActivity().catch(report);
    });
    channel.subscribe();
  }

  async function enterGroup(groupId: string) {
    writeLocal('group', { id: groupId });
    await loadGroup(groupId);
    subscribe(groupId);
    get().retryPending().catch(report);
  }

  /**
   * A ride this phone was recording when Android killed the app (or the phone
   * died). If nothing came in for 30 minutes it is over: end it at its last
   * point, so the next trip does not get added onto it.
   */
  function closeStaleRide() {
    const a = get().active;
    if (!a || a.startedBy !== get().meId) return;
    const last = a.route[a.route.length - 1];
    if (!last) {
      // No GPS fix on this phone (location off, indoors, or the copy came from
      // the server). Such rides used to stay "in progress" for days. The server
      // checks its own stored points and closes the ride only if nothing came in
      // for 30 minutes.
      if (Date.now() - a.startedAt < 30 * 60_000) return;
      if (isOffline(a.id)) { set({ active: null }); persistActive(); return; }
      const g = get().groupId;
      if (live && g) api.releaseStaleRide(g).then(() => get().refresh(), () => undefined).catch(report);
      return;
    }
    if (Date.now() - last.t < 30 * 60_000) return;
    get().endRide(last.t, { review: a.source === 'auto' });
  }

  async function bootOnce() {
    await bootSteps();
    if (get().phase === 'ready') closeStaleRide();
  }

  async function bootSteps() {
    if (!live) return;
    const db = supabase!;
    // 1. Open at once on what this phone already knows, without the network.
    let meId = storedUserId();
    const restore = (id: string) => {
      const saved = readLocalValue<ActiveRide>('active');
      set({ meId: id, active: saved && saved.startedBy === id ? saved : null });
      return openSnapshot(id);
    };
    let opened = meId ? restore(meId) : false;

    // 2. Confirm the session. A dropped network is not a sign-out: if the
    //    session is still saved on the phone, keep the rider signed in.
    let user: { id: string } | null = null;
    try {
      const { data } = await db.auth.getSession();
      user = data.session?.user ?? null;
    } catch (e) {
      report(e);
    }
    if (!user) {
      meId = storedUserId();
      if (!meId) { set({ phase: 'welcome' }); return; }
      // Signed in, but the server cannot be reached to confirm it. Queries now
      // would run signed out and look like "no bike", so stay on the saved copy;
      // the next refresh (app back in front) loads fresh data.
      if (opened) return;
      const cached = readLocalValue<{ id: string }>('group');
      set(cached ? { groupId: cached.id, phase: 'ready' } : { phase: 'needsBike' });
      return;
    } else if (user.id !== meId) {
      meId = user.id;
      opened = restore(meId);
    }

    // 3. Load fresh data. On failure the saved copy (or the last bike) stays.
    try {
      const { data: rows, error } = await db.from('group_members').select('group_id, joined_at').eq('user_id', meId!).order('joined_at');
      if (error) throw error;
      const mine = (rows ?? []).map((r) => r.group_id as string);
      // The bike picked last time stays current; otherwise the first one joined.
      const saved = readLocalValue<{ id: string }>('group')?.id;
      const groupId = saved && mine.includes(saved) ? saved : mine[0];
      if (!groupId) { writeLocal('snapshot', null); set({ phase: 'needsBike', bikes: [] }); return; }
      await enterGroup(groupId);
      get().loadBikes().catch(report);
    } catch (e) {
      report(e);
      if (opened) return;
      const cached = readLocalValue<{ id: string }>('group');
      if (cached) { set({ groupId: cached.id, phase: 'ready' }); return; }
      set({ phase: 'needsBike' });
    }
  }

  // seq comes from the fix's own time (tenths of a second from the ride's start), not its
  // place in the list: after Android restarts the app, the restored copy of the
  // ride can be a few fixes behind the server, and index-based numbers then
  // clashed with stored ones, so new points were silently dropped.
  const toUpload = (route: GpsPoint[], from: number, base?: number): UploadablePoint[] =>
    route.slice(from).map((p) => ({ seq: seqOf(p.t, base), lat: p.lat, lng: p.lng, accuracy: p.accuracy, speed: p.speed, t: p.t }));

  return {
    mode: live ? 'live' : 'preview',
    phase: live ? 'booting' : 'ready',
    groupId: live ? null : 'preview',
    bikes: live ? [] : [{ id: 'preview', name: sampleBike.name, plate: sampleBike.plate }, { id: 'preview-2', name: 'Activa', plate: 'DL 3S AB 1234' }],
    switching: false,
    meId: live ? '' : sampleMembers[0].id,
    members: live ? [placeholderMember('', 'You'), { id: PENDING_PARTNER, name: 'Partner', initial: '+' }] : sampleMembers,
    hasPartner: !live,
    bike: live ? { name: 'Your bike', plate: '' } : sampleBike,
    ownerId: live ? '' : sampleMembers[0].id,
    activity: [],
    service: { intervalKm: 3000, lastAt: live ? Date.now() : Date.now() - 41 * 86_400_000 },
    inviteCode: live ? '' : 'PLSR-7K2Q',
    settings: { kmPerLitre: 35, lowFuelKm: 6, tankCapacityL: 15, autoDetect: device.autoDetect, startSpeedKmh: device.startSpeedKmh },
    permissionsAsked: live ? device.permissionsAsked : true,
    purchases: seed.purchases,
    rides: seed.rides,
    payments: [],
    ...extras,
    trackingGap: null,
    active: null,
    unseenRideIds: live ? [] : ['r-today-1'],
    pendingEnds: live ? readLocalValue<PendingEnd[]>('pendingEnds') ?? [] : [],
    toReview: readLocalValue<string[]>('toReview') ?? [],

    // The screen and the background location task may both ask to load at
    // launch; they share one run instead of loading everything twice.
    boot: () => (bootRun ??= bootOnce().finally(() => { bootRun = null; })),

    deleteAccount: async () => {
      if (!live) throw new ApiError('PREVIEW', 'Accounts exist only in the real app.');
      const db = supabase!;
      const { groupId, meId, members, active } = get();
      if (active && active.startedBy === meId) throw new ApiError('RIDE_ACTIVE', 'End your ride first, then delete the account.');
      // Your own photo and private document files first (best effort; the server forgets them either way).
      if (groupId) {
        const files: string[] = [];
        const photo = members.find((m) => m.id === meId)?.photo;
        if (photo) files.push(photo);
        const own = await db.storage.from(BUCKET).list(`${groupId}/private/${meId}`);
        own.data?.forEach((f) => files.push(`${groupId}/private/${meId}/${f.name}`));
        if (files.length) await db.storage.from(BUCKET).remove(files).catch(() => undefined);
      }
      await api.deleteMyAccount();
      if (channel) { db.removeChannel(channel); channel = null; }
      await db.auth.signOut({ scope: 'local' }).catch(() => undefined);
      for (const k of DEVICE_KEYS) writeLocal(k, null);
      useTrips.getState().clear();
      useAppLock.setState({ enabled: false, locked: false });
      set({
        phase: 'welcome', groupId: null, bikes: [], meId: '', hasPartner: false, ownerId: '', inviteCode: '', activity: [],
        members: [placeholderMember('', 'You'), { id: PENDING_PARTNER, name: 'Partner', initial: '+' }],
        bike: { name: 'Your bike', plate: '' }, purchases: [], rides: [], payments: [], expenses: [], odometer: [], places: [],
        parking: null, documents: [], active: null, unseenRideIds: [], pendingEnds: [], toReview: [], trackingGap: null,
      });
    },

    signUp: async (name) => {
      const db = supabase!;
      const clean = name.trim().slice(0, 40);
      const { data, error } = await db.auth.signInAnonymously({ options: { data: { display_name: clean } } });
      if (error || !data.user) throw new ApiError('AUTH', 'Could not sign in. Check your internet and try again.');
      await api.setDisplayName(clean).catch(() => undefined);
      set({ meId: data.user.id, members: [placeholderMember(data.user.id, clean), get().members[1]], phase: 'needsBike' });
    },

    createBike: async (name, plate) => {
      if (get().active?.startedBy === get().meId) throw new ApiError('RIDE_ACTIVE', 'End your ride first, then add a bike.');
      const bike = await api.createBike(name.trim(), plate?.trim() || undefined);
      await enterGroup(bike.id);
      get().loadBikes().catch(report);
    },

    joinBike: async (code) => {
      if (get().active?.startedBy === get().meId) throw new ApiError('RIDE_ACTIVE', 'End your ride first, then join a bike.');
      const bike = await api.joinBike(code.trim().toUpperCase());
      await enterGroup(bike.id);
      get().loadBikes().catch(report);
    },

    loadBikes: async () => {
      if (!live) return;
      const db = supabase!;
      const { data: rows, error } = await db.from('group_members').select('group_id, joined_at').eq('user_id', get().meId).order('joined_at');
      if (error) throw new Error(error.message);
      const ids = (rows ?? []).map((r) => r.group_id as string);
      if (!ids.length) { set({ bikes: [] }); return; }
      const { data: groups, error: e2 } = await db.from('bike_groups').select('id, bike_name, plate').in('id', ids);
      if (e2) throw new Error(e2.message);
      const bikes = ids.map((id) => groups?.find((g) => g.id === id)).filter(Boolean)
        .map((g) => ({ id: g!.id as string, name: g!.bike_name as string, plate: (g!.plate as string | null) ?? '' }));
      set({ bikes });
      saveSnapshot();
    },

    switchBike: async (groupId) => {
      const { groupId: current, active, meId } = get();
      if (groupId === current) return;
      if (!live) return;
      if (active && active.startedBy === meId) throw new ApiError('RIDE_ACTIVE', 'End your ride first, then switch bikes.');
      if (get().pendingEnds.length) await get().retryPending().catch(report);
      const prev = current;
      set({ switching: true });
      try {
        await enterGroup(groupId);
      } catch (e) {
        // Could not load it (no network): stay on the bike you had.
        if (prev) writeLocal('group', { id: prev });
        throw e;
      } finally {
        set({ switching: false });
      }
    },

    moveRide: async (rideId, groupId) => {
      if (!live) throw new ApiError('PREVIEW', 'Moving rides works in the real app.');
      if (isOffline(rideId)) throw new ApiError('OFFLINE', 'This ride is still saving. Try again when you are online.');
      await api.moveRide(rideId, groupId);
      await get().refresh();
    },

    setPhoto: async (file) => {
      const { groupId, meId, members } = get();
      let photo: string | undefined;
      if (!live) {
        photo = file?.uri;
      } else if (file) {
        if (!groupId) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        const path = newPath(groupId, 'avatars', file.type, meId);
        await uploadFile(path, file);
        await api.setAvatar(path);
        photo = path;
      } else {
        await api.setAvatar(null);
      }
      set({ members: [{ ...members[0], photo }, members[1]] });
    },

    refresh: async () => {
      const g = get().groupId;
      if (!live || !g) return;
      // Opened offline: the first load that works also starts the live sync.
      if (!channel) { await enterGroup(g); return; }
      await loadGroup(g);
    },

    setPermissionsAsked: () => {
      set({ permissionsAsked: true });
      writeLocal('device', { autoDetect: get().settings.autoDetect, startSpeedKmh: get().settings.startSpeedKmh, permissionsAsked: true, v: 2 });
    },

    startRide: async (opts = {}) => {
      const { active, members, meId, groupId } = get();
      const together = !!opts.together;
      const source = opts.source ?? 'manual';
      if (active) {
        const names = active.riderIds.map((id) => (id === meId ? 'You' : members.find((m) => m.id === id)?.name ?? 'Someone'));
        return { ok: false, reason: `${names.join(' and ')} ${names.length > 1 || names[0] === 'You' ? 'are' : 'is'} riding` };
      }
      const seedRoute = opts.points ?? [];
      const distanceM = seedRoute.reduce((s, p, i) => (i ? s + haversineM(seedRoute[i - 1], p) : 0), 0);
      const base = { route: seedRoute, distanceM, lastAccuracy: seedRoute.at(-1)?.accuracy ?? null, rejected: 0, badStreak: 0, uploaded: 0 };
      if (!live) {
        const riderIds = together ? [meId, members[1].id] : [meId];
        set({ active: { id: `ride-${Date.now()}`, riderIds, startedBy: meId, startedAt: seedRoute[0]?.t ?? Date.now(), source, ...base } });
        return { ok: true };
      }
      if (!groupId) return { ok: false, reason: 'Set up your bike first' };
      try {
        const r = await api.startRide(groupId, together, source);
        set({ active: { id: r.id, riderIds: r.rider_ids, startedBy: r.started_by, startedAt: Math.min(Date.parse(r.started_at), seedRoute[0]?.t ?? Infinity), source, ...base, seqBase: seqBaseFor(r.started_at) } });
        persistActive();
        get().flushPoints().catch(report);
        return { ok: true };
      } catch (e) {
        if (e instanceof ApiError && e.code === 'BIKE_BUSY') {
          // A ride left open by a phone that died (no GPS for 30 min) frees the
          // bike on its own here, instead of blocking every new ride.
          const busy = await api.releaseStaleRide(groupId).then(() => true, () => false);
          await get().refresh().catch(report);
          if (busy && !get().active) return get().startRide(opts);
          return { ok: false, reason: e.message };
        }
        if (e instanceof ApiError && e.code !== 'UNKNOWN') return { ok: false, reason: e.message };
        // No network: record the ride on the phone and save it once online.
        const riderIds = together && members[1].id !== PENDING_PARTNER ? [meId, members[1].id] : [meId];
        set({ active: { id: `${OFFLINE_PREFIX}${Date.now()}`, riderIds, startedBy: meId, startedAt: seedRoute[0]?.t ?? Date.now(), source, ...base } });
        persistActive();
        return { ok: true };
      }
    },

    setTogether: (together) => {
      const { active, meId, members } = get();
      if (!active) return;
      const lead = active.startedBy ?? meId;
      const other = members.find((m) => m.id !== lead)!.id;
      if (together && other === PENDING_PARTNER) return;
      set({ active: { ...active, riderIds: together ? [lead, other] : [lead] } });
      persistActive();
      if (live && !isOffline(active.id)) api.setRideTogether(active.id, together).catch((e) => { report(e); get().refresh().catch(report); });
    },

    joinPartnerRide: async () => {
      const a = get().active;
      if (!a || !live) return;
      await api.setRideTogether(a.id, true);
      await get().refresh();
    },

    releaseStaleRide: async () => {
      const g = get().groupId;
      if (!live || !g) return null;
      try {
        await api.releaseStaleRide(g);
        await get().refresh();
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : 'Could not release the ride';
      }
    },

    addPoint: (p) => {
      const a = get().active;
      if (!a || a.startedBy !== get().meId) return; // never collect location outside your own active ride
      const last = a.route[a.route.length - 1] ?? null;
      const reason = rejectReason(last, p);
      if (reason) {
        const bad = reason === 'inaccurate' || reason === 'jump';
        set({ active: { ...a, rejected: a.rejected + (bad ? 1 : 0), badStreak: bad ? a.badStreak + 1 : 0 } });
        return;
      }
      const next = { ...a, route: [...a.route, p], distanceM: a.distanceM + (last ? haversineM(last, p) : 0), lastAccuracy: p.accuracy ?? null, badStreak: 0 };
      set({ active: next });
      if (p.t - lastPersist >= PERSIST_EVERY_MS) { lastPersist = p.t; persistActive(); }
      if (live && next.route.length - next.uploaded >= uploadEvery.points) get().flushPoints().catch(report);
    },

    flushPoints: async () => {
      const a = get().active;
      if (!live || !a || a.startedBy !== get().meId || uploading || isOffline(a.id)) return;
      const batch = toUpload(a.route, a.uploaded, a.seqBase).slice(0, POINT_BATCH);
      if (!batch.length) return;
      uploading = true;
      try {
        await api.addRidePoints(a.id, batch);
        const cur = get().active;
        if (cur && cur.id === a.id) set({ active: { ...cur, uploaded: a.uploaded + batch.length } });
      } finally {
        uploading = false;
      }
    },

    endRide: (endedAt, opts) => {
      const { active, settings, rides, meId } = get();
      if (!active || active.startedBy !== meId) return null;
      const end = endedAt ?? Date.now();
      // An auto-stop ends the ride when the bike first slowed down, not 4 minutes
      // later. GPS points from that wait (a parked phone drifting, walking
      // indoors) are dropped, so they add neither distance nor time.
      const route = active.route.filter((p) => p.t <= end);
      // Drop only the tail's length: the running total also covers points a restart no longer holds in memory.
      const tail = active.route.slice(Math.max(0, route.length - 1));
      const distanceKm = route.length === active.route.length ? active.distanceM / 1000 : Math.max(0, active.distanceM / 1000 - routeDistanceKm(tail));
      const ride: CompletedRide = {
        id: active.id, riderIds: active.riderIds, startedAt: active.startedAt, endedAt: end,
        distanceKm, kmPerLitre: settings.kmPerLitre, source: active.source, route,
      };
      const groupId = get().groupId;
      const pending: PendingEnd = {
        rideId: active.id, distanceKm: ride.distanceKm, endedAt: end, points: isOffline(active.id) ? [] : toUpload(route, active.uploaded, active.seqBase),
        offline: isOffline(active.id) && groupId ? { groupId, startedAt: active.startedAt, riderIds: active.riderIds } : undefined,
      };
      const toReview = opts?.review ? [...get().toReview, ride.id] : get().toReview;
      set({ active: null, rides: [...rides, ride], pendingEnds: live ? [...get().pendingEnds, pending] : [], toReview });
      writeLocal('toReview', toReview.length ? toReview : null);
      persistActive();
      if (live) { persistPending(); get().retryPending().catch(report); }
      // The ride's last fix is where the bike now stands. Best effort: a miss here must never block the ride.
      const last = route[route.length - 1];
      if (last) get().setParking(last.lat, last.lng).catch(() => {});
      return ride;
    },

    resolveReview: (id) => {
      const toReview = get().toReview.filter((x) => x !== id);
      set({ toReview });
      writeLocal('toReview', toReview.length ? toReview : null);
    },

    retryPending: () => {
      if (!live) return Promise.resolve();
      // One run at a time: two runs could save an offline ride twice.
      retrying ??= (async () => {
        try {
          for (const p of [...get().pendingEnds]) {
            try {
              if (p.offline) {
                await api.addPastRide(p.offline.groupId, {
                  startedAt: p.offline.startedAt, endedAt: p.endedAt, distanceKm: Math.round(p.distanceKm * 1000) / 1000,
                  riderIds: p.offline.riderIds, note: 'Recorded without network',
                });
                // The server list now holds it under its real id.
                set({ rides: get().rides.filter((r) => r.id !== p.rideId) });
              } else {
                // Long rides are sent in pieces the server accepts.
                for (let i = 0; i < p.points.length; i += POINT_BATCH) {
                  await api.addRidePoints(p.rideId, p.points.slice(i, i + POINT_BATCH)).catch((e) => {
                    if (!(e instanceof ApiError) || e.code === 'OFFLINE' || e.code === 'UNKNOWN') throw e; // network: try later
                  });
                }
                await api.endRide(p.rideId, Math.round(p.distanceKm * 1000) / 1000, new Date(p.endedAt));
              }
            } catch (e) {
              report(e);
              // Network trouble: keep it and try again later. A real rejection is dropped.
              if (!(e instanceof ApiError) || e.code === 'UNKNOWN' || e.code === 'OFFLINE') continue;
            }
            set({ pendingEnds: get().pendingEnds.filter((x) => x.rideId !== p.rideId) });
            persistPending();
          }
          await get().refresh().catch(report);
        } finally {
          retrying = null;
        }
      })();
      return retrying;
    },

    updateRide: (id, patch) => {
      set({ rides: get().rides.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
      if (live && isOffline(id)) {
        // Not on the server yet: change what will be saved.
        if (patch.riderIds) {
          set({ pendingEnds: get().pendingEnds.map((p) => (p.rideId === id && p.offline ? { ...p, offline: { ...p.offline, riderIds: patch.riderIds! } } : p)) });
          persistPending();
        }
        return;
      }
      if (live && patch.riderIds) api.setRideTogether(id, patch.riderIds.length > 1).catch((e) => { report(e); get().refresh().catch(report); });
    },

    notTheBike: (id, kind) => {
      const r = get().rides.find((x) => x.id === id);
      if (!r) return;
      useTrips.getState().add({ id, kind, startedAt: r.startedAt, endedAt: r.endedAt, distanceKm: r.distanceKm, from: r.from, to: r.to });
      get().resolveReview(id);
      get().deleteRide(id, `Not the bike: ${tripKind(kind).label.toLowerCase()} trip`, {
        label: `Moved to other trips · ${tripKind(kind).label}`,
        onUndo: () => useTrips.getState().remove(id),
      });
    },

    setPurpose: async (id, purpose) => {
      const before = get().rides.find((r) => r.id === id)?.purpose;
      set({ rides: get().rides.map((r) => (r.id === id ? { ...r, purpose: purpose ?? undefined } : r)) });
      if (!live || isOffline(id)) return;
      try { await api.setRidePurpose(id, purpose); } catch (e) {
        set({ rides: get().rides.map((r) => (r.id === id ? { ...r, purpose: before } : r)) });
        throw e;
      }
    },

    setGuest: async (id, name) => {
      if (live) { await api.setRideGuest(id, name); await get().refresh(); return; }
      set({ rides: get().rides.map((r) => (r.id === id ? { ...r, guest: name ? { name: name.trim() } : undefined } : r)) });
    },

    setGuestPaid: async (id, paid) => {
      set({ rides: get().rides.map((r) => (r.id === id && r.guest ? { ...r, guest: { ...r.guest, paidAt: paid ? Date.now() : undefined } } : r)) });
      if (live) { try { await api.setGuestPaid(id, paid); } finally { get().refresh().catch(report); } }
    },

    mergeRides: async (a, b) => {
      if (live) { await api.mergeRides(a, b); await get().refresh(); return; }
      const [x, y] = [get().rides.find((r) => r.id === a), get().rides.find((r) => r.id === b)].sort((p, q) => (p?.startedAt ?? 0) - (q?.startedAt ?? 0));
      if (!x || !y) throw new ApiError('RIDE_NOT_FOUND', 'That ride no longer exists.');
      const merged = { ...x, endedAt: y.endedAt, distanceKm: x.distanceKm + y.distanceKm, to: y.to, route: x.route && y.route ? [...x.route, ...y.route] : undefined };
      set({ rides: get().rides.filter((r) => r.id !== y.id).map((r) => (r.id === x.id ? merged : r)) });
    },

    deleteRide: (id, reason, opts) => {
      const ride = get().rides.find((r) => r.id === id);
      const pend = get().pendingEnds.find((p) => p.rideId === id);
      hiddenIds.add(id);
      set({ rides: get().rides.filter((r) => r.id !== id), pendingEnds: get().pendingEnds.filter((p) => p.rideId !== id) });
      if (live) persistPending();
      useUndo.getState().push(opts?.label ?? 'Ride deleted', () => {
        if (live && isOffline(id)) {
          hiddenIds.delete(id); // never reached the server: dropping it here is enough
        } else if (live) {
          api.discardRide(id, reason ?? 'Not on the bike')
            .catch(report)
            .finally(() => { hiddenIds.delete(id); get().refresh().catch(report); });
        } else {
          hiddenIds.delete(id);
          if (ride) logLocal('ride_deleted', id, rideSnapshot(ride), null, reason ?? 'Not on the bike');
        }
      }, () => {
        hiddenIds.delete(id);
        opts?.onUndo?.();
        if (ride && !get().rides.some((r) => r.id === id)) set({ rides: [...get().rides, ride].sort((a, b) => a.startedAt - b.startedAt) });
        if (pend && !get().pendingEnds.some((p) => p.rideId === id)) { set({ pendingEnds: [...get().pendingEnds, pend] }); if (live) { persistPending(); get().retryPending().catch(report); } }
      });
    },

    addPastRide: async (r, groupId) => {
      const g = groupId ?? get().groupId;
      if (live) {
        if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        await api.addPastRide(g, r);
        if (g === get().groupId) await get().refresh();
        return;
      }
      const clash = get().rides.some((x) => x.startedAt < r.endedAt && r.startedAt < x.endedAt);
      if (clash) throw new ApiError('RIDE_OVERLAP', 'The bike already has a ride at that time.');
      const ride: CompletedRide = { id: `r-entered-${Date.now()}`, ...r, kmPerLitre: get().settings.kmPerLitre, source: 'entered', startedBy: get().meId };
      set({ rides: [...get().rides, ride] });
      logLocal('ride_added', ride.id, null, rideSnapshot(ride), null);
    },

    editRide: async (id, reason, patch) => {
      if (live) {
        await api.editRide(id, reason, patch);
        await get().refresh();
        return;
      }
      const old = get().rides.find((r) => r.id === id);
      if (!old) throw new ApiError('RIDE_NOT_FOUND', 'That ride no longer exists.');
      const next = { ...old, ...patch };
      const clash = get().rides.some((x) => x.id !== id && x.startedAt < next.endedAt && next.startedAt < x.endedAt);
      if (clash) throw new ApiError('RIDE_OVERLAP', 'The bike already has a ride at that time.');
      set({ rides: get().rides.map((r) => (r.id === id ? next : r)) });
      const [b, a] = diff(rideSnapshot(old), rideSnapshot(next));
      if (Object.keys(a).length) logLocal('ride_edited', id, b, a, reason);
    },

    editPurchase: async (id, reason, p) => {
      if (live) {
        // Send the time only when it really changed: the server refuses times over
        // 90 days old, which used to block fixing who paid on an older refill.
        const was = get().purchases.find((x) => x.id === id);
        const sameTime = !!was && Math.abs(was.at - p.at) < 60_000;
        await api.editFuelPurchase(id, reason, { ...p, at: sameTime ? undefined : p.at });
        await get().refresh();
        return;
      }
      const old = get().purchases.find((x) => x.id === id);
      if (!old) throw new ApiError('NOT_FOUND', 'That entry no longer exists.');
      const next = { ...old, ...p };
      set({ purchases: get().purchases.map((x) => (x.id === id ? next : x)) });
      const [b, a] = diff(fuelSnapshot(old), fuelSnapshot(next));
      if (Object.keys(a).length) logLocal('fuel_edited', id, b, a, reason);
    },

    voidPurchase: async (id, reason) => {
      const old = get().purchases.find((x) => x.id === id);
      hiddenIds.add(id);
      set({ purchases: get().purchases.filter((x) => x.id !== id) });
      useUndo.getState().push('Refill deleted', () => {
        if (live) {
          api.voidFuelPurchase(id, reason)
            .catch(report)
            .finally(() => { hiddenIds.delete(id); get().refresh().catch(report); });
        } else {
          hiddenIds.delete(id);
          if (old) logLocal('fuel_deleted', id, fuelSnapshot(old), null, reason);
        }
      }, () => {
        hiddenIds.delete(id);
        if (old && !get().purchases.some((x) => x.id === id)) set({ purchases: [...get().purchases, old].sort((a, b) => a.at - b.at) });
      });
    },

    removeMember: async (userId) => {
      const g = get().groupId;
      if (live) {
        if (!g) return;
        await api.removeMember(g, userId);
        await get().refresh();
        return;
      }
      throw new ApiError('PREVIEW', 'Removing a rider works in the app with a real bike, not in this preview.');
    },

    newInviteCode: async () => {
      const g = get().groupId;
      if (live) {
        if (!g) return;
        const b = await api.newInviteCode(g);
        set({ inviteCode: b.invite_code });
        return;
      }
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const code = Array.from({ length: 8 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
      set({ inviteCode: `${code.slice(0, 4)}-${code.slice(4)}` });
      logLocal('code_changed', null, null, null, null);
    },

    loadActivity: async () => {
      const g = get().groupId;
      if (live && g) set({ activity: await api.activity(g) });
    },

    addPurchase: async (p) => {
      const g = get().groupId;
      if (!live) { set({ purchases: [...get().purchases, { ...p, createdBy: get().meId }] }); logLocal('fuel_added', p.id, null, fuelSnapshot(p), null); return p.id; }
      if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
      const saved = await api.addFuelPurchase(g, { litres: p.litres, amount: p.amount, paidBy: p.paidBy, contributions: p.contributions, station: p.station, fullTank: p.fullTank, at: p.at ? new Date(p.at) : undefined });
      await get().refresh();
      return saved.id;
    },

    recordPayment: (p) => {
      const g = get().groupId;
      const optimistic = { ...p, id: `pay-${Date.now()}`, at: Date.now() };
      set({ payments: [...get().payments, optimistic] });
      if (live && g) api.recordPayment(g, p.from, p.to, p.amount).then(() => get().refresh()).catch((e) => { report(e); get().refresh().catch(report); });
    },

    setService: async (patch) => {
      const prev = get().service;
      set({ service: { intervalKm: patch.intervalKm ?? prev.intervalKm, lastAt: patch.serviced ? Date.now() : prev.lastAt } });
      const g = get().groupId;
      if (!live || !g) return;
      try {
        await api.setService(g, patch);
      } catch (e) {
        set({ service: prev });
        throw e;
      }
    },

    updateSettings: (patch) => {
      const settings = { ...get().settings, ...patch };
      set({ settings });
      writeLocal('device', { autoDetect: settings.autoDetect, startSpeedKmh: settings.startSpeedKmh, permissionsAsked: get().permissionsAsked, v: 2 });
      const g = get().groupId;
      if (live && g && (patch.kmPerLitre !== undefined || patch.tankCapacityL !== undefined || patch.lowFuelKm !== undefined)) {
        api.updateBike(g, { kmPerLitre: patch.kmPerLitre, tankCapacityL: patch.tankCapacityL, lowFuelKm: patch.lowFuelKm }).catch((e) => { report(e); get().refresh().catch(report); });
      }
    },

    updateBikeInfo: async (name, plate) => {
      const g = get().groupId;
      const bike = { name: name.trim().slice(0, 40) || get().bike.name, plate: plate.trim().toUpperCase().slice(0, 20) };
      if (live && g) await api.updateBike(g, { bikeName: bike.name, plate: bike.plate });
      set({ bike, bikes: get().bikes.map((b) => (b.id === g ? { ...b, ...bike } : b)) });
    },

    markSeen: () => {
      const seen = new Set(readLocalValue<string[]>('seenRides') ?? []);
      for (const id of get().unseenRideIds) seen.add(id);
      writeLocal('seenRides', [...seen].slice(-500));
      set({ unseenRideIds: [] });
    },

    dismissGap: () => set({ trackingGap: null }),

    approveRide: async (id) => {
      if (live) { await api.approveRide(id); await get().refresh(); return; }
      const r = get().rides.find((x) => x.id === id);
      set({ rides: get().rides.map((x) => (x.id === id ? { ...x, pendingFor: undefined, flag: x.flag?.by === get().meId ? undefined : x.flag } : x)) });
      if (r) logLocal('ride_approved', id, null, rideSnapshot(r), null);
    },

    flagRide: async (id, reason) => {
      if (live) { await api.flagRide(id, reason); await get().refresh(); return; }
      const r = get().rides.find((x) => x.id === id);
      set({ rides: get().rides.map((x) => (x.id === id ? { ...x, flag: { by: get().meId, reason, at: Date.now() } } : x)) });
      if (r) logLocal('ride_flagged', id, null, rideSnapshot(r), reason);
    },

    clearFlag: async (id) => {
      if (live) { await api.clearFlag(id); await get().refresh(); return; }
      const r = get().rides.find((x) => x.id === id);
      set({ rides: get().rides.map((x) => (x.id === id ? { ...x, flag: undefined } : x)) });
      if (r) logLocal('flag_cleared', id, null, { started_at: new Date(r.startedAt).toISOString() }, null);
    },

    autoJoin: async (points) => {
      const g = get().groupId;
      if (!live || !g) return false;
      try {
        await api.autoJoinRide(g, points);
        await get().refresh();
        return true;
      } catch {
        return false;
      }
    },

    addExpense: async (e) => {
      const g = get().groupId;
      if (live) {
        if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        await api.addExpense(g, e);
        await get().refresh();
        return;
      }
      const x: Expense = { id: `e-${Date.now()}`, at: e.at ?? Date.now(), category: e.category, amount: e.amount, paidBy: e.paidBy, split: e.split, note: e.note, createdBy: get().meId };
      set({ expenses: [...get().expenses, x] });
      logLocal('expense_added', x.id, null, expenseSnapshot(x), null);
    },

    editExpense: async (id, reason, e) => {
      if (live) { await api.editExpense(id, reason, e); await get().refresh(); return; }
      const old = get().expenses.find((x) => x.id === id);
      if (!old) throw new ApiError('NOT_FOUND', 'That entry no longer exists.');
      const next: Expense = { ...old, ...e, at: e.at ?? old.at };
      set({ expenses: get().expenses.map((x) => (x.id === id ? next : x)) });
      const [b, a] = diff(expenseSnapshot(old), expenseSnapshot(next));
      if (Object.keys(a).length) logLocal('expense_edited', id, b, a, reason);
    },

    voidExpense: async (id, reason) => {
      if (live) { await api.voidExpense(id, reason); await get().refresh(); return; }
      const old = get().expenses.find((x) => x.id === id);
      set({ expenses: get().expenses.filter((x) => x.id !== id) });
      if (old) logLocal('expense_deleted', id, expenseSnapshot(old), null, reason);
    },

    addOdometer: async (km, note) => {
      const g = get().groupId;
      if (live) {
        if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        await api.addOdometer(g, km, note);
        await get().refresh();
        return;
      }
      const prev = [...get().odometer].sort((a, b) => b.at - a.at)[0];
      if (prev && (km < prev.km || km > prev.km + 20000)) throw new ApiError('BAD_READING', 'The odometer can only go up. Check the number.');
      set({ odometer: [...get().odometer, { id: `o-${Date.now()}`, at: Date.now(), km, note, createdBy: get().meId }] });
      logLocal('odometer_added', null, null, { reading_km: km, previous_km: prev?.km ?? null }, null);
    },

    voidOdometer: async (id, reason) => {
      if (live) { await api.voidOdometer(id, reason); await get().refresh(); return; }
      const old = get().odometer.find((x) => x.id === id);
      set({ odometer: get().odometer.filter((x) => x.id !== id) });
      if (old) logLocal('odometer_deleted', null, { reading_km: old.km, at: new Date(old.at).toISOString() }, null, reason);
    },

    savePlace: async (name, lat, lng, radiusM = 150) => {
      const g = get().groupId;
      if (live) {
        if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        await api.savePlace(g, name, lat, lng, radiusM);
        await get().refresh();
        return;
      }
      const others = get().places.filter((x) => x.name.toLowerCase() !== name.toLowerCase());
      set({ places: [...others, { id: `pl-${Date.now()}`, name, lat, lng, radiusM }].sort((a, b) => a.name.localeCompare(b.name)) });
    },

    setParking: async (lat, lng, note) => {
      const g = get().groupId;
      const old = get().parking;
      const near = !!old && Math.abs(old.lat - lat) < 0.0005 && Math.abs(old.lng - lng) < 0.0005;
      const clean = note === undefined ? (near ? old?.note : undefined) : note.trim().slice(0, 60) || undefined;
      set({ parking: { lat, lng, note: clean, by: get().meId, at: Date.now() } });
      if (live) {
        if (!g) return;
        try {
          const row = await api.setParking(g, lat, lng, note);
          set({ parking: parkingOf(row) });
        } catch (e) {
          set({ parking: old });
          throw e;
        }
      }
    },

    deletePlace: async (id) => {
      if (live) { await api.deletePlace(id); await get().refresh(); return; }
      set({ places: get().places.filter((x) => x.id !== id) });
    },

    attachBill: async (purchaseId, file) => {
      const g = get().groupId;
      if (live) {
        if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        const path = newPath(g, 'bills', file.type, purchaseId.slice(0, 8));
        await uploadFile(path, file);
        await api.setFuelBill(purchaseId, path);
        await get().refresh();
        return;
      }
      const p = get().purchases.find((x) => x.id === purchaseId);
      set({ purchases: get().purchases.map((x) => (x.id === purchaseId ? { ...x, billPath: file.uri } : x)) });
      if (p) logLocal('bill_added', purchaseId, null, { amount: p.amount, at: new Date(p.at).toISOString() }, null);
    },

    loadDocuments: async () => {
      const g = get().groupId;
      if (!live || !g) return;
      const { data, error } = await supabase!.from('documents').select('*').eq('group_id', g).order('updated_at');
      if (error) throw new ApiError('UNKNOWN', 'Could not load documents.');
      set({ documents: ((data ?? []) as DbDocument[]).map(toDoc) });
    },

    saveDocument: async (d) => {
      const g = get().groupId;
      if (live) {
        if (!g) throw new ApiError('NOT_MEMBER', 'Set up your bike first.');
        let filePath: string | undefined;
        if (d.file) {
          filePath = newPath(g, d.private ? { privateFor: get().meId } : 'docs', d.file.type, d.kind);
          await uploadFile(filePath, d.file);
        }
        await api.saveDocument(g, { id: d.id, kind: d.kind, title: d.title, number: d.number, expiresOn: d.expiresOn ?? null, private: d.private, filePath, fileType: d.file?.type });
        await get().loadDocuments();
        return;
      }
      const old = d.id ? get().documents.find((x) => x.id === d.id) : undefined;
      const doc: BikeDoc = {
        id: d.id ?? `d-${Date.now()}`, kind: d.kind, title: d.title, number: d.number, expiresOn: d.expiresOn, private: d.private,
        filePath: d.file?.uri ?? old?.filePath, fileType: d.file?.type ?? old?.fileType, updatedAt: Date.now(),
      };
      set({ documents: old ? get().documents.map((x) => (x.id === doc.id ? doc : x)) : [...get().documents, doc] });
      if (!doc.private) logLocal('document_saved', doc.id, null, { title: doc.title, kind: doc.kind }, null);
    },

    deleteDocument: async (id) => {
      if (live) { await api.deleteDocument(id); await get().loadDocuments(); return; }
      const old = get().documents.find((x) => x.id === id);
      set({ documents: get().documents.filter((x) => x.id !== id) });
      if (old && !old.private) logLocal('document_deleted', id, { title: old.title, kind: old.kind }, null, null);
    },
  };
});

/** Listeners run after every server reload (used by notifications). */
const afterLoad = new Set<() => void>();
export const onBikeLoaded = (f: () => void) => { afterLoad.add(f); return () => { afterLoad.delete(f); }; };

const toDoc = (d: DbDocument): BikeDoc => ({
  id: d.id, kind: d.kind, title: d.title, number: d.number ?? undefined, expiresOn: d.expires_on ?? undefined,
  private: d.owner_id !== null, filePath: d.file_path ?? undefined, fileType: d.file_type ?? undefined, updatedAt: Date.parse(d.updated_at),
});
const expenseSnapshot = (e: Expense) => ({
  category: e.category, amount: Math.round(e.amount * 100) / 100, paid_by: e.paidBy, split: e.split, note: e.note ?? null, at: new Date(e.at).toISOString(),
});

const rideSnapshot = (r: CompletedRide) => ({
  distance_km: Math.round(r.distanceKm * 1000) / 1000, rider_ids: r.riderIds,
  started_at: new Date(r.startedAt).toISOString(), ended_at: new Date(r.endedAt).toISOString(), note: r.note ?? null,
});
const fuelSnapshot = (p: Pick<FuelPurchase, 'litres' | 'amount' | 'paidBy' | 'contributions' | 'station' | 'fullTank' | 'at'>) => ({
  litres: Math.round(p.litres * 1000) / 1000, amount: Math.round(p.amount * 100) / 100, paid_by: p.paidBy,
  station: p.station ?? null, full_tank: !!p.fullTank, at: new Date(p.at).toISOString(),
  split: p.contributions.map((c) => ({ user_id: c.userId, amount: Math.round(c.amount * 100) / 100 })),
});
function diff(before: Record<string, unknown>, after: Record<string, unknown>): [Record<string, unknown>, Record<string, unknown>] {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) { b[k] = before[k]; a[k] = after[k]; }
  }
  return [b, a];
}

export function ledgerOf(purchases: FuelPurchase[], rides: CompletedRide[]): LedgerEvent[] {
  const consumptions: FuelConsumption[] = rides.map((r) => ({
    kind: 'consumption', id: `c-${r.id}`, rideId: r.id, at: r.endedAt, riderIds: r.riderIds, distanceKm: r.distanceKm, kmPerLitre: r.kmPerLitre,
  }));
  return [...purchases, ...consumptions];
}

export const inventoryOf = (s: Pick<State, 'purchases' | 'rides'>) => replayLedger(ledgerOf(s.purchases, s.rides));

/** Settlement including payments already made between the two riders. */
export function settlementOf(s: Pick<State, 'purchases' | 'rides' | 'members' | 'payments'> & { expenses?: Expense[] }) {
  const [a, b] = [s.members[0].id, s.members[1].id];
  const fuel = settle(ledgerOf(s.purchases, s.rides), [a, b]);
  // Shared expenses (wash, puncture…) split equally count like petrol: the payer
  // paid all of it and used half. "Paid only by me" expenses don't move money.
  const perUser = Object.fromEntries(Object.entries(fuel.perUser).map(([k, v]) => [k, { ...v, expensePaid: 0, expenseShare: 0 }]));
  for (const e of s.expenses ?? []) {
    if (e.split !== 'equal' || b === PENDING_PARTNER) continue;
    if (perUser[e.paidBy]) perUser[e.paidBy].expensePaid += e.amount;
    for (const u of [a, b]) if (perUser[u]) perUser[u].expenseShare += e.amount / 2;
  }
  for (const u of [a, b]) if (perUser[u]) perUser[u].balance = perUser[u].contributed + perUser[u].expensePaid - perUser[u].usageCost - perUser[u].expenseShare;
  const base = { ...fuel, perUser };
  const paid = { [a]: 0, [b]: 0 } as Record<string, number>;
  for (const p of s.payments) { if (p.from in paid) paid[p.from] += p.amount; if (p.to in paid) paid[p.to] -= p.amount; }
  const balA = base.perUser[a].balance + paid[a];
  const balB = base.perUser[b].balance + paid[b];
  const gap = (balA - balB) / 2;
  const transfer = b === PENDING_PARTNER || Math.abs(gap) < 0.5 ? null : gap > 0 ? { from: b, to: a, amount: gap } : { from: a, to: b, amount: -gap };
  return { ...base, transfer, settledAmount: s.payments.reduce((x, p) => x + p.amount, 0) };
}

/** Where the fuel went since the last refill, per rider and together. */
export function tankSinceRefill(s: Pick<State, 'purchases' | 'rides' | 'members'>) {
  const last = [...s.purchases].sort((x, y) => y.at - x.at)[0];
  const since = last?.at ?? 0;
  const out = { me: 0, mate: 0, together: 0, since };
  const [me, mate] = [s.members[0].id, s.members[1].id];
  for (const r of s.rides) {
    if (r.endedAt < since) continue;
    const l = r.distanceKm / r.kmPerLitre;
    if (r.riderIds.length > 1) out.together += l;
    else if (r.riderIds[0] === me) out.me += l;
    else if (r.riderIds[0] === mate) out.mate += l;
  }
  return out;
}

export const riderKey = (riderIds: string[], meId: string): 'me' | 'mate' | 'together' =>
  riderIds.length > 1 ? 'together' : riderIds[0] === meId ? 'me' : 'mate';
