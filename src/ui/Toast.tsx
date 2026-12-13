import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeOutDown, SlideInDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TOAST_MS, useToast } from '@/store/toast';
import { fonts, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** "Petrol saved · Split 50/50 · Change", floating above the tab bar for a few seconds. */
export function Toast() {
  const current = useToast((s) => s.current);
  if (!current) return null;
  return <Bar key={current.key} label={current.label} action={current.action} />;
}

function Bar({ label, action }: { label: string; action?: { label: string; run: () => void } }) {
  const { colors, dark } = useTheme();
  const accent = dark ? colors.brand : '#7FD9A6';
  const insets = useSafeAreaInsets();
  const left = useSharedValue(1);
  useEffect(() => { left.set(withTiming(0, { duration: TOAST_MS, easing: Easing.linear })); }, [left]);
  const progress = useAnimatedStyle(() => ({ transform: [{ scaleX: left.get() }] }));

  return (
    <Animated.View
      entering={SlideInDown.springify().damping(20).stiffness(220)}
      exiting={FadeOutDown.duration(180)}
      style={[styles.wrap, { bottom: insets.bottom + 92 }]}
      pointerEvents="box-none"
    >
      <View style={[styles.bar, { backgroundColor: colors.inverse }]} accessibilityLiveRegion="polite">
        <Icon name="checkmark-circle" size={18} color={accent} />
        <Text variant="subhead" color={colors.onInverse} style={{ flex: 1 }}>{label}</Text>
        {action && (
          <Pressable onPress={() => { useToast.getState().hide(); action.run(); }} hitSlop={12} accessibilityRole="button"
            style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}>
            <Text variant="subhead" color={accent} style={{ fontFamily: fonts.semibold }}>{action.label}</Text>
          </Pressable>
        )}
        <Animated.View style={[styles.progress, { backgroundColor: colors.onInverse }, progress]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.lg, right: space.lg },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52, paddingLeft: space.lg, paddingRight: space.md,
    borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8,
  },
  action: { paddingHorizontal: space.sm, paddingVertical: 6 },
  progress: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2.5, opacity: 0.35, transformOrigin: 'left' },
});
