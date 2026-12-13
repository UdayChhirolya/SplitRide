import { View } from 'react-native';
import { space, useTheme } from '@/theme';
import { Text } from './Text';

export type TankSegment = { key: string; label: string; litres: number; color: string };

/**
 * The signature element: the tank since the last refill, split into where
 * the petrol went (each rider, rides taken together) and what is left.
 * Read like a phone's storage bar.
 */
export function TankBar({ segments, leftLitres, height = 12, legend = true, warning }: { segments: TankSegment[]; leftLitres: number; height?: number; legend?: boolean; warning?: boolean }) {
  const { colors } = useTheme();
  const used = segments.filter((s) => s.litres > 0.0005);
  const total = used.reduce((s, x) => s + x.litres, 0) + Math.max(0, leftLitres);
  const leftColor = warning ? colors.warning : colors.fillStrong;
  return (
    <View style={{ gap: space.sm }}>
      <View
        accessibilityRole="image"
        accessibilityLabel={`Tank since last refill: ${used.map((s) => `${s.label} ${s.litres.toFixed(2)} litres`).join(', ')}, ${leftLitres.toFixed(2)} litres left`}
        style={{ flexDirection: 'row', height, borderRadius: height / 2, overflow: 'hidden', gap: 2, backgroundColor: colors.fill }}
      >
        {total > 0 &&
          used.map((s) => <View key={s.key} style={{ flex: s.litres / total, backgroundColor: s.color }} />)}
        {total > 0 && leftLitres > 0 && <View style={{ flex: leftLitres / total, backgroundColor: leftColor }} />}
      </View>
      {legend && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, rowGap: 6 }}>
          {segments.map((s) => (
            <Legend key={s.key} color={s.color} label={s.label} value={`${s.litres.toFixed(2)} L`} />
          ))}
          <Legend color={leftColor} label="Left" value={`${Math.max(0, leftLitres).toFixed(2)} L`} />
        </View>
      )}
    </View>
  );
}

export function Legend({ color, label, value }: { color: string; label: string; value?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Text variant="caption" tone="secondary">{label}</Text>
      {value ? <Text variant="caption" numeric>{value}</Text> : null}
    </View>
  );
}

/** Proportional split of distance between riders. */
export function SplitBar({ parts, height = 8 }: { parts: { key: string; value: number; color: string }[]; height?: number }) {
  const { colors } = useTheme();
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <View style={{ flexDirection: 'row', height, borderRadius: height / 2, overflow: 'hidden', gap: 2, backgroundColor: colors.fill }}>
      {total > 0 && parts.filter((p) => p.value > 0).map((p) => <View key={p.key} style={{ flex: p.value / total, backgroundColor: p.color }} />)}
    </View>
  );
}
