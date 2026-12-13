import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { careStatus, CARE_ITEMS, type CareStatus } from '@/domain/care';
import { formatRupees } from '@/domain/format';
import { useBikeView } from '@/hooks/useBikeView';
import { confirm, notify } from '@/lib/confirm';
import { myMonthPetrol } from '@/notify/reminders';
import { useCare, usePrefs } from '@/store/extras';
import { elevation, fonts, radius, space, useTheme } from '@/theme';
import { Icon, NavBar, Stepper, Text } from '@/ui';

/** Upkeep by kilometres (chain, oil, brakes...) plus the phone's own reminders. */
export default function Care() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { rides, personName, meId } = useBikeView();
  const log = useCare((s) => s.log);
  const prefs = usePrefs();
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => { useCare.getState().load().catch(() => undefined); }, []);
  const status = useMemo(() => careStatus(CARE_ITEMS, prefs.careKm, log.map((l) => ({ item: l.item, at: l.at })), rides), [prefs.careKm, log, rides]);
  const sorted = useMemo(() => [...status].sort((a, b) => rank(b) - rank(a)), [status]);
  const due = status.filter((s) => s.state === 'due').length;
  const spent = myMonthPetrol();

  const done = async (s: CareStatus) => {
    try {
      await useCare.getState().done(s.item.id);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Bike care" back="Back" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} showsVerticalScrollIndicator={false}>
        <View style={{ gap: 4 }}>
          <Text variant="largeTitle">Bike care</Text>
          <Text variant="subhead" tone="secondary">
            {due ? `${due} thing${due > 1 ? 's' : ''} due now.` : 'Set for daily city riding: dust, potholes, traffic.'} Tap Done when it’s done; both of you see it.
          </Text>
        </View>

        <Animated.View layout={LinearTransition.duration(220)} style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
          {sorted.map((s, i) => {
            const tone = s.state === 'due' ? colors.danger : s.state === 'soon' ? colors.warning : s.state === 'ok' ? colors.brand : colors.textTertiary;
            const left = s.kmSince === null ? null : Math.round(s.interval - s.kmSince);
            const last = log.find((l) => l.item === s.item.id);
            const isOpen = open === s.item.id;
            return (
              <View key={s.item.id} style={[styles.item, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator }]}>
                <Pressable onPress={() => setOpen(isOpen ? null : s.item.id)} accessibilityRole="button" accessibilityState={{ expanded: isOpen }} style={styles.itemHead}>
                  <View style={[styles.tile, { backgroundColor: s.state === 'due' ? colors.dangerSoft : s.state === 'soon' ? colors.warningSoft : colors.brandSoft }]}>
                    <Icon name={s.item.icon} size={17} color={tone} />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.between}>
                      <Text variant="callout">{s.item.label}</Text>
                      <Text variant="footnote" numeric color={tone} style={{ fontFamily: fonts.semibold }}>
                        {left === null ? 'Not logged' : left <= 0 ? `Due · ${-left} km over` : `${left} km left`}
                      </Text>
                    </View>
                    <View style={[styles.track, { backgroundColor: colors.fill }]}>
                      <View style={[styles.fill, { width: `${Math.min(100, Math.round((s.used ?? 0) * 100))}%`, backgroundColor: tone }]} />
                    </View>
                    <Text variant="caption" tone="tertiary" numeric>
                      Every {s.interval} km{s.lastAt ? ` · last ${new Date(s.lastAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}${last?.by ? ` by ${last.by === meId ? 'you' : personName(last.by)}` : ''}` : ''}
                    </Text>
                  </View>
                </Pressable>
                {isOpen && (
                  <Animated.View entering={FadeIn.duration(160)} style={{ gap: space.sm, paddingLeft: 48 }}>
                    <Text variant="footnote" tone="secondary">{s.item.what}</Text>
                    <View style={styles.between}>
                      <Text variant="footnote" tone="secondary">Every</Text>
                      <Stepper value={s.interval} step={s.item.km >= 2000 ? 500 : 100} min={100} max={20000} unit="km"
                        onChange={(v: number) => prefs.set({ careKm: { ...prefs.careKm, [s.item.id]: v } })} />
                    </View>
                    <View style={styles.actions}>
                      <Pressable onPress={() => done(s)} accessibilityRole="button" style={({ pressed }) => [styles.doneBtn, { backgroundColor: colors.brand, opacity: pressed ? 0.85 : 1 }]}>
                        <Icon name="checkmark" size={16} color="#FFFFFF" />
                        <Text variant="subhead" color="#FFFFFF" style={{ fontFamily: fonts.semibold }}>Done today</Text>
                      </Pressable>
                      {last && last.by === meId && (
                        <Pressable onPress={() => confirm('Remove the last entry?', 'Use this if you tapped Done by mistake.', 'Remove', () => { useCare.getState().remove(last.id).catch(() => undefined); })} hitSlop={8} accessibilityRole="button">
                          <Text variant="footnote" tone="secondary">Undo last</Text>
                        </Pressable>
                      )}
                    </View>
                  </Animated.View>
                )}
                {!isOpen && s.state === 'due' && (
                  <Pressable onPress={() => done(s)} hitSlop={6} accessibilityRole="button" style={[styles.quick, { backgroundColor: colors.brandSoft }]}>
                    <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>Mark done</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </Animated.View>
        <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: space.xs }}>
          Km since counts every ride on the bike after it was last done, by either of you. Full service stays on Home as before.
        </Text>

        <Text variant="title3" style={{ marginTop: space.sm }}>Reminders</Text>
        <View style={[styles.card, { backgroundColor: colors.surface }, elevation(colors, dark)]}>
          <View style={styles.between}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="callout">Daily summary</Text>
              <Text variant="footnote" tone="secondary">At 9 PM on days you ride: km, rides and your petrol.</Text>
            </View>
            <Switch value={prefs.dailySummary} onValueChange={(v) => prefs.set({ dailySummary: v })} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />
          </View>
          <View style={[styles.rule, { backgroundColor: colors.separator }]} />
          <View style={{ gap: space.sm }}>
            <View style={styles.between}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="callout">Monthly petrol budget</Text>
                <Text variant="footnote" tone="secondary" numeric>
                  {prefs.budget ? `${formatRupees(spent)} of ${formatRupees(prefs.budget)} used. Alerts at 80% and 100%.` : 'Optional. Your share only.'}
                </Text>
              </View>
              <Switch value={prefs.budget > 0} onValueChange={(v) => prefs.set({ budget: v ? 1500 : 0 })} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />
            </View>
            {prefs.budget > 0 && (
              <>
                <View style={[styles.track, { backgroundColor: colors.fill, height: 8 }]}>
                  <View style={[styles.fill, { width: `${Math.min(100, (spent / prefs.budget) * 100)}%`, backgroundColor: spent >= prefs.budget ? colors.danger : spent >= prefs.budget * 0.8 ? colors.warning : colors.brand }]} />
                </View>
                <View style={styles.between}>
                  <Text variant="footnote" tone="secondary">Budget</Text>
                  <Stepper value={prefs.budget} step={100} min={100} max={50000} unit="₹" onChange={(v: number) => prefs.set({ budget: v })} />
                </View>
              </>
            )}
          </View>
          <View style={[styles.rule, { backgroundColor: colors.separator }]} />
          <Text variant="footnote" tone="secondary">Document expiry reminders come 30, 7 and 1 day before, for any document with an expiry date (Profile → Documents). Adding a date is optional.</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const rank = (s: CareStatus) => (s.state === 'due' ? 3 + (s.used ?? 0) : s.state === 'soon' ? 2 + (s.used ?? 0) : s.state === 'ok' ? 1 + (s.used ?? 0) : 0);

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  item: { gap: space.sm, paddingTop: space.sm },
  itemHead: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  tile: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  track: { height: 5, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  doneBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 16, borderRadius: 19 },
  quick: { alignSelf: 'flex-start', marginLeft: 48, paddingHorizontal: 12, height: 30, borderRadius: 15, justifyContent: 'center' },
  rule: { height: StyleSheet.hairlineWidth },
});
