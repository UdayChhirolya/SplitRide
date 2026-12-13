import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayName, formatClockRange, formatDuration, formatKm, formatRupees } from '@/domain/format';
import { startOfDay, useBikeView } from '@/hooks/useBikeView';
import { confirm, notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { TRIP_KINDS, tripKind, useTrips, type OtherTrip } from '@/store/trips';
import { fonts, radius, space, useTheme } from '@/theme';
import { Card, Icon, NavBar, Text } from '@/ui';

const DAY = 86_400_000;

/**
 * Metro, auto, cab and bus trips the phone picked up and you marked as "not
 * the bike". Kept on this phone only; your partner never sees them and they
 * never touch the petrol split.
 */
export default function Trips() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const trips = useTrips((s) => s.trips);
  const [open, setOpen] = useState<string | null>(null);
  const { rides, costByRide, meId } = useBikeView();
  // Everything you spent getting around this month: your share of the bike's petrol plus fares.
  const petrol = useMemo(() => {
    const d = new Date(); const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    return rides.filter((r) => r.endedAt >= from && r.riderIds.includes(meId)).reduce((a, r) => a + (costByRide.get(r.id) ?? 0) / r.riderIds.length, 0);
  }, [rides, costByRide, meId]);

  const month = useMemo(() => {
    const d = new Date(); const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const list = trips.filter((t) => t.startedAt >= from);
    const byKind = TRIP_KINDS.map((k) => ({ ...k, km: list.filter((t) => t.kind === k.kind).reduce((a, t) => a + t.distanceKm, 0), n: list.filter((t) => t.kind === k.kind).length }))
      .filter((k) => k.n > 0).sort((a, b) => b.km - a.km);
    return { n: list.length, km: list.reduce((a, t) => a + t.distanceKm, 0), fares: list.reduce((a, t) => a + (t.fare ?? 0), 0), byKind };
  }, [trips]);

  const groups = useMemo(() => {
    const m = new Map<number, OtherTrip[]>();
    for (const t of trips) { const k = startOfDay(t.startedAt); m.set(k, [...(m.get(k) ?? []), t]); }
    return [...m.entries()].slice(0, 30);
  }, [trips]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Other trips" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} showsVerticalScrollIndicator={false}>
        <Card style={{ gap: space.md }}>
          <View>
            <Text variant="subhead" tone="secondary">This month, not on the bike</Text>
            <View style={styles.heroRow}>
              <Text variant="display" numeric>{formatKm(month.km)}</Text>
              <Text variant="title3" tone="secondary" style={{ marginBottom: 7 }}>km</Text>
            </View>
            <Text variant="footnote" tone="secondary" numeric>
              {month.n} trip{month.n === 1 ? '' : 's'}{month.fares > 0 ? ` · ${formatRupees(month.fares)} in fares` : ''}
            </Text>
          </View>
          {month.byKind.length > 0 && (
            <View style={styles.kinds}>
              {month.byKind.map((k) => (
                <View key={k.kind} style={[styles.kindPill, { backgroundColor: colors.fill }]}>
                  <Icon name={k.icon} size={14} color={colors.textSecondary} />
                  <Text variant="caption" numeric>{k.label} · {formatKm(k.km)} km</Text>
                </View>
              ))}
            </View>
          )}
        </Card>

        {(petrol > 0 || month.fares > 0) && (
          <Card style={{ gap: space.xs }}>
            <Text variant="subhead" tone="secondary">Getting around this month</Text>
            <Text variant="title2" numeric>{formatRupees(petrol + month.fares)}</Text>
            <Text variant="footnote" tone="secondary" numeric>
              {formatRupees(petrol)} your bike petrol · {month.fares > 0 ? `${formatRupees(month.fares)} fares` : 'add fares to trips below to count them'}
            </Text>
          </Card>
        )}

        <View style={[styles.note, { backgroundColor: colors.fill }]}>
          <Icon name="lock-closed" size={14} color={colors.textSecondary} />
          <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
            Only on this phone. Not in the bike’s petrol split, and your partner can’t see them. No route is kept.
          </Text>
        </View>

        {groups.length === 0 ? (
          <Card style={{ alignItems: 'center', gap: space.xs, paddingVertical: space.xxl }}>
            <Icon name="train-outline" size={30} color={colors.textTertiary} />
            <Text variant="headline">No other trips yet</Text>
            <Text variant="footnote" tone="secondary" align="center">When the phone starts a ride on a metro or auto, tap “Not the bike” on Home. It moves here.</Text>
          </Card>
        ) : (
          groups.map(([day, items]) => (
            <View key={day} style={{ gap: space.xs }}>
              <Text variant="footnote" tone="secondary" style={styles.dayTitle}>{dayName(day + DAY / 2)}</Text>
              <Card style={{ paddingVertical: 0 }}>
                {items.map((t, i) => (
                  <TripRow key={t.id} trip={t} last={i === items.length - 1} open={open === t.id} onToggle={() => setOpen((o) => (o === t.id ? null : t.id))} />
                ))}
              </Card>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

function TripRow({ trip, last, open, onToggle }: { trip: OtherTrip; last: boolean; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  const k = tripKind(trip.kind);
  const [fare, setFare] = useState(trip.fare ? String(trip.fare) : '');
  const [busy, setBusy] = useState(false);

  const saveFare = () => {
    const n = Number(fare.replace(/[^\d.]/g, ''));
    useTrips.getState().update(trip.id, { fare: Number.isFinite(n) && n > 0 ? Math.round(n) : undefined });
  };
  // Marked by mistake: put it back on the bike as your ride.
  const backToBike = () => confirm('Put it back on the bike?', 'It is added again as your ride and counts in the petrol split.', 'Add to bike', async () => {
    setBusy(true);
    try {
      const s = useBike.getState();
      await s.addPastRide({ startedAt: trip.startedAt, endedAt: trip.endedAt, distanceKm: Math.round(trip.distanceKm * 1000) / 1000, riderIds: [s.meId], note: 'Moved back from other trips' });
      useTrips.getState().remove(trip.id);
    } catch (e) {
      notify('Could not add it', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  });
  const remove = () => confirm('Delete this trip?', 'It is removed from this phone.', 'Delete', () => useTrips.getState().remove(trip.id));

  return (
    <Animated.View layout={LinearTransition.duration(220)} style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.separator }]}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} style={({ pressed }) => [styles.rowHead, { opacity: pressed ? 0.6 : 1 }]}>
        <View style={[styles.icon, { backgroundColor: colors.fill }]}><Icon name={k.icon} size={18} color={colors.text} /></View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="callout">{trip.from && trip.to ? `${trip.from} → ${trip.to}` : k.label}</Text>
          <Text variant="caption" tone="secondary" numeric>{formatClockRange(trip.startedAt, trip.endedAt)} · {formatDuration(trip.endedAt - trip.startedAt)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="headline" numeric>{formatKm(trip.distanceKm)} km</Text>
          {trip.fare ? <Text variant="caption" tone="secondary" numeric>{formatRupees(trip.fare)}</Text> : null}
        </View>
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(120)} style={{ gap: space.md, paddingBottom: space.md }}>
          <View style={styles.kinds}>
            {TRIP_KINDS.map((x) => {
              const on = x.kind === trip.kind;
              return (
                <Pressable key={x.kind} onPress={() => useTrips.getState().update(trip.id, { kind: x.kind })} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={({ pressed }) => [styles.kindPill, { backgroundColor: on ? colors.brand : colors.fill, transform: [{ scale: pressed ? 0.95 : 1 }] }]}>
                  <Icon name={x.icon} size={14} color={on ? '#FFFFFF' : colors.textSecondary} />
                  <Text variant="caption" color={on ? '#FFFFFF' : colors.text}>{x.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.fare, { backgroundColor: colors.fill }]}>
            <Text variant="callout" tone="secondary">Fare ₹</Text>
            <TextInput value={fare} onChangeText={setFare} onBlur={saveFare} onSubmitEditing={saveFare} keyboardType="number-pad" placeholder="optional"
              placeholderTextColor={colors.textTertiary} maxLength={6} style={[styles.fareInput, { color: colors.text }]} />
          </View>
          <View style={styles.actions}>
            <Pressable onPress={backToBike} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.link, { opacity: pressed || busy ? 0.6 : 1 }]}>
              <Icon name="bicycle" size={15} color={colors.brand} />
              <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>It was the bike</Text>
            </Pressable>
            <Pressable onPress={remove} accessibilityRole="button" style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
              <Icon name="trash-outline" size={15} color={colors.danger} />
              <Text variant="footnote" tone="danger">Delete</Text>
            </Pressable>
          </View>
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  kindPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  dayTitle: { paddingHorizontal: space.xs, textTransform: 'uppercase', letterSpacing: 0.5 },
  row: { gap: space.sm },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  fare: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, height: 44, borderRadius: 12 },
  fareInput: { flex: 1, fontFamily: fonts.medium, fontSize: 16 },
  actions: { flexDirection: 'row', justifyContent: 'space-between' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4 },
});
