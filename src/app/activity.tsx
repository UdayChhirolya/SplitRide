import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBikeView } from '@/hooks/useBikeView';
import type { DbActivity } from '@/lib/api';
import { useBike } from '@/store/bike';
import { space, useTheme } from '@/theme';
import { ActivityItem, Card, Icon, Segmented, Text } from '@/ui';

type Filter = 'all' | 'rides' | 'fuel' | 'other';
const group = (k: DbActivity['kind']): Filter =>
  k.startsWith('ride') || k === 'flag_cleared' ? 'rides' : k.startsWith('fuel') || k.startsWith('expense') || k === 'payment' || k === 'bill_added' ? 'fuel' : 'other';

/**
 * Every change anyone made to this bike's shared data, newest first. The
 * server writes it; nobody can edit or delete it, so both riders can trust
 * the numbers.
 */
export default function Activity() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { activity, personName, mode } = useBikeView();
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(mode === 'live');
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => useBike.getState().loadActivity()
    .then(() => setFailed(false), () => setFailed(true))
    .finally(() => setLoading(false)), []);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => activity.filter((a) => filter === 'all' || group(a.kind) === filter), [activity, filter]);
  const days = useMemo(() => {
    const m = new Map<string, DbActivity[]>();
    for (const a of list) {
      const d = new Date(a.created_at).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
      m.set(d, [...(m.get(d) ?? []), a]);
    }
    return [...m.entries()];
  }, [list]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/settings'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
          <Icon name="chevron-back" size={24} color={colors.brand} />
        </Pressable>
        <Text variant="headline">Change history</Text>
        <View style={styles.back} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxl }]}
        refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.textTertiary} />}
      >
        <View style={[styles.note, { backgroundColor: colors.brandSoft }]}>
          <Icon name="shield-checkmark" size={18} color={colors.brand} />
          <Text variant="footnote" style={{ flex: 1 }}>
            Every ride, refill and payment that is added, changed or deleted is recorded here, with the old values and the reason. No one can edit or remove this history.
          </Text>
        </View>

        <Segmented<Filter>
          options={[{ value: 'all', label: 'All' }, { value: 'rides', label: 'Rides' }, { value: 'fuel', label: 'Money' }, { value: 'other', label: 'Bike' }]}
          value={filter}
          onChange={setFilter}
        />

        {loading ? (
          <Text variant="callout" tone="secondary" align="center" style={{ paddingVertical: space.xxl }}>Loading…</Text>
        ) : failed ? (
          <Card style={styles.empty}>
            <Icon name="cloud-offline-outline" size={28} color={colors.textTertiary} />
            <Text variant="headline">Couldn’t load the history</Text>
            <Text variant="footnote" tone="secondary" align="center">Check your internet and pull down to try again.</Text>
          </Card>
        ) : days.length === 0 ? (
          <Card style={styles.empty}>
            <Icon name="time-outline" size={28} color={colors.textTertiary} />
            <Text variant="headline">Nothing here yet</Text>
            <Text variant="footnote" tone="secondary" align="center">When anyone adds petrol, edits a ride or records a payment, it shows up here.</Text>
          </Card>
        ) : (
          days.map(([d, items]) => (
            <View key={d} style={{ gap: space.sm }}>
              <Text variant="footnote" tone="secondary" style={styles.dayTitle}>{d.toUpperCase()}</Text>
              <Card>
                {items.map((a, i) => <ActivityItem key={a.id} row={a} nameOf={personName} last={i === items.length - 1} />)}
              </Card>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.md, paddingBottom: space.sm },
  back: { width: 40, height: 32, justifyContent: 'center' },
  page: { paddingHorizontal: space.lg, gap: space.lg },
  note: { flexDirection: 'row', gap: space.xs, padding: space.sm, borderRadius: 14, alignItems: 'flex-start' },
  empty: { alignItems: 'center', gap: space.xs, paddingVertical: space.xxl },
  dayTitle: { letterSpacing: 0.4, paddingHorizontal: space.xs },
});
