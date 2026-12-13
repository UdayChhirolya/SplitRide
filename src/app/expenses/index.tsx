import { router } from 'expo-router';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CATEGORY_LABEL } from '@/domain/activity';
import { formatRupees } from '@/domain/format';
import { monthStart } from '@/domain/report';
import { useBikeView } from '@/hooks/useBikeView';
import { space, useTheme } from '@/theme';
import { Button, CATEGORY_ICON, Card, Icon, IconTile, ListRow, ListSection, NavBar, Text } from '@/ui';


/** Everything the bike costs besides petrol, with a running total. */
export default function Expenses() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { expenses, nameOf, hasPartner, settlement, me, mate } = useBikeView();
  const sorted = useMemo(() => [...expenses].sort((a, b) => b.at - a.at), [expenses]);
  const total = sorted.reduce((a, e) => a + e.amount, 0);
  const groups = useMemo(() => {
    const m = new Map<number, typeof sorted>();
    for (const e of sorted) { const k = monthStart(e.at); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [sorted]);
  const shared = sorted.filter((e) => e.split === 'equal').reduce((a, e) => a + e.amount, 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Other expenses" action="Add" onAction={() => router.push('/expenses/add')} />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} showsVerticalScrollIndicator={false}>
        <Card style={{ gap: space.md }}>
          <View style={{ gap: 2 }}>
            <Text variant="subhead" tone="secondary">Spent on the bike, besides petrol</Text>
            <Text variant="display" numeric>{formatRupees(total)}</Text>
          </View>
          {hasPartner && sorted.length > 0 && (
            <View style={[styles.split, { borderTopColor: colors.separator }]}>
              {[me, mate].map((m) => (
                <View key={m.id} style={{ flex: 1, gap: 2 }}>
                  <Text variant="caption" tone="secondary">{m.name} paid</Text>
                  <Text variant="headline" numeric>{formatRupees(settlement.perUser[m.id]?.expensePaid ?? 0)}</Text>
                </View>
              ))}
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="caption" tone="secondary">Shared 50/50</Text>
                <Text variant="headline" numeric>{formatRupees(shared)}</Text>
              </View>
            </View>
          )}
          {hasPartner && <Text variant="footnote" tone="tertiary">Shared expenses are included in Money, so one settle-up covers petrol and these.</Text>}
        </Card>

        {groups.length === 0 ? (
          <Card style={{ alignItems: 'center', gap: space.xs, paddingVertical: space.xxl }}>
            <Icon name="wallet-outline" size={30} color={colors.textTertiary} />
            <Text variant="headline">No expenses yet</Text>
            <Text variant="footnote" tone="secondary" align="center">Service, a puncture, a wash or parking. Add it once and it’s split for you.</Text>
            <Button label="Add expense" icon="add" variant="tinted" size="md" style={{ marginTop: space.sm, alignSelf: 'stretch' }} onPress={() => router.push('/expenses/add')} />
          </Card>
        ) : groups.map(([month, items]) => (
          <ListSection
            key={month}
            title={new Date(month).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
            action={formatRupees(items.reduce((a, e) => a + e.amount, 0))}
          >
            {items.map((e, i) => (
              <ListRow
                key={e.id}
                leading={<IconTile icon={CATEGORY_ICON[e.category] ?? 'pricetag'} color={colors.hand} />}
                title={e.note ? `${CATEGORY_LABEL[e.category]} · ${e.note}` : CATEGORY_LABEL[e.category]}
                subtitle={`${new Date(e.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · ${nameOf(e.paidBy) === 'You' ? 'you paid' : `${nameOf(e.paidBy)} paid`}`}
                value={formatRupees(e.amount)}
                valueCaption={e.split === 'equal' ? '50/50' : 'Not shared'}
                chevron
                onPress={() => router.push({ pathname: '/expenses/add', params: { id: e.id } })}
                last={i === items.length - 1}
              />
            ))}
          </ListSection>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  split: { flexDirection: 'row', gap: space.sm, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth },
});
