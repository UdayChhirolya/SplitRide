import { usePrefs } from '@/store/extras';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, SlideInLeft, SlideInRight } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTrips } from '@/store/trips';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { averageKmh, formatDuration, formatKm } from '@/domain/format';
import { startOfDay, useBikeView, useNow } from '@/hooks/useBikeView';
import { space, useTheme } from '@/theme';
import { Card, Icon, LargeHeader, Legend, ListSection, RideRow, Segmented, SplitBar, Stagger, Text } from '@/ui';
import { useTabBarSpace } from '@/ui/TabPager';

type Range = 'today' | 'week' | 'month' | 'all';
type Who = 'me' | 'mate' | 'together';
const DAY = 86_400_000;
const RANGES: Range[] = ['today', 'week', 'month', 'all'];

export default function Rides() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const { rides, me, mate, meId, riderColor, costByRide } = useBikeView();
  const [range, setRangeState] = useState<Range>(() => usePrefs.getState().ridesRange ?? 'today');
  const setRange = (r: Range | ((cur: Range) => Range)) => setRangeState((cur) => { const next = typeof r === 'function' ? r(cur) : r; usePrefs.getState().set({ ridesRange: next }); return next; });
  const [who, setWho] = useState<Who | null>(null);
  const [dir, setDir] = useState<1 | -1>(1);
  const pickRange = useCallback((r: Range) => {
    setRange((cur) => { setDir(RANGES.indexOf(r) >= RANGES.indexOf(cur) ? 1 : -1); return r; });
  }, []);
  const step = useCallback((by: 1 | -1) => {
    setRange((cur) => {
      const next = RANGES[Math.max(0, Math.min(RANGES.length - 1, RANGES.indexOf(cur) + by))];
      setDir(by);
      return next;
    });
  }, []);
  // Swipe the summary sideways to move between Today, 7 days, 30 days and All.
  // It starts sooner than the tab swipe, so here it wins; elsewhere tabs still swipe.
  const swipe = usePanGesture({
    activeOffsetX: [-8, 8],
    failOffsetY: [-12, 12],
    onDeactivate: (e) => {
      'worklet';
      if (e.translationX < -36 || e.velocityX < -450) scheduleOnRN(step, 1);
      else if (e.translationX > 36 || e.velocityX > 450) scheduleOnRN(step, -1);
    },
  });
  const trips = useTrips((s) => s.trips);
  // Every visit starts on today's rides, everyone's.
  useFocusEffect(useCallback(() => { setRange('today'); setWho(null); }, []));
  const now = useNow(60_000);

  const from = useMemo(() => {
    const today = startOfDay(now);
    return range === 'today' ? today : range === 'week' ? today - 6 * DAY : range === 'month' ? today - 29 * DAY : 0;
  }, [range, now]);

  const list = useMemo(() => rides.filter((r) => r.endedAt >= from).sort((a, b) => b.endedAt - a.endedAt), [rides, from]);
  const totals = useMemo(() => {
    const t = { me: 0, mate: 0, together: 0 };
    for (const r of list) {
      if (r.riderIds.length > 1) t.together += r.distanceKm;
      else if (r.riderIds[0] === meId) t.me += r.distanceKm;
      else t.mate += r.distanceKm;
    }
    return t;
  }, [list, meId]);
  const total = totals.me + totals.mate + totals.together;
  const stats = useMemo(() => {
    const ms = list.reduce((a, r) => a + (r.endedAt - r.startedAt), 0);
    const longest = list.reduce<(typeof list)[number] | null>((a, r) => (!a || r.distanceKm > a.distanceKm ? r : a), null);
    return { ms, avg: averageKmh(total, ms), longest };
  }, [list, total]);

  const whoOf = useCallback((r: { riderIds: string[] }): Who => (r.riderIds.length > 1 ? 'together' : r.riderIds[0] === meId ? 'me' : 'mate'), [meId]);
  const shown = useMemo(() => (who ? list.filter((r) => whoOf(r) === who) : list), [list, who, whoOf]);
  const groups = useMemo(() => {
    const m = new Map<number, typeof list>();
    for (const r of shown) {
      const k = startOfDay(r.endedAt);
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [shown]);
  const pick = (w: Who) => setWho((c) => (c === w ? null : w));
  const whoName = { me: me.name, mate: mate.name, together: 'Together' };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + space.xs, paddingBottom: tabSpace }]} showsVerticalScrollIndicator={false}>
      <Stagger>
      <LargeHeader
        title="Rides"
        trailing={
          <Pressable
            onPress={() => router.push('/ride/add')}
            accessibilityRole="button"
            accessibilityLabel="Add a missed ride"
            hitSlop={8}
            style={[styles.add, { backgroundColor: colors.brandSoft }]}
          >
            <Icon name="add" size={18} color={colors.brand} />
            <Text variant="subhead" tone="brand" style={{ fontFamily: 'Inter_600SemiBold' }}>Add ride</Text>
          </Pressable>
        }
      />
      <Segmented<Range>
        options={[{ value: 'today', label: 'Today' }, { value: 'week', label: '7 days' }, { value: 'month', label: '30 days' }, { value: 'all', label: 'All' }]}
        value={range}
        onChange={pickRange}
      />

      <GestureDetector gesture={swipe}>
      <Animated.View key={range} entering={(dir > 0 ? SlideInRight : SlideInLeft).duration(260)}>
      <Card style={{ gap: space.md }}>
        <View style={styles.between}>
          <View>
            <Text variant="subhead" tone="secondary">Bike distance</Text>
            <View style={styles.heroRow}>
              <Text variant="display" numeric>{formatKm(total)}</Text>
              <Text variant="title3" tone="secondary" style={{ marginBottom: 6 }}>km</Text>
            </View>
          </View>
          <Text variant="footnote" tone="secondary" numeric>{list.length} ride{list.length === 1 ? '' : 's'}</Text>
        </View>
        <SplitBar height={10} parts={[
          { key: 'me', value: totals.me, color: colors.rider.me },
          { key: 'mate', value: totals.mate, color: colors.rider.mate },
          { key: 'together', value: totals.together, color: colors.rider.together },
        ]} />
        <View style={styles.legend}>
          {(['me', 'mate', 'together'] as const).map((w) => (
            <Pressable key={w} onPress={() => pick(w)} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: who === w }}
              accessibilityHint="Shows only these rides below"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : who && who !== w ? 0.35 : 1 })}>
              <Legend color={colors.rider[w]} label={whoName[w]} value={`${formatKm(totals[w])} km`} />
            </Pressable>
          ))}
        </View>
        {who ? (
          <Pressable onPress={() => setWho(null)} accessibilityRole="button" style={[styles.filter, { backgroundColor: colors.fill }]}>
            <Text variant="footnote" tone="secondary">Showing {who === 'together' ? 'rides together' : `${whoName[who]}'s rides`} · {shown.length}</Text>
            <Icon name="close-circle" size={15} color={colors.textTertiary} />
          </Pressable>
        ) : list.length > 1 ? (
          <Text variant="caption" tone="tertiary">Tap a name to see only those rides</Text>
        ) : null}
        {list.length > 0 && (
          <View style={[styles.stats, { borderTopColor: colors.separator }]}>
            <Stat label="Time riding" value={formatDuration(stats.ms)} />
            <Stat label="Avg speed" value={stats.avg ? `${Math.round(stats.avg)} km/h` : '—'} />
            <Stat label="Longest" value={stats.longest ? `${formatKm(stats.longest.distanceKm)} km` : '—'} onPress={stats.longest ? () => router.push({ pathname: '/ride/[id]', params: { id: stats.longest!.id } }) : undefined} />
          </View>
        )}
      </Card>
      </Animated.View>
      </GestureDetector>

      {groups.length === 0 ? (
        <Card style={{ alignItems: 'center', gap: space.xs, paddingVertical: space.xxl }}>
          <Icon name="map-outline" size={30} color={colors.textTertiary} />
          <Text variant="headline">{who ? 'None of these rides here' : 'No rides in this period'}</Text>
          <Text variant="footnote" tone="secondary" align="center">Rides start on their own once the bike is moving. Missed one? Tap Add ride.</Text>
        </Card>
      ) : (
        groups.slice(0, 20).map(([day, items]) => (
          <Animated.View key={`${range}-${day}`} entering={FadeIn.duration(220)}>
          <ListSection title={dayTitle(day)}>
            {items.map((r, i) => (
              <RideRow
                key={r.id}
                ride={r}
                me={me}
                mate={mate}
                meId={meId}
                color={riderColor(r.riderIds)}
                cost={costByRide.get(r.id)}
                last={i === items.length - 1}
                onPress={() => router.push({ pathname: '/ride/[id]', params: { id: r.id } })}
              />
            ))}
          </ListSection>
          </Animated.View>
        ))
      )}

      <Card onPress={() => router.push('/trips')} style={styles.trips}>
        <View style={[styles.tripIcon, { backgroundColor: colors.fill }]}><Icon name="train-outline" size={18} color={colors.textSecondary} /></View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="headline">Other trips</Text>
          <Text variant="footnote" tone="secondary">
            {trips.length ? `${trips.length} trip${trips.length === 1 ? '' : 's'} by metro, auto or cab · not on the bike` : 'Metro, auto or cab trips you mark as not the bike'}
          </Text>
        </View>
        <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
      </Card>
      </Stagger>
    </ScrollView>
  );
}

function Stat({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={{ flex: 1, gap: 2 }} accessibilityRole={onPress ? 'button' : undefined}>
      <Text variant="caption" tone="secondary">{label}</Text>
      <Text variant="headline" numeric>{value}</Text>
    </Pressable>
  );
}

function dayTitle(day: number) {
  const today = startOfDay(Date.now());
  if (day === today) return 'Today';
  if (day === today - DAY) return 'Yesterday';
  return new Date(day).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, paddingBottom: space.xxxl, gap: space.lg },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: 6 },
  stats: { flexDirection: 'row', gap: space.sm, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  filter: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingHorizontal: 10, height: 28, borderRadius: 14 },
  trips: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  tripIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 10, paddingRight: 12, height: 34, borderRadius: 17 },
});
