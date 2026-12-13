import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { useTheme } from '@/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** One icon family everywhere (Ionicons), monochrome, inheriting text colour. */
export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Ionicons name={name} size={size} color={color ?? colors.text} />;
}
