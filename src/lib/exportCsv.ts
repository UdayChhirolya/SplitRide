/**
 * Spreadsheet export (CSV opens in Excel and Google Sheets). Built from what
 * is already on the phone; nothing extra is fetched or sent anywhere.
 */
import { CATEGORY_LABEL } from '@/domain/activity';
import { inventoryOf, type CompletedRide, type Expense, type Member } from '@/store/bike';
import type { FuelPurchase } from '@/domain/fuel';
import { shareText } from './files';

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const date = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const time = (ts: number) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const r2 = (n: number) => Math.round(n * 100) / 100;

type Data = { rides: CompletedRide[]; purchases: FuelPurchase[]; expenses: Expense[]; members: [Member, Member]; bike: { name: string } };

export function ridesCsv(s: Data) {
  const name = (id: string) => s.members.find((m) => m.id === id)?.name ?? 'Former rider';
  const cost = new Map(inventoryOf(s).consumptions.map((c) => [c.rideId, c.cost]));
  const rows: unknown[][] = [['Date', 'Start', 'End', 'Minutes', 'Distance (km)', 'Riders', 'Split', 'From', 'To', 'How recorded', 'Fuel (L)', 'Cost (INR)', 'Status', 'Note']];
  for (const r of [...s.rides].sort((a, b) => a.startedAt - b.startedAt)) {
    rows.push([
      date(r.startedAt), time(r.startedAt), time(r.endedAt), Math.round((r.endedAt - r.startedAt) / 60_000), r2(r.distanceKm),
      r.riderIds.map(name).join(' & '), r.riderIds.length > 1 ? '50/50' : 'Solo', r.from ?? '', r.to ?? '',
      r.source === 'entered' ? 'Added by hand' : r.source === 'auto' ? 'Automatic' : 'Start button',
      r2(r.distanceKm / r.kmPerLitre), cost.has(r.id) ? r2(cost.get(r.id)!) : '',
      r.flag ? `Objected: ${r.flag.reason}` : r.pendingFor ? 'Waiting for approval' : '', r.note ?? '',
    ]);
  }
  return toCsv(rows);
}

export function petrolCsv(s: Data) {
  const name = (id: string) => s.members.find((m) => m.id === id)?.name ?? 'Former rider';
  const [a, b] = s.members;
  const rows: unknown[][] = [['Date', 'Time', 'Litres', 'Amount (INR)', 'Price per litre', 'Paid by', `${a.name} paid`, `${b.name} paid`, 'Full tank', 'Pump', 'Bill photo']];
  for (const p of [...s.purchases].sort((x, y) => x.at - y.at)) {
    const of = (id: string) => r2(p.contributions.find((c) => c.userId === id)?.amount ?? 0);
    rows.push([date(p.at), time(p.at), r2(p.litres), r2(p.amount), r2(p.amount / p.litres), name(p.paidBy), of(a.id), of(b.id), p.fullTank ? 'Yes' : 'No', p.station ?? '', p.billPath ? 'Yes' : 'No']);
  }
  return toCsv(rows);
}

export function expensesCsv(s: Data) {
  const name = (id: string) => s.members.find((m) => m.id === id)?.name ?? 'Former rider';
  const rows: unknown[][] = [['Date', 'Type', 'Amount (INR)', 'Paid by', 'Split', 'Note']];
  for (const e of [...s.expenses].sort((x, y) => x.at - y.at)) {
    rows.push([date(e.at), CATEGORY_LABEL[e.category] ?? e.category, r2(e.amount), name(e.paidBy), e.split === 'equal' ? '50/50' : 'Payer only', e.note ?? '']);
  }
  return toCsv(rows);
}

export async function exportCsv(what: 'rides' | 'petrol' | 'expenses', s: Data) {
  const slug = s.bike.name.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'bike';
  const file = `${slug}-${what}-${date(Date.now())}.csv`;
  const text = what === 'rides' ? ridesCsv(s) : what === 'petrol' ? petrolCsv(s) : expensesCsv(s);
  await shareText(file, text);
}
