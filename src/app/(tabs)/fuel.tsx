import { router } from 'expo-router';
import { useMemo } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatKm, formatRupees } from '@/domain/format';
import { kmSince, mileageFromFullTanks } from '@/domain/fuel';
import { useBikeView } from '@/hooks/useBikeView';
import { confirm } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { space, useTheme } from '@/theme';
import { openPetrolPumps } from '@/hooks/useParking';
import { BarChart, Button, Card, Gauge, Icon, IconTile, LargeHeader, ListRow, ListSection, Text, Stagger, openStoredFile } from '@/ui';
import { useTabBarSpace } from '@/ui/TabPager';

export default function Fuel() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const { purchases, rides, settings, inv, range, low, nameOf, service } = useBikeView();

  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
      const list = purchases.filter((p) => p.at >= d.getTime() && p.at < end);
      return { label: d.toLocaleDateString('en-IN', { month: 'short' }), value: list.reduce((s, p) => s + p.amount, 0), litres: list.reduce((s, p) => s + p.litres, 0) };
    });
  }, [purchases]);
  const thisMonth = months[months.length - 1];
  const measured = useMemo(() => mileageFromFullTanks(purchases, rides), [purchases, rides]);
  const latest = measured.at(-1);
  const measuredAvg = measured.length ? measured.reduce((s, m) => s + m.km, 0) / measured.reduce((s, m) => s + m.litres, 0) : null;
  const sinceService = useMemo(() => kmSince(rides, service.lastAt), [rides, service.lastAt]);
  const serviceLeft = service.intervalKm - sinceService;
  const serviceDue = serviceLeft <= 150;

  const markServiced = () =>
    confirm('Bike serviced today?', 'The next reminder will count from today.', 'Mark serviced', () =>
      useBike.getState().setService({ serviced: true }).catch((e) => Alert.alert('Could not save', e instanceof Error ? e.message : '')));

  const history = useMemo(() => [...purchases].sort((a, b) => b.at - a.at).slice(0, 8), [purchases]);

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + space.xs, paddingBottom: tabSpace }]} showsVerticalScrollIndicator={false}>
      <Stagger>
      <LargeHeader title="Fuel" />

      <Card style={{ gap: space.lg }}>
        <View style={styles.between}>
          <View>
            <Text variant="subhead" tone="secondary">Estimated in tank</Text>
            <View style={styles.heroRow}>
              <Text variant="display" numeric color={low ? colors.warning : colors.text}>{inv.litres.toFixed(2)}</Text>
              <Text variant="title3" tone="secondary" style={{ marginBottom: 6 }}>L</Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text variant="title2" numeric color={low ? colors.warning : colors.text}>{Math.round(range)} km</Text>
            <Text variant="caption" tone="secondary">range</Text>
          </View>
        </View>
        <View style={{ gap: space.xs }}>
          <Gauge value={inv.litres / settings.tankCapacityL} tone={low ? 'warning' : 'accent'} height={10} />
          <View style={styles.between}>
            <Text variant="caption" tone="tertiary">Empty</Text>
            <Text variant="caption" tone="tertiary" numeric>{settings.tankCapacityL} L tank</Text>
          </View>
        </View>
        <Button label="Add Petrol" icon="add" onPress={() => router.push('/fuel/add')} />
      </Card>

      <ListSection footer="The bike has no working fuel gauge, so these are estimates from ride distance. Fill the tank completely twice to measure the real mileage.">
        <ListRow leading={<IconTile icon="speedometer" color={colors.rider.together} />} title="Mileage" value={`${settings.kmPerLitre} km/L`} chevron onPress={() => router.push('/settings')} />
        <ListRow leading={<IconTile icon="notifications" color={colors.warning} />} title="Low fuel alert" subtitle="Distance to your nearest pump" value={`${settings.lowFuelKm} km`} chevron onPress={() => router.push('/settings')} />
        <ListRow leading={<IconTile icon="pricetag" color={colors.brand} />} title="Fuel in tank is worth" value={formatRupees(inv.value)} valueCaption={`${formatRupees(inv.avgCostPerLitre, true)}/L avg`} />
        <ListRow leading={<IconTile icon="navigate" color={low ? colors.warning : colors.rider.mate} />} title="Nearest petrol pump" subtitle="Opens Google Maps" chevron onPress={openPetrolPumps} last />
      </ListSection>

      <ListSection title="Real mileage" footer={latest ? `Measured over ${formatKm(latest.km)} km between your last two full-tank refills.` : 'When you fill up, switch on "Filled to full tank". After the next full fill, your real mileage shows here.'}>
        {measuredAvg ? (
          <>
            <ListRow
              leading={<IconTile icon="analytics" color={colors.rider.together} />}
              title="Measured mileage"
              subtitle={measured.length > 1 ? `Average of ${measured.length} full tanks` : 'From one full tank'}
              value={`${measuredAvg.toFixed(1)} km/L`}
              last={Math.abs(measuredAvg - settings.kmPerLitre) < 1}
            />
            {Math.abs(measuredAvg - settings.kmPerLitre) >= 1 && (
              <View style={{ paddingVertical: space.md }}>
                <Button
                  label={`Use ${Math.round(measuredAvg)} km/L for new rides`}
                  variant="tinted"
                  size="md"
                  onPress={() => useBike.getState().updateSettings({ kmPerLitre: Math.round(measuredAvg) })}
                />
              </View>
            )}
          </>
        ) : (
          <ListRow leading={<IconTile icon="analytics" color={colors.textTertiary} />} title="Not measured yet" subtitle={`Using ${settings.kmPerLitre} km/L from Settings`} last />
        )}
      </ListSection>

      <ListSection title="Service" footer={`Reminder every ${service.intervalKm.toLocaleString('en-IN')} km, shared with your partner. Change it in Settings.`}>
        <View style={{ paddingVertical: space.md, gap: space.sm }}>
          <View style={styles.between}>
            <View>
              <Text variant="title3" numeric color={serviceDue ? colors.warning : colors.text}>
                {serviceLeft > 0 ? `${Math.round(serviceLeft).toLocaleString('en-IN')} km to go` : 'Service due'}
              </Text>
              <Text variant="caption" tone="secondary" numeric>
                {formatKm(sinceService)} km since {new Date(service.lastAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              </Text>
            </View>
            <IconTile icon="construct" color={serviceDue ? colors.warning : colors.brand} />
          </View>
          <Gauge value={Math.min(1, sinceService / service.intervalKm)} tone={serviceDue ? 'warning' : 'accent'} height={8} />
        </View>
        <ListRow title="Mark as serviced today" chevron onPress={markServiced} last />
      </ListSection>

      <ListSection title="Spending">
        <View style={{ paddingVertical: space.lg, gap: space.lg }}>
          <View style={{ flexDirection: 'row', gap: space.xxl }}>
            <View>
              <Text variant="title2" numeric>{formatRupees(thisMonth.value)}</Text>
              <Text variant="caption" tone="secondary" numeric>This month · {thisMonth.litres.toFixed(1)} L</Text>
            </View>
            <View>
              <Text variant="title2" numeric>{formatRupees(inv.totalPurchasedAmount / Math.max(inv.totalPurchasedLitres, 1e-9), true)}</Text>
              <Text variant="caption" tone="secondary">Avg price per litre</Text>
            </View>
          </View>
          <BarChart data={months} format={(v) => formatRupees(v)} height={110} />
        </View>
      </ListSection>

      <ListSection title="History" footer="Wrong person or amount? Tap the refill to fix who paid. Every change is saved in the history with a reason.">
        {history.length === 0 ? (
          <Text variant="callout" tone="secondary" style={{ paddingVertical: space.xl }} align="center">No petrol added yet</Text>
        ) : (
          history.map((p, i) => (
            <ListRow
              key={p.id}
              last={i === history.length - 1}
              leading={<IconTile icon="water" color={colors.brand} />}
              title={p.station ?? 'Petrol'}
              subtitle={`${new Date(p.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · ${p.litres.toFixed(2)} L at ${formatRupees(p.amount / p.litres, true)}${p.fullTank ? ' · Full' : ''}`}
              value={formatRupees(p.amount)}
              valueCaption={p.contributions.length > 1 ? p.contributions.map((c) => `${nameOf(c.userId)} ${formatRupees(c.amount)}`).join(' · ') : `Paid by ${nameOf(p.paidBy)}`}
              trailing={p.billPath ? (
                <Pressable onPress={() => openStoredFile(p.billPath!, 'image/jpeg', 'Petrol bill')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Open bill photo">
                  <Icon name="receipt" size={18} color={colors.textSecondary} />
                </Pressable>
              ) : undefined}
              onPress={() => router.push({ pathname: '/fuel/add', params: { id: p.id } })}
            />
          ))
        )}
      </ListSection>
      </Stagger>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, paddingBottom: space.xxxl, gap: space.lg },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
});
