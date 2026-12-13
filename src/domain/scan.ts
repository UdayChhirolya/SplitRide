/**
 * Reads a refill from text recognised in a photo of the pump's meter or the
 * bill. Pump displays are seven-segment digits and the decimal point is often
 * lost, so every number is also tried as /10, /100 and /1000, and the reading
 * that makes amount ≈ litres × price wins. Labels ("Amount", "Volume",
 * "Rate") help when the photo has them. Nothing is saved without the rider
 * checking it first.
 */

export type FuelReading = { amount: number; litres: number; price: number; sure: boolean };

type Cand = { value: number; line: number; scaled: boolean; tag: Tag | null };
type Tag = 'amount' | 'litres' | 'price';

const TAGS: [Tag, RegExp][] = [
  ['price', /\b(rate|price|rs\.?\s*\/\s*l|₹\s*\/\s*l|per\s*l)/i],
  ['litres', /\b(vol(ume)?|ltr?s?|litres?|liters?|qty|quantity)\b/i],
  ['amount', /\b(amount|amt|sale|total|value|net|paid)\b|₹|\brs\b|\binr\b/i],
];

/** OCR mixes up letters and digits on LCD screens. Fix them only inside number-like tokens. */
function cleanToken(t: string): string {
  if (!/\d/.test(t)) return t;
  return t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/[Ss]/g, '5').replace(/[B]/g, '8').replace(/,(?=\d{3}\b)/g, '').replace(/,/g, '.');
}

function numbersIn(line: string): { text: string; value: number }[] {
  const out: { text: string; value: number }[] = [];
  const cleaned = line.split(/\s+/).map(cleanToken).join(' ');
  for (const m of cleaned.matchAll(/\d+(?:\.\d+)?/g)) {
    const v = parseFloat(m[0]);
    if (Number.isFinite(v) && v > 0) out.push({ text: m[0], value: v });
  }
  return out;
}

function candidates(lines: string[]): Cand[] {
  const out: Cand[] = [];
  lines.forEach((line, i) => {
    const tag = TAGS.find(([, re]) => re.test(line))?.[0] ?? null;
    let nums = numbersIn(line);
    // A label alone on its line: its number is usually on the next line.
    const labelOnly = tag && nums.length === 0;
    if (labelOnly && lines[i + 1]) nums = numbersIn(lines[i + 1]);
    for (const n of nums) {
      out.push({ value: n.value, line: i, scaled: false, tag });
      if (!n.text.includes('.') && n.text.length >= 3) {
        for (const d of [10, 100, 1000]) out.push({ value: n.value / d, line: i, scaled: true, tag });
      }
    }
  });
  return out;
}

const near = (a: number, b: number, pct: number) => Math.abs(a - b) <= b * pct;

/**
 * @param texts blocks of text recognised in the photo
 * @param knownPrice the bike's last price per litre, if any, to break ties
 */
export function readFuel(texts: string[], knownPrice?: number): FuelReading | null {
  const lines = texts.flatMap((t) => t.split(/\n+/)).map((l) => l.trim()).filter(Boolean);
  const all = candidates(lines);
  const prices = all.filter((c) => c.value >= 60 && c.value <= 200);
  const amounts = all.filter((c) => c.value >= 10 && c.value <= 20000);
  const litresC = all.filter((c) => c.value >= 0.1 && c.value <= 80);

  let best: { r: FuelReading; score: number } | null = null;
  for (const p of prices) {
    for (const l of litresC) {
      if (l === p || l.line === p.line && l.value === p.value) continue;
      const expected = l.value * p.value;
      for (const a of amounts) {
        if (a === p || a === l) continue;
        if (!near(a.value, expected, 0.015)) continue;
        let score = 10;
        if (p.tag === 'price') score += 4;
        if (l.tag === 'litres') score += 4;
        if (a.tag === 'amount') score += 4;
        if (p.tag && p.tag !== 'price') score -= 3;
        if (l.tag && l.tag !== 'litres') score -= 3;
        if (a.tag && a.tag !== 'amount') score -= 3;
        score -= [p, l, a].filter((c) => c.scaled).length * 1.5;
        if (knownPrice && near(p.value, knownPrice, 0.08)) score += 3;
        score -= Math.abs(a.value - expected) / expected * 50;
        if (!best || score > best.score) best = { r: { amount: round2(a.value), litres: round2(l.value), price: round2(p.value), sure: score >= 14 }, score };
      }
    }
  }
  if (best) return best.r;

  // No consistent triple: use labelled numbers and the known price.
  const pick = (tag: Tag, pool: Cand[]) => pool.find((c) => c.tag === tag && !c.scaled) ?? pool.find((c) => c.tag === tag);
  const price = pick('price', prices)?.value ?? knownPrice;
  const amount = pick('amount', amounts)?.value;
  const litres = pick('litres', litresC)?.value;
  if (price && amount) return { amount: round2(amount), litres: round2(amount / price), price: round2(price), sure: false };
  if (price && litres) return { amount: round2(litres * price), litres: round2(litres), price: round2(price), sure: false };
  return null;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
