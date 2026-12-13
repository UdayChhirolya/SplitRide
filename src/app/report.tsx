import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { SlideInLeft, SlideInRight } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { weekStart } from '@/domain/insights';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CATEGORY_LABEL } from '@/domain/activity';
import { formatDuration, formatKm, formatRupees } from '@/domain/format';
import { monthStart, nextMonth, periodReport, prevMonth } from '@/domain/report';
import { useBikeView } from '@/hooks/useBikeView';
import { space, useTheme } from '@/theme';
import { Avatar, Button, Card, Divider, Icon, NavBar, PURPOSES, Segmented, Text } from '@/ui';

type Span = 'week' | 'month';
const DAY = 86_400_000;
const WD = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** A week or a month on one screen: km per day, who rode how much, what it cost each, what the bike cost. Swipe for the one before. */
export default function Report() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { me, mate, meId, hasPartner, bike, rides, purchases, expenses, costByRide } = useBikeView();
  const [span, setSpan] = useState<Span>('week');
  const [thisMonth] = useState(() => monthStart(Date.now()));
  const [thisWeek] = useState(() => weekStart(Date.now()));
  const [openedAt] = useState(() => Date.now());
  const [thisDay] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); });
  const [start, setStart] = useState(thisWeek);
  const [dir, setDir] = useState<1 | -1>(1);
  const current = span === 'week' ? thisWeek : thisMonth;
  const end = span === 'week' ? start + 7 * DAY : nextMonth(start);
  const prevStart = span === 'week' ? start - 7 * DAY : prevMonth(start);
  const r = useMemo(() => periodReport(start, end, [me.id, mate.id], rides, purchases, expenses, costByRide), [start, end, me.id, mate.id, rides, purchases, expenses, costByRide]);
  // For the running week or month, compare with the same stretch of the one before.
  const beforeEnd = start === current ? prevStart + Math.max(DAY, openedAt - start) : start;
  const before = useMemo(() => periodReport(prevStart, beforeEnd, [me.id, mate.id], rides, purchases, expenses, costByRide), [prevStart, beforeEnd, me.id, mate.id, rides, purchases, expenses, costByRide]);
  const firstAt = useMemo(() => Math.min(thisMonth + 40 * DAY, ...rides.map((x) => x.endedAt), ...purchases.map((x) => x.at)), [rides, purchases, thisMonth]);
  const canBack = start > firstAt;
  const canNext = start < current;
  const label = span === 'week'
    ? start === thisWeek ? 'This week' : start === thisWeek - 7 * DAY ? 'Last week'
      : `${new Date(start).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date(end - 1).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
    : new Date(start).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const change = before.km > 0.05 ? Math.round(((r.km - before.km) / before.km) * 100) : null;
  const people = hasPartner ? [me, mate] : [me];

  const go = (by: 1 | -1) => {
    if (by < 0 && !canBack) return;
    if (by > 0 && !canNext) return;
    setDir(by);
    setStart(span === 'week' ? start + by * 7 * DAY : by > 0 ? nextMonth(start) : prevMonth(start));
  };
  const goRef = useRef(go);
  useLayoutEffect(() => { goRef.current = go; });
  const callGo = useCallback((by: 1 | -1) => goRef.current(by), []);
  const swipe = usePanGesture({
    activeOffsetX: [-12, 12],
    failOffsetY: [-14, 14],
    onDeactivate: (e) => {
      'worklet';
      if (e.translationX < -40 || e.velocityX < -450) scheduleOnRN(callGo, 1);
      else if (e.translationX > 40 || e.velocityX > 450) scheduleOnRN(callGo, -1);
    },
  });
  const pickSpan = (v: Span) => { setSpan(v); setDir(1); setStart(v === 'week' ? thisWeek : thisMonth); };

  const bars = r.days.map((km, i) => {
    const d = new Date(start + i * DAY + DAY / 2);
    return { label: span === 'week' ? WD[i] : (i % 5 === 0 || i === r.days.length - 1 ? String(d.getDate()) : ''), km, future: start + i * DAY > thisDay };
  });
  const busiest = r.days.reduce((best, km, i) => (km > (r.days[best] ?? 0) ? i : best), 0);

  const share = () => {
    const lines = [
      `${bike.name} · ${label}`,
      '',
      ...people.map((p) => `${p.name}: ${formatKm(r.people[p.id].km)} km · ${formatRupees(r.people[p.id].total)}`),
      `Bike: ${formatKm(r.km)} km in ${r.rides} rides`,
      `Petrol bought: ${formatRupees(r.petrolBought)} (${r.litresBought.toFixed(1)} L)`,
      r.expenses ? `Other expenses: ${formatRupees(r.expenses)}` : null,
      '— SplitRide',
    ].filter((x) => x !== null);
    Share.share({ message: lines.join('\n') }).catch(() => undefined);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Report" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} showsVerticalScrollIndicator={false}>
        <Segmented<Span> options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} value={span} onChange={pickSpan} />
        <View style={styles.month}>
          <Arrow icon="chevron-back" label="Earlier" disabled={!canBack} onPress={() => go(-1)} />
          <Text variant="title3" style={{ flex: 1, textAlign: 'center' }}>{label}</Text>
          <Arrow icon="chevron-forward" label="Later" disabled={!canNext} onPress={() => go(1)} />
        </View>

        <GestureDetector gesture={swipe}>
        <Animated.View key={`${span}-${start}`} entering={(dir > 0 ? SlideInRight : SlideInLeft).duration(260)} style={{ gap: space.lg }}>
        <Card style={{ gap: space.md }}>
          <View style={{ gap: 4 }}>
            <View style={styles.heroRow}>
              <Text variant="display" numeric>{formatKm(r.km)}</Text>
              <Text variant="title3" tone="secondary" style={{ marginBottom: 7 }}>km</Text>
            </View>
            <Text variant="footnote" tone="secondary" numeric>
              {r.rides} ride{r.rides === 1 ? '' : 's'}{r.ms ? ` · ${formatDuration(r.ms)} riding` : ''}
            </Text>
            {change != null && (
              <View style={[styles.pill, { backgroundColor: change > 0 ? colors.brandSoft : colors.fill }]}>
                <Icon name={change > 0 ? 'trending-up' : 'trending-down'} size={13} color={change > 0 ? colors.brand : colors.textSecondary} />
                <Text variant="caption" numeric color={change > 0 ? colors.brand : colors.textSecondary}>
                  {change > 0 ? '+' : ''}{change}% vs {start === current ? `same days last ${span}` : `the ${span} before`}
                </Text>
              </View>
            )}
          </View>
          <DayChart bars={bars} highlight={r.km > 0 ? busiest : -1} />
          {r.km > 0 && (
            <Text variant="caption" tone="tertiary">
              Busiest: {new Date(start + busiest * DAY + DAY / 2).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })} · {r.days[busiest].toFixed(1)} km
            </Text>
          )}
        </Card>

        <View style={styles.people}>
          {people.map((p) => {
            const x = r.people[p.id];
            return (
              <Card key={p.id} style={styles.person}>
                <View style={styles.who}>
                  <Avatar initial={p.initial} color={p.id === meId ? colors.rider.me : colors.rider.mate} size={26} />
                  <Text variant="callout" numberOfLines={1} style={{ flex: 1 }}>{p.id === meId ? 'You' : p.name}</Text>
                </View>
                <Text variant="title1" numeric>{formatRupees(x.total)}</Text>
                <View style={{ gap: 4 }}>
                  <Line label="Rode" value={`${formatKm(x.km)} km`} />
                  <Line label="Petrol used" value={formatRupees(x.petrol)} />
                  <Line label="Expenses" value={formatRupees(x.expenses)} />
                </View>
              </Card>
            );
          })}
        </View>
        {hasPartner && (
          <Text variant="footnote" tone="secondary" style={{ marginTop: -space.sm, paddingHorizontal: space.xxs }}>
            Rides together and shared expenses count half each. This is what each of you used, not what you paid.
          </Text>
        )}

        <Card style={{ gap: space.sm }}>
          <Text variant="headline">The bike</Text>
          <Line big label="Petrol bought" value={`${formatRupees(r.petrolBought)} · ${r.litresBought.toFixed(1)} L`} />
          <Divider />
          <Line big label="Petrol used by rides" value={formatRupees(r.petrolUsed)} />
          <Divider />
          <Line big label="Cost per km" value={r.perKm != null ? `${formatRupees(r.perKm, true)}` : '—'} />
          <Divider />
          <Line big label="Other expenses" value={formatRupees(r.expenses)} />
          {r.byCategory.length > 0 && (
            <View style={styles.cats}>
              {r.byCategory.map((c) => (
                <View key={c.category} style={[styles.cat, { backgroundColor: colors.fill }]}>
                  <Text variant="caption" tone="secondary">{CATEGORY_LABEL[c.category] ?? c.category}</Text>
                  <Text variant="caption" numeric style={{ fontFamily: 'Inter_600SemiBold' }}>{formatRupees(c.amount)}</Text>
                </View>
              ))}
            </View>
          )}
        </Card>

        {r.routes.length > 0 && (
          <Card style={{ gap: space.sm }}>
            <Text variant="headline">Usual trips</Text>
            {r.routes.map((x) => (
              <View key={`${x.from}-${x.to}`} style={styles.line}>
                <Text variant="callout" style={{ flex: 1 }} numberOfLines={1}>{x.from} → {x.to}</Text>
                <Text variant="footnote" tone="secondary" numeric>{x.n}× · {formatKm(x.km)} km</Text>
              </View>
            ))}
          </Card>
        )}
        {(() => {
          const mine = rides.filter((x) => x.startedAt >= start && x.startedAt < end && x.riderIds.includes(meId));
          const tagged = mine.filter((x) => x.purpose);
          if (!tagged.length) return null;
          const total = mine.reduce((a, x) => a + x.distanceKm, 0) || 1;
          const rows = PURPOSES.map((p) => ({ p, km: tagged.filter((x) => x.purpose === p.value).reduce((a, x) => a + x.distanceKm, 0) })).filter((x) => x.km > 0);
          const untagged = mine.filter((x) => !x.purpose).reduce((a, x) => a + x.distanceKm, 0);
          return (
            <Card style={{ gap: space.sm }}>
              <Text variant="headline">What your rides were for</Text>
              {rows.map((x) => (
                <View key={x.p.value} style={{ gap: 4 }}>
                  <View style={styles.line}>
                    <Icon name={x.p.icon} size={15} color={colors.textSecondary} />
                    <Text variant="callout" style={{ flex: 1 }}>{x.p.label}</Text>
                    <Text variant="footnote" tone="secondary" numeric>{formatKm(x.km)} km · {Math.round((x.km / total) * 100)}%</Text>
                  </View>
                  <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.fill, overflow: 'hidden' }}>
                    <View style={{ width: `${(x.km / total) * 100}%`, height: '100%', backgroundColor: colors.brand, borderRadius: 3 }} />
                  </View>
                </View>
              ))}
              {untagged > 0 && <Text variant="caption" tone="tertiary" numeric>{formatKm(untagged)} km not tagged. Tag a ride on its page.</Text>}
            </Card>
          );
        })()}
        </Animated.View>
        </GestureDetector>

        {r.rides === 0 && r.petrolBought === 0 && r.expenses === 0 ? (
          <Text variant="footnote" tone="tertiary" align="center">Nothing recorded in this period.</Text>
        ) : (
          <Button label="Share this report" icon="share-social-outline" variant="secondary" onPress={share} />
        )}
      </ScrollView>
    </View>
  );
}

function DayChart({ bars, highlight }: { bars: { label: string; km: number; future: boolean }[]; highlight: number }) {
  const { colors } = useTheme();
  const max = Math.max(1, ...bars.map((b) => b.km));
  const thin = bars.length > 10;
  return (
    <View style={{ gap: 4 }} accessibilityLabel="Km per day">
      <View style={[styles.chart, { gap: thin ? 2 : space.xs }]}>
        {bars.map((b, i) => (
          <View key={i} style={styles.chartCol}>
            <View style={[styles.chartBar, {
              height: `${Math.max(3, (b.km / max) * 100)}%`,
              backgroundColor: b.km <= 0 ? colors.fill : i === highlight ? colors.brand : colors.fillStrong,
              opacity: b.future ? 0.35 : 1, borderRadius: thin ? 2 : 6,
            }]} />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: thin ? 2 : space.xs }}>
        {bars.map((b, i) => (
          <Text key={i} variant="caption" tone={i === highlight ? 'brand' : 'tertiary'} align="center" numberOfLines={1} style={{ flex: 1, fontSize: thin ? 10 : 12, overflow: 'visible' }}>{b.label}</Text>
        ))}
      </View>
    </View>
  );
}

function Arrow({ icon, label, disabled, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={10} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      style={[styles.arrow, { backgroundColor: colors.surface, opacity: disabled ? 0.35 : 1 }]}>
      <Icon name={icon} size={18} color={colors.text} />
    </Pressable>
  );
}

function Line({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={styles.line}>
      <Text variant={big ? 'callout' : 'footnote'} tone="secondary">{label}</Text>
      <Text variant={big ? 'headline' : 'footnote'} numeric>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  month: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  arrow: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, marginTop: 4 },
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 96 },
  chartCol: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  chartBar: { width: '100%' },
  people: { flexDirection: 'row', gap: space.sm },
  person: { flex: 1, gap: space.sm, padding: space.md },
  who: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, minHeight: 28 },
  cats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: space.xxs },
  cat: { flexDirection: 'row', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
});
