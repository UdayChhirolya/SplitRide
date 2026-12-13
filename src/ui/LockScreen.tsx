import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppLock } from '@/lib/appLock';
import { space } from '@/theme';
import { Icon } from './Icon';
import { Logo } from './Logo';
import { Text } from './Text';

const GREEN = '#145635';

/** Covers the app while the fingerprint lock is closed. Asks once by itself, then waits for a tap. */
export function LockScreen({ prompt }: { prompt: boolean }) {
  const locked = useAppLock((s) => s.locked);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (locked && prompt) useAppLock.getState().unlock();
  }, [locked, prompt]);

  if (!locked) return null;
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(220)} style={[styles.fill, { paddingBottom: insets.bottom + space.xxl }]} accessibilityViewIsModal>
      <View style={styles.center}>
        <Logo size={96} />
        <Text variant="title2" color="#FFFFFF" style={{ marginTop: space.lg }}>SplitRide is locked</Text>
        <Text variant="subhead" color="rgba(255,255,255,0.72)" align="center">Rides keep recording while it is locked.</Text>
      </View>
      <Pressable onPress={() => useAppLock.getState().unlock()} accessibilityRole="button" style={({ pressed }) => [styles.btn, { opacity: pressed ? 0.85 : 1 }]}>
        <Icon name="finger-print" size={22} color={GREEN} />
        <Text variant="headline" color={GREEN}>Unlock</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: GREEN, paddingHorizontal: space.xl, alignItems: 'center' },
  btn: { alignSelf: 'stretch', height: 56, borderRadius: 28, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm },
});
