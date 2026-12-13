import { View } from 'react-native';
import { radius, space, useTheme } from '@/theme';
import { StatusDot } from './StatusDot';
import { Text } from './Text';

export function StatusChip({ state, label }: { state: 'live' | 'idle' | 'warning' | 'offline'; label: string }) {
  const { colors } = useTheme();
  const bg = state === 'live' ? colors.brandSoft : state === 'warning' ? colors.warningSoft : state === 'offline' ? colors.dangerSoft : colors.fill;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', height: 30, paddingHorizontal: space.sm, borderRadius: radius.pill, backgroundColor: bg }}>
      <StatusDot state={state} />
      <Text variant="caption" style={{ fontFamily: 'Inter_600SemiBold' }} tone={state === 'live' ? 'brand' : state === 'warning' ? 'warning' : state === 'offline' ? 'danger' : 'secondary'}>{label}</Text>
    </View>
  );
}
