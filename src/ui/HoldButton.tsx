import { useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { radius, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** Press-and-hold to confirm, so a pocket tap can never end a ride. */
export function HoldButton({ label, holdingLabel, onComplete, duration = 1000 }: { label: string; holdingLabel: string; onComplete: () => void; duration?: number }) {
  const { colors } = useTheme();
  const [progress] = useState(() => new Animated.Value(0));
  const [holding, setHolding] = useState(false);

  const start = () => {
    setHolding(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    Animated.timing(progress, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: false }).start(({ finished }) => {
      if (finished) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        onComplete();
      }
    });
  };
  const cancel = () => {
    setHolding(false);
    Animated.timing(progress, { toValue: 0, duration: 220, easing: Easing.out(Easing.exp), useNativeDriver: false }).start();
  };

  return (
    <Pressable
      onPressIn={start}
      onPressOut={cancel}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Press and hold to confirm"
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={onComplete}
      style={[styles.base, { backgroundColor: colors.inverse }]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.danger, width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
      <View style={styles.label} pointerEvents="none">
        <Icon name="stop" size={16} color={colors.onInverse} />
        <Text variant="headline" tone="onInverse" color={holding ? '#FFFFFF' : undefined}>{holding ? holdingLabel : label}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { height: 58, borderRadius: radius.pill, overflow: 'hidden', justifyContent: 'center' },
  label: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
