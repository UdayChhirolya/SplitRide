import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, Keyframe } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { notify } from '@/lib/confirm';
import { useBike, type BikeSummary } from '@/store/bike';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/**
 * A small menu under the bike's name, like switching accounts in Gmail: tap a
 * bike to switch right here, no extra screen. "Manage bikes" opens the full list.
 */
// Grows out of the bike name: a small, quick lift from the top-left corner.
const OPEN = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: -6 }, { scale: 0.94 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: Easing.out(Easing.cubic) },
}).duration(180);
const CLOSE = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
  100: { opacity: 0, transform: [{ translateY: -4 }, { scale: 0.97 }], easing: Easing.in(Easing.quad) },
}).duration(120);

export function BikeMenu({ open, onClose, top }: { open: boolean; onClose: () => void; top: number }) {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const bikes = useBike((s) => s.bikes);
  const current = useBike((s) => s.groupId);
  const riding = useBike((s) => !!s.active && s.active.startedBy === s.meId);
  const [busy, setBusy] = useState<string | null>(null);

  // The Modal stays up a moment after closing so the menu can fade away instead of vanishing.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open) { useBike.getState().loadBikes().catch(() => undefined); return; }
    const t = setTimeout(() => setMounted(false), 140);
    return () => clearTimeout(t);
  }, [open]);

  const pick = async (b: BikeSummary) => {
    if (b.id === current) { onClose(); return; }
    if (riding) { notify('You are on a ride', 'End the ride first, then switch bikes.'); return; }
    setBusy(b.id);
    try {
      await useBike.getState().switchBike(b.id);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onClose();
    } catch (e) {
      notify('Could not switch', e instanceof Error ? e.message : 'Check your internet and try again.');
    }
    setBusy(null);
  };

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {open && (<>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close bike menu">
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.08)' }]} />
      </Pressable>
      <Animated.View entering={OPEN} exiting={CLOSE}
        style={[styles.menu, { top: Math.max(top, insets.top + 60), backgroundColor: colors.surface, borderColor: colors.separator }, elevation(colors, dark)]}>
        {bikes.map((b, i) => {
          const on = b.id === current;
          return (
            <Pressable key={b.id} onPress={() => pick(b)} disabled={!!busy} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }, { opacity: pressed ? 0.6 : 1 }]}>
              <View style={[styles.tile, { backgroundColor: on ? colors.brand : colors.fill }]}>
                <Text variant="subhead" color={on ? '#FFFFFF' : colors.text} style={{ fontFamily: fonts.semibold }}>{b.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="subhead" style={on ? { fontFamily: fonts.semibold } : undefined} numberOfLines={1}>{b.name}</Text>
                {b.plate ? <Text variant="caption" tone="secondary" numberOfLines={1}>{b.plate}</Text> : null}
              </View>
              {busy === b.id ? <ActivityIndicator color={colors.brand} /> : on ? <Icon name="checkmark" size={16} color={colors.brand} /> : null}
            </Pressable>
          );
        })}
        <Pressable onPress={() => { onClose(); router.push('/bikes'); }} accessibilityRole="button"
          style={({ pressed }) => [styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator, opacity: pressed ? 0.6 : 1 }]}>
          <View style={[styles.tile, { backgroundColor: colors.fill }]}><Icon name="add" size={16} color={colors.text} /></View>
          <Text variant="subhead" style={{ flex: 1 }}>Add or manage bikes</Text>
        </Pressable>
      </Animated.View>
      </>)}
    </Modal>
  );
}

const styles = StyleSheet.create({
  menu: { position: 'absolute', left: space.lg, width: 250, borderRadius: radius.md, paddingVertical: 4, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, transformOrigin: 'top left' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  tile: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
