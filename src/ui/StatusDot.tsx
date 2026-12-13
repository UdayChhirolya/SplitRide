import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme';

/** Small status indicator. Only the "live" state animates. */
export function StatusDot({ state }: { state: 'live' | 'idle' | 'offline' | 'warning' }) {
  const { colors } = useTheme();
  const [pulse] = useState(() => new Animated.Value(0));
  const color = state === 'live' ? colors.brand : state === 'warning' ? colors.warning : state === 'offline' ? colors.danger : colors.textTertiary;

  useEffect(() => {
    if (state !== 'live') return;
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, state]);

  return (
    <View style={styles.wrap}>
      {state === 'live' && (
        <Animated.View
          style={[
            styles.halo,
            { backgroundColor: color, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] }) }] },
          ]}
        />
      )}
      <View style={[styles.dot, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 8, height: 8, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  halo: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },
});
