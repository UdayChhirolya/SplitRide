import { View, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme';

export function Divider({ inset = 0, style }: { inset?: number; style?: ViewStyle }) {
  const { colors } = useTheme();
  return <View style={[{ height: 1, backgroundColor: colors.separator, marginLeft: inset }, style]} />;
}
