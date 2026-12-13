import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { formatClock, formatDuration } from '@/domain/format';
import type { Ghost } from '@/domain/ghost';
import { SMOOTH_RULES, type SmoothScore } from '@/domain/smooth';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

const BIKE = require('../../assets/ride-bike.png');

/**
 * Smooth riding, closed by default: just the score out of 100. Tap to open what
 * took points off, the moments it happened, and the exact rules.
 */
export function SmoothCard({ s }: { s: SmoothScore }) {
  const { colors, dark } = useTheme();
  const [open, setOpen] = useState(false);
  const [how, setHow] = useState(false);
  const R = SMOOTH_RULES;
  const tone = s.score >= 90 ? colors.brand : s.score >= 75 ? colors.rider.me : s.score >= 60 ? colors.warning : colors.danger;
  const size = 46, stroke = 5, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const share = s.movingMs > 0 ? Math.round((s.fastMs / s.movingMs) * 100) : 0;
  const rows = [
    { label: 'Hard brakes', value: `${s.brakes}`, minus: s.minus.brakes },
    { label: 'Quick starts', value: `${s.starts}`, minus: s.minus.starts },
    { label: `Above ${R.fastKmh} km/h`, value: s.fastMs ? `${share}% of ride` : 'None', minus: s.minus.fast },
  ];
  const toggle = () => {
    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
    setOpen((o) => !o);
  };
  const toggleHow = () => {
    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
    setHow((o) => !o);
  };
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, gap: open ? space.md : 0 }, elevation(colors, dark)]}>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Smooth riding ${s.score} out of 100, ${s.label}`} style={styles.row}>
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
            <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.fill} strokeWidth={stroke} fill="none" />
            <Circle cx={size / 2} cy={size / 2} r={r} stroke={tone} strokeWidth={stroke} fill="none" strokeLinecap="round"
              strokeDasharray={`${(c * s.score) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
          </Svg>
          <Icon name="speedometer-outline" size={18} color={tone} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="callout">Smooth riding</Text>
          <Text variant="footnote" color={tone}>{s.label}</Text>
        </View>
        <Text variant="title3" numeric>{s.score}<Text variant="footnote" tone="secondary">/100</Text></Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textTertiary} />
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(180)} style={{ gap: space.sm }}>
          <Text variant="footnote" tone="secondary">Starts at 100. Three things take points off:</Text>
          {rows.map((x) => (
            <View key={x.label} style={styles.between}>
              <Text variant="callout" style={{ flex: 1 }}>{x.label}</Text>
              <Text variant="callout" numeric tone="secondary" style={{ textAlign: 'right' }}>{x.value}</Text>
              <Text variant="callout" numeric color={x.minus ? colors.danger : colors.textTertiary} style={{ width: 44, textAlign: 'right', fontFamily: fonts.semibold }}>{x.minus ? `−${x.minus}` : '0'}</Text>
            </View>
          ))}
          <Pressable onPress={toggleHow} accessibilityRole="button" accessibilityState={{ expanded: how }} hitSlop={6} style={[styles.between, { paddingTop: 4 }]}>
            <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>How it works</Text>
            <Icon name={how ? 'chevron-up' : 'chevron-down'} size={14} color={colors.brand} />
          </Pressable>
          {how && (
            <Animated.View entering={FadeIn.duration(160)} style={[styles.how, { backgroundColor: colors.surfaceMuted, gap: space.sm }]}>
              <Text variant="footnote" tone="secondary">
                {`• Hard brake: losing over 11 km/h in one second. −${R.brakePenalty} each per ${R.perKm} km, at most −${R.brakeMax}.\n• Quick start: gaining over 9 km/h in one second. −${R.startPenalty} each per ${R.perKm} km, at most −${R.startMax}.\n• Speed counts as a share of the ride, not minutes: the part above ${R.fastKmh} km/h × ${R.fastPerShare}, at most −${R.fastMax}. So a long highway ride isn't punished for being long.`}
              </Text>
              <Text variant="caption" tone="tertiary">
                {`Only clean GPS fixes count, smoothed over 3 readings, so one bad reading does nothing. Rides under ${R.minKm} km get no score.`}
              </Text>
              {s.events.length > 0 && (
                <Text variant="caption" tone="tertiary" numeric>
                  {s.events.slice(0, 4).map((e) => `${e.kind === 'brake' ? 'Brake' : 'Start'} ${formatClock(e.t)} (${e.kmhFrom}→${e.kmhTo} km/h)`).join(' · ')}{s.events.length > 4 ? ' …' : ''}
                </Text>
              )}
            </Animated.View>
          )}
        </Animated.View>
      )}
    </View>
  );
}

/**
 * Ghost race, after the ride: you against your best earlier ride of the same
 * trip. Press race to watch both bikes run the trip side by side.
 */
export function GhostCard({ g, ms, trip }: { g: Ghost; ms: number; trip: string }) {
  const { colors, dark } = useTheme();
  const bestMs = g.best.endedAt - g.best.startedAt;
  const slow = Math.max(ms, bestMs);
  const you = useSharedValue(0);
  const ghost = useSharedValue(0);
  const [w, setW] = useState(0);
  const [ran, setRan] = useState(false);
  const RACE = 4200;

  const race = () => {
    you.set(0); ghost.set(0);
    you.set(withDelay(150, withTiming(1, { duration: (RACE * ms) / slow, easing: Easing.linear })));
    ghost.set(withDelay(150, withTiming(1, { duration: (RACE * bestMs) / slow, easing: Easing.linear })));
    setRan(true);
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  };
  useEffect(() => { const t = setTimeout(race, 500); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const youStyle = useAnimatedStyle(() => ({ transform: [{ translateX: you.get() * Math.max(0, w - 40) }] }));
  const ghostStyle = useAnimatedStyle(() => ({ transform: [{ translateX: ghost.get() * Math.max(0, w - 40) }] }));
  const ahead = g.diffMs < 0;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <View style={styles.row}>
        <View style={[styles.tile, { backgroundColor: ahead ? colors.brandSoft : colors.fill }]}>
          <Icon name={ahead ? 'trophy' : 'timer-outline'} size={20} color={ahead ? colors.brand : colors.textSecondary} />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="caption" tone="secondary">Ghost race · {trip}</Text>
          <Text variant="headline">{ahead ? `New best by ${formatDuration(-g.diffMs)}` : g.diffMs === 0 ? 'Dead heat with your best' : `${formatDuration(g.diffMs)} behind your best`}</Text>
        </View>
      </View>
      <View style={{ gap: 8 }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        {[{ label: 'This ride', style: youStyle, t: ms, faded: false }, { label: `Best · ${new Date(g.best.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`, style: ghostStyle, t: bestMs, faded: true }].map((l) => (
          <View key={l.label} style={{ gap: 3 }}>
            <View style={styles.between}>
              <Text variant="caption" tone={l.faded ? 'tertiary' : 'secondary'}>{l.label}</Text>
              <Text variant="caption" numeric tone={l.faded ? 'tertiary' : 'primary'} style={{ fontFamily: fonts.semibold }}>{formatDuration(l.t)}</Text>
            </View>
            <View style={[styles.lane, { backgroundColor: colors.fill }]}>
              <View style={[styles.finish, { backgroundColor: colors.textTertiary }]} />
              <Animated.Image source={BIKE} resizeMode="contain" style={[styles.laneBike, l.faded && { opacity: 0.35 }, l.style]} accessibilityIgnoresInvertColors />
            </View>
          </View>
        ))}
      </View>
      <View style={styles.between}>
        <Text variant="caption" tone="secondary" numeric>#{g.rank} of {g.n + 1} rides on this trip</Text>
        <Pressable onPress={race} hitSlop={8} accessibilityRole="button" style={styles.raceBtn}>
          <Icon name={ran ? 'refresh' : 'play'} size={14} color={colors.brand} />
          <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>{ran ? 'Race again' : 'Race'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  how: { borderRadius: radius.md, padding: space.md },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  lane: { height: 30, borderRadius: 10, justifyContent: 'center', overflow: 'hidden' },
  finish: { position: 'absolute', right: 6, top: 6, bottom: 6, width: 2, borderRadius: 1, opacity: 0.5 },
  laneBike: { position: 'absolute', left: 0, width: 40, height: 26 },
  raceBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
