/**
 * Turns a change-history row (written by the server) into plain English.
 * Old and new values are both shown, so nothing about a change is hidden.
 */
import type { ActivityKind } from '@/lib/api';

export type ActivityRow = {
  kind: ActivityKind;
  actor_name: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
};

export type ActivityText = { title: string; lines: string[]; tone: 'add' | 'edit' | 'delete' | 'info' };

const num = (v: unknown) => (v == null ? NaN : Number(v));
const km = (v: unknown) => `${num(v).toFixed(1)} km`;
const rupees = (v: unknown) => `₹${num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const litres = (v: unknown) => `${num(v).toFixed(2)} L`;
const time = (v: unknown) => new Date(String(v)).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
const day = (v: unknown) => new Date(String(v)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const when = (v: unknown) => `${day(v)}, ${time(v)}`;
export const CATEGORY_LABEL: Record<string, string> = {
  service: 'Service', repair: 'Repair', puncture: 'Puncture', wash: 'Wash', parking: 'Parking', accessories: 'Accessories', other: 'Other',
};
const category = (v: unknown) => CATEGORY_LABEL[String(v)] ?? 'Other';

export function describeActivity(row: ActivityRow, nameOf: (id: string) => string): ActivityText {
  const b = row.before ?? {};
  const a = row.after ?? {};
  const who = (ids: unknown) => {
    const list = Array.isArray(ids) ? (ids as string[]) : [];
    return list.length > 1 ? 'Together' : list[0] ? nameOf(list[0]) : '—';
  };
  const split = (v: unknown) =>
    Array.isArray(v) && v.length
      ? (v as { user_id: string; amount: unknown }[]).map((c) => `${nameOf(c.user_id)} ${rupees(c.amount)}`).join(', ')
      : '—';
  const change = (label: string, key: string, fmt: (v: unknown) => string) =>
    key in a ? [`${label}: ${b[key] == null ? '—' : fmt(b[key])} → ${a[key] == null ? '—' : fmt(a[key])}`] : [];

  switch (row.kind) {
    case 'ride_added':
      return { tone: 'add', title: 'Added a missed ride', lines: [
        `${km(a.distance_km)} · ${who(a.rider_ids)}`,
        `${when(a.started_at)} – ${time(a.ended_at)}`,
        ...(a.note ? [`Note: ${String(a.note)}`] : []),
      ] };
    case 'ride_edited':
      return { tone: 'edit', title: 'Changed a ride', lines: [
        ...change('Distance', 'distance_km', km),
        ...change('Who rode', 'rider_ids', who),
        ...change('Start', 'started_at', when),
        ...change('End', 'ended_at', when),
        ...change('Mileage', 'km_per_litre', (v) => `${num(v)} km/L`),
        ...change('Note', 'note', String),
      ] };
    case 'ride_deleted':
      return { tone: 'delete', title: 'Deleted a ride', lines: [
        `${b.distance_km == null ? 'Unfinished ride' : km(b.distance_km)} · ${who(b.rider_ids)}`,
        ...(b.started_at ? [when(b.started_at)] : []),
      ] };
    case 'fuel_added':
      return { tone: 'add', title: 'Added petrol', lines: [
        `${rupees(a.amount)} · ${litres(a.litres)} · paid by ${nameOf(String(a.paid_by))}${a.full_tank ? ' · full tank' : ''}`,
      ] };
    case 'fuel_edited':
      return { tone: 'edit', title: 'Changed a refill', lines: [
        ...change('Amount', 'amount', rupees),
        ...change('Litres', 'litres', litres),
        ...change('Paid by', 'paid_by', (v) => nameOf(String(v))),
        ...change('Split', 'split', split),
        ...change('Date', 'at', when),
        ...change('Pump', 'station', String),
        ...change('Full tank', 'full_tank', (v) => (v ? 'Yes' : 'No')),
      ] };
    case 'fuel_deleted':
      return { tone: 'delete', title: 'Deleted a refill', lines: [
        `${rupees(b.amount)} · ${litres(b.litres)} · paid by ${nameOf(String(b.paid_by))}`,
        ...(b.at ? [when(b.at)] : []),
      ] };
    case 'payment':
      return { tone: 'info', title: 'Recorded a payment', lines: [`${nameOf(String(a.from))} paid ${nameOf(String(a.to))} ${rupees(a.amount)}`] };
    case 'member_joined':
      return { tone: 'add', title: `${String(a.name ?? 'A rider')} joined the bike`, lines: [] };
    case 'rider_restored':
      return { tone: 'info', title: `${String(a.name ?? 'A rider')} got their account back`, lines: ['Moved to a new phone. All rides and refills are kept.'] };
    case 'member_removed':
      return { tone: 'delete', title: `Removed ${String(b.name ?? 'a rider')} from the bike`, lines: [] };
    case 'bike_edited':
      return { tone: 'edit', title: 'Changed bike settings', lines: [
        ...change('Mileage', 'km_per_litre', (v) => `${num(v)} km/L`),
        ...change('Tank size', 'tank_capacity_l', (v) => `${num(v)} L`),
        ...change('Low fuel alert', 'low_fuel_km', (v) => `${num(v)} km`),
        ...change('Service every', 'service_interval_km', (v) => `${num(v).toLocaleString('en-IN')} km`),
        ...change('Name', 'bike_name', String),
        ...change('Number plate', 'plate', String),
      ] };
    case 'service':
      return { tone: 'info', title: 'Marked the bike as serviced', lines: [] };
    case 'code_changed':
      return { tone: 'info', title: 'Made a new invite code', lines: ['The old code no longer works.'] };
    case 'ride_approved':
      return { tone: 'add', title: 'Approved a ride', lines: [`${km(a.distance_km)} · ${who(a.rider_ids)} · ${when(a.started_at)}`] };
    case 'ride_flagged':
      return { tone: 'delete', title: a.reason === 'Not the bike' ? 'Said a ride wasn’t the bike' : 'Objected to a ride', lines: [`${km(a.distance_km)} · ${who(a.rider_ids)} · ${when(a.started_at)}`] };
    case 'flag_cleared':
      return { tone: 'info', title: 'Took back “not the bike”', lines: a.started_at ? [`Ride on ${when(a.started_at)}`] : [] };
    case 'ride_together':
      return { tone: 'info', title: 'Joined a ride as a passenger', lines: ['Both phones were moving together, so it is split 50/50.'] };
    case 'bill_added':
      return { tone: 'add', title: 'Attached a petrol bill', lines: [`${rupees(a.amount)} refill · ${day(a.at)}`] };
    case 'expense_added':
      return { tone: 'add', title: `Added an expense`, lines: [
        `${category(a.category)} · ${rupees(a.amount)} · paid by ${nameOf(String(a.paid_by))}`,
        a.split === 'payer' ? 'Not shared' : 'Split 50/50',
        ...(a.note ? [`Note: ${String(a.note)}`] : []),
      ] };
    case 'expense_edited':
      return { tone: 'edit', title: 'Changed an expense', lines: [
        ...change('Type', 'category', category),
        ...change('Amount', 'amount', rupees),
        ...change('Paid by', 'paid_by', (v) => nameOf(String(v))),
        ...change('Split', 'split', (v) => (v === 'payer' ? 'Not shared' : '50/50')),
        ...change('Date', 'at', when),
        ...change('Note', 'note', String),
      ] };
    case 'expense_deleted':
      return { tone: 'delete', title: 'Deleted an expense', lines: [`${category(b.category)} · ${rupees(b.amount)} · paid by ${nameOf(String(b.paid_by))}`] };
    case 'odometer_added':
      return { tone: 'add', title: 'Added an odometer reading', lines: [
        `${num(a.reading_km).toLocaleString('en-IN')} km${a.previous_km != null ? ` (+${(num(a.reading_km) - num(a.previous_km)).toFixed(1)} km)` : ''}`,
      ] };
    case 'odometer_deleted':
      return { tone: 'delete', title: 'Removed an odometer reading', lines: [`${num(b.reading_km).toLocaleString('en-IN')} km`] };
    case 'document_saved':
      return { tone: 'info', title: `Saved a document`, lines: [String(a.title ?? '')] };
    case 'document_deleted':
      return { tone: 'delete', title: 'Removed a document', lines: [String(b.title ?? '')] };
  }
}
