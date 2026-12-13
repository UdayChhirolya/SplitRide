import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { careStatus, CARE_ITEMS } from '@/domain/care';
import { suggestSpots } from '@/domain/explore';
import { useBike } from '@/store/bike';
import { useCare, useLines, useNotes, usePrefs } from '@/store/extras';
import { elevation, radius, space, useTheme } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/**
 * Home's one small "worth a look" card: a bike problem your partner noted,
 * upkeep that is due by km, or a place you keep stopping at with no name.
 * Shows nothing when there is nothing to do.
 */
export function Attention() {
  const { colors, dark } = useTheme();
  const groupId = useBike((s) => s.groupId);
  const rides = useBike((s) => s.rides);
  const places = useBike((s) => s.places);
  const notes = useNotes((s) => s.notes);
  const log = useCare((s) => s.log);
  const careKm = usePrefs((s) => s.careKm);
  const noSpots = usePrefs((s) => s.noSpots);
  const lines = useLines((s) => s.lines);

  useEffect(() => {
    if (!groupId) return;
    useNotes.getState().load().catch(() => undefined);
    useCare.getState().load().catch(() => undefined);
    useLines.getState().load().catch(() => undefined);
  }, [groupId, rides.length]);

  const items = useMemo(() => {
    const out: { key: string; icon: IconName; tint: string; soft: string; title: string; sub: string; go: () => void }[] = [];
    const open = notes.filter((n) => !n.doneAt);
    if (open.length) out.push({ key: 'notes', icon: 'warning', tint: colors.warning, soft: colors.warningSoft, title: open.length > 1 ? `${open.length} bike problems` : 'Bike problem', sub: open[0].body, go: () => router.push('/notes') });
    const due = careStatus(CARE_ITEMS, careKm, log.map((l) => ({ item: l.item, at: l.at })), rides).filter((c) => c.state === 'due');
    if (due.length) out.push({ key: 'care', icon: 'construct', tint: colors.danger, soft: colors.dangerSoft, title: due.length > 1 ? `${due[0].item.label} + ${due.length - 1} more` : due[0].item.label, sub: `Due: ${Math.round(due[0].kmSince ?? 0)} km since last time`, go: () => router.push('/care') });
    const spot = suggestSpots(lines, places, noSpots)[0];
    if (spot && out.length < 2) out.push({ key: 'spot', icon: 'location', tint: colors.brand, soft: colors.brandSoft, title: 'Name a place you visit often', sub: `${spot.visits} rides started or ended there`, go: () => router.push('/explore') });
    return out.slice(0, 2);
  }, [notes, log, careKm, rides, lines, places, noSpots, colors]);

  if (!items.length) return null;
  return (
    <Animated.View entering={FadeIn.duration(220)} layout={LinearTransition} style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      {items.map((it, i) => (
        <Pressable key={it.key} onPress={it.go} accessibilityRole="button" style={({ pressed }) => [styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }, { opacity: pressed ? 0.7 : 1 }]}>
          <View style={[styles.tile, { backgroundColor: it.soft }]}><Icon name={it.icon} size={18} color={it.tint} /></View>
          <View style={{ flex: 1, gap: 1 }}>
            <Text variant="callout" numberOfLines={1}>{it.title}</Text>
            <Text variant="footnote" tone="secondary" numberOfLines={1}>{it.sub}</Text>
          </View>
          <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, paddingHorizontal: space.md, paddingVertical: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  tile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
