import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** Top bar for pushed screens: back on the left, title in the middle, one action on the right. */
export function NavBar({ title, back = 'Back', action, onAction, actionDisabled, right }: {
  title: string; back?: string | null; action?: string; onAction?: () => void; actionDisabled?: boolean; right?: ReactNode;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.xs, backgroundColor: colors.background }]}>
      <View style={styles.side}>
        {back !== null && (
          <Pressable onPress={goBack} hitSlop={12} accessibilityRole="button" accessibilityLabel={back} style={styles.back}>
            <Icon name="chevron-back" size={22} color={colors.brand} />
            <Text variant="callout" tone="brand">{back}</Text>
          </Pressable>
        )}
      </View>
      <Text variant="headline" numberOfLines={1} style={styles.title}>{title}</Text>
      <View style={[styles.side, { alignItems: 'flex-end' }]}>
        {right ?? (action ? (
          <Pressable onPress={onAction} disabled={actionDisabled} hitSlop={12} accessibilityRole="button" accessibilityState={{ disabled: !!actionDisabled }}>
            <Text variant="callout" tone={actionDisabled ? 'tertiary' : 'brand'} style={{ fontFamily: fonts.semibold }}>{action}</Text>
          </Pressable>
        ) : null)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingBottom: space.sm },
  side: { width: 92 },
  back: { flexDirection: 'row', alignItems: 'center', marginLeft: -6 },
  title: { flex: 1, textAlign: 'center' },
});
