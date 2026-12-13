import { useEffect, useMemo } from 'react';
import { ScrollView, Share, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatKm, formatRupees } from '@/domain/format';
import { confirm } from '@/lib/confirm';
import { useBikeView } from '@/hooks/useBikeView';
import { useBike } from '@/store/bike';
import { space, useTheme } from '@/theme';
import { Button, Card, DetailRow, Disclosure, IconTile, LargeHeader, Legend, ListRow, ListSection, Text, Stagger } from '@/ui';
import { useTabBarSpace } from '@/ui/TabPager';
import { router } from 'expo-router';

export default function Money() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const { settlement, me, mate, meId, nameOf, payments, inv, rides, purchases, bike, hasPartner, expenses, costByRide } = useBikeView();
  const sharedExpenses = expenses.filter((e) => e.split === 'equal').reduce((a, e) => a + e.amount, 0);
  const t = settlement.transfer;
  const iOwe = t?.from === meId;

  const month = useMemo(() => {
    const d = new Date();
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const list = rides.filter((r) => r.endedAt >= start);
    const solo = (id: string) => list.filter((r) => r.riderIds.length === 1 && r.riderIds[0] === id).reduce((a, r) => a + r.distanceKm, 0);
    const together = list.filter((r) => r.riderIds.length > 1).reduce((a, r) => a + r.distanceKm, 0);
    const fuel = purchases.filter((p) => p.at >= start);
    return {
      label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      me: solo(me.id), mate: solo(mate.id), together, rides: list.length,
      spent: fuel.reduce((a, p) => a + p.amount, 0), litres: fuel.reduce((a, p) => a + p.litres, 0),
    };
  }, [rides, purchases, me.id, mate.id]);

  // Petrol each rider used, month by month: the last six months.
  const history = useMemo(() => {
    const now = new Date();
    const out: { label: string; me: number; mate: number }[] = [];
    for (let k = 5; k >= 0; k--) {
      const from = new Date(now.getFullYear(), now.getMonth() - k, 1).getTime();
      const to = new Date(now.getFullYear(), now.getMonth() - k + 1, 1).getTime();
      let a = 0, b = 0;
      for (const r of rides) {
        if (r.endedAt < from || r.endedAt >= to) continue;
        const c = (costByRide.get(r.id) ?? 0) / r.riderIds.length;
        if (r.riderIds.includes(me.id)) a += c;
        if (r.riderIds.includes(mate.id)) b += c;
      }
      out.push({ label: new Date(from).toLocaleDateString('en-IN', { month: 'short' }), me: a, mate: b });
    }
    return out;
  }, [rides, costByRide, me.id, mate.id]);
  const remind = () => {
    if (!t) return;
    Share.share({ message: `Hi ${nameOf(t.from)}, petrol split for ${bike.name}: you owe me ${formatRupees(t.amount)} (paid vs. fuel each of us used, from SplitRide).` }).catch(() => undefined);
  };

  const shareSummary = () => {
    const lines = [
      `${bike.name} · ${month.label}`,
      '',
      `${me.name}: ${formatKm(month.me)} km`,
      hasPartner ? `${mate.name}: ${formatKm(month.mate)} km` : null,
      hasPartner ? `Together: ${formatKm(month.together)} km (split 50/50)` : null,
      `Bike total: ${formatKm(month.me + month.mate + month.together)} km in ${month.rides} rides`,
      `Petrol: ${formatRupees(month.spent)} for ${month.litres.toFixed(1)} L`,
      '',
      t ? `${t.from === meId ? me.name : nameOf(t.from)} pays ${t.to === meId ? me.name : nameOf(t.to)} ${formatRupees(t.amount)} to settle up.` : 'All settled up.',
      '— SplitRide',
    ].filter((l) => l !== null);
    Share.share({ message: lines.join('\n') }).catch(() => undefined);
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + space.xs, paddingBottom: tabSpace }]} showsVerticalScrollIndicator={false}>
      <Stagger>
      <LargeHeader title="Money" />

      <Card style={{ gap: space.lg }}>
        <View style={{ gap: 4 }}>
          <Text variant="subhead" tone="secondary">{t ? (iOwe ? `You owe ${nameOf(t.to)}` : `${nameOf(t.from)} owes you`) : 'Petrol money'}</Text>
          <Text variant="display" numeric color={t ? (iOwe ? colors.danger : colors.brand) : colors.text}>{t ? formatRupees(t.amount) : 'All settled'}</Text>
          <Text variant="footnote" tone="secondary">
            {t
              ? `${iOwe ? 'You' : nameOf(t.from)} used more than ${iOwe ? 'you' : 'they'} paid for${sharedExpenses ? ' (petrol and shared expenses)' : ''}. Paying this makes you even, with the fuel left in the tank shared equally.`
              : 'What each of you paid matches the petrol each of you used.'}
          </Text>
        </View>
        {t && (
          <Button
            label={`Mark ${formatRupees(t.amount)} as paid`}
            icon="checkmark-circle"
            variant={iOwe ? 'primary' : 'secondary'}
            onPress={() =>
              confirm(`Mark ${formatRupees(t.amount)} as paid?`, `${t.from === meId ? 'You paid' : `${nameOf(t.from)} paid`} ${t.to === meId ? 'you' : nameOf(t.to)} outside the app (cash or UPI).`, 'Mark paid', () =>
                useBike.getState().recordPayment({ from: t.from, to: t.to, amount: Math.round(t.amount) }))
            }
          />
        )}
        {t && !iOwe && (
          <Button label={`Remind ${nameOf(t.from)}`} icon="logo-whatsapp" variant="tinted" size="md" onPress={remind} />
        )}
        <Button label="Share this month's summary" icon="share-social-outline" variant="plain" size="md" onPress={shareSummary} />
      </Card>

      <Card style={{ gap: space.md }}>
        <View style={{ gap: 2 }}>
          <Text variant="headline">Paid vs. used</Text>
          <Text variant="footnote" tone="secondary">What each of you paid for petrol{sharedExpenses ? ' and shared expenses' : ''}, against what you used.</Text>
        </View>
        <PaidUsed people={(hasPartner ? [me, mate] : [me]).map((m) => ({
          id: m.id, name: m.id === meId ? 'You' : m.name, color: m.id === meId ? colors.rider.me : colors.rider.mate,
          paid: settlement.perUser[m.id].contributed, used: settlement.perUser[m.id].usageCost, balance: settlement.perUser[m.id].balance,
        }))} />
      </Card>

      {history.some((h) => h.me + h.mate > 0) && (
        <Card style={{ gap: space.md }}>
          <View style={{ gap: 2 }}>
            <Text variant="headline">Petrol used each month</Text>
            <Text variant="footnote" tone="secondary">Rides together count half to each.</Text>
          </View>
          <MonthBars data={history} meColor={colors.rider.me} mateColor={colors.rider.mate} showMate={hasPartner} />
          <View style={styles.legend}>
            <Legend color={colors.rider.me} label="You" value={formatRupees(history[5].me)} />
            {hasPartner && <Legend color={colors.rider.mate} label={mate.name} value={formatRupees(history[5].mate)} />}
            <Text variant="caption" tone="tertiary">this month</Text>
          </View>
        </Card>
      )}

      <Disclosure title="How it adds up" subtitle="Usage, fuel left in the tank, average price" icon="calculator-outline">
        <Text variant="footnote" tone="secondary">
          Used = each ride’s estimated litres × the tank’s average price at the time. Rides taken together are split 50/50.{sharedExpenses ? ' Shared expenses are included: the payer paid all, each used half.' : ''}
        </Text>
        {[me, mate].map((m) => {
          const u = settlement.perUser[m.id];
          return <DetailRow key={m.id} label={m.name} hint={`${Math.round(u.distanceKm)} km · ${Math.round(u.sharedKm)} km together`} value={`${u.litres.toFixed(1)} L · ${formatRupees(u.usageCost)}`} />;
        })}
        <DetailRow label="Fuel left in tank" value={formatRupees(inv.value)} />
        <DetailRow label="Average price" value={`${formatRupees(inv.avgCostPerLitre, true)}/L`} />
      </Disclosure>

      {(() => {
        const owed = rides.filter((r) => r.guest && r.riderIds.includes(meId));
        if (!owed.length) return null;
        const open = owed.filter((r) => !r.guest!.paidAt);
        return (
          <ListSection title="Friends who rode" footer="Their petrol stays on your share, so it's yours to collect. Tap a ride to mark it paid.">
            {owed.slice(-6).reverse().map((r, i, arr) => (
              <ListRow key={r.id}
                leading={<IconTile icon={r.guest!.paidAt ? 'checkmark-circle' : 'person-add'} color={r.guest!.paidAt ? colors.brand : colors.warning} />}
                title={r.guest!.name}
                subtitle={`${new Date(r.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · ${formatKm(r.distanceKm)} km${r.guest!.paidAt ? ' · paid' : ''}`}
                value={formatRupees(costByRide.get(r.id) ?? 0)}
                valueColor={r.guest!.paidAt ? colors.textTertiary : undefined}
                chevron onPress={() => router.push({ pathname: '/ride/[id]', params: { id: r.id } })} last={i === arr.length - 1} />
            ))}
            {open.length > 1 && <ListRow title="To collect" value={formatRupees(open.reduce((a, r) => a + (costByRide.get(r.id) ?? 0), 0))} last />}
          </ListSection>
        );
      })()}

      <ListSection title="Other expenses" action="See all" onAction={() => router.push('/expenses')}>
        <ListRow
          leading={<IconTile icon="wallet" color={colors.hand} />}
          title={expenses.length ? `${expenses.length} expense${expenses.length === 1 ? '' : 's'}` : 'Service, puncture, wash…'}
          subtitle={expenses.length ? `${formatRupees(sharedExpenses)} shared 50/50` : 'Add one and it’s split with the petrol money'}
          value={expenses.length ? formatRupees(expenses.reduce((a, e) => a + e.amount, 0)) : undefined}
          chevron
          onPress={() => router.push(expenses.length ? '/expenses' : '/expenses/add')}
          last
        />
      </ListSection>

      {payments.length > 0 && (
        <Disclosure title="Payments" subtitle={`${payments.length} settled · last ${new Date(payments[payments.length - 1].at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`} icon="checkmark-done-outline">
          {[...payments].reverse().slice(0, 30).map((p) => (
            <DetailRow key={p.id} label={`${nameOf(p.from)} paid ${nameOf(p.to) === 'You' ? 'you' : nameOf(p.to)}`} hint={new Date(p.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} value={formatRupees(p.amount)} />
          ))}
        </Disclosure>
      )}
      </Stagger>
    </ScrollView>
  );
}

type PU = { id: string; name: string; color: string; paid: number; used: number; balance: number };

/** Two bars per rider: what they paid, what they used. The gap is the balance. */
function PaidUsed({ people }: { people: PU[] }) {
  const { colors } = useTheme();
  const max = Math.max(1, ...people.flatMap((p) => [p.paid, p.used]));
  return (
    <View style={{ gap: space.lg }}>
      {people.map((p) => (
        <View key={p.id} style={{ gap: 6 }}>
          <View style={styles.between}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={[styles.swatch, { backgroundColor: p.color }]} />
              <Text variant="callout">{p.name}</Text>
            </View>
            <Text variant="subhead" numeric color={p.balance >= 0 ? colors.brand : colors.danger}>
              {p.balance >= 0 ? '+' : '−'}{formatRupees(Math.abs(p.balance))}
            </Text>
          </View>
          <Bar label="Paid" value={p.paid} share={p.paid / max} color={p.color} />
          <Bar label="Used" value={p.used} share={p.used / max} color={colors.fillStrong} />
        </View>
      ))}
    </View>
  );
}

function Bar({ label, value, share, color }: { label: string; value: number; share: number; color: string }) {
  const { colors } = useTheme();
  const w = useSharedValue(0);
  useEffect(() => { w.set(withTiming(share, { duration: 600, easing: Easing.out(Easing.cubic) })); }, [share, w]);
  const style = useAnimatedStyle(() => ({ width: `${Math.max(1, w.get() * 100)}%` }));
  return (
    <View style={styles.barRow}>
      <Text variant="caption" tone="secondary" style={{ width: 34 }}>{label}</Text>
      <View style={[styles.track, { backgroundColor: colors.fill }]}>
        <Animated.View style={[styles.fill, { backgroundColor: color }, style]} />
      </View>
      <Text variant="caption" numeric style={{ width: 64, textAlign: 'right' }}>{formatRupees(value)}</Text>
    </View>
  );
}

function MonthBars({ data, meColor, mateColor, showMate }: { data: { label: string; me: number; mate: number }[]; meColor: string; mateColor: string; showMate: boolean }) {
  const { colors } = useTheme();
  const max = Math.max(1, ...data.map((d) => d.me + (showMate ? d.mate : 0)));
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.months}>
        {data.map((d, i) => (
          <View key={i} style={styles.monthCol}>
            <View style={{ width: '62%', height: `${Math.max(2, ((d.me + (showMate ? d.mate : 0)) / max) * 100)}%`, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.fill }}>
              {showMate && <View style={{ flex: d.mate || 0.0001, backgroundColor: mateColor }} />}
              <View style={{ flex: d.me || 0.0001, backgroundColor: meColor }} />
            </View>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {data.map((d, i) => <Text key={i} variant="caption" tone={i === data.length - 1 ? 'primary' : 'tertiary'} align="center" style={{ flex: 1 }}>{d.label}</Text>)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  swatch: { width: 10, height: 10, borderRadius: 5 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  track: { flex: 1, height: 10, borderRadius: 5, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 5 },
  months: { flexDirection: 'row', alignItems: 'flex-end', height: 110 },
  monthCol: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  legend: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: space.lg, rowGap: 4 },
  page: { paddingHorizontal: space.lg, paddingBottom: space.xxxl, gap: space.lg },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tableHead: { flexDirection: 'row', paddingTop: space.md, paddingBottom: space.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md },
  col: { flex: 1, textAlign: 'right' },
});
