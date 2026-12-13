import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { dayName, formatClockRange, formatDuration, formatKm } from '@/domain/format';
import { useNow } from '@/hooks/useBikeView';
import { notify } from '@/lib/confirm';
import { useBike, type CompletedRide } from '@/store/bike';
import { TRIP_KINDS, type TripKind } from '@/store/trips';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

type Person = { id: string; name: string };

/**
 * Rides the phone started on its own, waiting for a yes. Each shows only when,
 * how far and how long; tap one to say who rode, or that it wasn't the bike
 * (metro, auto, cab), which takes it out of the petrol split.
 */
export function ReviewRides({ rides, meId, mate, hasPartner }: { rides: CompletedRide[]; meId: string; mate: Person; hasPartner: boolean }) {
  const { colors, dark } = useTheme();
  const [open, setOpen] = useState<string | null>(rides.length === 1 ? rides[0].id : null);
  const now = useNow(60_000);

  const allMe = () => {
    for (const r of rides) {
      if (r.riderIds.length !== 1 || r.riderIds[0] !== meId) useBike.getState().updateRide(r.id, { riderIds: [meId] });
      useBike.getState().resolveReview(r.id);
    }
    tick();
  };

  return (
    <Animated.View layout={LinearTransition.duration(240)} style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <View style={styles.head}>
        <View style={[styles.badge, { backgroundColor: colors.brand }]}>
          <Text variant="caption" color="#FFFFFF" style={{ fontFamily: fonts.semibold }} numeric>{rides.length}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="headline">{rides.length === 1 ? 'Check this ride' : 'Check these rides'}</Text>
          <Text variant="footnote" tone="secondary">{rides.length === 1 ? 'Started on its own.' : 'Started on their own.'} Tap to say who rode.</Text>
        </View>
        {rides.length > 1 && (
          <Pressable onPress={allMe} hitSlop={8} accessibilityRole="button" style={({ pressed }) => [styles.allMe, { backgroundColor: colors.brandSoft, opacity: pressed ? 0.7 : 1 }]}>
            <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>All me</Text>
          </Pressable>
        )}
      </View>
      {rides.slice(0, 6).map((r) => (
        <Row key={r.id} ride={r} now={now} open={open === r.id} onToggle={() => setOpen((o) => (o === r.id ? null : r.id))}
          meId={meId} mate={mate} hasPartner={hasPartner} />
      ))}
    </Animated.View>
  );
}

const tick = () => { if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined); };

function Row({ ride, now, open, onToggle, meId, mate, hasPartner }: {
  ride: CompletedRide; now: number; open: boolean; onToggle: () => void; meId: string; mate: Person; hasPartner: boolean;
}) {
  const { colors } = useTheme();
  const [other, setOther] = useState(false);
  const [busy, setBusy] = useState(false);
  const ms = ride.endedAt - ride.startedAt;
  const s = useBike.getState;

  const me = () => {
    if (ride.riderIds.length !== 1 || ride.riderIds[0] !== meId) s().updateRide(ride.id, { riderIds: [meId] });
    s().resolveReview(ride.id);
    tick();
  };
  const together = () => { s().updateRide(ride.id, { riderIds: [meId, mate.id] }); s().resolveReview(ride.id); tick(); };
  const partner = async () => {
    setBusy(true);
    try {
      await s().editRide(ride.id, `Started on my phone, but ${mate.name} rode`, { riderIds: [mate.id] });
      s().resolveReview(ride.id);
      tick();
    } catch (e) {
      notify('Could not change it', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  };
  const notBike = (k: TripKind) => { s().notTheBike(ride.id, k); tick(); };

  return (
    <View style={[styles.row, { borderTopColor: colors.separator }]}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.rowHead, { opacity: pressed ? 0.6 : 1 }]}>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="callout" numeric>{formatClockRange(ride.startedAt, ride.endedAt)}</Text>
          <Text variant="caption" tone="tertiary">{dayName(ride.startedAt, now)}{ride.from && ride.to ? ` · ${ride.from} → ${ride.to}` : ''}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="headline" numeric>{formatKm(ride.distanceKm)} km</Text>
          <Text variant="caption" tone="secondary" numeric>{formatDuration(ms)}</Text>
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textTertiary} />
      </Pressable>

      {open && (
        <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(120)} style={{ gap: space.sm }}>
          {!other ? (
            <>
              <View style={styles.choices}>
                <Choice label="Me" icon="person" onPress={me} primary />
                {hasPartner && <Choice label={`${mate.name}`} icon="person-outline" onPress={partner} disabled={busy} />}
                {hasPartner && <Choice label="Both" icon="people-outline" onPress={together} />}
              </View>
              <View style={styles.between}>
                <Pressable onPress={() => setOther(true)} hitSlop={8} accessibilityRole="button" style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name="train-outline" size={15} color={colors.textSecondary} />
                  <Text variant="footnote" tone="secondary" style={{ fontFamily: fonts.medium }}>Not the bike</Text>
                </Pressable>
                <Pressable onPress={() => router.push({ pathname: '/ride/[id]', params: { id: ride.id } })} hitSlop={8} accessibilityRole="button" style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
                  <Text variant="footnote" tone="brand">See route</Text>
                  <Icon name="chevron-forward" size={14} color={colors.brand} />
                </Pressable>
              </View>
            </>
          ) : (
            <Animated.View entering={FadeIn.duration(180)} style={{ gap: space.sm }}>
              <Text variant="footnote" tone="secondary">How did you go? It leaves the bike’s rides and petrol split, and stays in Other trips on this phone.</Text>
              <View style={styles.kinds}>
                {TRIP_KINDS.map((k) => (
                  <Pressable key={k.kind} onPress={() => notBike(k.kind)} accessibilityRole="button" accessibilityLabel={k.label}
                    style={({ pressed }) => [styles.kind, { backgroundColor: colors.fill, transform: [{ scale: pressed ? 0.95 : 1 }] }]}>
                    <Icon name={k.icon} size={18} color={colors.text} />
                    <Text variant="caption">{k.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable onPress={() => setOther(false)} hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
                <Text variant="footnote" tone="brand">Back</Text>
              </Pressable>
            </Animated.View>
          )}
        </Animated.View>
      )}
    </View>
  );
}

function Choice({ label, icon, onPress, primary, disabled }: { label: string; icon: 'person' | 'person-outline' | 'people-outline'; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const { colors } = useTheme();
  const fg = primary ? '#FFFFFF' : colors.text;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.choice, { backgroundColor: primary ? colors.brand : colors.fill, opacity: disabled ? 0.5 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
      <Icon name={icon} size={16} color={fg} />
      <Text variant="subhead" color={fg} numberOfLines={1} style={{ fontFamily: fonts.semibold, flexShrink: 1 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  allMe: { paddingHorizontal: 12, height: 30, borderRadius: 15, justifyContent: 'center' },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, gap: space.md },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  choices: { flexDirection: 'row', gap: space.xs },
  choice: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, borderRadius: 12, paddingHorizontal: 8 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  kind: { width: '31.5%', alignItems: 'center', gap: 4, paddingVertical: 10, borderRadius: 12 },
});
