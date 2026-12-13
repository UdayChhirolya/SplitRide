import { View } from 'react-native';
import { space } from '@/theme';
import { IconButton } from './Button';
import { Text } from './Text';

export function Stepper({ value, onChange, step = 1, min, max, unit }: { value: number; onChange: (v: number) => void; step?: number; min: number; max: number; unit: string }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v * 10) / 10)));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <IconButton icon="remove" label={`Decrease ${unit}`} size={34} onPress={() => set(value - step)} />
      <Text variant="headline" numeric style={{ minWidth: 72, textAlign: 'center' }}>{value} {unit}</Text>
      <IconButton icon="add" label={`Increase ${unit}`} size={34} onPress={() => set(value + step)} />
    </View>
  );
}
