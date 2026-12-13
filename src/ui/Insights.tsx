import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, SlideInLeft, SlideInRight, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { formatRupees } from '@/domain/format';
import type { WeekStats } from '@/domain/insights';
import { space, useTheme } from '@/theme';
import { Card } from './Card';
import { Icon } from './Icon';
import { Text } from './Text';

/** A number that counts up to its value, quickly, when it first shows or changes. */
export function CountUp({ value, decimals = 1, variant = 'title1' }: { value: number; decimals?: number; variant?: 'title1' | 'title2' | 'largeTitle' }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = Date.now(), a = from.current, b = value, ms = 650;
    let id = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      setShown(a + (b - a) * e);
      if (t < 1) id = requestAnimationFrame(step); else from.current = b;
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <Text variant={variant} numeric>{shown.toFixed(decimals)}</Text>;
}

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** This week at a glance: km, petrol cost, each rider's share, and a bar per day. Tap a day to read its km. */
export function WeekCard({ week, people, todayIndex, onPress, title = 'This week', onOlder, onNewer }: {
  week: WeekStats; people: { id: string; name: string; color: string }[]; todayIndex: number; onPress?: () => void;
  /** "This week", "Last week" or a date range. */
  title?: string;
  /** Swipe right (or tap ‹) for the week before; left (›) for the one after. */
  onOlder?: () => void;
  onNewer?: () => void;
}) {
  const { colors } = useTheme();
  const [picked, setPicked] = useState(todayIndex);
  const [shownTitle, setShownTitle] = useState(title);
  const [dir, setDir] = useState<1 | -1>(1);
  // A new week starts on its last day (or today), not on the day picked in another week.
  if (shownTitle !== title) { setShownTitle(title); setPicked(todayIndex); }
  const older = useCallback(() => { if (!onOlder) return; setDir(-1); onOlder(); }, [onOlder]);
  const newer = useCallback(() => { if (!onNewer) return; setDir(1); onNewer(); }, [onNewer]);
  const swipe = usePanGesture({
    activeOffsetX: [-8, 8],
    failOffsetY: [-12, 12],
    onDeactivate: (e) => {
      'worklet';
      if (e.translationX > 36 || e.velocityX > 450) scheduleOnRN(older);
      else if (e.translationX < -36 || e.velocityX < -450) scheduleOnRN(newer);
    },
  });
  const max = Math.max(1, ...week.days);
  const total = people.reduce((a, p) => a + (week.byRider[p.id] ?? 0), 0);
  const up = week.change != null && week.change > 0;
  const pick = (i: number) => {
    if (i > todayIndex) return;
    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
    setPicked(i);
  };
  return (
    <Card style={{ gap: space.md }}>
      <GestureDetector gesture={swipe}>
      <Animated.View key={title} entering={(dir > 0 ? SlideInRight : SlideInLeft).duration(240)} style={{ gap: space.md }}>
      <View style={styles.head}>
        <View style={{ gap: 2 }}>
          <View style={styles.titleRow}>
            <Pressable onPress={older} disabled={!onOlder} hitSlop={10} accessibilityRole="button" accessibilityLabel="Week before" style={{ opacity: onOlder ? 1 : 0.25 }}>
              <Icon name="chevron-back" size={15} color={colors.textSecondary} />
            </Pressable>
            <Text variant="subhead" tone="secondary">{title}</Text>
            <Pressable onPress={newer} disabled={!onNewer} hitSlop={10} accessibilityRole="button" accessibilityLabel="Week after" style={{ opacity: onNewer ? 1 : 0.25 }}>
              <Icon name="chevron-forward" size={15} color={colors.textSecondary} />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
            <CountUp value={week.km} />
            <Text variant="callout" tone="secondary">km</Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          {week.change != null && (
            <View style={[styles.pill, { backgroundColor: up ? colors.brandSoft : colors.fill }]}>
              <Icon name={up ? 'trending-up' : 'trending-down'} size={13} color={up ? colors.brand : colors.textSecondary} />
              <Text variant="caption" color={up ? colors.brand : colors.textSecondary} numeric>{up ? '+' : ''}{week.change}% vs week before</Text>
            </View>
          )}
          <Text variant="footnote" tone="secondary" numeric>{week.rides} {week.rides === 1 ? 'ride' : 'rides'} · {formatRupees(week.cost, true)} petrol</Text>
        </View>
      </View>

      <View style={styles.bars} accessibilityLabel="Km per day this week. Tap a day to see its km.">
        {week.days.map((v, i) => (
          <DayBar key={i} label={DAYS[i]} km={v} share={v / max} today={i === todayIndex} picked={i === picked} future={i > todayIndex} delay={i * 45} onPress={() => pick(i)} />
        ))}
      </View>
      <Animated.View key={picked} entering={FadeIn.duration(180)} style={styles.dayLine}>
        <Text variant="footnote" tone="secondary">{picked === todayIndex && title === 'This week' ? 'Today' : DAY_NAMES[picked]}</Text>
        <Text variant="footnote" numeric style={{ fontFamily: 'Inter_600SemiBold' }}>{week.days[picked] > 0 ? `${week.days[picked].toFixed(1)} km` : 'No rides'}</Text>
      </Animated.View>

      {total > 0 && people.length > 1 && (
        <View style={{ gap: space.xs }}>
          <View style={[styles.split, { backgroundColor: colors.fill }]}>
            {people.map((p) => <Grow key={p.id} share={(week.byRider[p.id] ?? 0) / total} color={p.color} />)}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {people.map((p) => (
              <Text key={p.id} variant="caption" tone="secondary" numeric>
                {p.name} · {(week.byRider[p.id] ?? 0).toFixed(1)} km ({Math.round(((week.byRider[p.id] ?? 0) / total) * 100)}%)
              </Text>
            ))}
          </View>
        </View>
      )}
      </Animated.View>
      </GestureDetector>
      {onPress && (
        <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.more, { borderTopColor: colors.separator, opacity: pressed ? 0.6 : 1 }]}>
          <Icon name="bar-chart-outline" size={16} color={colors.brand} />
          <Text variant="subhead" tone="brand" style={{ flex: 1 }}>Weekly and monthly report</Text>
          <Icon name="chevron-forward" size={16} color={colors.brand} />
        </Pressable>
      )}
    </Card>
  );
}

function DayBar({ label, km, share, today, picked, future, delay, onPress }: { label: string; km: number; share: number; today: boolean; picked: boolean; future: boolean; delay: number; onPress: () => void }) {
  const { colors } = useTheme();
  const h = useSharedValue(0);
  useEffect(() => { h.set(withDelay(delay, withTiming(share, { duration: 520, easing: Easing.out(Easing.cubic) }))); }, [share, delay, h]);
  const style = useAnimatedStyle(() => ({ height: `${Math.max(4, h.get() * 100)}%` }));
  const fill = km <= 0 ? colors.fill : picked ? colors.brand : today ? colors.brand : colors.fillStrong;
  return (
    <Pressable onPress={onPress} disabled={future} accessibilityRole="button" accessibilityLabel={`${label}: ${km.toFixed(1)} km`} style={styles.dayCol}>
      <View style={styles.dayTrack}>
        <Animated.View style={[styles.dayFill, { backgroundColor: fill, opacity: future ? 0.4 : picked || today ? 1 : 0.9 }, style]} />
      </View>
      <View style={[styles.dayLabel, picked && { backgroundColor: colors.brandSoft }]}>
        <Text variant="caption" tone={picked ? 'brand' : 'tertiary'} style={picked ? { fontFamily: 'Inter_600SemiBold' } : undefined}>{label}</Text>
      </View>
    </Pressable>
  );
}

function Grow({ share, color }: { share: number; color: string }) {
  const w = useSharedValue(0);
  useEffect(() => { w.set(withTiming(share, { duration: 600, easing: Easing.out(Easing.cubic) })); }, [share, w]);
  const style = useAnimatedStyle(() => ({ width: `${w.get() * 100}%` }));
  return <Animated.View style={[{ height: '100%', backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  bars: { flexDirection: 'row', gap: space.xs, height: 84 },
  dayCol: { flex: 1, alignItems: 'center', gap: 4 },
  dayTrack: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  dayFill: { width: '100%', borderRadius: 6 },
  dayLabel: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  dayLine: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -space.xs },
  more: { flexDirection: 'row', alignItems: 'center', gap: space.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  split: { height: 8, borderRadius: 4, overflow: 'hidden', flexDirection: 'row' },
});
