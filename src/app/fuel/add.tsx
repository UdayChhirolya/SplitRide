import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { rangeKm, validatePurchase, type Contribution } from '@/domain/fuel';
import { formatRupees } from '@/domain/format';
import { useNow } from '@/hooks/useBikeView';
import { inventoryOf, settlementOf, useBike } from '@/store/bike';
import { useToast } from '@/store/toast';
import { fonts, radius, space, useTheme } from '@/theme';
import { confirm, notify } from '@/lib/confirm';
import { ActivityItem, BillPicker, Button, Card, Icon, ScanCard, DayPicker, NumberField, Segmented, Text, TimeField, atMinutes, minutesOf, startOfDayTs } from '@/ui';
import type { PickedFile } from '@/lib/files';

type Mode = 'amount' | 'litres';
type Payer = 'split' | 'me' | 'mate' | 'custom';

const num = (s: string) => {
  const v = parseFloat(s.replace(/,/g, ''));
  return Number.isFinite(v) ? v : 0;
};

export default function AddFuel() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { members, meId, purchases, rides, settings, addPurchase, hasPartner, mode: appMode, activity } = useBike();
  const editing = id ? purchases.find((x) => x.id === id) : undefined;
  const kmPerLitre = settings.kmPerLitre;
  const me = members.find((m) => m.id === meId)!;
  const mate = members.find((m) => m.id !== meId)!;
  const lastPrice = useMemo(() => {
    const last = [...purchases].sort((a, b) => b.at - a.at)[0];
    return last ? (last.amount / last.litres).toFixed(2) : '';
  }, [purchases]);
  // One-tap amounts: the ones this bike is usually filled with, then round numbers.
  const quick = useMemo(() => {
    const count = new Map<number, number>();
    for (const x of purchases) { const a = Math.round(x.amount); count.set(a, (count.get(a) ?? 0) + 1); }
    const usual = [...count.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([a]) => a).slice(0, 2);
    return [...new Set([...usual, 100, 200, 300, 500])].slice(0, 5).sort((a, b) => a - b);
  }, [purchases]);

  const initPayer: Payer = !editing ? (hasPartner ? 'split' : 'me')
    : editing.contributions.length === 2 && Math.abs(editing.contributions[0].amount - editing.contributions[1].amount) < 0.01 ? 'split'
    : editing.contributions.length === 1 ? (editing.contributions[0].userId === meId ? 'me' : 'mate') : 'custom';
  const [mode, setMode] = useState<Mode>('amount');
  const [value, setValue] = useState(editing ? String(editing.amount) : '');
  const [price, setPrice] = useState(editing ? (editing.amount / editing.litres).toFixed(2) : lastPrice);
  const [payer, setPayer] = useState<Payer>(initPayer);
  const [mine, setMine] = useState(editing && initPayer === 'custom' ? String(editing.contributions.find((c) => c.userId === meId)?.amount ?? 0) : '');
  const [station, setStation] = useState(editing?.station ?? '');
  const [full, setFull] = useState(!!editing?.fullTank);
  const [day, setDay] = useState(() => startOfDayTs(editing?.at ?? Date.now()));
  const [minute, setMinute] = useState(() => minutesOf(editing?.at ?? Date.now()));
  const clock = useNow(30_000);
  const [reason, setReason] = useState('');
  const [bill, setBill] = useState<PickedFile | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [fromScan, setFromScan] = useState(false);
  // Every change to this refill, from the bike's history.
  useEffect(() => { if (id) useBike.getState().loadActivity().catch(() => undefined); }, [id]);
  const history = useMemo(() => (id ? activity.filter((a) => a.target_id === id) : []), [activity, id]);
  const personName = (uid: string) => members.find((m) => m.id === uid)?.name ?? 'Former rider';
  const at = atMinutes(day, minute);
  const future = at > clock + 60_000;

  const p = num(price);
  const amount = mode === 'amount' ? num(value) : num(value) * p;
  const litres = mode === 'litres' ? num(value) : p > 0 ? num(value) / p : 0;

  const contributions: Contribution[] =
    payer === 'split' ? [{ userId: me.id, amount: amount / 2 }, { userId: mate.id, amount: amount / 2 }]
    : payer === 'me' ? [{ userId: me.id, amount }]
    : payer === 'mate' ? [{ userId: mate.id, amount }]
    : [{ userId: me.id, amount: num(mine) }, { userId: mate.id, amount: Math.max(0, amount - num(mine)) }];

  const customError = payer === 'custom' && num(mine) > amount + 0.005 ? `Can’t be more than ${formatRupees(amount, true)}` : undefined;
  const error = value && p > 0 ? validatePurchase({ litres, amount, contributions }) : null;
  const reasonOk = !editing || reason.trim().length >= 3;
  const canSave = !!value && p > 0 && !error && !customError && !future && reasonOk;

  const inv = useMemo(() => inventoryOf({ purchases, rides }), [purchases, rides]);
  // Whoever owes money is the natural one to pay for this refill: it evens things out without a transfer.
  const payments = useBike((st) => st.payments);
  const expenses = useBike((st) => st.expenses);
  const owing = useMemo(() => {
    if (editing || !hasPartner || members.length < 2) return null;
    const t = settlementOf({ purchases, rides, members, payments, expenses }).transfer;
    return t && t.amount >= 20 ? t : null;
  }, [editing, hasPartner, purchases, rides, members, payments, expenses]);
  const rangeAfter = rangeKm(inv.litres + litres, kmPerLitre);

  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    if (!canSave) {
      notify(
        'Not saved yet',
        !value || p <= 0 ? 'Enter the amount and the price per litre.'
          : error ?? customError ?? (future ? 'That time hasn’t happened yet.' : 'Pick a reason for the change. Your partner sees it in the history.'),
      );
      return;
    }
    const paidBy = payer === 'mate' ? mate.id : me.id;
    setSaving(true);
    try {
      // Untouched amount and price keep the refill's exact litres, so only the real change shows in the history.
      const sameFill = !!editing && mode === 'amount' && Math.abs(amount - editing.amount) < 0.005 && price === (editing.amount / editing.litres).toFixed(2);
      const entry = {
        at: Math.min(at, clock + 60_000), litres: sameFill ? editing!.litres : litres, amount: sameFill ? editing!.amount : amount, paidBy,
        contributions: contributions.filter((c) => c.amount > 0),
        station: station.trim() || undefined,
        fullTank: full,
      };
      if (editing) await useBike.getState().editPurchase(editing.id, reason.trim(), entry);
      else {
        const savedId = await addPurchase({ kind: 'purchase', id: `p-${Date.now()}`, ...entry });
        // Say who it was put on, with a way to fix a wrong tap straight away.
        const who = payer === 'split' ? 'split 50/50' : payer === 'me' ? 'paid by you' : payer === 'mate' ? `paid by ${mate.name}` : 'custom split';
        useToast.getState().show(`${formatRupees(amount)} petrol saved · ${who}`, hasPartner ? { label: 'Change', run: () => router.push({ pathname: '/fuel/add', params: { id: savedId } }) } : undefined);
        // The refill is saved first; a bill that fails to upload never loses it.
        if (bill) await useBike.getState().attachBill(savedId, bill).catch(() => notify('Refill saved', 'The bill photo did not upload. Open the refill to attach it again.'));
      }
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      if (router.canGoBack()) router.back(); else router.replace("/");
    } catch (e) {
      setSaving(false);
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
  };

  // On an existing refill the bill is attached straight away; it needs no reason.
  const attachNow = async (f: PickedFile) => {
    if (!editing) { setBill(f); return; }
    setBill(f);
    setAttaching(true);
    try {
      await useBike.getState().attachBill(editing.id, f);
      setBill(null);
    } catch (e) {
      notify('Could not attach the bill', e instanceof Error ? e.message : 'Try again.');
    }
    setAttaching(false);
  };

  const remove = () => {
    if (!editing) return;
    if (reason.trim().length < 3) { notify('Add a reason first', 'Write why this refill should go in “Reason for the change”. Your partner will see it.'); return; }
    confirm('Delete this refill?', 'Its petrol and money come out of the tank and the split. It stays in the change history.', 'Delete', () => {
      useBike.getState().voidPurchase(editing.id, reason.trim())
        .then(() => (router.canGoBack() ? router.back() : router.replace('/fuel')))
        .catch((e) => notify('Could not delete', e instanceof Error ? e.message : 'Try again.'));
    });
  };

  const payerBlock = (
    <>
        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">Who paid</Text>
          <Segmented<Payer>
            options={hasPartner ? [{ value: 'split', label: 'Split' }, { value: 'me', label: 'Me' }, { value: 'mate', label: mate.name }, { value: 'custom', label: 'Custom' }] : [{ value: 'me', label: 'Me' }]}
            value={payer}
            onChange={(v) => {
              setPayer(v);
              if (editing && !reason.trim()) setReason(v === initPayer ? '' : 'Tapped the wrong option');
            }}
          />
          <Text variant="footnote" tone="secondary" numeric>
            {payer === 'split' && amount > 0 && `${formatRupees(amount / 2, true)} each`}
            {payer === 'me' && 'Recorded as your payment only'}
            {payer === 'mate' && `Recorded as ${mate.name}’s payment only`}
          </Text>
        </View>

        {payer === 'custom' && (
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <NumberField label="You paid" prefix="₹" value={mine} onChangeText={setMine} placeholder="0" error={customError} />
            </View>
            <View style={{ flex: 1, gap: space.xs }}>
              <Text variant="footnote" tone="secondary">{mate.name} paid</Text>
              <View style={[styles.readonly, { backgroundColor: colors.fill }]}>
                <Text variant="title3" numeric tone="secondary">{formatRupees(Math.max(0, amount - num(mine)), true)}</Text>
              </View>
            </View>
          </View>
        )}
    </>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.nav, { paddingTop: Platform.OS === 'android' ? insets.top + space.xs : space.md, borderBottomColor: colors.separator }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} hitSlop={12} accessibilityRole="button" style={styles.navSide}>
          <Text variant="callout" tone="brand">Cancel</Text>
        </Pressable>
        <Text variant="headline">{editing ? 'Edit refill' : 'Add petrol'}</Text>
        <Pressable onPress={save} disabled={saving} hitSlop={12} accessibilityRole="button" accessibilityState={{ disabled: !canSave }} style={[styles.navSide, { alignItems: 'flex-end' }]}>
          <Text variant="callout" tone={canSave ? 'brand' : 'tertiary'} style={{ fontFamily: fonts.semibold }}>Save</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.xl, paddingBottom: insets.bottom + space.xxxl }} keyboardShouldPersistTaps="handled">
        {editing && hasPartner && (
          <Card style={{ gap: space.md }}>
            <View style={{ gap: 2 }}>
              <Text variant="headline">Fix who paid</Text>
              <Text variant="footnote" tone="secondary">Pressed Split instead of Me? Change it here. {mate.name} sees the old and new split in the history.</Text>
            </View>
            {payerBlock}
            {payer !== initPayer && (
              <Button label={saving ? 'Saving…' : 'Save who paid'} icon="checkmark" size="md" loading={saving} onPress={save} />
            )}
          </Card>
        )}
        {editing && !hasPartner && payerBlock}
        {!editing && (
          <ScanCard
            knownPrice={num(lastPrice) || undefined}
            mateName={mate.name}
            hasPartner={hasPartner}
            sample={appMode === 'preview'}
            onUse={(r, who, photo) => {
              setMode('amount');
              setValue(r.amount.toFixed(2).replace(/\.00$/, ''));
              setPrice(r.price.toFixed(2));
              setPayer(hasPartner ? who : 'me');
              if (photo) setBill(photo);
              setFromScan(true);
            }}
          />
        )}

        <Segmented<Mode>
          options={[{ value: 'amount', label: 'By amount' }, { value: 'litres', label: 'By litres' }]}
          value={mode}
          onChange={(m) => { setMode(m); setValue(''); }}
        />

        <Card style={{ gap: space.md }}>
        <NumberField
          large
          autoFocus={!editing}
          label={mode === 'amount' ? 'Amount paid' : 'Litres filled'}
          prefix={mode === 'amount' ? '₹' : undefined}
          suffix={mode === 'litres' ? 'litres' : undefined}
          placeholder={mode === 'amount' ? '0' : '0.00'}
          value={value}
          onChangeText={(t) => { setValue(t); setFromScan(false); }}
          hint={
            fromScan && value && p > 0 ? `From the photo: ${litres.toFixed(2)} L at ${formatRupees(p, true)}/L. Check before saving.` :
            value && p > 0
              ? mode === 'amount' ? `${litres.toFixed(2)} litres at ${formatRupees(p, true)}/L` : `${formatRupees(amount, true)} at ${formatRupees(p, true)}/L`
              : ' '
          }
        />
        {mode === 'amount' && !editing && (
          <View style={styles.reasons}>
            {quick.map((a) => {
              const on = num(value) === a;
              return (
                <Pressable key={a} onPress={() => { setValue(String(a)); setFromScan(false); if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined); }}
                  accessibilityRole="button" accessibilityLabel={`${a} rupees`} accessibilityState={{ selected: on }}
                  style={({ pressed }) => [styles.reason, { backgroundColor: on ? colors.brand : colors.fill, transform: [{ scale: pressed ? 0.95 : 1 }] }]}>
                  <Text variant="subhead" numeric color={on ? '#FFFFFF' : colors.text}>₹{a}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        </Card>

        <NumberField label="Price per litre" prefix="₹" value={price} onChangeText={setPrice} placeholder="0.00" error={price && p <= 0 ? 'Enter a valid price' : undefined} />

        {!editing && payerBlock}
        {owing && (() => {
          const who: Payer = owing.from === me.id ? 'me' : 'mate';
          const name = owing.from === me.id ? 'You' : mate.name;
          if (payer === who) return <Text variant="footnote" tone="brand" style={{ marginTop: -space.md }}>{`Good call: ${name === 'You' ? 'you owe' : `${name} owes`} ${formatRupees(owing.amount)}, so this evens it out.`}</Text>;
          return (
            <Pressable onPress={() => setPayer(who)} accessibilityRole="button" style={({ pressed }) => [styles.owe, { backgroundColor: colors.brandSoft, opacity: pressed ? 0.7 : 1, marginTop: -space.md }]}>
              <Icon name="swap-horizontal" size={16} color={colors.brand} />
              <Text variant="footnote" color={colors.brand} style={{ flex: 1 }}>
                {name === 'You' ? `You owe ${mate.name} ${formatRupees(owing.amount)}.` : `${name} owes you ${formatRupees(owing.amount)}.`} Let {name === 'You' ? 'yourself' : name} pay this one?
              </Text>
              <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>Set</Text>
            </Pressable>
          );
        })()}

        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">Petrol pump (optional)</Text>
          <TextInput
            value={station}
            onChangeText={setStation}
            placeholder="e.g. Indian Oil, Sector 18"
            placeholderTextColor={colors.textTertiary}
            style={[styles.text, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          />
        </View>

        <View style={{ gap: space.sm }}>
          <DayPicker label="When" value={day} onChange={setDay} days={editing ? 90 : 30} />
          <View style={{ width: '60%' }}>
            <TimeField label="Time" value={minute} onChange={setMinute} error={future} />
          </View>
          {future && <Text variant="footnote" tone="danger">That time hasn’t happened yet.</Text>}
        </View>

        <BillPicker path={editing?.billPath} picked={bill} onPick={attachNow} onClear={() => setBill(null)} busy={attaching} />

        <Pressable onPress={() => setFull((f) => !f)} accessibilityRole="switch" accessibilityState={{ checked: full }} style={[styles.fullRow, { backgroundColor: colors.surface }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="headline">Filled to full tank</Text>
            <Text variant="footnote" tone="secondary">Two full fills in a row tell SplitRide your bike’s real mileage.</Text>
          </View>
          <Switch value={full} onValueChange={setFull} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />
        </Pressable>

        {canSave && !editing && (
          <Card style={{ gap: 4 }}>
            <Text variant="footnote" tone="secondary">After this refill</Text>
            <Text variant="title3" numeric>{(inv.litres + litres).toFixed(2)} L · ≈ {Math.round(rangeAfter)} km range</Text>
            <Text variant="footnote" tone="tertiary">Added to the {inv.litres.toFixed(2)} L already estimated in the tank.</Text>
          </Card>
        )}
        {error ? <Text variant="footnote" tone="danger">{error}</Text> : null}

        {editing && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary">Reason for the change</Text>
            <TextInput
              value={reason}
              onChangeText={setReason}
              maxLength={200}
              placeholder="e.g. The bill said ₹220"
              placeholderTextColor={colors.textTertiary}
              style={[styles.text, { backgroundColor: colors.surface, borderColor: reason && !reasonOk ? colors.danger : colors.border, color: colors.text }]}
            />
            <View style={styles.reasons}>
              {['Tapped the wrong option', 'Wrong person paid', 'Wrong amount', 'Bill was different'].map((r) => (
                <Pressable key={r} onPress={() => setReason(r)} accessibilityRole="button"
                  style={({ pressed }) => [styles.reason, { backgroundColor: reason === r ? colors.brand : colors.fill, transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
                  <Text variant="footnote" color={reason === r ? '#FFFFFF' : colors.text}>{r}</Text>
                </Pressable>
              ))}
            </View>
            <Text variant="footnote" tone="secondary">The old and new values and this reason are saved in the change history. Both riders can see it.</Text>
          </View>
        )}
        {editing && history.length > 0 && (
          <View style={{ gap: space.sm }}>
            <Text variant="headline">Changes to this refill</Text>
            <Card>
              {history.map((h, i) => <ActivityItem key={h.id} row={h} nameOf={personName} last={i === history.length - 1} />)}
            </Card>
          </View>
        )}
        {editing && <Button label="Delete this refill" variant="plain" size="md" onPress={remove} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xl, paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  navSide: { width: 72 },
  owe: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: 12 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  reason: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  readonly: { height: 56, borderRadius: radius.md, justifyContent: 'center', paddingHorizontal: space.md },
  text: { height: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.regular, fontSize: 17, outlineStyle: 'none' } as never,
  fullRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg },
  after: { gap: 4, paddingTop: space.lg, borderTopWidth: StyleSheet.hairlineWidth },
});
