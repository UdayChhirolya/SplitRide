import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBikeView, useNow } from '@/hooks/useBikeView';
import { openDirections, parkedAgo, useSpotName } from '@/hooks/useParking';
import { notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Button, Icon, NavBar, SpotMap, Text } from '@/ui';

/**
 * Where the shared bike is parked. Saved by itself when a ride ends; a rider
 * can also mark the spot by hand and leave a note ("basement, pillar B2").
 */
export default function ParkingScreen() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { parking, places, meId, personName } = useBikeView();
  const now = useNow(30_000);
  const name = useSpotName(parking, places);
  const [note, setNote] = useState(parking?.note ?? '');
  const [savingNote, setSavingNote] = useState(false);
  const [locating, setLocating] = useState(false);
  const changed = note.trim() !== (parking?.note ?? '');

  const saveNote = async () => {
    if (!parking || !changed) return;
    setSavingNote(true);
    try {
      await useBike.getState().setParking(parking.lat, parking.lng, note);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e) {
      notify('Could not save the note', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setSavingNote(false);
    }
  };

  // Reads the location once, only because the rider tapped the button.
  const parkHere = async () => {
    setLocating(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) { notify('Location is off', 'Allow location to mark where the bike is. SplitRide reads it once, only now.'); return; }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      await useBike.getState().setParking(pos.coords.latitude, pos.coords.longitude, note.trim() ? note : undefined);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e) {
      notify('Could not find you', e instanceof Error && e.message ? e.message : 'Try again outdoors.');
    } finally {
      setLocating(false);
    }
  };

  const by = parking?.by ? (parking.by === meId ? 'you' : personName(parking.by)) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Parking" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {parking ? (
          <>
            <View style={[styles.mapCard, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
              <SpotMap spot={parking} style={styles.map} />
              <View style={styles.where}>
                <Text variant="title2" numberOfLines={2}>{name ?? 'Last spot'}</Text>
                <Text variant="subhead" tone="secondary">
                  {parkedAgo(parking.at, now)}{by ? ` · parked by ${by}` : ''}
                </Text>
              </View>
              <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg }}>
                <Button label="Walk to the bike" icon="walk" onPress={() => openDirections(parking)} accessibilityHint="Opens Google Maps" />
              </View>
            </View>

            <View style={{ gap: space.sm }}>
              <Text variant="footnote" tone="secondary" style={styles.label}>NOTE FOR BOTH OF YOU</Text>
              <View style={[styles.noteBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Icon name="bookmark-outline" size={18} color={colors.textTertiary} />
                <TextInput
                  value={note}
                  onChangeText={setNote}
                  maxLength={60}
                  placeholder="Basement B2, near the lift"
                  placeholderTextColor={colors.textTertiary}
                  returnKeyType="done"
                  onSubmitEditing={saveNote}
                  style={[styles.input, { color: colors.text }]}
                  accessibilityLabel="Parking note"
                />
                {changed && <Button label="Save" size="sm" variant="tinted" loading={savingNote} onPress={saveNote} />}
              </View>
            </View>
          </>
        ) : (
          <View style={styles.empty}>
            <View style={[styles.emptyIcon, { backgroundColor: colors.brandSoft }]}>
              <Text variant="title1" color={colors.brand}>P</Text>
            </View>
            <Text variant="title3" align="center">No spot saved yet</Text>
            <Text variant="subhead" tone="secondary" align="center">
              When a ride ends, the bike’s spot is saved here for both of you. You can also mark it now.
            </Text>
          </View>
        )}

        <View style={{ gap: space.sm }}>
          <Button
            label={parking ? 'I moved it · park here' : 'Park here'}
            icon="locate"
            variant="secondary"
            loading={locating}
            onPress={parkHere}
            accessibilityHint="Reads your location once and saves it as the bike's spot"
          />
          <Text variant="caption" tone="tertiary" align="center" style={{ paddingHorizontal: space.lg }}>
            Saved automatically at the end of each ride. Only the bike’s last spot is kept, never where you go.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.xl },
  mapCard: { borderRadius: radius.lg, overflow: 'hidden' },
  map: { height: 260 },
  where: { padding: space.lg, gap: 4 },
  label: { letterSpacing: 0.6, paddingHorizontal: space.xs },
  noteBox: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52, paddingLeft: space.md, paddingRight: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, fontFamily: fonts.medium, fontSize: 16, paddingVertical: space.sm, outlineStyle: 'none' } as never,
  empty: { alignItems: 'center', gap: space.sm, paddingTop: space.xxl, paddingHorizontal: space.lg },
  emptyIcon: { width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
});
