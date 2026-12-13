import { View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { space, useTheme } from '@/theme';
import { Text } from './Text';

/**
 * Minimal bar chart: no gridlines, no axis lines, one highlighted bar.
 * Only the highlighted value is labelled; the rest are read by shape.
 */
export function BarChart({ data, highlightIndex = data.length - 1, height = 120, format }: {
  data: { label: string; value: number }[];
  highlightIndex?: number;
  height?: number;
  format: (v: number) => string;
}) {
  const { colors } = useTheme();
  const max = Math.max(1, ...data.map((d) => d.value));
  const barW = 22;
  return (
    <View style={{ gap: space.xs }} accessibilityLabel={data.map((d) => `${d.label} ${format(d.value)}`).join(', ')}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', height: height + 22 }}>
        {data.map((d, i) => {
          const h = Math.max(3, (d.value / max) * height);
          const hi = i === highlightIndex;
          return (
            <View key={d.label} style={{ alignItems: 'center', flex: 1 }}>
              {hi && <Text variant="caption" numeric style={{ marginBottom: 6 }}>{format(d.value)}</Text>}
              <Svg width={barW} height={h}>
                <Rect x={0} y={0} width={barW} height={h} rx={5} fill={hi ? colors.brand : colors.fillStrong} />
              </Svg>
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {data.map((d, i) => (
          <Text key={d.label} variant="caption" tone={i === highlightIndex ? 'primary' : 'tertiary'} align="center" style={{ flex: 1 }}>
            {d.label}
          </Text>
        ))}
      </View>
    </View>
  );
}
