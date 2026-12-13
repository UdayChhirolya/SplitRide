/**
 * Fuel inventory and cost accounting for ONE shared tank.
 *
 * Model: an append-only ledger of events, replayed in time order.
 *   - purchase: adds litres and their cost to the inventory
 *   - consumption: removes litres at the current weighted-average cost
 *     and allocates that cost to the rider
 *
 * Every consumption stores the mileage that was in effect when the ride
 * ended (`kmPerLitre`), so changing the mileage setting later never
 * rewrites history. A recalculation is an explicit operation
 * (`recalculateConsumption`) that produces new records.
 *
 * Contribution accounting (money paid) and usage accounting (fuel burnt)
 * are computed separately and never mixed.
 */

export type UserId = string;

export type Contribution = { userId: UserId; amount: number };

export type FuelPurchase = {
  kind: 'purchase';
  id: string;
  at: number; // epoch ms
  litres: number;
  amount: number; // INR
  paidBy: UserId;
  contributions: Contribution[];
  station?: string;
  /** Filled to the brim — two of these in a row give the real mileage. */
  fullTank?: boolean;
  /** Storage path of the bill photo, if one was attached. */
  billPath?: string;
  createdBy?: UserId;
};

export type FuelConsumption = {
  kind: 'consumption';
  id: string;
  rideId: string;
  at: number;
  /** One rider, or both when they rode together (split equally). */
  riderIds: UserId[];
  distanceKm: number;
  kmPerLitre: number; // snapshot at ride end
};

export type LedgerEvent = FuelPurchase | FuelConsumption;

export type ConsumptionResult = {
  rideId: string;
  riderIds: UserId[];
  litres: number;
  /** litres actually covered by inventory; the rest was beyond the estimate */
  litresCosted: number;
  cost: number;
  unitCost: number;
};

export type InventoryState = {
  litres: number;
  value: number; // carrying cost of fuel still in the tank (INR)
  avgCostPerLitre: number;
  totalPurchasedLitres: number;
  totalPurchasedAmount: number;
  totalConsumedLitres: number;
  /** litres consumed while the estimate said the tank was empty */
  uncoveredLitres: number;
  consumptions: ConsumptionResult[];
};

export const EPS = 1e-9;

export function litresForDistance(distanceKm: number, kmPerLitre: number): number {
  if (!(kmPerLitre > 0)) throw new Error('Mileage must be greater than zero');
  if (distanceKm < 0) throw new Error('Distance cannot be negative');
  return distanceKm / kmPerLitre;
}

export function validatePurchase(p: Pick<FuelPurchase, 'litres' | 'amount' | 'contributions'>): string | null {
  if (!(p.litres > 0)) return 'Litres must be greater than zero';
  if (!(p.amount > 0)) return 'Amount must be greater than zero';
  if (p.contributions.some((c) => c.amount < 0)) return 'Contributions cannot be negative';
  const sum = p.contributions.reduce((s, c) => s + c.amount, 0);
  if (Math.abs(sum - p.amount) > 0.005) return 'Contributions must add up to the total amount';
  return null;
}

/** Replay the ledger and return the resulting inventory. Pure and deterministic. */
export function replayLedger(events: LedgerEvent[]): InventoryState {
  const sorted = [...events].sort((a, b) => a.at - b.at || (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'purchase' ? -1 : 1));
  const s: InventoryState = {
    litres: 0,
    value: 0,
    avgCostPerLitre: 0,
    totalPurchasedLitres: 0,
    totalPurchasedAmount: 0,
    totalConsumedLitres: 0,
    uncoveredLitres: 0,
    consumptions: [],
  };
  for (const e of sorted) {
    if (e.kind === 'purchase') {
      s.litres += e.litres;
      s.value += e.amount;
      s.totalPurchasedLitres += e.litres;
      s.totalPurchasedAmount += e.amount;
    } else {
      const litres = litresForDistance(e.distanceKm, e.kmPerLitre);
      const unitCost = s.litres > EPS ? s.value / s.litres : 0;
      const costed = Math.min(litres, Math.max(0, s.litres));
      const cost = costed * unitCost;
      s.litres -= costed;
      s.value -= cost;
      if (s.litres < EPS) { s.litres = 0; s.value = 0; }
      s.uncoveredLitres += litres - costed;
      s.totalConsumedLitres += litres;
      s.consumptions.push({ rideId: e.rideId, riderIds: e.riderIds, litres, litresCosted: costed, cost, unitCost });
    }
    s.avgCostPerLitre = s.litres > EPS ? s.value / s.litres : 0;
  }
  return s;
}

export function rangeKm(litres: number, kmPerLitre: number): number {
  return Math.max(0, litres) * kmPerLitre;
}

/** Explicit recalculation: returns new consumption events using a new mileage. */
export function recalculateConsumption(events: FuelConsumption[], kmPerLitre: number): FuelConsumption[] {
  return events.map((e) => ({ ...e, id: `${e.id}:recalc:${kmPerLitre}`, kmPerLitre }));
}

export type RiderTotals = { contributed: number; usageCost: number; litres: number; distanceKm: number; sharedKm: number };

export type Settlement = {
  perUser: Record<UserId, RiderTotals & { balance: number }>;
  inventoryValue: number;
  /** who should pay whom so both are even, sharing the fuel still in the tank equally */
  transfer: { from: UserId; to: UserId; amount: number } | null;
};

/**
 * Settlement.
 * balance = contributed − usage cost. The sum of balances equals the value
 * of fuel still in the tank. To be even, each person should own half of
 * that remaining fuel, so the person above the average is owed half the gap.
 */
export function settle(events: LedgerEvent[], users: [UserId, UserId]): Settlement {
  const inv = replayLedger(events);
  const perUser = Object.fromEntries(users.map((u) => [u, { contributed: 0, usageCost: 0, litres: 0, distanceKm: 0, sharedKm: 0, balance: 0 }])) as Settlement['perUser'];
  for (const e of events) {
    if (e.kind === 'purchase') for (const c of e.contributions) if (perUser[c.userId]) perUser[c.userId].contributed += c.amount;
    if (e.kind === 'consumption') {
      const share = e.distanceKm / e.riderIds.length;
      for (const id of e.riderIds) {
        if (!perUser[id]) continue;
        perUser[id].distanceKm += share;
        if (e.riderIds.length > 1) perUser[id].sharedKm += share;
      }
    }
  }
  for (const c of inv.consumptions) {
    const n = c.riderIds.length;
    for (const id of c.riderIds) {
      if (!perUser[id]) continue;
      perUser[id].usageCost += c.cost / n;
      perUser[id].litres += c.litres / n;
    }
  }
  for (const u of users) perUser[u].balance = perUser[u].contributed - perUser[u].usageCost;
  const [a, b] = users;
  const gap = (perUser[a].balance - perUser[b].balance) / 2;
  const transfer = Math.abs(gap) < 0.005 ? null : gap > 0 ? { from: b, to: a, amount: gap } : { from: a, to: b, amount: -gap };
  return { perUser, inventoryValue: inv.value, transfer };
}

export type MileageSample = { from: number; to: number; km: number; litres: number; kmPerLitre: number };

/**
 * Real mileage from the bike's own numbers: between two full-tank refills,
 * every litre bought after the first one (partial top-ups included) replaced
 * fuel burnt on the rides in between. Implausible results (GPS gaps, a fill
 * that was not really full) are dropped.
 */
export function mileageFromFullTanks(purchases: FuelPurchase[], rides: { endedAt: number; distanceKm: number }[]): MileageSample[] {
  const sorted = [...purchases].sort((a, b) => a.at - b.at);
  const out: MileageSample[] = [];
  let anchor: number | null = null;
  let litres = 0;
  for (const p of sorted) {
    if (anchor !== null) litres += p.litres;
    if (!p.fullTank) continue;
    if (anchor !== null && litres > 0) {
      const from = anchor;
      const km = rides.filter((r) => r.endedAt > from && r.endedAt <= p.at).reduce((s, r) => s + r.distanceKm, 0);
      const kmPerLitre = km / litres;
      if (km >= 20 && kmPerLitre >= 10 && kmPerLitre <= 120) out.push({ from, to: p.at, km, litres, kmPerLitre });
    }
    anchor = p.at;
    litres = 0;
  }
  return out;
}

/** Distance the bike covered since a moment (for service reminders). */
export const kmSince = (rides: { endedAt: number; distanceKm: number }[], since: number) =>
  rides.filter((r) => r.endedAt > since).reduce((s, r) => s + r.distanceKm, 0);
