import type { ReactNode } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';
import { elevation, radius, space, useTheme } from '@/theme';

export function Card({ children, style, padded = true, onPress }: { children: ReactNode; style?: ViewStyle | ViewStyle[]; padded?: boolean; onPress?: () => void }) {
  const { colors, dark } = useTheme();
  const base: ViewStyle = { backgroundColor: colors.surface, borderRadius: radius.lg, padding: padded ? space.lg : 0, ...elevation(colors, dark) };
  if (!onPress) return <View style={[base, style as ViewStyle]}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [base, style as ViewStyle, pressed && { transform: [{ scale: 0.985 }], opacity: 0.96 }]}>
      {children}
    </Pressable>
  );
}
