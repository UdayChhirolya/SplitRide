import { StyleSheet, View } from 'react-native';
import { formatClock, formatDuration } from '@/domain/format';
import { space, useTheme } from '@/theme';
import { Text } from './Text';

/**
 *  9:42 AM ●────── 24 min ──────● 10:06 AM
 *  Started                          Ended
 */
export function RideTimeline({ startedAt, endedAt }: { startedAt: number; endedAt: number }) {
  const { colors } = useTheme();
  const duration = formatDuration(endedAt - startedAt);
  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityLabel={`Started ${formatClock(startedAt)}, ended ${formatClock(endedAt)}, ${duration}`}
    >
      <View style={styles.end}>
        <Text variant="headline" numeric>{formatClock(startedAt)}</Text>
        <Text variant="caption" tone="secondary">Started</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.dot, { backgroundColor: colors.brand }]} />
        <View style={[styles.line, { backgroundColor: colors.fillStrong }]} />
        <View style={[styles.badge, { backgroundColor: colors.fill }]}>
          <Text variant="caption" numeric style={{ fontFamily: 'Inter_600SemiBold' }}>{duration}</Text>
        </View>
        <View style={[styles.line, { backgroundColor: colors.fillStrong }]} />
        <View style={[styles.dot, { backgroundColor: colors.text }]} />
      </View>
      <View style={[styles.end, { alignItems: 'flex-end' }]}>
        <Text variant="headline" numeric>{formatClock(endedAt)}</Text>
        <Text variant="caption" tone="secondary">Ended</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  end: { gap: 1 },
  track: { flex: 1, flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  line: { flex: 1, height: 2, borderRadius: 1 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, marginHorizontal: 4 },
});
