import { describeActivity } from '../activity';

const names: Record<string, string> = { a: 'Uday', b: 'Arjun' };
const nameOf = (id: string) => names[id] ?? 'Former rider';

test('ride edit shows old and new values', () => {
  const t = describeActivity({ kind: 'ride_edited', actor_name: 'Arjun', reason: 'Odometer', before: { distance_km: 7, rider_ids: ['a'] }, after: { distance_km: 8, rider_ids: ['a', 'b'] } }, nameOf);
  expect(t.tone).toBe('edit');
  expect(t.lines).toEqual(['Distance: 7.0 km → 8.0 km', 'Who rode: Uday → Together']);
});

test('fuel edit shows the old split', () => {
  const t = describeActivity({
    kind: 'fuel_edited', actor_name: 'Uday', reason: 'Bill',
    before: { amount: '210.00', split: [{ user_id: 'a', amount: 105 }, { user_id: 'b', amount: 105 }] },
    after: { amount: 220, split: [{ user_id: 'a', amount: 220 }] },
  }, nameOf);
  expect(t.lines).toEqual(['Amount: ₹210 → ₹220', 'Split: Uday ₹105, Arjun ₹105 → Uday ₹220']);
});

test('removed riders still read sensibly', () => {
  const t = describeActivity({ kind: 'payment', actor_name: 'Uday', reason: null, before: null, after: { from: 'x', to: 'a', amount: 50 } }, nameOf);
  expect(t.lines[0]).toBe('Former rider paid Uday ₹50');
});
