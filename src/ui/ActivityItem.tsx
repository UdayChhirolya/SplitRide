import { StyleSheet, View } from 'react-native';
import { describeActivity } from '@/domain/activity';
import type { DbActivity } from '@/lib/api';
import { space, useTheme } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

const ICON: Record<DbActivity['kind'], IconName> = {
  ride_added: 'add-circle', ride_edited: 'create', ride_deleted: 'trash',
  fuel_added: 'water', fuel_edited: 'create', fuel_deleted: 'trash',
  payment: 'cash', member_joined: 'person-add', member_removed: 'person-remove',
  bike_edited: 'settings', service: 'construct', code_changed: 'key',
  ride_approved: 'checkmark', ride_flagged: 'flag', flag_cleared: 'flag-outline', ride_together: 'people',
  bill_added: 'receipt', expense_added: 'wallet', expense_edited: 'create', expense_deleted: 'trash',
  odometer_added: 'speedometer', odometer_deleted: 'trash', document_saved: 'document-text', document_deleted: 'trash',
  rider_restored: 'refresh-circle',
};

/** One entry in the change history: who, what, old → new, why, when. */
export function ActivityItem({ row, nameOf, last }: { row: DbActivity; nameOf: (id: string) => string; last?: boolean }) {
  const { colors } = useTheme();
  const t = describeActivity(row, nameOf);
  const tint = t.tone === 'delete' ? colors.danger : t.tone === 'edit' ? colors.warning : t.tone === 'add' ? colors.brand : colors.textSecondary;
  const at = new Date(row.created_at);
  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: tint }]}>
          <Icon name={ICON[row.kind]} size={13} color="#FFFFFF" />
        </View>
        {!last && <View style={[styles.line, { backgroundColor: colors.separator }]} />}
      </View>
      <View style={[styles.body, { paddingBottom: last ? 0 : space.lg }]}>
        <Text variant="callout"><Text variant="callout" style={{ fontFamily: 'Inter_600SemiBold' }}>{row.actor_name}</Text> · {t.title.charAt(0).toLowerCase() + t.title.slice(1)}</Text>
        {t.lines.map((l, i) => <Text key={i} variant="footnote" tone="secondary" numeric>{l}</Text>)}
        {row.reason ? (
          <View style={[styles.reason, { borderLeftColor: tint }]}>
            <Text variant="footnote" style={{ fontStyle: 'italic' }}>“{row.reason}”</Text>
          </View>
        ) : null}
        <Text variant="caption" tone="tertiary" numeric>
          {at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, {at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  rail: { alignItems: 'center', width: 24 },
  dot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  line: { flex: 1, width: 2, marginTop: 4, borderRadius: 1 },
  body: { flex: 1, gap: 3, paddingTop: 2 },
  reason: { borderLeftWidth: 2, paddingLeft: space.xs, marginVertical: 2 },
});
