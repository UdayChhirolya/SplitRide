import { router } from 'expo-router';
import { Image, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { openDirections, parkedAgo, useSpotName } from '@/hooks/useParking';
import type { Parking, Place } from '@/store/bike';
import { elevation, radius, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { RouteMap } from './RouteMap';
import { Text } from './Text';

const BIKE = require('../../assets/ride-bike.png');

/** A "P" map pin whose tip sits on the centre of its parent. */
export function ParkingPin({ size = 34 }: { size?: number }) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" style={styles.pinLayer}>
      <View style={{ alignItems: 'center', marginBottom: size + 6 }}>
        <View style={[styles.pin, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.brand, shadowColor: '#000' }]}>
          <Text variant="headline" color="#FFFFFF" style={{ fontSize: size * 0.5, lineHeight: size * 0.62 }}>P</Text>
        </View>
        <View style={[styles.tail, { borderTopColor: colors.brand }]} />
      </View>
    </View>
  );
}

/** The bike's spot on a small map, framed tight around the pin. */
export function SpotMap({ spot, style }: { spot: { lat: number; lng: number }; style?: ViewStyle }) {
  return (
    <View style={[{ overflow: 'hidden' }, style]}>
      <RouteMap route={[{ lat: spot.lat, lng: spot.lng, t: 0 }]} style={{ flex: 1 }} padding={60} />
      <ParkingPin />
    </View>
  );
}

/**
 * Home: where the bike is, in one line. "Walk" opens walking directions
 * straight away; tap anywhere else for the spot, its note and "park here".
 */
export function ParkingCard({ spot, places, byName, now }: { spot: Parking; places: Place[]; byName: string | null; now: number }) {
  const { colors, dark } = useTheme();
  const name = useSpotName(spot, places);
  const meta = [parkedAgo(spot.at, now), byName ? `by ${byName}` : null].filter(Boolean).join(' · ');

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <Pressable
        onPress={() => router.push('/parking')}
        accessibilityRole="button"
        accessibilityLabel={`Bike parked${name ? ` at ${name}` : ''}, ${meta}`}
        accessibilityHint="Opens the parking spot and its note"
        style={({ pressed }) => [styles.open, { opacity: pressed ? 0.7 : 1 }]}
      >
        {/* A little parking sticker: the bike, standing under a "P" road sign. */}
        <View style={[styles.tile, { backgroundColor: colors.brandSoft }]}>
          <Image source={BIKE} resizeMode="contain" style={styles.stickerBike} accessibilityIgnoresInvertColors />
          <View style={styles.sign}>
            <Text variant="caption" color="#FFFFFF" style={styles.signP}>P</Text>
          </View>
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="caption" tone="tertiary">Bike parked</Text>
          <Text variant="headline" numberOfLines={1}>{name ?? 'Last spot'}</Text>
          <Text variant="footnote" tone="secondary" numberOfLines={1}>{spot.note ? `${meta} · ${spot.note}` : meta}</Text>
        </View>
      </Pressable>
      <Pressable onPress={() => openDirections(spot)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Walk to the bike" accessibilityHint="Opens walking directions in Google Maps"
        style={({ pressed }) => [styles.walk, { backgroundColor: colors.brandSoft, transform: [{ scale: pressed ? 0.95 : 1 }] }]}>
        <Icon name="walk" size={16} color={colors.brand} />
        <Text variant="subhead" tone="brand" style={{ fontFamily: 'Inter_600SemiBold' }}>Walk</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md, paddingLeft: space.md, paddingRight: space.md },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  tile: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  stickerBike: { width: 38, height: 26, marginTop: 8, marginLeft: -4 },
  sign: { position: 'absolute', top: 4, right: 4, width: 17, height: 17, borderRadius: 4, backgroundColor: '#1E5BD8', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#FFFFFF' },
  signP: { fontSize: 10, lineHeight: 12, fontFamily: 'Inter_700Bold' },
  walk: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 36, paddingHorizontal: 14, borderRadius: 18 },
  pinLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  pin: { alignItems: 'center', justifyContent: 'center', borderWidth: 2.5, borderColor: '#FFFFFF', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 5 },
  tail: { width: 0, height: 0, marginTop: -2, borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 8, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
});
