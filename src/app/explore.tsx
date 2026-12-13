import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { exploreStats, suggestSpots, type Spot } from '@/domain/explore';
import { formatClockRange, formatKm, formatKmPrecise } from '@/domain/format';
import { useBikeView, useNow } from '@/hooks/useBikeView';
import { notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { useLines, usePrefs } from '@/store/extras';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon, NavBar, RouteMap, SlippyMap, Text, type MapLine } from '@/ui';

const NEW = '#FF8A1F';

/** Every road you have ridden, on one map. New roads this month stand out. */
export default function Explore() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { rides, places } = useBikeView();
  const lines = useLines((s) => s.lines);
  const loading = useLines((s) => s.loading);
  const noSpots = usePrefs((s) => s.noSpots);
  const now = useNow(60 * 60_000);
  const [picked, setPicked] = useState<string[]>([]);
  const [all, setAll] = useState(false);

  useEffect(() => { useLines.getState().load().catch((e) => notify('Could not load your rides', e instanceof Error ? e.message : 'Try again.')); }, []);

  const monthStart = useMemo(() => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }, [now]);
  const stats = useMemo(() => exploreStats(lines, monthStart), [lines, monthStart]);
  const mapLines: MapLine[] = useMemo(() => lines.map((l) => ({ id: l.id, pts: l.pts, style: stats.newRideIds.has(l.id) ? 'new' : 'old' })), [lines, stats]);
  const spots = useMemo(() => suggestSpots(lines, places, noSpots), [lines, places, noSpots]);
  const onRoad = useMemo(() => picked.map((id) => rides.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r).sort((a, b) => b.startedAt - a.startedAt), [picked, rides]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Explore" back="Back" />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + space.xxxl, gap: space.lg }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ paddingHorizontal: space.lg, gap: 4 }}>
          <Text variant="largeTitle">Your city, ridden</Text>
          <Text variant="subhead" tone="secondary">Every road you’ve been on. Pinch, drag, double tap. Tap a road to see every ride on it.</Text>
          {lines.length > 0 && (
            <Pressable onPress={() => router.push('/poster')} accessibilityRole="button"
              style={({ pressed }) => [styles.poster, { backgroundColor: colors.text, opacity: pressed ? 0.8 : 1 }]}>
              <Icon name="sparkles" size={15} color={colors.background} />
              <Text variant="subhead" color={colors.background} style={{ fontFamily: fonts.semibold }}>Make my city poster</Text>
            </Pressable>
          )}
        </View>

        <View style={[styles.mapWrap, elevation(colors, dark)]}>
          {lines.length ? (
            <SlippyMap lines={mapLines} style={styles.map} colors={{ old: colors.brand, new: NEW }} onLinePress={(ids) => { setPicked(ids); setAll(false); }} />
          ) : (
            <View style={[styles.map, styles.center, { backgroundColor: colors.fill }]}>
              {loading ? <ActivityIndicator color={colors.brand} /> : (
                <>
                  <Icon name="map-outline" size={32} color={colors.textTertiary} />
                  <Text variant="footnote" tone="secondary" align="center">Your rides with GPS show up here.</Text>
                </>
              )}
            </View>
          )}
          <View style={[styles.legend, { backgroundColor: dark ? 'rgba(20,22,21,0.9)' : 'rgba(255,255,255,0.95)' }]} pointerEvents="none">
            <View style={[styles.key, { backgroundColor: colors.brand }]} /><Text variant="caption">Ridden</Text>
            <View style={[styles.key, { backgroundColor: NEW, marginLeft: 8 }]} /><Text variant="caption">New this month</Text>
          </View>
        </View>

        {onRoad.length > 0 && (
          <Animated.View key={onRoad.map((r) => r.id).join()} entering={FadeInDown.duration(200)} exiting={FadeOut.duration(120)} style={{ paddingHorizontal: space.lg }}>
            <View style={[styles.list, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
              <View style={[styles.between, { paddingHorizontal: space.md, paddingTop: space.md }]}>
                <Text variant="headline">{onRoad.length === 1 ? 'Ride on this road' : `${onRoad.length} rides on this road`}</Text>
                <Pressable onPress={() => setPicked([])} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                  <Icon name="close-circle" size={22} color={colors.textTertiary} />
                </Pressable>
              </View>
              {(all ? onRoad : onRoad.slice(0, 5)).map((ride, i) => {
                const isNew = stats.newRideIds.has(ride.id);
                return (
                  <Pressable key={ride.id} onPress={() => router.push({ pathname: '/ride/[id]', params: { id: ride.id } })} accessibilityRole="button"
                    style={({ pressed }) => [styles.rideRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }, { opacity: pressed ? 0.7 : 1 }]}>
                    <View style={[styles.tile, { backgroundColor: isNew ? 'rgba(255,138,31,0.15)' : colors.brandSoft }]}>
                      <Icon name="navigate" size={16} color={isNew ? NEW : colors.brand} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text variant="callout" numberOfLines={1}>{ride.from && ride.to ? `${ride.from} → ${ride.to}` : new Date(ride.startedAt).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}</Text>
                      <Text variant="caption" tone="secondary" numeric>{new Date(ride.startedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {formatClockRange(ride.startedAt, ride.endedAt)} · {formatKmPrecise(ride.distanceKm)} km</Text>
                    </View>
                    <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
                  </Pressable>
                );
              })}
              {!all && onRoad.length > 5 && (
                <Pressable onPress={() => setAll(true)} accessibilityRole="button" style={styles.more}>
                  <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>Show all {onRoad.length}</Text>
                </Pressable>
              )}
            </View>
          </Animated.View>
        )}

        <View style={styles.statRow}>
          <Stat value={formatKm(stats.km)} unit="km" label="Different roads" />
          <Stat value={formatKm(stats.newKm)} unit="km" label="New this month" tint={NEW} />
          <Stat value={`${stats.areas}`} label="Areas (1 km²)" />
        </View>
        <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: space.lg }}>
          A road ridden twice counts once. Counted in 100 m pieces along your {stats.rides} ride{stats.rides === 1 ? '' : 's'} with GPS; only rides you were on.
        </Text>

        {spots.length > 0 && (
          <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
            <Text variant="title3">Places you keep going</Text>
            <Text variant="footnote" tone="secondary">Name them and your rides will say where they started and ended.</Text>
            {spots.map((s) => <SpotCard key={`${s.lat.toFixed(4)},${s.lng.toFixed(4)}`} s={s} />)}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function Stat({ value, unit, label, tint }: { value: string; unit?: string; label: string; tint?: string }) {
  const { colors, dark } = useTheme();
  return (
    <View style={[styles.stat, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Text variant="title2" numeric color={tint}>{value}</Text>
        {unit ? <Text variant="caption" tone="secondary">{unit}</Text> : null}
      </View>
      <Text variant="caption" tone="secondary">{label}</Text>
    </View>
  );
}

const IDEAS = ['Chai point', 'Gym', 'Market', 'Friend’s place', 'Petrol pump'];

function SpotCard({ s }: { s: Spot }) {
  const { colors, dark } = useTheme();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (n = name) => {
    if (!n.trim()) return;
    setBusy(true);
    try {
      await useBike.getState().savePlace(n.trim(), s.lat, s.lng);
    } catch (e) {
      notify('Could not save the place', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  };
  const skip = () => usePrefs.getState().set({ noSpots: [...usePrefs.getState().noSpots, { lat: s.lat, lng: s.lng }].slice(-30) });
  return (
    <View style={[styles.spot, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <RouteMap route={[{ lat: s.lat, lng: s.lng, t: 0 }]} style={styles.spotMap} padding={20} />
      <View style={{ padding: space.md, gap: space.sm }}>
        <View style={styles.between}>
          <Text variant="headline">You stop here a lot</Text>
          <Text variant="caption" tone="secondary" numeric>{s.visits} rides</Text>
        </View>
        <View style={[styles.inputRow, { backgroundColor: colors.surfaceMuted }]}>
          <TextInput value={name} onChangeText={setName} maxLength={30} placeholder="Name this place" placeholderTextColor={colors.textTertiary}
            onSubmitEditing={() => save()} returnKeyType="done" style={[styles.input, { color: colors.text }]} />
          <Pressable onPress={() => save()} disabled={busy || !name.trim()} accessibilityRole="button" accessibilityLabel="Save place">
            {busy ? <ActivityIndicator size="small" color={colors.brand} /> : <Icon name="checkmark-circle" size={26} color={name.trim() ? colors.brand : colors.fillStrong} />}
          </Pressable>
        </View>
        <View style={styles.ideas}>
          {IDEAS.map((i) => (
            <Pressable key={i} onPress={() => setName(i)} accessibilityRole="button" style={[styles.idea, { backgroundColor: colors.fill }]}>
              <Text variant="caption">{i}</Text>
            </Pressable>
          ))}
          <Pressable onPress={skip} accessibilityRole="button" style={[styles.idea, { backgroundColor: 'transparent' }]}>
            <Text variant="caption" tone="secondary" style={{ fontFamily: fonts.semibold }}>Not now</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  poster: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', height: 36, paddingHorizontal: 14, borderRadius: 18, marginTop: space.sm },
  mapWrap: { marginHorizontal: space.lg, borderRadius: radius.lg, overflow: 'hidden' },
  map: { height: 420 },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.sm },
  legend: { position: 'absolute', left: 10, top: 10, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 28, borderRadius: 14 },
  key: { width: 14, height: 4, borderRadius: 2 },
  list: { borderRadius: radius.lg, paddingBottom: space.xs },
  rideRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: 10 },
  more: { alignItems: 'center', paddingVertical: space.sm },
  tile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  statRow: { flexDirection: 'row', gap: space.xs, paddingHorizontal: space.lg },
  stat: { flex: 1, borderRadius: radius.md, padding: space.md, gap: 2 },
  spot: { borderRadius: radius.lg, overflow: 'hidden' },
  spotMap: { height: 110 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingHorizontal: space.md, height: 46 },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 16, outlineStyle: 'none' } as never,
  ideas: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  idea: { paddingHorizontal: 10, height: 28, borderRadius: 14, justifyContent: 'center' },
});
