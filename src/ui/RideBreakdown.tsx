import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, LinearTransition, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { formatDuration } from '@/domain/format';
import type { RideStats } from '@/domain/rideStats';
import { elevation, radius, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

const mins = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? '<1 min' : formatDuration(m * 60_000);
};
const km = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));
const clock = (ms: number) => formatDuration(ms, true).replace(/^0(\d:)/, '$1');

/**
 * How a ride went, folded into one line until tapped: moving versus stopped,
 * then how long each km (or 5 km) took, the quickest in green and the
 * slowest in amber.
 */
export function RideBreakdown({ stats }: { stats: RideStats }) {
  const { colors, dark } = useTheme();
  const [open, setOpen] = useState(false);
  const moving = Math.max(0, stats.movingMs);
  const total = Math.max(1, moving + stats.stoppedMs);
  const maxKmh = Math.max(1, ...stats.splits.map((s) => s.kmh));
  const unit = stats.step === 1 ? 'km' : `${stats.step} km`;
  const summary = `${mins(moving)} moving · ${stats.stops ? `${stats.stops} ${stats.stops === 1 ? 'stop' : 'stops'}` : 'no stops'}`;

  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: withTiming(open ? '180deg' : '0deg', { duration: 220 }) }] }));

  return (
    <Animated.View layout={LinearTransition.duration(220)} style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? 'Hides the details' : 'Shows time moving, stops and each stretch of the ride'}
        style={({ pressed }) => [styles.head, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="headline">How the ride went</Text>
          <Text variant="footnote" tone="secondary">{summary}</Text>
        </View>
        <Animated.View style={[styles.chev, { backgroundColor: colors.fill }, chevron]}>
          <Icon name="chevron-down" size={16} color={colors.textSecondary} />
        </Animated.View>
      </Pressable>

      {open && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.body}>
          <View style={{ gap: space.sm }}>
            <View style={[styles.bar, { backgroundColor: colors.fill }]}>
              <View style={{ flex: moving / total, backgroundColor: colors.brand }} />
              {stats.stoppedMs > 0 && <View style={{ flex: stats.stoppedMs / total, backgroundColor: colors.warning }} />}
            </View>
            <View style={styles.between}>
              <Legend color={colors.brand} label="Moving" value={mins(moving)} />
              <Legend color={colors.warning} label={stats.stops ? `Stopped · ${stats.stops} ${stats.stops === 1 ? 'stop' : 'stops'}` : 'Stopped'} value={mins(stats.stoppedMs)} right />
            </View>
          </View>

          {stats.splits.length > 1 && (
            <View style={{ gap: 2 }}>
              <Text variant="subhead" tone="secondary" style={{ marginBottom: space.xs }}>Each {unit}</Text>
              {stats.splits.map((s, i) => {
                const best = i === stats.fastest;
                const worst = i === stats.slowest;
                return (
                  <View key={i} style={styles.split}>
                    <Text variant="footnote" tone="secondary" numeric style={styles.splitKm}>{km(s.fromKm)}–{km(s.toKm)}</Text>
                    <View style={styles.splitTrack}>
                      <View style={{ width: `${Math.max(6, (s.kmh / maxKmh) * 100)}%`, height: '100%', borderRadius: 3, backgroundColor: best ? colors.brand : worst ? colors.warning : colors.fillStrong }} />
                    </View>
                    <Text variant="footnote" numeric style={styles.splitTime}>{clock(s.ms)}</Text>
                    <Text variant="caption" tone={best ? 'brand' : 'tertiary'} numeric style={styles.splitKmh}>{Math.round(s.kmh)} km/h</Text>
                  </View>
                );
              })}
            </View>
          )}
        </Animated.View>
      )}
    </Animated.View>
  );
}

function Legend({ color, label, value, right }: { color: string; label: string; value: string; right?: boolean }) {
  return (
    <View style={{ alignItems: right ? 'flex-end' : 'flex-start', gap: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        <Text variant="caption" tone="secondary">{label}</Text>
      </View>
      <Text variant="headline" numeric>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  chev: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.xl },
  between: { flexDirection: 'row', justifyContent: 'space-between' },
  bar: { height: 10, borderRadius: 5, overflow: 'hidden', flexDirection: 'row', gap: 2 },
  split: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 28 },
  splitKm: { width: 50 },
  splitTrack: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  splitTime: { width: 44, textAlign: 'right' },
  splitKmh: { width: 56, textAlign: 'right' },
});
