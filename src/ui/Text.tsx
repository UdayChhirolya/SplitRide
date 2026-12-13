import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { type, useTheme, type TypeVariant } from '@/theme';

export type Tone = 'primary' | 'secondary' | 'tertiary' | 'brand' | 'warning' | 'danger' | 'onBrand' | 'onInverse';

export type AppTextProps = TextProps & {
  variant?: TypeVariant;
  tone?: Tone;
  color?: string;
  /** Tabular figures — for every number that can change. */
  numeric?: boolean;
  align?: TextStyle['textAlign'];
};

export function Text({ variant = 'body', tone = 'primary', color, numeric, align, style, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  const toneColor = {
    primary: colors.text,
    secondary: colors.textSecondary,
    tertiary: colors.textTertiary,
    brand: colors.brand,
    warning: colors.warning,
    danger: colors.danger,
    onBrand: colors.onBrand,
    onInverse: colors.onInverse,
  }[tone];
  return (
    <RNText
      maxFontSizeMultiplier={1.4}
      {...rest}
      style={[type[variant], { color: color ?? toneColor, textAlign: align }, numeric && { fontVariant: ['tabular-nums'] }, style]}
    />
  );
}
