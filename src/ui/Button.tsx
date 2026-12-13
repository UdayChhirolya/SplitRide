import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { radius, space, useTheme } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Variant = 'primary' | 'secondary' | 'inverse' | 'tinted' | 'destructive' | 'plain';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: Variant;
  size?: 'lg' | 'md' | 'sm';
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
  accessibilityHint?: string;
};

export function Button({ label, onPress, variant = 'primary', size = 'lg', icon, disabled, loading, style, accessibilityHint }: ButtonProps) {
  const { colors } = useTheme();
  const map = {
    primary: { bg: colors.brand, pressed: colors.brandPressed, fg: colors.onBrand },
    secondary: { bg: colors.fill, pressed: colors.fillStrong, fg: colors.text },
    inverse: { bg: colors.inverse, pressed: colors.inverse, fg: colors.onInverse },
    tinted: { bg: colors.brandSoft, pressed: colors.brandSoft, fg: colors.brand },
    destructive: { bg: colors.dangerSoft, pressed: colors.dangerSoft, fg: colors.danger },
    plain: { bg: 'transparent', pressed: 'transparent', fg: colors.brand },
  }[variant];
  const height = size === 'lg' ? 56 : size === 'md' ? 48 : 36;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.base,
        { height, borderRadius: radius.pill, backgroundColor: pressed ? map.pressed : map.bg, paddingHorizontal: size === 'sm' ? space.md : space.xl },
        { opacity: disabled ? 0.38 : pressed && variant !== 'primary' && variant !== 'secondary' ? 0.7 : 1 },
        pressed && { transform: [{ scale: 0.98 }] },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={map.fg} />
      ) : (
        <View style={styles.row}>
          {icon && <Icon name={icon} size={size === 'lg' ? 20 : 17} color={map.fg} />}
          <Text variant={size === 'lg' ? 'headline' : 'subhead'} color={map.fg} style={size !== 'lg' ? { fontFamily: 'Inter_600SemiBold' } : undefined}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, tone = 'default', size = 40 }: { icon: IconName; onPress?: () => void; label: string; tone?: 'default' | 'surface' | 'brand'; size?: number }) {
  const { colors } = useTheme();
  const bg = tone === 'surface' ? colors.surface : tone === 'brand' ? colors.brandSoft : colors.fill;
  const fg = tone === 'brand' ? colors.brand : colors.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} size={size * 0.48} color={fg} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
