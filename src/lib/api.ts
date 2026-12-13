/**
 * Typed wrappers around the server functions in supabase/migrations.
 * The server validates everything; these only shape arguments and errors.
 */
import { supabase } from './supabase';

export type DbBike = {
  id: string; invite_code: string; bike_name: string; plate: string | null;
  km_per_litre: number; tank_capacity_l: number; low_fuel_km: number; created_by: string; created_at: string;
  service_interval_km?: number; last_service_at?: string;
};
export type DbRide = {
  id: string; group_id: string; started_by: string; rider_ids: string[];
  status: 'active' | 'completed' | 'discarded'; source: 'manual' | 'auto' | 'entered';
  started_at: string; ended_at: string | null; distance_km: number | null; km_per_litre: number | null;
  from_label: string | null; to_label: string | null; updated_at: string; note?: string | null;
  pending_for?: string | null; approved_by?: string | null; partner_ok?: boolean;
  flagged_by?: string | null; flag_reason?: string | null; flagged_at?: string | null;
  purpose?: RidePurpose | null; guest_name?: string | null; guest_paid_at?: string | null;
};
export type RidePurpose = 'office' | 'personal' | 'errand' | 'other';
export type DbLiveShare = {
  token: string; ride_id: string; dest_name: string | null; dest_lat: number | null; dest_lng: number | null;
  viewer_name: string | null; viewer_lat: number | null; viewer_lng: number | null; viewer_at: string | null;
  reached_at: string | null; created_at: string; expires_at: string; stopped_at: string | null;
};
export type DbLiveLink = { token: string; user_id: string; name: string; paused: boolean; created_at: string; revoked_at: string | null };
export type DbAutoShare = { token: string; link_token: string; viewer_name: string | null; viewer_lat: number | null; viewer_lng: number | null; viewer_at: string | null; created_at: string };
export type DbBikeNote = { id: string; group_id: string; body: string; created_by: string | null; created_at: string; done_at: string | null; done_by: string | null };
export type DbCare = { id: string; group_id: string; item: string; done_at: string; done_by: string | null };
export type RideLine = { ride_id: string; started_at: string; pts: [number, number][] };
export type ExpenseCategory = 'service' | 'repair' | 'puncture' | 'wash' | 'parking' | 'accessories' | 'other';
export type DbExpense = {
  id: string; group_id: string; at: string; category: ExpenseCategory; amount: number; paid_by: string;
  split: 'equal' | 'payer'; note: string | null; created_by: string; voided_at: string | null;
};
export type DbOdometer = { id: string; group_id: string; reading_km: number; at: string; note: string | null; created_by: string; voided_at: string | null };
export type DbParking = { group_id: string; lat: number; lng: number; note: string | null; parked_by: string | null; parked_at: string };
export type DbPlace = { id: string; group_id: string; name: string; lat: number; lng: number; radius_m: number };
export type DocKind = 'plate' | 'licence' | 'rc' | 'insurance' | 'puc' | 'other';
export type DbDocument = {
  id: string; group_id: string; owner_id: string | null; kind: DocKind; title: string; number: string | null;
  expires_on: string | null; file_path: string | null; file_type: 'image/jpeg' | 'image/png' | 'application/pdf' | null; updated_at: string;
};
export type ActivityKind =
  | 'ride_added' | 'ride_edited' | 'ride_deleted' | 'fuel_added' | 'fuel_edited' | 'fuel_deleted'
  | 'payment' | 'member_joined' | 'member_removed' | 'bike_edited' | 'service' | 'code_changed'
  | 'ride_approved' | 'ride_flagged' | 'flag_cleared' | 'ride_together' | 'bill_added'
  | 'expense_added' | 'expense_edited' | 'expense_deleted' | 'odometer_added' | 'odometer_deleted'
  | 'document_saved' | 'document_deleted' | 'rider_restored';
export type DbActivity = {
  id: number; group_id: string; actor: string | null; actor_name: string; kind: ActivityKind; target_id: string | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; created_at: string;
};
export type DbPoint = { seq: number; lat: number; lng: number; accuracy_m: number | null; speed_ms: number | null; recorded_at: string };
export type DbPurchase = {
  id: string; group_id: string; at: string; litres: number; amount: number; paid_by: string;
  station: string | null; created_by: string; voided_at: string | null; full_tank?: boolean; bill_path?: string | null;
};
export type DbPayment = { id: string; group_id: string; from_user: string; to_user: string; amount: number; at: string };
export type FuelStatus = { bike: string; litres: number; km: number; low_km: number; tank: number; at: string };
export type BikeRider = { user_id: string; name: string; is_owner: boolean; bike_name: string };
export type ReclaimRequest = { id: string; old_user: string; name: string; created_at: string };
export type UploadPoint = { seq: number; lat: number; lng: number; accuracy?: number | null; speed?: number | null; t: number };

const MESSAGES: Record<string, string> = {
  NOT_SIGNED_IN: 'Please sign in again.',
  NOT_MEMBER: 'You are not a rider on this bike.',
  BIKE_FULL: 'This bike already has two riders.',
  BAD_CODE: 'That invite code does not match any bike.',
  BIKE_BUSY: 'Someone is already riding this bike.',
  NO_PARTNER: 'Invite your bike partner first.',
  RIDE_NOT_FOUND: 'That ride no longer exists.',
  RIDE_NOT_ACTIVE: 'That ride has already ended.',
  NOT_YOUR_RIDE: 'Only the rider who started this ride can do that.',
  BAD_DISTANCE: 'The distance looks wrong for this ride time.',
  BAD_AMOUNT: 'Check the amount and litres.',
  BAD_SPLIT: 'The split must add up to the total amount.',
  BAD_MILEAGE: 'Mileage must be between 1 and 200 km/L.',
  NOT_STALE: 'That ride is still sending location.',
  BAD_TIME: 'Check the start and end time.',
  TOO_OLD: 'Rides older than 90 days can’t be added or changed.',
  RIDE_OVERLAP: 'The bike already has a ride at that time.',
  REASON_REQUIRED: 'Add a short reason. Your partner will see it.',
  BAD_RIDERS: 'Pick who was on the bike.',
  NOT_OWNER: 'Only the person who created this bike can do that.',
  CANNOT_REMOVE_OWNER: 'The bike’s creator can’t be removed.',
  NOT_FOUND: 'That entry no longer exists.',
  NOTHING_TO_APPROVE: 'This ride is not waiting for your approval.',
  NOT_YOUR_FLAG: 'Only the person who raised this can remove it.',
  NOT_TOGETHER: 'The two phones were not moving together.',
  BAD_POINTS: 'Not enough location data yet.',
  BAD_NAME: 'Enter a name (up to 30 letters).',
  TOO_MANY: 'You have reached the limit for this list.',
  BAD_CATEGORY: 'Pick a category.',
  BAD_READING: 'The odometer can only go up. Check the number.',
  BAD_FILE: 'That file could not be attached.',
  BAD_LOCATION: 'That location does not look right. Try again.',
  BAD_TOKEN: 'Notifications could not be set up on this phone.',
  BAD_RECOVERY_CODE: 'That recovery code does not match any account.',
  TOO_MANY_TRIES: 'Too many wrong codes. Try again in an hour.',
  NO_ONE_TO_APPROVE: 'No one else is on this bike to approve. Use your recovery code instead.',
  BAD_MERGE: 'This account is already on this phone.',
  BAD_MERGE_RIDES: 'Only your own back-to-back rides (up to 30 min apart, same riders) can be joined.',
  BAD_NOTE: 'Write what is wrong with the bike.',
  NOT_YOUR_NOTE: 'Only the person who added this can remove it.',
};

export type ExpenseInput = { category: ExpenseCategory; amount: number; paidBy: string; split: 'equal' | 'payer'; note?: string; at?: number };

export class ApiError extends Error {
  constructor(public code: string, message: string, public detail?: string) { super(message); }
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new ApiError('OFFLINE', 'The app is not connected to a server yet.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const code = Object.keys(MESSAGES).sort((a, b) => b.length - a.length).find((c) => error.message.includes(c)) ?? 'UNKNOWN';
    throw new ApiError(code, MESSAGES[code] ?? 'Something went wrong. Try again.', error.details ?? undefined);
  }
  return data as T;
}

export const api = {
  setDisplayName: (name: string) => rpc<void>('set_display_name', { p_name: name }),
  createBike: (bikeName: string, plate?: string) => rpc<DbBike>('create_bike', { p_bike_name: bikeName, p_plate: plate ?? null }),
  joinBike: (code: string) => rpc<DbBike>('join_bike', { p_code: code }),
  updateBike: (groupId: string, patch: { bikeName?: string; plate?: string; kmPerLitre?: number; tankCapacityL?: number; lowFuelKm?: number }) =>
    rpc<DbBike>('update_bike', {
      p_group: groupId, p_bike_name: patch.bikeName ?? null, p_plate: patch.plate ?? null,
      p_km_per_litre: patch.kmPerLitre ?? null, p_tank_capacity_l: patch.tankCapacityL ?? null, p_low_fuel_km: patch.lowFuelKm ?? null,
    }),

  startRide: (groupId: string, together = false, source: 'manual' | 'auto' = 'manual') =>
    rpc<DbRide>('start_ride', { p_group: groupId, p_together: together, p_source: source }),
  setRideTogether: (rideId: string, together: boolean) => rpc<DbRide>('set_ride_together', { p_ride: rideId, p_together: together }),
  addRidePoints: (rideId: string, points: UploadPoint[]) => rpc<number>('add_ride_points', { p_ride: rideId, p_points: points }),
  endRide: (rideId: string, distanceKm: number, endedAt?: Date) =>
    rpc<DbRide>('end_ride', { p_ride: rideId, p_distance_km: distanceKm, p_ended_at: endedAt?.toISOString() ?? null }),
  discardRide: (rideId: string, reason?: string) => rpc<DbRide>('discard_ride', { p_ride: rideId, p_reason: reason ?? null }),
  addPastRide: (groupId: string, r: { startedAt: number; endedAt: number; distanceKm: number; riderIds: string[]; note?: string }) =>
    rpc<DbRide>('add_past_ride', {
      p_group: groupId, p_started_at: new Date(r.startedAt).toISOString(), p_ended_at: new Date(r.endedAt).toISOString(),
      p_distance_km: r.distanceKm, p_rider_ids: r.riderIds, p_note: r.note ?? null,
    }),
  editRide: (rideId: string, reason: string, patch: { startedAt?: number; endedAt?: number; distanceKm?: number; riderIds?: string[]; note?: string }) =>
    rpc<DbRide>('edit_ride', {
      p_ride: rideId, p_reason: reason, p_distance_km: patch.distanceKm ?? null,
      p_started_at: patch.startedAt ? new Date(patch.startedAt).toISOString() : null,
      p_ended_at: patch.endedAt ? new Date(patch.endedAt).toISOString() : null,
      p_rider_ids: patch.riderIds ?? null, p_note: patch.note ?? null,
    }),
  releaseStaleRide: (groupId: string) => rpc<DbRide>('release_stale_ride', { p_group: groupId }),
  /** Moves your finished ride to another of your bikes (you took the other bike). */
  moveRide: (rideId: string, groupId: string, reason?: string) => rpc<DbRide>('move_ride', { p_ride: rideId, p_group: groupId, p_reason: reason ?? null }),
  recalculateRide: (rideId: string, kmPerLitre: number, reason?: string) =>
    rpc<DbRide>('recalculate_ride', { p_ride: rideId, p_km_per_litre: kmPerLitre, p_reason: reason ?? null }),

  addFuelPurchase: (groupId: string, p: { litres: number; amount: number; paidBy: string; contributions: { userId: string; amount: number }[]; station?: string; at?: Date; fullTank?: boolean }) =>
    rpc<DbPurchase>('add_fuel_purchase', {
      p_group: groupId, p_litres: p.litres, p_amount: p.amount, p_paid_by: p.paidBy,
      p_contributions: p.contributions.map((c) => ({ user_id: c.userId, amount: c.amount })),
      p_station: p.station ?? null, p_at: p.at?.toISOString() ?? null, p_full: !!p.fullTank,
    }),
  setService: (groupId: string, patch: { intervalKm?: number; serviced?: boolean }) =>
    rpc<DbBike>('set_service', { p_group: groupId, p_interval_km: patch.intervalKm ?? null, p_serviced: !!patch.serviced }),
  voidFuelPurchase: (purchaseId: string, reason: string) => rpc<DbPurchase>('void_fuel_purchase', { p_purchase: purchaseId, p_reason: reason }),
  editFuelPurchase: (purchaseId: string, reason: string, p: { litres: number; amount: number; paidBy: string; contributions: { userId: string; amount: number }[]; station?: string; at?: number; fullTank?: boolean }) =>
    rpc<DbPurchase>('edit_fuel_purchase', {
      p_purchase: purchaseId, p_reason: reason, p_litres: p.litres, p_amount: p.amount, p_paid_by: p.paidBy,
      p_contributions: p.contributions.map((c) => ({ user_id: c.userId, amount: c.amount })),
      p_at: p.at ? new Date(p.at).toISOString() : null, p_station: p.station ?? null, p_full: p.fullTank ?? null,
    }),
  removeMember: (groupId: string, userId: string) => rpc<void>('remove_member', { p_group: groupId, p_user: userId }),
  newInviteCode: (groupId: string) => rpc<DbBike>('new_invite_code', { p_group: groupId }),

  /** Change history, newest first. Read-only: the server writes it. */
  activity: async (groupId: string, limit = 200): Promise<DbActivity[]> => {
    if (!supabase) return [];
    const { data, error } = await supabase.from('activity_log').select('*').eq('group_id', groupId).order('id', { ascending: false }).limit(limit);
    if (error) throw new ApiError('UNKNOWN', 'Could not load the history.');
    return (data ?? []) as DbActivity[];
  },
  /** Stored GPS route of a finished ride, in order (paged: the API returns at most 1000 rows a call). */
  ridePoints: async (rideId: string): Promise<DbPoint[]> => {
    if (!supabase) return [];
    const out: DbPoint[] = [];
    for (let from = 0; from < 20_000; from += 1000) {
      const { data, error } = await supabase.from('ride_points').select('seq, lat, lng, accuracy_m, speed_ms, recorded_at')
        .eq('ride_id', rideId).order('seq').range(from, from + 999);
      if (error) throw new ApiError('UNKNOWN', 'Could not load the route.');
      out.push(...((data ?? []) as DbPoint[]));
      if (!data || data.length < 1000) break;
    }
    return out;
  },
  approveRide: (rideId: string) => rpc<DbRide>('approve_ride', { p_ride: rideId }),
  flagRide: (rideId: string, reason: string) => rpc<DbRide>('flag_ride', { p_ride: rideId, p_reason: reason }),
  clearFlag: (rideId: string) => rpc<DbRide>('clear_flag', { p_ride: rideId }),
  /** Partner's phone samples ({lat, lng, t}); compared on the server, never stored. */
  autoJoinRide: (groupId: string, points: { lat: number; lng: number; t: number }[]) =>
    rpc<DbRide>('auto_join_ride', { p_group: groupId, p_points: points }),

  addExpense: (groupId: string, e: ExpenseInput) =>
    rpc<DbExpense>('add_expense', { p_group: groupId, p_category: e.category, p_amount: e.amount, p_paid_by: e.paidBy, p_split: e.split, p_note: e.note ?? null, p_at: e.at ? new Date(e.at).toISOString() : null }),
  editExpense: (id: string, reason: string, e: ExpenseInput) =>
    rpc<DbExpense>('edit_expense', { p_expense: id, p_reason: reason, p_category: e.category, p_amount: e.amount, p_paid_by: e.paidBy, p_split: e.split, p_note: e.note ?? null, p_at: e.at ? new Date(e.at).toISOString() : null }),
  voidExpense: (id: string, reason: string) => rpc<DbExpense>('void_expense', { p_expense: id, p_reason: reason }),

  addOdometer: (groupId: string, km: number, note?: string) => rpc<DbOdometer>('add_odometer', { p_group: groupId, p_km: km, p_note: note ?? null }),
  voidOdometer: (id: string, reason: string) => rpc<DbOdometer>('void_odometer', { p_reading: id, p_reason: reason }),

  savePlace: (groupId: string, name: string, lat: number, lng: number, radiusM = 150) =>
    rpc<DbPlace>('save_place', { p_group: groupId, p_name: name, p_lat: lat, p_lng: lng, p_radius: radiusM }),
  deletePlace: (id: string) => rpc<void>('delete_place', { p_place: id }),
  /** Where the bike is parked. note: undefined keeps the old note if the bike barely moved, '' clears it. */
  setParking: (groupId: string, lat: number, lng: number, note?: string) =>
    rpc<DbParking>('set_parking', { p_group: groupId, p_lat: lat, p_lng: lng, p_note: note ?? null }),

  setFuelBill: (purchaseId: string, path: string) => rpc<DbPurchase>('set_fuel_bill', { p_purchase: purchaseId, p_path: path }),
  saveDocument: (groupId: string, d: { id?: string; kind: DocKind; title: string; number?: string; expiresOn?: string | null; private: boolean; filePath?: string; fileType?: string }) =>
    rpc<DbDocument>('save_document', {
      p_group: groupId, p_id: d.id ?? null, p_kind: d.kind, p_title: d.title, p_number: d.number ?? null,
      p_expires: d.expiresOn ?? null, p_private: d.private, p_file_path: d.filePath ?? null, p_file_type: d.fileType ?? null,
    }),
  deleteDocument: (id: string) => rpc<void>('delete_document', { p_id: id }),

  /** New history rows after a known id (for notifications). */
  activitySince: async (groupId: string, afterId: number): Promise<DbActivity[]> => {
    if (!supabase) return [];
    const { data, error } = await supabase.from('activity_log').select('*').eq('group_id', groupId).gt('id', afterId).order('id').limit(30);
    if (error) throw new ApiError('UNKNOWN', 'Could not load the history.');
    return (data ?? []) as DbActivity[];
  },

  /** This phone's Firebase token, so the server can push to it. */
  savePushToken: (token: string) => rpc<void>('save_push_token', { p_token: token, p_platform: 'android' }),
  dropPushToken: (token: string) => rpc<void>('drop_push_token', { p_token: token }),
  /** Fuel left in the tank, worked out on the server (for the home screen widget). */
  fuelStatus: (groupId: string) => rpc<FuelStatus>('fuel_status', { p_group: groupId }),

  /** A new recovery code for this account; the old one stops working. Shown once. */
  makeRecoveryCode: () => rpc<string>('make_recovery_code', {}),
  /** Your profile photo's storage path; null removes it. */
  setAvatar: (path: string | null) => rpc<void>('set_avatar', { p_path: path }),
  /** Deletes (or, where a partner keeps shared history, anonymises) your account. */
  deleteMyAccount: () => rpc<'deleted' | 'anonymised'>('delete_my_account', {}),
  hasRecoveryCode: () => rpc<boolean>('has_recovery_code', {}),
  /** Moves the account that owns this code onto this phone. */
  recoverAccount: async (code: string) => {
    const r = await rpc<{ name?: string; error?: string }>('recover_account', { p_code: code });
    if (r?.error) throw new ApiError(r.error, MESSAGES[r.error] ?? 'Something went wrong. Try again.');
    return r?.name ?? '';
  },
  bikeRidersForCode: (code: string) => rpc<BikeRider[]>('bike_riders_for_code', { p_code: code }),
  requestReclaim: (code: string, oldUser: string) => rpc<string>('request_reclaim', { p_code: code, p_old: oldUser }),
  reclaimStatus: (id: string) => rpc<'waiting' | 'gone'>('reclaim_status', { p_id: id }),
  pendingReclaims: (groupId: string) => rpc<ReclaimRequest[]>('pending_reclaims', { p_group: groupId }),
  answerReclaim: (id: string, approve: boolean) => rpc<void>('answer_reclaim', { p_id: id, p_approve: approve }),

  setRidePurpose: (rideId: string, purpose: RidePurpose | null) => rpc<DbRide>('set_ride_purpose', { p_ride: rideId, p_purpose: purpose }),
  setRideGuest: (rideId: string, name: string | null) => rpc<DbRide>('set_ride_guest', { p_ride: rideId, p_name: name }),
  setGuestPaid: (rideId: string, paid: boolean) => rpc<DbRide>('set_guest_paid', { p_ride: rideId, p_paid: paid }),
  /** Joins two of your back-to-back rides into one. Returns the ride that stays. */
  mergeRides: (first: string, second: string) => rpc<DbRide>('merge_rides', { p_first: first, p_second: second }),

  liveShareUrl: () => rpc<string>('live_share_url', {}),
  startLiveShare: (rideId: string, dest?: { name: string; lat: number; lng: number } | null, hours = 4) =>
    rpc<DbLiveShare>('start_live_share', { p_ride: rideId, p_dest_name: dest?.name ?? null, p_dest_lat: dest?.lat ?? null, p_dest_lng: dest?.lng ?? null, p_hours: hours }),
  stopLiveShare: (token: string) => rpc<void>('stop_live_share', { p_token: token }),
  liveShareReached: (token: string, name: string) => rpc<void>('live_share_reached', { p_token: token, p_name: name }),
  /** Your own share row: where the person watching is (meet-up). */
  liveShare: async (token: string): Promise<DbLiveShare | null> => {
    if (!supabase) return null;
    const { data } = await supabase.from('live_shares').select('*').eq('token', token).maybeSingle();
    return (data as DbLiveShare | null) ?? null;
  },

  /** Permanent links: each of your rides shows on them by itself. */
  liveLinks: async (): Promise<DbLiveLink[]> => {
    if (!supabase) return [];
    const { data, error } = await supabase.from('live_links').select('*').is('revoked_at', null).order('created_at');
    if (error) throw new Error(error.message);
    return (data as DbLiveLink[]) ?? [];
  },
  addLiveLink: (name: string) => rpc<DbLiveLink>('add_live_link', { p_name: name }),
  setLiveLinkPaused: (token: string, paused: boolean) => rpc<DbLiveLink>('set_live_link_paused', { p_token: token, p_paused: paused }),
  revokeLiveLink: (token: string) => rpc<void>('revoke_live_link', { p_token: token }),
  stopRideAutoShare: (rideId: string) => rpc<void>('stop_ride_auto_share', { p_ride: rideId }),
  liveRideReached: (rideId: string, place: string) => rpc<void>('live_ride_reached', { p_ride: rideId, p_name: place }),
  /** This ride's auto shares that are on, with where each watcher is. */
  autoShares: async (rideId: string): Promise<DbAutoShare[]> => {
    if (!supabase) return [];
    const { data } = await supabase.from('live_shares').select('token, link_token, viewer_name, viewer_lat, viewer_lng, viewer_at, created_at')
      .eq('ride_id', rideId).not('link_token', 'is', null).is('stopped_at', null);
    return (data as DbAutoShare[]) ?? [];
  },

  bikeNotes: async (groupId: string): Promise<DbBikeNote[]> => {
    if (!supabase) return [];
    const { data, error } = await supabase.from('bike_notes').select('*').eq('group_id', groupId).order('created_at', { ascending: false }).limit(100);
    if (error) throw new ApiError('UNKNOWN', 'Could not load the notes.');
    return (data ?? []) as DbBikeNote[];
  },
  addBikeNote: (groupId: string, body: string) => rpc<DbBikeNote>('add_bike_note', { p_group: groupId, p_body: body }),
  setBikeNoteDone: (id: string, done: boolean) => rpc<DbBikeNote>('set_bike_note_done', { p_id: id, p_done: done }),
  deleteBikeNote: (id: string) => rpc<void>('delete_bike_note', { p_id: id }),

  careLog: async (groupId: string): Promise<DbCare[]> => {
    if (!supabase) return [];
    const { data, error } = await supabase.from('care_log').select('id, group_id, item, done_at, done_by').eq('group_id', groupId).order('done_at', { ascending: false }).limit(300);
    if (error) throw new ApiError('UNKNOWN', 'Could not load the care log.');
    return (data ?? []) as DbCare[];
  },
  logCare: (groupId: string, item: string, at?: number) => rpc<DbCare>('log_care', { p_group: groupId, p_item: item, p_at: at ? new Date(at).toISOString() : null }),
  deleteCare: (id: string) => rpc<void>('delete_care', { p_id: id }),

  /** Your rides as light lines for the explore map, newest first. */
  rideLines: (groupId: string, before?: string) => rpc<RideLine[]>('my_ride_lines', { p_group: groupId, p_before: before ?? null }),

  recordPayment: (groupId: string, from: string, to: string, amount: number) =>
    rpc<DbPayment>('record_payment', { p_group: groupId, p_from: from, p_to: to, p_amount: amount }),
};
