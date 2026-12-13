import * as Haptics from 'expo-haptics';
import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useDerivedValue, withSpring } from 'react-native-reanimated';
import { elevation, radius, space, useTheme } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/**
 * A closed section with a title row; tap to open it. Keeps long screens short:
 * the extra numbers are there when wanted, out of the way when not.
 */
export function Disclosure({ title, subtitle, icon, children, initiallyOpen = false }: {
  title: string; subtitle?: string; icon?: IconName; children: ReactNode; initiallyOpen?: boolean;
}) {
  const { colors, dark } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  const turn = useDerivedValue(() => withSpring(open ? 1 : 0, { damping: 18, stiffness: 220 }));
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 180}deg` }] }));

  const toggle = () => {
    setOpen((o) => !o);
    if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined);
  };

  return (
    <Animated.View layout={LinearTransition.duration(220)} style={[styles.box, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={title}
        style={({ pressed }) => [styles.head, pressed && { opacity: 0.7 }]}>
        {icon && (
          <View style={[styles.icon, { backgroundColor: colors.brandSoft }]}>
            <Icon name={icon} size={16} color={colors.brand} />
          </View>
        )}
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="headline">{title}</Text>
          {subtitle ? <Text variant="footnote" tone="secondary">{subtitle}</Text> : null}
        </View>
        <Animated.View style={[styles.chev, { backgroundColor: colors.fill }, chevron]}>
          <Icon name="chevron-down" size={15} color={colors.textSecondary} />
        </Animated.View>
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(120)} style={styles.body}>
          {children}
        </Animated.View>
      )}
    </Animated.View>
  );
}

/** One label / value line inside a Disclosure. */
export function DetailRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { borderTopColor: colors.separator }]}>
      <View style={{ flex: 1 }}>
        <Text variant="callout">{label}</Text>
        {hint ? <Text variant="caption" tone="tertiary">{hint}</Text> : null}
      </View>
      <Text variant="callout" tone="secondary" numeric align="right" style={{ flexShrink: 1, maxWidth: '60%' }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  icon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chev: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
});
