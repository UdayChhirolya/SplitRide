import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { elevation, radius, useTheme } from '@/theme';
import { Text } from './Text';

const SPRING = { damping: 22, stiffness: 260, mass: 0.8 };

/** iOS-style segmented control: the white thumb slides to the picked option. */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { colors, dark } = useTheme();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const seg = width > 0 ? (width - 6) / options.length : 0;
  const x = useSharedValue(index * seg);
  useEffect(() => { x.set(withSpring(index * seg, SPRING)); }, [index, seg, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  return (
    <View style={[styles.track, { backgroundColor: colors.fill }]} accessibilityRole="tablist" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {seg > 0 && (
        <Animated.View pointerEvents="none" style={[styles.thumb, { width: seg, backgroundColor: dark ? colors.fillStrong : colors.surface }, elevation(colors, dark), thumb]} />
      )}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              if (active) return;
              if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
              onChange(o.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={styles.item}
          >
            <Text variant="subhead" tone={active ? 'primary' : 'secondary'} numberOfLines={1} style={active ? { fontFamily: 'Inter_600SemiBold' } : undefined}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', padding: 3, borderRadius: radius.md },
  thumb: { position: 'absolute', top: 3, bottom: 3, left: 3, borderRadius: radius.sm },
  item: { flex: 1, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingHorizontal: 4 },
});
