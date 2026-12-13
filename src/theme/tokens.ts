/**
 * SplitRide design tokens — v2.
 *
 * Grouped, inset surfaces on a warm grey ground (the way the best iOS
 * apps organise information), one confident green brand colour, and a
 * fixed colour per rider so "who used what" can be read at a glance in
 * every chart, bar and list on every screen.
 */

export type ColorTokens = {
  background: string;
  surface: string;
  surfaceMuted: string;
  fill: string;
  fillStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  separator: string;
  border: string;
  brand: string;
  brandPressed: string;
  onBrand: string;
  brandSoft: string;
  rider: { me: string; mate: string; together: string };
  /** Rides added by hand: a warm bronze mark and the faintest tint. */
  hand: string;
  handSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  inverse: string;
  onInverse: string;
  mapBackground: string;
  mapRoute: string;
  mapGrid: string;
  shadow: string;
};

export const lightColors: ColorTokens = {
  background: '#F2F2EE',
  surface: '#FFFFFF',
  surfaceMuted: '#F7F7F4',
  fill: '#EBEBE6',
  fillStrong: '#DCDCD5',
  text: '#0F110F',
  textSecondary: '#62665F',
  textTertiary: '#9A9E97',
  separator: 'rgba(15, 17, 15, 0.08)',
  border: 'rgba(15, 17, 15, 0.12)',
  brand: '#1F7A4D',
  brandPressed: '#186640',
  onBrand: '#FFFFFF',
  brandSoft: 'rgba(31, 122, 77, 0.10)',
  rider: { me: '#1F9D63', mate: '#E8833A', together: '#3D7FB8' },
  hand: '#9A7B4F',
  handSoft: 'rgba(154, 123, 79, 0.07)',
  warning: '#B7791F',
  warningSoft: 'rgba(232, 163, 23, 0.14)',
  danger: '#D93F3F',
  dangerSoft: 'rgba(217, 63, 63, 0.10)',
  inverse: '#0F110F',
  onInverse: '#FFFFFF',
  mapBackground: '#ECECE6',
  mapRoute: '#1F7A4D',
  mapGrid: 'rgba(15, 17, 15, 0.06)',
  shadow: 'rgba(20, 24, 20, 0.08)',
};

export const darkColors: ColorTokens = {
  background: '#0A0B0A',
  surface: '#18191A',
  surfaceMuted: '#1F2120',
  fill: '#262826',
  fillStrong: '#333632',
  text: '#F4F5F2',
  textSecondary: '#A5AAA3',
  textTertiary: '#6E736C',
  separator: 'rgba(255, 255, 255, 0.08)',
  border: 'rgba(255, 255, 255, 0.12)',
  brand: '#3DBE7E',
  brandPressed: '#34A86F',
  onBrand: '#04140B',
  brandSoft: 'rgba(61, 190, 126, 0.14)',
  rider: { me: '#3DBE7E', mate: '#F2994A', together: '#5B9BD5' },
  hand: '#CDB083',
  handSoft: 'rgba(205, 176, 131, 0.08)',
  warning: '#F0B43C',
  warningSoft: 'rgba(240, 180, 60, 0.14)',
  danger: '#F2665F',
  dangerSoft: 'rgba(242, 102, 95, 0.14)',
  inverse: '#F4F5F2',
  onInverse: '#0A0B0A',
  mapBackground: '#141615',
  mapRoute: '#3DBE7E',
  mapGrid: 'rgba(255, 255, 255, 0.05)',
  shadow: 'rgba(0, 0, 0, 0.5)',
};

export const space = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 20, xl: 24, xxl: 32, xxxl: 44 } as const;
export const radius = { sm: 10, md: 14, lg: 20, xl: 26, pill: 999 } as const;

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export const type = {
  hero: { fontFamily: fonts.bold, fontSize: 64, lineHeight: 68, letterSpacing: -2.4 },
  display: { fontFamily: fonts.bold, fontSize: 44, lineHeight: 50, letterSpacing: -1.5 },
  largeTitle: { fontFamily: fonts.bold, fontSize: 32, lineHeight: 38, letterSpacing: -0.9 },
  title1: { fontFamily: fonts.bold, fontSize: 26, lineHeight: 32, letterSpacing: -0.6 },
  title2: { fontFamily: fonts.semibold, fontSize: 21, lineHeight: 26, letterSpacing: -0.4 },
  title3: { fontFamily: fonts.semibold, fontSize: 18, lineHeight: 23, letterSpacing: -0.25 },
  headline: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 21, letterSpacing: -0.2 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22, letterSpacing: -0.15 },
  callout: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 20, letterSpacing: -0.1 },
  subhead: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 19, letterSpacing: -0.05 },
  footnote: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, letterSpacing: 0 },
  caption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16, letterSpacing: 0 },
} as const;

export type TypeVariant = keyof typeof type;

export const motion = { fast: 160, base: 260, slow: 520 } as const;
