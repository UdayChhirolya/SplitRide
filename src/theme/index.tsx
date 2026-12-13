import { Platform, useColorScheme, type ViewStyle } from 'react-native';
import { useAppearance } from './appearance';
import { darkColors, lightColors, type ColorTokens } from './tokens';

export * from './tokens';
export { useAppearance, type AppearancePref } from './appearance';

export type Theme = { colors: ColorTokens; dark: boolean };

export function useTheme(): Theme {
  const pref = useAppearance((a) => a.pref);
  const system = useColorScheme();
  const dark = pref === 'system' ? system === 'dark' : pref === 'dark';
  return { colors: dark ? darkColors : lightColors, dark };
}

/** Soft, offset card elevation. Flat in dark mode where tone carries depth. */
export function elevation(colors: ColorTokens, dark: boolean, level: 1 | 2 = 1): ViewStyle {
  if (dark) return {};
  return Platform.select<ViewStyle>({
    android: { elevation: level === 1 ? 1 : 4, shadowColor: '#000' },
    default: { shadowColor: colors.shadow, shadowOpacity: 1, shadowRadius: level === 1 ? 10 : 22, shadowOffset: { width: 0, height: level === 1 ? 2 : 8 } },
  })!;
}
