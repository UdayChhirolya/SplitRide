import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import { motion, useTheme } from '@/theme';

/** A thin, calm fuel/progress track. `value` is 0–1. */
export function Gauge({ value, tone = 'primary', height = 4 }: { value: number; tone?: 'primary' | 'warning' | 'accent'; height?: number }) {
  const { colors } = useTheme();
  const [anim] = useState(() => new Animated.Value(0));
  const clamped = Math.max(0, Math.min(1, value));

  useEffect(() => {
    Animated.timing(anim, { toValue: clamped, duration: motion.slow, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [anim, clamped]);

  const fill = tone === 'warning' ? colors.warning : tone === 'accent' ? colors.brand : colors.text;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={{ height, borderRadius: height, backgroundColor: colors.fill, overflow: 'hidden' }}
    >
      <Animated.View style={{ height, borderRadius: height, backgroundColor: fill, width: anim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
    </View>
  );
}
