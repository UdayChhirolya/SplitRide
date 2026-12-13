import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CATEGORY_LABEL } from '@/domain/activity';
import { formatRupees } from '@/domain/format';
import { useBikeView } from '@/hooks/useBikeView';
import type { ExpenseCategory } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button, CATEGORY_ICON, Card, DayPicker, Icon, NavBar, NumberField, Segmented, Text, startOfDayTs } from '@/ui';

const CATS = Object.keys(CATEGORY_LABEL) as ExpenseCategory[];
const num = (s: string) => { const v = parseFloat(s.replace(/,/g, '')); return Number.isFinite(v) ? v : 0; };

/** Add or correct an expense. Corrections need a reason and stay in the history. */
export default function ExpenseEntry() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { expenses, me, mate, meId, hasPartner } = useBikeView();
  const editing = id ? expenses.find((e) => e.id === id) : undefined;

  const [amountText, setAmount] = useState(editing ? String(editing.amount) : '');
  const [category, setCategory] = useState<ExpenseCategory>(editing?.category ?? 'service');
  const [payer, setPayer] = useState<'me' | 'mate'>(editing && editing.paidBy !== meId ? 'mate' : 'me');
  const [split, setSplit] = useState<'equal' | 'payer'>(editing?.split ?? (hasPartner ? 'equal' : 'payer'));
  const [day, setDay] = useState(() => startOfDayTs(editing?.at ?? Date.now()));
  const [note, setNote] = useState(editing?.note ?? '');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [now] = useState(() => Date.now());

  const amount = num(amountText);
  const amountError = amountText && (amount <= 0 || amount > 100000) ? 'Enter an amount up to ₹1,00,000.' : undefined;
  const at = (() => {
    if (editing && startOfDayTs(editing.at) === day) return editing.at;
    return day === startOfDayTs(now) ? now : day + 12 * 3_600_000;
  })();
  const paidBy = payer === 'me' ? me.id : mate.id;
  const reasonOk = !editing || reason.trim().length >= 3;
  const changed = !editing || editing.amount !== amount || editing.category !== category || editing.paidBy !== paidBy
    || editing.split !== split || (editing.note ?? '') !== note.trim() || editing.at !== at;
  const canSave = amount > 0 && !amountError && reasonOk && changed && !saving;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/expenses'));

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const input = { category, amount, paidBy, split, note: note.trim() || undefined, at };
    try {
      if (editing) await useBike.getState().editExpense(editing.id, reason.trim(), input);
      else await useBike.getState().addExpense(input);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      close();
    } catch (e) {
      setSaving(false);
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
  };

  const remove = () => {
    if (!editing) return;
    if (reason.trim().length < 3) { notify('Add a reason first', 'Write why this expense should go in “Reason for the change”. Your partner will see it.'); return; }
    confirm('Delete this expense?', 'It comes out of the totals and the settle-up. It stays in the change history.', 'Delete', () => {
      useBike.getState().voidExpense(editing.id, reason.trim()).then(close).catch((e) => notify('Could not delete', e instanceof Error ? e.message : 'Try again.'));
    });
  };

  const each = split === 'equal' && hasPartner ? amount / 2 : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <NavBar title={editing ? 'Edit expense' : 'Add expense'} back="Cancel" action="Save" actionDisabled={!canSave} onAction={save} />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled">
        <Card>
          <NumberField large autoFocus={!editing} label="Amount" prefix="₹" placeholder="0" value={amountText} onChangeText={setAmount} error={amountError}
            hint={each != null && amount > 0 ? `${formatRupees(each, true)} each` : ' '} />
        </Card>

        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">What for</Text>
          <View style={styles.cats}>
            {CATS.map((c) => {
              const on = c === category;
              return (
                <Pressable
                  key={c}
                  onPress={() => setCategory(c)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={[styles.cat, { backgroundColor: on ? colors.text : colors.surface, borderColor: on ? colors.text : colors.border }]}
                >
                  <Icon name={CATEGORY_ICON[c]} size={16} color={on ? colors.background : colors.textSecondary} />
                  <Text variant="subhead" color={on ? colors.background : colors.text}>{CATEGORY_LABEL[c]}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {hasPartner && (
          <>
            <View style={{ gap: space.xs }}>
              <Text variant="footnote" tone="secondary">Who paid</Text>
              <Segmented<'me' | 'mate'> options={[{ value: 'me', label: me.name }, { value: 'mate', label: mate.name }]} value={payer} onChange={setPayer} />
            </View>
            <View style={{ gap: space.xs }}>
              <Text variant="footnote" tone="secondary">Split</Text>
              <Segmented<'equal' | 'payer'> options={[{ value: 'equal', label: 'Share 50/50' }, { value: 'payer', label: 'Only the payer' }]} value={split} onChange={setSplit} />
              <Text variant="footnote" tone="secondary">
                {split === 'equal' ? `${payer === 'me' ? mate.name : 'You'} will owe half, settled with the petrol money.` : 'Recorded for the totals only. Nobody owes anything.'}
              </Text>
            </View>
          </>
        )}

        <DayPicker label="Day" value={day} onChange={setDay} days={editing ? 90 : 60} />

        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">Note (optional)</Text>
          <TextInput value={note} onChangeText={setNote} maxLength={120} placeholder="e.g. Oil change at Hero service"
            placeholderTextColor={colors.textTertiary} style={[styles.text, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
        </View>

        {editing && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary">Reason for the change</Text>
            <TextInput value={reason} onChangeText={setReason} maxLength={200} placeholder="e.g. The bill said ₹150"
              placeholderTextColor={colors.textTertiary}
              style={[styles.text, { backgroundColor: colors.surface, borderColor: reason && !reasonOk ? colors.danger : colors.border, color: colors.text }]} />
            <Text variant="footnote" tone="secondary">The old and new values and this reason are saved in the change history.</Text>
          </View>
        )}
        {editing && <Button label="Delete this expense" variant="plain" size="md" onPress={remove} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.xl, gap: space.xl },
  cats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  cat: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  text: { height: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.regular, fontSize: 17, outlineStyle: 'none' } as never,
});
