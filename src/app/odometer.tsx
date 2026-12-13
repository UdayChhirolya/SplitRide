import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatKm } from '@/domain/format';
import { isMissing, odometerChecks } from '@/domain/report';
import { useBikeView } from '@/hooks/useBikeView';
import { notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button, Card, Icon, NavBar, NumberField, Text } from '@/ui';

const num = (s: string) => { const v = parseFloat(s.replace(/,/g, '')); return Number.isFinite(v) ? v : 0; };
const fmtOdo = (km: number) => km.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const short = (ts: number) => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/**
 * Note the bike's meter now and then. Between two readings the app compares
 * the meter's km with the rides it recorded, so missed rides show up.
 */
export default function Odometer() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { odometer, rides, personName } = useBikeView();
  const sorted = useMemo(() => [...odometer].sort((a, b) => b.at - a.at), [odometer]);
  const last = sorted[0];
  const checks = useMemo(() => odometerChecks(odometer, rides), [odometer, rides]);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const value = num(text);
  const error = text && last && value < last.km ? `Must be at least ${fmtOdo(last.km)} km.` : text && last && value > last.km + 20000 ? 'That is a very big jump. Check the number.' : undefined;

  const save = async () => {
    if (!text || error || value <= 0) return;
    setSaving(true);
    try {
      await useBike.getState().addOdometer(value);
      setText('');
    } catch (e) {
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
    setSaving(false);
  };
  const remove = async (id: string) => {
    if (reason.trim().length < 3) { notify('Add a reason', 'Say why this reading is wrong. Your partner will see it.'); return; }
    try {
      await useBike.getState().voidOdometer(id, reason.trim());
      setRemoving(null);
      setReason('');
    } catch (e) {
      notify('Could not remove', e instanceof Error ? e.message : 'Try again.');
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <NavBar title="Odometer check" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Card style={{ gap: space.md }}>
          {last ? (
            <View style={{ gap: 2 }}>
              <Text variant="subhead" tone="secondary">Last reading · {short(last.at)}</Text>
              <View style={styles.heroRow}>
                <Text variant="display" numeric>{fmtOdo(last.km)}</Text>
                <Text variant="title3" tone="secondary" style={{ marginBottom: 7 }}>km</Text>
              </View>
            </View>
          ) : (
            <Text variant="footnote" tone="secondary">Read the number on the bike’s meter and note it here. Do it again in a week or two to see if the app missed any km.</Text>
          )}
          <NumberField label="Meter now" suffix="km" placeholder={last ? fmtOdo(last.km) : 'e.g. 18240'} value={text} onChangeText={setText} error={error} />
          <Button label="Save reading" icon="speedometer" size="md" disabled={!text || !!error || value <= 0} loading={saving} onPress={save} />
        </Card>

        {checks.length > 0 && (
          <View style={{ gap: space.xs }}>
            <Text variant="title3" style={{ paddingHorizontal: space.xxs }}>Meter vs app</Text>
            {checks.map((c) => {
              const miss = isMissing(c);
              return (
                <Card key={c.to} style={{ gap: space.sm }}>
                  <View style={styles.between}>
                    <Text variant="subhead" tone="secondary">{short(c.from)} → {short(c.to)}</Text>
                    {miss
                      ? <View style={[styles.pill, { backgroundColor: colors.warningSoft }]}><Text variant="caption" color={colors.warning} style={{ fontFamily: fonts.semibold }}>{formatKm(c.missingKm)} km missing</Text></View>
                      : <View style={[styles.pill, { backgroundColor: colors.brandSoft }]}><Icon name="checkmark" size={12} color={colors.brand} /><Text variant="caption" tone="brand" style={{ fontFamily: fonts.semibold }}>Matches</Text></View>}
                  </View>
                  <View style={styles.compare}>
                    <Col label="Meter" value={`${formatKm(c.meterKm)} km`} />
                    <Col label="App" value={`${formatKm(c.appKm)} km`} />
                    <Col label="Difference" value={`${c.missingKm >= 0 ? '+' : '−'}${formatKm(Math.abs(c.missingKm))} km`} tone={miss ? colors.warning : undefined} />
                  </View>
                  {miss && (
                    <Button label="Add the missed ride" icon="add" variant="tinted" size="sm" style={{ alignSelf: 'flex-start' }} onPress={() => router.push('/ride/add')} />
                  )}
                </Card>
              );
            })}
            <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: space.xxs }}>
              A small difference is normal: GPS cuts corners and the meter rounds. Several km usually means a ride wasn’t recorded.
            </Text>
          </View>
        )}

        {sorted.length > 0 && (
          <View style={{ gap: space.xs }}>
            <Text variant="title3" style={{ paddingHorizontal: space.xxs }}>Readings</Text>
            <Card padded={false} style={{ paddingHorizontal: space.md }}>
              {sorted.map((o, i) => (
                <View key={o.id} style={[styles.reading, i < sorted.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
                  <Pressable onPress={() => { setRemoving(removing === o.id ? null : o.id); setReason(''); }} accessibilityRole="button" accessibilityHint="Remove a wrong reading" style={styles.between}>
                    <View style={{ gap: 2 }}>
                      <Text variant="headline" numeric>{fmtOdo(o.km)} km</Text>
                      <Text variant="footnote" tone="secondary">{short(o.at)}{o.createdBy ? ` · ${personName(o.createdBy)}` : ''}</Text>
                    </View>
                    <Icon name={removing === o.id ? 'chevron-up' : 'ellipsis-horizontal'} size={18} color={colors.textTertiary} />
                  </Pressable>
                  {removing === o.id && (
                    <View style={{ gap: space.xs, paddingTop: space.sm }}>
                      <TextInput value={reason} onChangeText={setReason} autoFocus maxLength={200} placeholder="Why is it wrong? e.g. Typo"
                        placeholderTextColor={colors.textTertiary} style={[styles.text, { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text }]} />
                      <Button label="Remove reading" variant="destructive" size="sm" onPress={() => remove(o.id)} />
                    </View>
                  )}
                </View>
              ))}
            </Card>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Col({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="caption" tone="secondary">{label}</Text>
      <Text variant="headline" numeric color={tone}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, height: 24, borderRadius: radius.pill },
  compare: { flexDirection: 'row', gap: space.sm },
  reading: { paddingVertical: space.sm },
  text: { height: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.regular, fontSize: 16, outlineStyle: 'none' } as never,
});
