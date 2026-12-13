import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeInDown, FadeOutDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { UNDO_MS, useUndo } from '@/store/undo';
import { fonts, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** "Ride deleted · Undo", floating above the tab bar for five seconds. */
export function UndoBar() {
  const current = useUndo((s) => s.current);
  if (!current) return null;
  return <Bar key={current.key} label={current.label} />;
}

function Bar({ label }: { label: string }) {
  const { colors, dark } = useTheme();
  const accent = dark ? colors.brand : '#7FD9A6';
  const insets = useSafeAreaInsets();
  const left = useSharedValue(1);

  useEffect(() => {
    left.set(withTiming(0, { duration: UNDO_MS, easing: Easing.linear }));
  }, [left]);
  const progress = useAnimatedStyle(() => ({ transform: [{ scaleX: left.get() }] }));

  return (
    <Animated.View
      entering={FadeInDown.duration(220)}
      exiting={FadeOutDown.duration(180)}
      style={[styles.wrap, { bottom: insets.bottom + 92 }]}
      pointerEvents="box-none"
    >
      <View style={[styles.bar, { backgroundColor: colors.inverse }]} accessibilityLiveRegion="polite">
        <Icon name="trash-outline" size={17} color={colors.onInverse} />
        <Text variant="subhead" color={colors.onInverse} style={{ flex: 1 }}>{label}</Text>
        <Pressable onPress={() => useUndo.getState().undo()} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Undo, ${label.toLowerCase()}`}
          style={({ pressed }) => [styles.undo, { opacity: pressed ? 0.6 : 1 }]}>
          <Icon name="arrow-undo" size={16} color={accent} />
          <Text variant="subhead" color={accent} style={{ fontFamily: fonts.semibold }}>Undo</Text>
        </Pressable>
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
  undo: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: space.sm, paddingVertical: 6 },
  progress: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2.5, opacity: 0.35, transformOrigin: 'left' },
});
