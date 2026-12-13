import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { notify } from '@/lib/confirm';
import { useBike, type BikeSummary } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button, Icon, NavBar, Segmented, Text } from '@/ui';

type AddMode = 'join' | 'new';

/**
 * Every bike you are on. One is current: new rides, auto or manual, go on it.
 * Pick another before riding a different bike; a ride logged on the wrong
 * bike can be moved afterwards from its details.
 */
export default function Bikes() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bikes = useBike((s) => s.bikes);
  const current = useBike((s) => s.groupId);
  const riding = useBike((s) => !!s.active && s.active.startedBy === s.meId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState<AddMode | null>(null);

  useEffect(() => { useBike.getState().loadBikes().catch(() => undefined); }, []);

  const pick = async (b: BikeSummary) => {
    if (b.id === current) { router.back(); return; }
    if (riding) { notify('You are on a ride', 'End the ride first, then switch bikes. You can move a finished ride to another bike from its details.'); return; }
    setBusyId(b.id);
    try {
      await useBike.getState().switchBike(b.id);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      router.back();
    } catch (e) {
      notify('Could not switch', e instanceof Error ? e.message : 'Check your internet and try again.');
    }
    setBusyId(null);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="My bikes" back="Close" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text variant="callout" tone="secondary">
          Rides are recorded on the bike with the tick. Taking another bike? Pick it here before you ride.
        </Text>

        <View style={{ gap: space.sm }}>
          {bikes.map((b, i) => {
            const on = b.id === current;
            return (
              <Animated.View key={b.id} entering={FadeInDown.delay(i * 50).springify().damping(18)} layout={LinearTransition.springify().damping(18)}>
                <Pressable
                  onPress={() => pick(b)}
                  disabled={!!busyId}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${b.name}${b.plate ? `, ${b.plate}` : ''}`}
                  style={({ pressed }) => [
                    styles.bike,
                    { backgroundColor: colors.surface, borderColor: on ? colors.brand : colors.border, borderWidth: on ? 2 : StyleSheet.hairlineWidth },
                    pressed && { transform: [{ scale: 0.98 }], opacity: 0.9 },
                  ]}
                >
                  <View style={[styles.bikeIcon, { backgroundColor: on ? colors.brand : colors.fill }]}>
                    <Icon name="bicycle" size={22} color={on ? '#FFFFFF' : colors.textSecondary} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="headline" numberOfLines={1}>{b.name}</Text>
                    <Text variant="footnote" tone="secondary">{on ? 'Current bike' : b.plate || 'Tap to ride this one'}</Text>
                  </View>
                  {busyId === b.id ? <ActivityIndicator color={colors.brand} />
                    : on ? <Icon name="checkmark-circle" size={24} color={colors.brand} />
                    : <Icon name="chevron-forward" size={18} color={colors.textTertiary} />}
                </Pressable>
              </Animated.View>
            );
          })}
        </View>

        {adding ? (
          <Animated.View entering={FadeInDown.springify().damping(18)} exiting={FadeOut.duration(150)}>
            <AddBike mode={adding} onMode={setAdding} onCancel={() => setAdding(null)} riding={riding} />
          </Animated.View>
        ) : (
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Join a bike" icon="people" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setAdding('join')} />
            <Button label="Add a bike" icon="add" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setAdding('new')} />
          </View>
        )}

        <Text variant="footnote" tone="tertiary">
          Each bike has its own code, partner, petrol and money. Logged a ride on the wrong bike? Open the ride and use Move to another bike.
        </Text>
      </ScrollView>
    </View>
  );
}

function AddBike({ mode, onMode, onCancel, riding }: { mode: AddMode; onMode: (m: AddMode) => void; onCancel: () => void; riding: boolean }) {
  const { colors } = useTheme();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [busy, setBusy] = useState(false);
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const formatted = normalized.length > 4 ? `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}` : normalized;
  const canGo = mode === 'join' ? normalized.length === 8 : name.trim().length >= 2;

  const go = async () => {
    if (!canGo || busy) return;
    if (riding) { notify('You are on a ride', 'End the ride first, then add a bike.'); return; }
    setBusy(true);
    try {
      if (mode === 'join') await useBike.getState().joinBike(formatted);
      else await useBike.getState().createBike(name, plate);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      router.back();
    } catch (e) {
      notify(mode === 'join' ? 'Could not join' : 'Could not add the bike', e instanceof Error ? e.message : 'Try again.');
      setBusy(false);
    }
  };

  const input = [styles.input, { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text }];
  return (
    <View style={[styles.add, { backgroundColor: colors.surface }]}>
      <Segmented<AddMode> options={[{ value: 'join', label: 'Join with code' }, { value: 'new', label: 'New bike' }]} value={mode} onChange={onMode} />
      {mode === 'join' ? (
        <TextInput value={formatted} onChangeText={setCode} autoFocus autoCapitalize="characters" autoCorrect={false} maxLength={9}
          placeholder="ABCD-1234" placeholderTextColor={colors.textTertiary} onSubmitEditing={go} returnKeyType="done"
          style={[input, { letterSpacing: 2, textAlign: 'center' }]} accessibilityLabel="Invite code" />
      ) : (
        <>
          <TextInput value={name} onChangeText={setName} autoFocus maxLength={40} placeholder="Bike name, e.g. Activa"
            placeholderTextColor={colors.textTertiary} style={input} accessibilityLabel="Bike name" />
          <TextInput value={plate} onChangeText={setPlate} maxLength={20} autoCapitalize="characters" placeholder="Number plate (optional)"
            placeholderTextColor={colors.textTertiary} onSubmitEditing={go} returnKeyType="done" style={input} accessibilityLabel="Number plate" />
        </>
      )}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label={mode === 'join' ? 'Join bike' : 'Add bike'} size="md" style={{ flex: 1 }} disabled={!canGo} loading={busy} onPress={go} />
        <Button label="Cancel" size="md" variant="secondary" style={{ flex: 0.6 }} onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg, paddingTop: space.sm },
  bike: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg },
  bikeIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  add: { gap: space.md, padding: space.md, borderRadius: radius.lg },
  input: { height: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.medium, fontSize: 17, outlineStyle: 'none' } as never,
});
